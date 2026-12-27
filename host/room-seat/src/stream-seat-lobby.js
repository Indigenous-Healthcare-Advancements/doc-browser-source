// stream-seat-lobby.js: the streamed seat page's lobby half (doc-ops #1481, PLAN 9.1 Phase B). The streamed seat
// (mp-stream-seat.js) holds no board: the room runs the station's board and sends each card write to the page
// (T.streamWrite). Saving those writes is the page's job, exactly as a browser seat saves its own board's writes. So
// this is the browser seat's card path, reused as it stands, never copied:
//   - the lease beat and the one checkout (seat-lease.js createSeatLease, readCheckout; POST /api/room/lease),
//   - the stash (room-stash.js openStash: each write is kept on this device BEFORE its first save),
//   - the save queue (room-save-queue.js createSaveQueue; POST /api/connector/host-stable, in game order, one at a time),
//   - the seat's own close on Leave (lease.close(): 'seat_closed').
// What is the streamed seat's own: the room numbers each write of this stint 1, 2, 3 ... (n) and waits for an ack;
// this page acks a write once its save LANDED (the queue's landedSeq at or above its seq: a later write that lands
// supersedes every earlier one, the stash's own rule). A write held (refused, or the queue stopped) stays in the stash
// for the late save poster, as on a browser seat, and is never acked: the room's take-back logs it as not acknowledged.
//
// A NEW HORSE (John R Reeves III, MHA, 2026-12-05: "New horses need to ship with this"): exactly the browser seat's
// way. The checkout says new_horse with no card; the room's stream board boots with an empty reader (T.streamCard
// card null) and the member makes the horse in the game; the queue runs with newHorse (room-save-queue.js), its first
// write that lands creates the horse (onCreated), a first save refused for the card itself is said plainly
// (onFirstRefused). Until the first save lands the page holds the buttons, as mp-seat.js does. The words are
// mp-seat.js's own (NEW_HORSE_WORDS below; a test checks they match).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later

import { createSeatLease, readCheckout } from './seat-lease.js';
import { createSaveQueue } from './room-save-queue.js';
import { releaseEdition } from './core-pin.js';
import { isHostName } from './mp-public.js';
import { roomEndOfSeat, ROOM_RESTART_REASON, SEAT_WAITING_END_CODE } from './room-closing.js';

// How long a Leave waits for the queue to land its writes; the lease is closed only if nothing is still owed (mp-seat.js
// closeHook: a write still owed keeps the lease for its late save, from the stash).
export const LEAVE_DRAIN_MS = 15000;
// The browser seat's words for a new horse (mp-seat.js NEW_HORSE_*_TEXT), the same on a streamed seat.
export const NEW_HORSE_WORDS = Object.freeze({
  start: 'New horse: make your horse in the game. It can race once it is saved.',
  saving: 'Saving your new horse. Your buttons are off until it is saved.',
  saved: 'is saved. You can enter the next race.',
  kept: 'Your new horse could not be saved. Its card is kept in this browser for the staff to check. Please tell the staff.',
  refused: Object.freeze({
    race_count: 'Your new horse could not be saved, because its card already shows a race. It cannot race from this seat. Please leave the seat and tell the staff.',
    rejected: 'Your new horse could not be saved: its card did not pass the checks. It cannot race from this seat. Please leave the seat and tell the staff.',
    refused: 'Your new horse could not be saved. It cannot race from this seat. Please leave the seat and tell the staff.',
  }),
});
// The room's end of the seat (or a link that could not come back): one fresh beat, then the saves land for at least
// this long before the beat stops (mp-seat.js ejectDrain, EJECT_DRAIN_FLOOR_MS: a post, a refresh beat and a retry).
export const END_DRAIN_MS = 21000;

const toB64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); };

/**
 * createStreamLobby({ handoff, stash, onAck, onEnd, onNote, onTrouble, ... })
 *   handoff    a valid room seat hand-off (room-seat-handoff.js validRoomSeatHandoff)
 *   stash      the opened stash (room-stash.js openStash), or null when it could not be opened (the seat refuses to
 *              start: a seat that cannot stash could lose a card, as on a browser seat)
 *   onAck      (n) the room's write n is saved: ack it to the room
 *   onEnd      ({ kind, status, code, message }) the lease ended (seat-lease.js onEnd)
 *   onNote     (text) a page note from the queue
 *   onTrouble  (on) the lease went into or out of trouble
 *   onSaves    ({ pending, held, stopped }) after every queue change
 *   makeLease, makeQueue: injectable for tests (default the real modules)
 * Returns { start() -> { ok, card (base64) | why }, write(n, bytes), leave(ms) -> { left, closed }, stop(why), stats() }.
 */
export function createStreamLobby({
  handoff, stash = null,
  onAck = () => {}, onEnd = () => {}, onNote = () => {}, onTrouble = () => {}, onSaves = () => {}, onOtherHorse = () => {},
  onCreated = () => {}, onFirstRefused = () => {},
  makeLease = createSeatLease, makeQueue = createSaveQueue,
} = {}) {
  if (!handoff || typeof handoff.lease_id !== 'string') throw new Error('no room seat hand-off');
  let ended = null;
  let queue = null;
  let started = false;
  let beating = false;
  // A lease this seat has moved on from (Change horse: the lobby ended it in the swap) or given up: its beat is stopped
  // and its end is no longer the seat's end.
  let retired = false;
  const seqOf = new Map(); // the room's n -> this lease's seq
  const acked = new Set();
  const stats = { writes: 0, dup: 0, acked: 0, landedSeq: null, closed: null };
  const lease = makeLease({
    handoff,
    onEnd: (info) => { ended = info; if (retired) return; try { onEnd(info); } catch { /* the page's */ } },
    onTrouble: (on) => { try { onTrouble(on); } catch { /* the page's */ } },
  });

  // Ack every write whose seq is at or below the highest seq landed (supersede), once each.
  function ackLanded() {
    const landed = queue ? queue.stats().landedSeq : null;
    if (landed === null || landed === undefined) return;
    stats.landedSeq = landed;
    for (const [n, seq] of seqOf) {
      if (seq > landed || acked.has(n)) continue;
      acked.add(n);
      stats.acked++;
      try { onAck(n); } catch { /* the page's */ }
    }
  }

  return {
    /** Beat, check the card out, make the queue. { ok: true, card } (base64) or { ok: false, why }. */
    async start({ canRetry = () => true } = {}) {
      if (started) return { ok: false, why: 'started already' };
      started = true;
      if (!stash) return { ok: false, why: 'stash' };
      if (!beating) { beating = true; lease.start(); }
      const r = await lease.checkout({ canRetry });
      if (!r.ok) return { ok: false, why: ended ? ended.kind : 'checkout' };
      const c = readCheckout(r.body, handoff);
      if (!c.ok) return { ok: false, why: c.why };
      queue = makeQueue({
        handoff, firstSeq: c.lastSeq + 1, stash, memberHash: c.memberHash, edition: releaseEdition(handoff.release),
        nonce: () => lease.facts().race_nonce, refreshNonce: () => lease.beatNow(), timeLeft: () => lease.timeLeft(),
        onChange: (q) => { ackLanded(); try { onSaves(q); } catch { /* the page's */ } },
        onNote: (t) => { try { onNote(t); } catch { /* the page's */ } },
        // The card the game wrote is not this lease's horse (room-save-queue.js THE OTHER HORSE): the page stops the
        // seat (no more presses, its own Leave); the write stays held in the stash, so the lease is not closed.
        onOtherHorse: (x) => { try { onOtherHorse(x); } catch { /* the page's */ } },
        ...(c.newHorse ? {
          newHorse: true,
          onCreated: (x) => { try { onCreated(x); } catch { /* the page's */ } },
          onFirstRefused: (x) => { try { onFirstRefused(x); } catch { /* the page's */ } },
        } : {}),
      });
      return { ok: true, card: c.newHorse ? null : toB64(c.card), lastSeq: c.lastSeq, newHorse: c.newHorse === true };
    },
    /**
     * The room's write n (its card bytes). Once per n: a write sent again after a resume is acked at once if it has
     * landed, else it is in the queue already and is acked when it lands.
     */
    write(n, bytes) {
      if (!queue || !Number.isSafeInteger(n) || n < 1) return false;
      if (seqOf.has(n)) { stats.dup++; if (acked.has(n)) { try { onAck(n); } catch { /* the page's */ } } return false; }
      stats.writes++;
      seqOf.set(n, queue.write(bytes));
      ackLanded();
      return true;
    },
    /** The seat's own Leave, after the link has gone: land what it can (at most ms), then close the lease. */
    // close: { reason, slow } for seat-lease.js close (the speed gate's refusal: abandon, slow); none for a Leave.
    async leave(ms = LEAVE_DRAIN_MS, close = {}) {
      const d = queue ? await queue.drain(ms) : { left: 0 };
      ackLanded();
      const owed = queue ? queue.state().pending + queue.state().held : 0;
      let closed;
      if (ended) closed = { ok: false, status: 0, code: 'ended' };
      else if (owed > 0) { lease.stop(); closed = { ok: false, status: 0, code: 'saves_owed' }; }
      else closed = close && close.reason === 'abandon' ? await lease.close('abandon', { slow: close.slow === true }) : await lease.close();
      stats.closed = closed;
      return { left: d.left, owed, closed };
    },
    /**
     * The room ended the seat, or its link could not come back: no close (the room server closes the lease). One fresh
     * beat (a nonce for the last saves), the saves land for at least ms, then the beat stops; what is left stays in the
     * stash for the late save poster.
     */
    async endDrain(ms = END_DRAIN_MS) {
      if (!ended && !retired) { try { await lease.beatNow(); } catch { /* the drain still runs */ } }
      const d = queue ? await queue.drain(ms) : { left: 0 };
      ackLanded();
      lease.stop();
      return { left: d.left };
    },
    /** CHANGE HORSE (PLAN 9.6, mp-seat.js adoptLease): the new lease is beaten at once, before its checkout (start). */
    beat() { if (!beating && !retired) { beating = true; lease.start(); } },
    /** Land what this lease owes (at most ms): { owed } its own writes still pending or held (a write of another horse,
     *  held by the queue's THE OTHER HORSE rule, is not this lease's). */
    async drain(ms = LEAVE_DRAIN_MS) {
      if (queue) { try { await queue.drain(ms); } catch { /* judged below */ } }
      ackLanded();
      const q = queue ? queue.state() : { pending: 0, held: 0 };
      const other = queue && typeof queue.heldOther === 'function' ? queue.heldOther() : 0;
      return { owed: Math.max(0, q.pending + q.held - other) };
    },
    /**
     * THE OTHER HORSE (mp-seat.js otherHorseCheck): ONE fresh beat, judged on its own facts. { fresh, owed }: fresh, the
     * beat answered (else nothing is known and owed is null); owed, the lobby names a race for this lease (its nonce or
     * entry sha, which it clears when the race settles).
     */
    async raceOwed() {
      if (ended || retired) return { fresh: false, owed: null };
      const asked = Date.now();
      try { await lease.beatNow(); } catch { /* judged below */ }
      const f = lease.facts();
      const fresh = f.at !== null && f.at >= asked;
      return { fresh, owed: fresh ? f.race_nonce !== null || f.entry_sha !== null : null };
    },
    /**
     * The other horse's safe ending (mp-seat.js otherHorseEnd): the lease is closed once this lease's OWN writes have
     * landed (a held write of the other horse's card does not keep it open), so no race is entered on it after.
     */
    async closeIfOwnLanded(ms = LEAVE_DRAIN_MS) {
      if (queue) { try { await queue.drain(ms); } catch { /* judged below */ } }
      ackLanded();
      if (ended || retired) return { ok: false, status: 0, code: 'ended' };
      const q = queue ? queue.state() : { pending: 0, held: 0 };
      const other = queue && typeof queue.heldOther === 'function' ? queue.heldOther() : 0;
      if (q.pending + q.held - other > 0) return { ok: false, status: 0, code: 'saves owed' };
      const r = await lease.close();
      stats.closed = r;
      return r;
    },
    /** The room's n of one of this lease's seqs, or null (the refused write of THE OTHER HORSE). */
    nOf(seq) { for (const [n, s] of seqOf) if (s === seq) return n; return null; },
    /** The foal's writes are the new lease's now (room-save-queue.js forgetOther). */
    forgetOther() { return queue && typeof queue.forgetOther === 'function' ? queue.forgetOther() : Promise.resolve(0); },
    /** The seat has moved on from this lease (the lobby ended it in the swap): no more beats, its end is not the seat's.
     *  Its queue stays, so a late write of its card still goes to the stash under this lease. */
    retire() { if (retired) return; retired = true; lease.stop(); },
    /** A lease the lobby opened for a change this seat could not finish: closed at once, so the horse is free. */
    abandon() { retired = true; return lease.close(); },
    get retired() { return retired; },
    stats: () => ({ ...stats, queue: queue ? queue.state() : null, ended, retired }),
  };
}

// THE PAGE'S METAS (the lobby's /room-stream route sets them, as /room-seat does for mp-seat.html):
// doc-build "room-stream", doc-room-server-url, doc-room-signal-host, and doc-room-handoff (the sessionStorage key of
// the hand-off). Without the build meta the page is the lab page (the lease stub), exactly as before. The expect is
// the browser seat's (room-seat-handoff.js validRoomSeatHandoff): the public room server and its one signal host. No
// home seat for a streamed seat.
export const ROOM_STREAM_BUILD = 'room-stream';
export function streamSeatMetas(doc = globalThis.document) {
  const read = (name) => {
    const m = doc && typeof doc.querySelector === 'function' ? doc.querySelector(`meta[name="${name}"]`) : null;
    return m && typeof m.content === 'string' ? m.content : null;
  };
  const lobby = read('doc-build') === ROOM_STREAM_BUILD;
  const roomServerUrl = read('doc-room-server-url');
  const host = (read('doc-room-signal-host') || '').toLowerCase();
  const key = read('doc-room-handoff');
  const signalHost = host && isHostName(host) ? host : null;
  return {
    lobby,
    key: key && /^[A-Za-z0-9._-]{1,40}$/.test(key) ? key : null,
    // hostLan: a member or home host's streamed seat page (meta doc-room-host-lan 1; room-seat-handoff.js seatMetas).
    expect: lobby && typeof roomServerUrl === 'string' && roomServerUrl.startsWith('https://') && signalHost ? { roomServerUrl, signalHost, ...(read('doc-room-host') === '1' ? { host: true } : {}), ...(read('doc-room-host-lan') === '1' ? { hostLan: true } : {}) } : null,
  };
}

// THE END NOTE FOR THE LOBBY (room-closing.js markSeatEndNote; the codes the browser seat leaves, mp-seat.js
// endRoomSeat): 'left' for the seat's own Leave; a room restart 'restart' (the restart note) or, for a seat whose
// station was never its own, the waiting code; a room end with words its note; the lease's own end its kind; a seat
// the room or the lobby never seated 'refused'; a link that was up and went 'lost'.
// A link's end, sorted as the browser seat sorts it (mp-seat.js linkEndCause): a failed link is 'lost'; any other
// close from the room's side is 'dropped', or the waiting code for a seat whose station was never its own (the room or
// its server went away under it with no eject, 2026-11-24).
export const LINK_LOST_RE = /^(peer failed|pair |flood|bad channel|sdp refused|worker error|resume timeout)/;
export function streamEndNote({ close = false, leaving = false, taken = false, roomEndReason = null, leaseEndKind = null, refused = null, phase = null, linkEverOpen = false, closeReason = null } = {}) {
  if (close || leaving) return 'left';
  if (roomEndReason === ROOM_RESTART_REASON) return taken ? 'restart' : SEAT_WAITING_END_CODE;
  if (roomEndReason) { const k = roomEndOfSeat(roomEndReason); return k ? k.note : 'dropped'; }
  if (leaseEndKind === 'gone' || leaseEndKind === 'resting' || leaseEndKind === 'lost') return leaseEndKind;
  if (refused || phase === 'refused' || !linkEverOpen) return 'refused';
  if (LINK_LOST_RE.test(String(closeReason || ''))) return 'lost';
  return taken ? 'dropped' : SEAT_WAITING_END_CODE;
}

// CHANGE HORSE ON A STREAMED SEAT (PLAN 9.6): one visit runs several leases in sequence, as room-lease-session.js
// does on the browser seat. The room numbers every write of the visit n = 1, 2, 3 ... and tags it with the card's
// generation in the reader (T.streamWrite gen; T.streamSwap moves it on). A write belongs to the lease whose card
// was in the reader when it was made: every write carries its writer's exact generation (lb-board-worker.js
// cardWriter), so the lease of exactly that generation. The old horse's last writes (made before the swap, sent after
// it) are saved with the OLD lease only. A write of a generation with no lease is refused, never guessed (a change
// the room says was applied late, T.streamSwapped late: true, still needs its lease added first). One chain per
// station visit: the room's n starts at 1 again for a new station.
export function createStreamLeaseChain() {
  const chain = []; // [{ gen, lobby }], gen ascending
  return {
    /** The lobby of a lease, from the generation its card went into the reader. 0 is the visit's first. */
    add(gen, lobby) {
      if (!Number.isSafeInteger(gen) || gen < 0 || !lobby) return false;
      if (chain.length && gen <= chain[chain.length - 1].gen) return false;
      chain.push({ gen, lobby });
      return true;
    },
    /** The lobby a write of generation gen is saved with, or null. */
    of(gen) {
      const g = Number.isSafeInteger(gen) ? gen : 0;
      for (let i = chain.length - 1; i >= 0; i--) if (chain[i].gen === g) return chain[i].lobby; // (a kept foal's is here twice: the newest)
      return null;
    },
    /** A FOAL KEPT IN THE SEAT: the card the game wrote stays in the reader, so its generation stays too, and that
     *  generation is the new lease's from here. Only the newest one, and only from the lease it is with now. */
    hand(gen, from, to) {
      const c = chain[chain.length - 1];
      if (!c || !to || c.gen !== gen || c.lobby !== from) return false;
      chain.push({ gen, lobby: to });
      return true;
    },
    /** The room's write n of generation gen, to its lease's lobby: 'saved' (taken, or a duplicate the lobby acks), or
     *  'no_lease' (never acked: no lease of that generation). */
    write(n, gen, bytes) {
      const l = this.of(gen);
      if (!l) return 'no_lease';
      l.write(n, bytes);
      return 'saved';
    },
    /** The lease playing now (the newest), and every lease of the visit (a leave drains each). */
    get now() { return chain.length ? chain[chain.length - 1].lobby : null; },
    all: () => chain.map((c) => c.lobby),
  };
}
