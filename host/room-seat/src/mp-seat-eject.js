// mp-seat-eject.js: the seat's leave on the Japanese games (the editions.js
// family 'jp': DOC '99, and DOC 2000 when its rooms open), asked by the
// member (Leave), the room (T.eject, the lease is closing) or the page's own
// ends. Pure: the seat page (mp-seat.js) gives it the board's card look (its
// raw leave), the wait for an owed race and the message line.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// docs/seat-1d-plan.md section 11 (approved 2026-11-09) and its checklist
// "Eject code changes for the J99 latch PR", grounded in lab run 4 (DOC '99
// in this core): a CARD press (JOYPAD_L) reloads the card instead of ejecting
// it, and the game writes the card on its own at registration and about 33 to
// 39 s into PHASE 8 (the results) of every race the horse entered. So:
//   (b) the seat NEVER presses CARD on a Japanese game (item 1). The saved
//       card is the game's own last write, which went to the save queue as it
//       was made (1d commit 5). The board worker has no eject press any more.
//   (b) "card out" is judged per race entry (item 2, createRaceWatch below):
//       the baseline is retaken at each race entry, and that entry is out once
//       a write made after it has landed. insertBase is gone.
//   (c) a leave with a race owed does not eject (item 3): the seat enters L2
//       closing, which holds the slot for this member, and the board runs on
//       until the post-race write lands or closing_until (the page's
//       finishRace); then the card look and the close.
//   (c2) a leave with no race owed saves the current card at once: the card
//       look, the drain, and only then the lease close (a close with nothing
//       owed ends the lease, and a later write is not kept).
// Rev C and Rev D leave as before: their card is written at each race, and
// they never ran the press.

import { EDITION_REGISTRY } from './editions.js';

// THE GAMES WHOSE SEAT TAKES THE JAPANESE LEAVE (createSeatLeave's isJp, mp-seat.js jpCardIn): the game files of the
// editions.js family 'jp' (DOC '99's derbyoc.zip and DOC 2000's derbyo2k.zip). Every other game leaves as Rev C does:
// Rev C and Rev D write the card at each race. An unknown game is not 'jp'. doc-ops #1469: the rule before this,
// "every game but drbyocwc.zip", sent a Rev D seat (derbyocw.zip) down the DOC '99 path. DOC 2000 reuses all of this
// file through its editions.js row: nothing here names DOC '99's game.
const JP_GAMES = new Set(EDITION_REGISTRY.filter((e) => e.family === 'jp').map((e) => `${e.release}.zip`));
export const isJpGame = (game) => JP_GAMES.has(String(game || '').toLowerCase());

// The messages the player sees, each true when shown. saving: the room asked for the save (the lease is closing)
// and no race is owed, so the card the game last wrote is saved now (11c2). finishing: a race is owed, so the horse
// finishes it first (11c). saved: that race's own card write has landed. finishing drops section 11's "Keep this tab
// open until it says saved.": member words carry no window or tab advice (John R Reeves III, MHA, 2026-11-29); the
// unload prompt already asks while a race is owed. Approved word for word by John R Reeves III, MHA, 2026-11-30
// ("words okay", doc-web #54), with mp-seat.js RACE_NOT_SAVED_TEXT: any change goes back to him.
export const EJECT_TEXT = Object.freeze({
  saving: 'This seat is closing: your card is being saved.',
  finishing: 'Your horse is finishing its race. Its card is saved after the results.',
  saved: "Your horse's race is saved.",
});

// THE PER-RACE-ENTRY BASELINE (section 11 (b), checklist item 2). It replaces the board's insertBase, which was taken
// once at 'seated': "today step 0 calls the card out after race 1's write even with race 2 owed, so a leave mid race 2
// saves the post-race-1 card, the board stops, and race 2's result is lost."
// How the seat learns of its own race entry: the lease's own facts, from each 2xx heartbeat (seat-lease.js facts()).
// The lobby's heartbeat names race_nonce, "its own lease's current race attempt (null when no race is owed)", and that
// race's entry_sha (doc-arcade /api/room/lease). The room server sets them with its race_enter, which the room's entry
// latch drives (the J99 latch, mp-entry-watch.js), and the lobby clears them when the post-race save lands. That is an
// existing signal, the lobby's own record of what this lease owes (the same one a close is judged by, and the one the
// post-race save must name), so the seat takes no second view of the game for it. It arrives within one heartbeat
// (heartbeat_s, 30 s) of the entry, while the post-race write comes the whole race plus 33 to 39 s of PHASE 8 later.
// A race attempt the seat has not seen before (a new race_nonce, or an entry_sha alone) is a race entry: its baseline
// is the seq of the last write queued then (null: none yet). The entry is out once a write queued after it lands
// (landed seq above the baseline), the post-race write. A lagging post-race write of race N that lands only with race
// N+1's (the lobby answers race_running, then race_count, and the next post-race write settles both) is covered: race
// N+1's baseline sits above it. And if a beat names no race at all, the lobby has settled (or voided) every race of
// this lease, so the entry is out too: a baseline taken late (beats in trouble for a whole race) cannot hold a seat.
// An entry keeps both of its names (the nonce and the entry_sha, each as soon as a beat names it), and a beat that
// names either is the same entry: a race named first by its entry_sha then with its nonce, or first by its nonce then
// by its entry_sha alone, is one entry (review of doc-web #54). But the entry_sha is the stored card's sha256, which a
// sat-out or a void leaves as it was, so it joins a beat to the entry only when one side has no nonce: two different
// nonces are two races even with one entry_sha, and a nameless beat forgets the entry's names (second review of
// doc-web #54: (N1,S), (none), (N2,S) and (N1,S), landed, (N2,S) are two entries each). reset(): a new lease (a horse change, mp-seat.js
// adoptLease) starts with no entry.
export function createRaceWatch() {
  let entry = null; // { nonce, sha, seq, at, out, how }
  const entries = { seen: 0 };
  return {
    // f: the lease's facts { race_nonce, entry_sha, at } (a 2xx beat); queuedSeq: the last write queued now, or null.
    facts(f, { queuedSeq = null, now = 0 } = {}) {
      if (!f || f.at === null || f.at === undefined) return;
      const nonce = f.race_nonce || null;
      const sha = f.entry_sha || null;
      if (nonce === null && sha === null) {
        if (entry) {
          if (!entry.out) { entry.out = true; entry.how = 'settled'; }
          entry.nonce = null; entry.sha = null; // the lobby cleared the race: the next one is new, whatever its names
        }
        return;
      }
      // The entry_sha alone matches only when one side has no nonce: the lobby's entry_sha is the sha256 of the stored
      // card, which a sat-out or a void does not change, so two races of one lease can carry the same entry_sha.
      const same = entry && ((nonce !== null && entry.nonce === nonce)
        || (sha !== null && entry.sha === sha && (nonce === null || entry.nonce === null)));
      if (same) {
        if (nonce !== null) entry.nonce = nonce;
        if (sha !== null) entry.sha = sha;
        return;
      }
      entry = { nonce, sha, seq: Number.isSafeInteger(queuedSeq) ? queuedSeq : null, at: now, out: false, how: null };
      entries.seen++;
    },
    reset() { entry = null; entries.seen = 0; },
    // landedSeq: the save queue's highest landed seq (stats().landedSeq), or null.
    landed(landedSeq) {
      if (!entry || entry.out || !Number.isSafeInteger(landedSeq)) return;
      if (entry.seq === null || landedSeq > entry.seq) { entry.out = true; entry.how = 'landed'; }
    },
    // A race entered and its post-race write not landed yet.
    owed: () => !!entry && !entry.out,
    // A write was queued after this entry (its post-race card exists in this browser, landed or not).
    wroteSince: (queuedSeq) => !!entry && Number.isSafeInteger(queuedSeq) && (entry.seq === null || queuedSeq > entry.seq),
    view: () => (entry ? { seq: entry.seq, at: entry.at, out: entry.out, how: entry.how, seen: entries.seen } : null),
  };
}

// The leave itself. jp: a Japanese game with its card in a running board. finishRace(): the page's wait for an owed
// race (section 11 (c)): resolves { owed, finished, why } and never rejects; with no race owed it answers at once
// ({ owed: false }). leave(): the seat's own leave (its card look, then the close up the link). show(text): the
// message line. notice: the room asked (T.eject): a Rev C seat, or a Japanese one with nothing owed, says the card
// is being saved; a player's own leave shows nothing new.
// wait: finish an owed race first (a Japanese game always; any game on the member's own leave, createSeatLeave ownWait).
export async function finishThenSave({ jp, wait = jp, finishRace = async () => ({ owed: false }), leave, show, notice = true }) {
  if (!wait) {
    if (notice) show(EJECT_TEXT.saving);
    return { jp: !!jp, owed: false, finished: false, left: await leave() };
  }
  let r = null;
  try { r = await finishRace(); } catch { r = null; }
  const owed = !!(r && r.owed === true);
  if (!owed && notice) show(EJECT_TEXT.saving);
  return { jp: !!jp, owed, finished: owed && r.finished === true, why: owed ? r.why ?? null : null, left: await leave() };
}

// EVERY leave of the seat page (#169): the Leave button, autoLeave, the room's eject ask, the page's own ends and
// window.seat.leave all call leave(reason). On a Japanese game with the card in, an owed race is finished first
// (phase 'ejecting', the button off), then the raw leave (its card look, then the close). One run at a time: a second
// call while one runs gets the same promise, so a Leave during the wait never closes before the race is saved.
// isJp(): a Japanese game with its card in. rawLeave(reason): mp-seat.js leave.
// ownWait(): the member's OWN leave (not the room's eject ask) of a seat with its card in a running board, on ANY game:
// an owed race is finished first there too (retest of build 2, 2026-12-21: a Rev C Rebalanced home host seat left at
// the results, before the post-race write, and the race was lost). The room's eject ask on Rev C and Rev D leaves as
// before (the room times that ask after the post-race write).
export function createSeatLeave({ isJp, ownWait = () => false, finishRace, rawLeave, show, setPhase = () => {}, setBusy = () => {} }) {
  let running = null;
  function leave(reason = 'finish', { asked = false } = {}) {
    if (running) return running;
    const jp = !!isJp();
    const wait = jp || (!asked && !!ownWait());
    if (wait) { setPhase('ejecting'); setBusy(true); }
    running = finishThenSave({ jp, wait, finishRace, leave: () => rawLeave(reason), show, notice: asked });
    return running;
  }
  return { leave, get running() { return running !== null; } };
}
