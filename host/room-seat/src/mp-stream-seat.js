// mp-stream-seat.js: THE STREAMED SEAT, the member's page (2026-11-26, LAB ONLY in Phase A; mp-stream-seat.html).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The room runs this station's board (mp-room-stream.js) and sends its picture as video on this seat's own peer
// link. This page:
//   - checks the card out (the lab lease stub: tools/room-server/lab/lease-stub.mjs /seat/checkout) and sends it to
//     the room once (T.streamCard), after the welcome;
//   - shows the picture (receive-only video, mp-rtc.js media);
//   - sends the buttons on the frm channel (mp-stream-input.js: the whole held mask and a press counter per button);
//   - is the card's only writer: every write the room forwards (T.streamWrite) is saved in order (/seat/save), then
//     acknowledged (T.streamAck). A write sent again after a resume that is saved already is acknowledged at once.
//   - comes back on a dropped link with its resume key (the room holds the station for resumeMs).
// Phase A keeps its unsaved writes in memory only (Phase B: room-stash.js and room-save-queue.js, as the local seat).
// window.stream: the state and the lab's controls (press, hold, dropLink, leave, holdSaves, probe).
// THE CABINET FACADE (2026-12-06, John R Reeves III, MHA: a streamed seat must look and feel exactly like a server
// cabinet's seat): with ?facade=1 inside a same-origin frame, this page runs out of sight under the lobby's cabinet
// seat page (doc-arcade SeatPlayer). It shows none of its own screen; the cabinet page reads the seat's picture and
// sound (window.stream.facade.tracks()), sends the cabinet's actions (facade.key), and hears this page through
// postMessage ({ src: FACADE_SRC, kind: 'say' | 'phase' | 'media' | 'prompt' | 'end', ... }). Its dialogs (change
// horse, the card prompts) are the only parts it shows, when the cabinet page lifts the frame for them.
// Nothing ROM-derived; card bytes pass through and are never logged.

import { T, MP_BUILD, encodeMessage, decodeHeader, bodyOf, utf8, fromUtf8, peekTicket } from './mp-wire.js';
import { pageAllowlist } from './mp-lan.js';
import { openSignal, createPeerLink } from './mp-rtc.js';
import { createPressSender, encodePress, decodeStreamWrite, MARK_BITS, MARK_SIZE, MARK_Y, STREAM_W, STREAM_H } from './mp-stream-input.js';
import { PLAYER_BLOCKED, RETRO_DEVICE_JOYPAD, RETRO_DEVICE_ID_JOYPAD_MASK } from './input-map.js';
import { createRoomSeatInput, SEAT_ACTION_IDS } from './room-seat-input.js';
import { createControlsPanel, newHorseKeyGuide } from './room-seat-controls.js';
import { createMainView, mainWhepUrl, mainViewSupported } from './room-main-view.js';
import { createRoomSeatPad, padLangFor } from './room-seat-pad.js';
import { jaRoom, startJa } from './room-lang.js';
import { createSeatAudio, mainButtonView, soundPromptView, loadSound, saveSound, SEAT_SOUND_KEY } from './room-seat-audio.js';
import { seatLayout, layoutVars, padPreset, touchLayoutWanted } from './room-seat-layout.js';
import { createWakeLock, createHaptics, guardPlayArea, readInsets, coarsePointer } from './room-seat-phone.js';
import { roomEndOfSeat, SEAT_END_REASONS, SEAT_SLOW_REASON, roomCapOf, ROOM_RESTART_REASON, ROOM_RESTART_TEXT, markSeatEndNote, markRoomRestartNote, POST_MS, SEAT_IDLE_WARN_TEXT, seatNoticeOf } from './room-closing.js';
import { REQUEST_TIMEOUT_MS as SAVE_REQUEST_MS } from './room-save-queue.js';
import { giveBackRefusedSeat, createSeatCalls } from './room-seat-net.js';
import { leaseView } from './room-lease-session.js';
import { keepsFoal, KEEP_FOAL_PICK, runHorseSwap, refusalWords, SWAP_TEXT, SWAP_FALLBACK_TEXT, cardOutChooser, changeAtCardOut, newHorseStartText, newHorseInsertWatch, NEW_HORSE_INSERT_LIMIT, newHorseKeepAtCardOut, runNewHorseKeep } from './room-seat-swap.js';
import { chooserView, currentRowName, createHorseChooser, createFacadeChooser } from './room-seat-chooser.js';
import { createStreamLobby, createStreamLeaseChain, streamSeatMetas, streamEndNote, LINK_LOST_RE, NEW_HORSE_WORDS, LEAVE_DRAIN_MS } from './stream-seat-lobby.js';
import { roomSeatIntake, isReload, handoffIceServers, mainViewIceServers, ROOM_SEAT_HANDOFF_KEY, wayBackWords, serverNow } from './room-seat-handoff.js';
import { createRelayRefresh } from './room-relay-refresh.js';
import { createPublicPolicy } from './mp-public.js';
import { openStash } from './room-stash.js';
import { createSeatLog, newReportId, seatState, deviceFacts, buildSeatReport, capturePicture, createReportSender, createReportSheet, reportCopy } from './room-seat-report.js';

const q = new URLSearchParams(location.search);
const FACADE_SRC = 'doc-stream-facade';
const facadeOn = (() => {
  if (q.get('facade') !== '1') return false;
  try { return window.parent !== window && window.parent.location.origin === location.origin; } catch { return false; }
})();
function facadeTell(kind, extra = {}) {
  if (!facadeOn) return;
  try { window.parent.postMessage({ src: FACADE_SRC, kind, ...extra }, location.origin); } catch { /* parent gone */ }
}
if (facadeOn) {
  document.documentElement.classList.add('facade');
  const css = document.createElement('style');
  css.textContent = [
    // The dialogs in the lobby's own look (doc-ops #1481, John R Reeves III, MHA: the seat must look like a cabinet's):
    // its colours (globals.css --surface #161d23, --surface2 #1c242c, --ink #eef1f2, --accent #ec6a2f, --accent-ink
    // #12181c), the rounded card and full-width buttons of the cabinet seat's own Leave pop-up. Under the cabinet page only.
    'html.facade .seat-dlg { background: rgba(0,0,0,.72) !important; font-family: system-ui, sans-serif; }',
    'html.facade .seat-dlg > div { background: #161d23 !important; color: #eef1f2 !important; border: 1px solid rgba(234,232,226,.18) !important;',
    '  border-radius: 14px !important; padding: 20px 20px 16px !important; box-shadow: 0 12px 44px rgba(0,0,0,.55); }',
    'html.facade .seat-dlg h2 { font-size: 20px !important; color: #eef1f2; text-align: center; }',
    'html.facade .seat-dlg button { border-radius: 10px !important; padding: 10px 12px; font-weight: 600; color: #eef1f2 !important;',
    '  background: rgba(234,232,226,.1) !important; border: 1px solid rgba(234,232,226,.28) !important; }',
    'html.facade .seat-dlg button.go, html.facade #horse-keep, html.facade #report-send { color: #12181c !important; background: #ec6a2f !important; border-color: #ec6a2f !important; }',
    'html.facade .seat-dlg button:disabled { color: #9fb0b8 !important; background: #1c242c !important; border-color: #2a333c !important; }',
    'html.facade #horse-ask .hc-row { background: #1c242c !important; border-color: #2a333c !important; color: #eef1f2 !important; }',
    'html.facade #horse-ask .hc-row.cur { border-color: #d8a630 !important; }',
    'html.facade #horse-ask .hc-note, html.facade #horse-foot { color: #9fb0b8 !important; }',
    'html.facade .seat-dlg input { background: #0e1418; color: #eef1f2; border: 1px solid #2a333c; border-radius: 8px; padding: 8px 10px; }',
  ].join(' ');
  document.head.appendChild(css);
}
const frag = new URLSearchParams(location.hash.slice(1));
// THE LOBBY'S PAGE (Phase B, stream-seat-lobby.js): served by the lobby's /room-stream with its metas, the seat comes
// from the lobby's hand-off (as a browser seat's, room-seat-handoff.js) and its card goes through the real lease and
// save queue. Without the metas this is the lab page, exactly as before (the ticket in the fragment, the lease stub).
const metas = streamSeatMetas();
const intake = metas.lobby ? roomSeatIntake({ now: Date.now(), expect: metas.expect, reload: isReload(), key: metas.key || ROOM_SEAT_HANDOFF_KEY }) : null;
const handoff = intake && intake.handoff ? intake.handoff : null;
// Japanese versions: the Japanese above each English line, the English kept for English speakers (room-lang.js).
if (handoff && jaRoom(handoff.release)) startJa(document);
// Under the cabinet page the way back is the cabinet page's: it goes, not this hidden frame.
if (intake && intake.go) { if (facadeOn) facadeTell('end', { text: '', returnPath: intake.go }); else location.replace(intake.go); }
const ticket = handoff ? handoff.room_ticket : frag.get('ticket') || '';
const leaseId = frag.get('lease') || '';
const seatKey = frag.get('key') || '';
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
// The address policy is built for each connection (allowNow), so a reconnect uses the hand-off's relay set as it is
// then: RELAY RENEWAL (room-relay-refresh.js) may have put a fresh one there.
const pageAllow = handoff ? null : pageAllowlist(q, location.hostname);
const allowNow = () => (handoff ? createPublicPolicy({ role: 'seat', signalHosts: [metas.expect.signalHost], iceServers: handoffIceServers(handoff, Date.now()), lan: metas.expect.hostLan === true }) : pageAllow);
const relayRefresh = handoff ? createRelayRefresh({ handoff, leaseId: () => (curView && curView.lease_id) || handoff.lease_id }) : null;
const relayIceFresh = () => { if (relayRefresh && relayRefresh.due()) relayRefresh.renew(); };
const signalBase = q.get('signal') || `ws://${location.host}/mp`;
// The lab lease stub (lease-stub.mjs): loopback or a private LAN address only, as the signalling host.
const STUB_RE = /^http:\/\/(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d{2,5}$/;
const stub = STUB_RE.test(q.get('stub') || '') ? q.get('stub') : '';
const markOn = q.get('mark') === '1';
// The picture's codec, first in this page's offer (the room sends with the offer's first codec it can send).
const CODECS = ['h264', 'vp8', 'vp9', 'av1'];
const codecWant = CODECS.includes(q.get('codec')) ? q.get('codec') : 'h264';
function preferCodec(t, kind) {
  if (kind !== 'video' || !t.setCodecPreferences || typeof RTCRtpReceiver === 'undefined' || !RTCRtpReceiver.getCapabilities) return;
  const caps = RTCRtpReceiver.getCapabilities('video');
  if (!caps) return;
  const want = (c) => c.mimeType.toLowerCase() === `video/${codecWant}`;
  if (caps.codecs.some(want)) t.setCodecPreferences([...caps.codecs.filter(want), ...caps.codecs.filter((c) => !want(c))]);
}
let labPresses = null;
try { labPresses = q.has('presses') ? JSON.parse(q.get('presses')) : null; } catch { labPresses = null; }
const peek = peekTicket(ticket);
const msg = document.getElementById('msg');
const statEl = document.getElementById('stat');
const video = document.getElementById('screen');
// The page's own log (room-seat-report.js createSeatLog, bounded): every line the member is shown, for Report a problem.
const seatLog = createSeatLog();
const say = (t) => { msg.textContent = t; seatLog.add('say', t); facadeTell('say', { text: String(t), phase: state.phase }); };

const BLOCKED = PLAYER_BLOCKED.reduce((m, id) => m | (1 << id), 0);
const RETRY_REASONS = new Set(['busy', 'slot busy', 'no such room', 'slot not open']);
const PICTURE_LOST_MS = 10000;

const state = {
  phase: 'starting', refused: null, welcome: null, taken: false, takenAt: null, roomEnd: null, leaving: false, left: null,
  link: { opens: 0, closes: 0, lastClose: null, resumes: 0, resumeTries: 0, open: false },
  writes: { got: 0, saved: 0, acked: 0, stale: 0, dup: 0, failed: 0, lastN: 0, savedN: 0, queue: 0, order: [] },
  video: null, input: null, mark: { frames: 0, read: 0, bad: 0, last: null }, probes: [], card: null,
};
window.stream = { state };

let card = null; // { b64, lastSeq } from the checkout
let cardSent = false;
let resume = null; // { key, ms }
let port = null;
let peer = null;
let sig = null;
let holdSaves = false;
const queue = []; // writes to save, in order: { n, gen, bytes }
let saving = false;

const sender = createPressSender();
let labMask = 0;
// The cabinet page's held actions (facade.key), as joypad bits (room-seat-input.js SEAT_ACTION_IDS, the same names).
let facadeMask = 0;
const facadeTracks = { video: null, audio: null };
// THE PLAYER'S CONTROLS (2026-12-05, the browser seat's, ported as they are): room-seat-input.js holds the keys, the
// controller and the on-screen buttons with the player's own stored mapping (doc_controls_v1, the cabinet seat's), and
// every rule the browser seat has (Coin, Test and Service never; nothing sticks down on blur or hidden; named holds).
// Here its port 0 mask goes on the frm channel instead of into a board.
let seatInput = null;
try { seatInput = createRoomSeatInput({ win: window, gamepads: !facadeOn }); } catch { seatInput = null; }
const inputMask = () => (seatInput ? seatInput.input.inputState(0, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_MASK) : 0);

// ---- the card ----
async function stubCall(path, body) {
  const r = await fetch(`${stub}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-lab-seat-key': seatKey }, body: JSON.stringify({ lease_id: leaseId, ...body }) });
  let b = {};
  try { b = await r.json(); } catch { /* none */ }
  return { status: r.status, body: b };
}
const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); };

async function saveLoop() {
  if (saving) return;
  saving = true;
  try {
    while (queue.length && !holdSaves) {
      const w = queue[0];
      // The stub's seq continues the lease's own (the checkout's last_seq); the room numbers this stint from 1.
      const seq = card.lastSeq + w.n;
      let r;
      try { r = await stubCall('/seat/save', { seq, gen: w.gen, card_b64: b64(w.bytes) }); } catch { r = null; }
      if (!r || r.status >= 500) { state.writes.failed++; await new Promise((res) => setTimeout(res, 1000)); continue; }
      if (r.status === 200 && r.body.ok) state.writes.saved++;
      else if (r.body && r.body.error === 'stale_seq') state.writes.stale++;
      else { state.writes.failed++; say(`A card save was refused (${String(r.body && r.body.error).slice(0, 40)}).`); }
      queue.shift();
      state.writes.savedN = Math.max(state.writes.savedN, w.n);
      state.writes.order.push(w.n);
      if (state.writes.order.length > 64) state.writes.order.shift();
      ack(w.n);
    }
  } finally { saving = false; state.writes.queue = queue.length; }
}
function ack(n) {
  const body = new Uint8Array(4);
  new DataView(body.buffer).setUint32(0, n >>> 0, true);
  if (sendCtl(T.streamAck, body)) state.writes.acked++;
}
let lobby = null; // the lobby's card path (createStreamLobby) of the lease playing now, on the lobby's page only
// CHANGE HORSE (PLAN 9.6): every lease of this station visit, by the card generation its card went into the reader
// under (stream-seat-lobby.js createStreamLeaseChain). Each write is saved with the lease of its own gen.
const chain = createStreamLeaseChain();
let topGen = 0; // the highest card generation this page has seen or asked for
let liveCard = null; // the card (base64) as the game last wrote it for the lease held now, or its checkout's (autoReinsert)
let reinsertRun = null; // the DOC 2000 re-insert under way (autoReinsert), or null
// The newest writes with the lease each went to: a foal's, refused as another horse's, go again as the new horse's (keepFoal).
const recentWrites = [];
const RECENT_WRITES = 32;
let swapOutAt = null; // the eject a change answered: its card goes back timed from it (reinsertAfterChoice)
let lastReaderPutAt = -Infinity; // when the page last asked the room to empty or refill the reader (readerPut)
function onWrite(w) {
  lastCardWriteAt = Date.now();
  if (lobby) {
    state.writes.got++;
    state.writes.lastN = Math.max(state.writes.lastN, w.n);
    const g = Number.isSafeInteger(w.gen) ? w.gen : 0;
    topGen = Math.max(topGen, g);
    const own = chain.of(g);
    // A write of a generation no lease of this visit owns is never saved under a guess (and never acked).
    if (!own) { state.writes.noLease = (state.writes.noLease || 0) + 1; notePage(`card write ${w.n} of gen ${g}: no lease`); return; }
    // A new horse's first card write: the buttons are off until its save lands (newHorseCreated).
    if (own === lobby && state.newHorse && !state.newHorse.created) newHorseWrote();
    // A write of the card a change is waiting on: the room's board has it in the reader (its answer may be lost).
    if (swapWait && g === swapWait.gen) { const sw = swapWait; swapWait = null; clearTimeout(sw.timer); sw.resolve({ ok: true, gen: g, seen: 'write' }); }
    // The card as the game last wrote it: what the DOC 2000 re-insert puts back in the reader (autoReinsert).
    if (own === lobby && !state.otherHorse) liveCard = b64(w.bytes);
    if (!recentWrites.some((x) => x.n === w.n)) { recentWrites.push({ n: w.n, bytes: w.bytes, own }); if (recentWrites.length > RECENT_WRITES) recentWrites.shift(); }
    if (!own.write(w.n, w.bytes)) state.writes.dup++;
    // A card the game writes is in the game (mp-seat.js roomCardWrite); a late write of the gen that came out is not.
    if (own === lobby && !rd.in && !rd.empty && !(state.cardOut && state.cardOut.lobby === lobby && state.cardOut.gen === g)) { rd.in = true; rd.idle = false; if (state.card) state.card.in = true; cardWentIn(); }
    return;
  }
  state.writes.got++;
  state.writes.lastN = Math.max(state.writes.lastN, w.n);
  // Sent again after a resume: saved already (ack it again), or waiting in the queue (it goes once).
  if (w.n <= state.writes.savedN) { state.writes.dup++; ack(w.n); return; }
  if (queue.some((x) => x.n === w.n)) { state.writes.dup++; return; }
  queue.push(w);
  queue.sort((a, b) => a.n - b.n);
  state.writes.queue = queue.length;
  saveLoop();
}

// ---- the link ----
function sendCtl(type, body = new Uint8Array(0)) {
  if (!port || !state.link.open) return false;
  const m = encodeMessage({ type, slot: peek.slot, roomTag: parseInt(peek.tag, 16) >>> 0 }, body);
  port.postMessage({ ch: 'ctl', data: m.buffer }, [m.buffer]);
  return true;
}
function sendPress() {
  if (!port || !state.link.open || !state.taken || state.leaving) return;
  const m = sender.message();
  const out = encodeMessage({ type: T.press, slot: peek.slot, roomTag: parseInt(peek.tag, 16) >>> 0, seq: m.seq }, encodePress(m));
  port.postMessage({ ch: 'frm', data: out.buffer }, [out.buffer]);
  for (const p of state.probes) if (p.seq === null) { p.seq = m.seq; p.sentAt = performance.now(); }
}
function onPort(e) {
  const p = e.data;
  if (p.type === 'open') {
    state.link.open = true;
    state.link.opens++;
    sendCtl(T.hello, utf8(JSON.stringify({ build: MP_BUILD, mode: 'stream', ends: [...SEAT_END_REASONS], ...(resume && state.phase === 'reconnecting' ? { resume: resume.key } : {}) })));
    return;
  }
  if (p.type === 'closed') { onClosed(p.reason || 'closed'); return; }
  if (!(p.data instanceof ArrayBuffer)) return;
  const bytes = new Uint8Array(p.data);
  const h = decodeHeader(bytes);
  if (!h || h.slot !== peek.slot) return;
  const body = bodyOf(bytes);
  if (h.type === T.welcome) {
    let o = null;
    try { o = JSON.parse(fromUtf8(body)); } catch { /* none */ }
    // The room's caps (room-closing.js ROOM_CAPS): kept from the first welcome on (a resume's welcome says the same).
    state.welcome = o ? { slot: o.slot, seats: o.seats, warm: !!o.warm, resumed: !!o.resumed, caps: { slowClose: roomCapOf(o, 'slowClose'), streamHere: roomCapOf(o, 'streamHere') } } : null;
    if (o && typeof o.resume === 'string') resume = { key: o.resume, ms: Number(o.resumeMs) || 0 };
    if (o && o.resumed) { state.phase = 'streaming'; state.link.resumes++; say('Reconnected.'); swapResumed(); readerResumed(); return; }
    state.phase = 'welcomed';
    say('Your station is starting in the room...');
    if (!cardSent) {
      cardSent = true;
      const c = { card: card.b64, ...(labPresses ? { lab: { presses: labPresses } } : {}) };
      sendCtl(T.streamCard, utf8(JSON.stringify(c)));
    }
  } else if (h.type === T.taken) {
    let o = null;
    try { o = JSON.parse(fromUtf8(body)); } catch { /* none */ }
    if (o && typeof o.resume === 'string') resume = { key: o.resume, ms: Number(o.resumeMs) || 0 };
    state.taken = true;
    state.takenAt = Date.now();
    state.phase = 'streaming';
    say(state.newHorse && !state.newHorse.created ? (handoff ? `${newHorseStartText(handoff.release)}${newHorseKeys()}` : NEW_HORSE_WORDS.start) : cardInHand() ? handLine() : 'Your station is yours. Play!');
  } else if (h.type === T.streamWrite) {
    const w = decodeStreamWrite(body);
    if (w) onWrite(w);
  } else if (h.type === T.streamReader) {
    let o = null;
    try { o = JSON.parse(fromUtf8(body)); } catch { o = null; }
    if (o) onReader(o);
  } else if (h.type === T.streamLooked) {
    let o = null;
    try { o = JSON.parse(fromUtf8(body)); } catch { o = null; }
    const w = lookWait; lookWait = null;
    if (w) w(o);
  } else if (h.type === T.streamSwapped) {
    let o = null;
    try { o = JSON.parse(fromUtf8(body)); } catch { o = null; }
    if (o) onSwapped(o);
  } else if (h.type === T.notice) {
    // The room's idle warning (2026-12-06): under the cabinet seat page its "Still there?" card; here, the status line.
    const n = seatNoticeOf(fromUtf8(body));
    if (n && !state.roomEnd) {
      seatLog.add('idle-notice', String(n.races));
      if (facadeOn) facadeTell('notice', { noticeKind: 'idle', races: n.races });
      else if (n.races > 0) say(SEAT_IDLE_WARN_TEXT(n.races));
      else if (msg && msg.textContent.startsWith('Still there?')) say('');
    }
  } else if (h.type === T.eject) {
    // A reason this page has words for (room-closing.js roomEndOfSeat) is said in those words; any other as it came.
    const reason = fromUtf8(body).slice(0, 200);
    const known = roomEndOfSeat(reason);
    // The room restarting (room-closing.js ROOM_RESTART_REASON): the browser seat's words, the waiting words while the
    // station was never this seat's (mp-seat.js roomRestarting).
    const restart = reason === ROOM_RESTART_REASON;
    state.roomEnd = known ? known.text : restart ? (state.taken ? ROOM_RESTART_TEXT : `The room restarted while you were waiting. ${wayBack.going}`) : reason;
    state.roomEndReason = reason;
    say(state.roomEnd);
  } else if (h.type === T.refuse) {
    state.refused = fromUtf8(body).slice(0, 120);
    say(`The room refused this seat (${state.refused}).`);
  }
}
function onClosed(reason) {
  state.link.open = false;
  state.link.closes++;
  state.link.lastClose = String(reason).slice(0, 60);
  if (state.leaving) { state.phase = 'left'; state.left = { at: Date.now(), reason: state.link.lastClose }; if (handoff) backToLobby(state.leaveWords || 'You have left the seat. Saving your card...', { close: true }); else say('You have left the seat. Your card is saved.'); return; }
  if (state.roomEnd || !resume || !resume.ms || !(state.phase === 'streaming' || state.phase === 'welcomed')) {
    state.phase = 'dropped';
    // A room-side close while the station was never this seat's: the room (or its server) went away under a waiting seat.
    const waitingGone = !state.roomEnd && !state.taken && !state.refused && !LINK_LOST_RE.test(state.link.lastClose);
    say(state.roomEnd || (waitingGone ? `The room restarted while you were waiting. ${wayBack.going}` : `The link to the room ended (${state.link.lastClose}).`));
    if (handoff) backToLobby(null);
    return;
  }
  state.phase = 'reconnecting';
  reconnect.until = Date.now() + resume.ms - 1500;
  reconnect.relayAsked = false;
  say('Connection lost. Reconnecting to your seat...');
  setTimeout(connect, 500);
}
const reconnect = { until: 0, relayAsked: false };
function connect() {
  if (state.leaving || state.phase === 'left' || state.phase === 'dropped' || state.phase === 'refused' || goneBack) return;
  const resuming = state.phase === 'reconnecting';
  if (resuming && Date.now() > reconnect.until) { state.phase = 'dropped'; state.endCause = 'resume timeout'; say('The room could not be reached again in time.'); if (handoff) backToLobby(null); return; }
  // A relay set that has run out (or is about to) is renewed first, once a reconnect (room-relay-refresh.js).
  // A renewal that got no set (no answer, a 5xx) is asked again after its short backoff while the reconnect has time,
  // rather than linking with a set that has run out (Codex review 2026-12-16 host-seats, finding 2).
  if (resuming && relayRefresh && !reconnect.relayAsked && relayRefresh.due()) {
    reconnect.relayAsked = true;
    relayRefresh.renew().then((ok) => {
      if (!ok && relayRefresh.due() && relayRefresh.state().stopped === null && Date.now() + 2000 < reconnect.until) { reconnect.relayAsked = false; setTimeout(connect, 2000); return; }
      connect();
    });
    return;
  }
  if (resuming) state.link.resumeTries++;
  const allow = allowNow();
  const ch = new MessageChannel();
  port = ch.port2;
  port.onmessage = onPort;
  try { if (sig) sig.close(); } catch { /* gone */ }
  const mySig = openSignal(handoff ? handoff.signal_url : `${signalBase}?role=seat&room=${peek.tag}&slot=${peek.slot}`, allow);
  const myPeer = createPeerLink({ role: 'seat', allow, signal: (o) => mySig.send(o), port: ch.port1, slot: peek.slot,
    media: { recv: ['video', 'audio'], onRecv: preferCodec, onTrack: (track) => {
      if (facadeOn) { facadeTracks[track.kind === 'audio' ? 'audio' : 'video'] = track; facadeTell('media', { track: track.kind }); return; }
      if (track.kind === 'audio') { seatSound.set(track); return; } video.srcObject = new MediaStream([track]); video.play().catch(() => {}); } } });
  sig = mySig;
  peer = myPeer;
  let tries = 0;
  mySig.onmessage = (m) => {
    if (sig !== mySig) return;
    if (m.t === 'refuse') {
      if ((RETRY_REASONS.has(m.reason) || resuming) && tries++ < 20) { myPeer.discard(); setTimeout(connect, 1500); return; }
      state.refused = m.reason; state.phase = 'refused'; say(`The room refused this seat (${m.reason}).`);
      if (handoff) backToLobby(null); // the lobby's refused note, and the place given back (the browser seat's way)
      return;
    }
    myPeer.onSignal(m).catch(() => {});
  };
  mySig.onclose = () => { if (sig === mySig && !myPeer.stats.verified && !myPeer.closedLink && state.phase !== 'refused') { myPeer.discard(); setTimeout(connect, 1500); } };
  const cred = resuming ? `${String(ticket).split('.')[0]}.r.${resume.key}` : ticket;
  myPeer.offer(cred).catch((err) => { state.refused = `offer: ${err && err.message}`; });
}

// ---- the buttons ----
// A NEW HORSE whose first save has not landed: the buttons do nothing (mp-seat.js seatInput.hold 'new-horse').
let newHorseHold = false;
let leaveRaceRun = false; // a Leave is under way (finishOwedRace, then the leave itself)
// After a new horse's first save (as mp-seat.js): the watch that puts its card in once the game's own screens are done
// (room-seat-swap.js newHorseInsertWatch), the last card write and the player's last key or button (its quiet).
let newHorseInsert = null;
let lastCardWriteAt = 0;
let lastPlayerInputAt = 0;
let selfPress = false; // the page's own Card press (pressCard): not the player's
if (seatInput) seatInput.input.onChange(() => { if (!selfPress) lastPlayerInputAt = Date.now(); });
// As mp-seat.js newHorseWrote and newHorseCreated (review of 5bccc91): the seat's own input is held (everything let go,
// the pad's presses refused), and the hold lifts only once no button rests, so a button still held when the save lands
// never reaches the game. newHorseHold also keeps the lab's presses at nothing.
function newHorseWrote() {
  const n = state.newHorse;
  n.refused = null; // a new first save
  if (!newHorseHold) { newHorseHold = true; if (seatInput) seatInput.hold('new-horse', true); inputChanged(); }
  const qs = lobby ? lobby.stats().queue : null;
  if (!state.roomEnd && !(qs && qs.stopped)) say(NEW_HORSE_WORDS.saving);
}
function heldNow() { if (newHorseHold || leaveRaceRun) return 0; return (inputMask() | labMask | facadeMask) & ~BLOCKED; }
function inputChanged() { sender.set(heldNow()); if (sender.due()) sendPress(); }
// The keys this seat uses, after a new horse's steps (room-seat-controls.js newHorseKeyGuide, as mp-seat.js): only where
// a keyboard is the way in (not on a touch screen, whose pad is on screen).
function newHorseKeys() { return seatInput && !coarsePointer(window) ? ` ${newHorseKeyGuide(seatInput.controls)}` : ''; }
if (seatInput) seatInput.input.onChange(inputChanged);
// The controller is read once a frame (room-seat-input.js), so the held mask is read here as often as it can change.
setInterval(() => { sender.set(heldNow()); if (sender.due()) sendPress(); }, 4);

// ---- the page, as the browser seat's (2026-12-05: "port over just as we do now") ----
// Each piece is mp-seat.js's own wiring of the same module, cut to what a streamed seat has: no board, no game files,
// no horse change. A piece that cannot start never stops the seat: the keys and the controller still play.
const stage = document.getElementById('stage');
const leaveBtn = document.getElementById('leave');
const controlsBtn = document.getElementById('controls');
const fullBtn = document.getElementById('fullscreen');
const leaveAsk = document.getElementById('leave-confirm');
const mainVideo = document.getElementById('main');
const menuBtn = document.getElementById('menu-btn');
const menuClose = document.getElementById('menu-close');
const barMsg = document.getElementById('bar-msg');
const barLeave = document.getElementById('bar-leave');
const hapticBtn = document.getElementById('haptic');
const padBtn = document.getElementById('pad');
const arrangeBtn = document.getElementById('pad-arrange');
const noticeEl = document.getElementById('notice');
const notePage = (t) => { state.notes = [...(state.notes || []), String(t).slice(0, 120)].slice(-10); };
let touchLayout = null;
let seatPad = null;
let seatAudio = null;
let mainSound = null;
let mainView = null;
let wakeLock = null;

// The controls panel (the cabinet seat's store), full screen (the button or F), and a check before a Leave.
const controlsPanel = seatInput && controlsBtn ? (() => { try { return createControlsPanel({ win: window, doc: document, seatInput }); } catch { return null; } })() : null;
if (controlsPanel) { controlsBtn.hidden = false; controlsBtn.addEventListener('click', () => controlsPanel.open()); }
function toggleFullscreen() {
  if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
  const el = touchLayout && document.documentElement.requestFullscreen ? document.documentElement : stage;
  if (el && el.requestFullscreen) el.requestFullscreen().catch(() => {});
}
if (fullBtn && stage && typeof stage.requestFullscreen === 'function') {
  fullBtn.hidden = false;
  fullBtn.addEventListener('click', toggleFullscreen);
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((controlsPanel && controlsPanel.isOpen()) || (leaveAsk && !leaveAsk.hidden) || (reportSheet && reportSheet.isOpen()) || noteOpen() || phoneOpen() || (chooser && chooser.isOpen())) return;
    const tg = e.target;
    if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return;
    e.preventDefault();
    toggleFullscreen();
  });
}
function closeLeaveAsk() { if (!leaveAsk || leaveAsk.hidden) return; leaveAsk.hidden = true; if (seatInput) seatInput.input.suspend(false); }
function askLeave() {
  if (!leaveAsk || !(state.phase === 'streaming' || state.phase === 'welcomed')) { leave(); return; }
  if (!leaveAsk.hidden) return;
  leaveAsk.hidden = false;
  if (seatInput) seatInput.input.suspend(true); // a key pressed at the question never reaches the game
  document.getElementById('leave-no').focus();
}
if (leaveAsk) {
  document.getElementById('leave-yes').addEventListener('click', () => { closeLeaveAsk(); leave(); });
  document.getElementById('leave-no').addEventListener('click', closeLeaveAsk);
  leaveAsk.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeLeaveAsk(); } });
  leaveAsk.addEventListener('click', (e) => { if (e.target === leaveAsk) closeLeaveAsk(); });
}
leaveBtn.addEventListener('click', askLeave);

// THE SEAT'S OWN SOUND (2026-12-05, John R Reeves III, MHA: "you have my go for the sound"): the room sends the
// station board's sound on this seat's link (mp-room-stream.js createStreamStation sound). It plays on its own element
// (#seat-audio), with the browser seat's Sound button, level and saved choice (room-seat-audio.js SEAT_SOUND_KEY). A
// browser holds sound until the page is touched: every key, click and touch asks again, and so does "Tap for sound".
const seatSound = (() => {
  const el = document.getElementById('seat-audio');
  const btn = document.getElementById('sound');
  const lvl = document.getElementById('sound-level');
  let store = null;
  try { store = window.localStorage; } catch { store = null; }
  const choice = loadSound(store);
  // levelFixed: this browser does not let a page set the level (an iPhone). Probed once, not by the saved level.
  const st = { attached: false, playing: false, blocked: false, plays: 0, levelFixed: (() => { if (!el) return true; try { el.volume = 0.5; const fixed = Math.abs(el.volume - 0.5) > 0.01; el.volume = 1; return fixed; } catch { return true; } })() };
  const apply = () => {
    if (!el) return;
    el.muted = choice.muted;
    if (!st.levelFixed) { try { el.volume = choice.level; } catch { /* the device's own */ } }
  };
  const paint = () => {
    state.seatSound = { ...st, muted: choice.muted, level: choice.level };
    if (!btn) return;
    btn.hidden = !st.attached;
    if (lvl) { lvl.hidden = !st.attached; lvl.disabled = choice.muted || st.levelFixed; if (document.activeElement !== lvl) lvl.value = String(Math.round(choice.level * 100)); lvl.title = st.levelFixed ? 'On this device the sound follows the volume buttons' : 'Seat sound volume'; }
    const v = choice.muted ? { text: 'Sound: off', title: 'Sound is off: press to turn it on', pressed: false, attn: false }
      : st.blocked ? { text: 'Turn sound on', title: 'Your browser is holding the sound: press here, or any key', pressed: false, attn: true }
        : { text: 'Sound: on', title: 'Sound is on: press to mute', pressed: true, attn: false };
    btn.textContent = v.text; btn.title = v.title; btn.setAttribute('aria-pressed', String(v.pressed)); btn.classList.toggle('attn', v.attn);
    const ask = document.getElementById('sound-ask');
    if (ask) {
      const mainHeld = !!seatAudio && soundPromptView(seatAudio.state()).shown;
      const shown = mainHeld || (st.blocked && !choice.muted);
      if (ask.hidden !== !shown) ask.hidden = !shown;
    }
  };
  const play = () => {
    if (!el || !st.attached || choice.muted || st.playing) return;
    st.plays++;
    const p = el.play();
    if (p && typeof p.then === 'function') p.then(() => { st.playing = true; st.blocked = false; paint(); }).catch(() => { st.blocked = true; paint(); });
  };
  if (el) {
    el.addEventListener('pause', () => { st.playing = false; });
    el.addEventListener('playing', () => { st.playing = true; st.blocked = false; paint(); });
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, play, { capture: true, passive: true });
  }
  if (btn) btn.addEventListener('click', () => {
    if (st.blocked && !choice.muted) { play(); btn.blur(); return; }
    choice.muted = !choice.muted; saveSound(store, choice); apply();
    if (!choice.muted) play();
    paint(); btn.blur();
  });
  if (lvl) {
    lvl.addEventListener('input', () => { choice.level = Math.min(1, Math.max(0, Number(lvl.value) / 100)); saveSound(store, choice); apply(); paint(); });
    lvl.addEventListener('change', () => lvl.blur());
  }
  return {
    set(track) { if (!el) return; el.srcObject = new MediaStream([track]); st.attached = true; st.playing = false; apply(); play(); paint(); },
    play,
    state: () => ({ ...st, muted: choice.muted, level: choice.level }),
  };
})();
window.stream.seatSound = () => seatSound.state();
window.stream.relay = () => (relayRefresh ? relayRefresh.state() : null);

// THE MAIN SCREEN AND ITS SOUND (room-main-view.js, room-seat-audio.js), the lobby's page only: the room's main screen
// on top, the player's own station below, as the browser seat and the cabinet seat lay them out. A streamed seat has
// no board of its own, so the page's sound is the main screen's only (the seat's own sound needs the room: not yet).
function startSound() {
  try {
    const ask = document.getElementById('sound-ask');
    const mainEl = document.getElementById('main-audio');
    const mbtn = document.getElementById('main-sound');
    const mlvl = document.getElementById('main-level');
    const paint = (a) => {
      state.audio = { context: a.context, muted: a.muted, fault: a.fault };
      // The prompt: while the browser holds the main sound or the seat's own (seatSound), and neither is muted.
      if (ask) { const p = soundPromptView(a); const seatHeld = state.seatSound && state.seatSound.blocked && !state.seatSound.muted; const shown = p.shown || !!seatHeld; if (ask.hidden !== !shown) ask.hidden = !shown; }
      const mv = mainButtonView(a);
      if (mbtn) { mbtn.hidden = !mv.shown; mbtn.textContent = mv.text; mbtn.title = mv.title; mbtn.disabled = mv.disabled; mbtn.setAttribute('aria-pressed', String(mv.pressed)); mbtn.classList.toggle('attn', mv.attn); }
      if (mlvl) {
        mlvl.hidden = !mv.shown; mlvl.disabled = mv.disabled || mv.levelFixed;
        mlvl.title = mv.levelFixed ? 'On this device the main screen sound follows the volume buttons' : 'Main screen sound volume';
        if (document.activeElement !== mlvl && a.main) mlvl.value = String(Math.round(a.main.level * 100));
      }
    };
    seatAudio = createSeatAudio({ win: window, onNote: notePage, onState: paint, mainEl: mainEl && typeof mainEl.play === 'function' ? mainEl : null });
    window.stream.audio = () => (seatAudio ? seatAudio.state() : null);
    if (ask) ask.addEventListener('click', () => { if (seatAudio) seatAudio.unlock(); seatSound.play(); ask.blur(); });
    if (mbtn) mbtn.addEventListener('click', () => { if (seatAudio) seatAudio.pressMain(); mbtn.blur(); });
    if (mlvl) {
      mlvl.addEventListener('input', () => { if (seatAudio) seatAudio.setMainLevel(Number(mlvl.value) / 100); });
      mlvl.addEventListener('change', () => mlvl.blur());
    }
    if (mainSound) seatAudio.setMain(mainSound);
    paint(seatAudio.state());
    seatAudio.start();
  } catch (err) { seatAudio = null; notePage(`sound not started (${String(err && err.message ? err.message : err).slice(0, 60)})`); }
}
// LOW DATA (the cabinet seat's, SeatPlayer.tsx toggleLowBw: the same stored choice, localStorage 'doc_lowbw'): the
// cabinet seat swaps its race screen to the low resolution feed and keeps the seat's own picture and sound full. A
// room has no low resolution main screen, so here low data leaves the main screen out; the station stays full.
const LOW_DATA_KEY = 'doc_lowbw';
const lowDataBtn = document.getElementById('lowdata');
// Held here, seeded from storage: a browser that cannot store it still toggles for this visit.
let lowDataOn = (() => { try { return window.localStorage.getItem(LOW_DATA_KEY) === '1'; } catch { return false; } })();
const lowData = () => lowDataOn;
function paintLowData() {
  if (!lowDataBtn) return;
  const on = lowData();
  lowDataBtn.textContent = on ? 'Low data: on' : 'Low data: off';
  lowDataBtn.setAttribute('aria-pressed', String(on));
}
function stopMain() {
  if (!mainView) return;
  try { mainView.stop(); } catch { /* gone */ }
  mainView = null;
  mainSound = null;
  if (seatAudio) seatAudio.setMain(null);
  mainVideo.hidden = true;
  document.body.classList.remove('main-on');
  layoutKey = '';
  applyTouchLayout();
  fitMain();
}
if (lowDataBtn && handoff) {
  lowDataBtn.hidden = false;
  paintLowData();
  lowDataBtn.addEventListener('click', () => {
    const next = !lowData();
    lowDataOn = next;
    try { window.localStorage.setItem(LOW_DATA_KEY, next ? '1' : '0'); } catch { /* not stored: this visit only */ }
    if (next) stopMain(); else startMain();
    paintLowData();
    if (seatPad) seatPad.relayout();
    lowDataBtn.blur();
  });
}
// THE CABINET SEAT'S SCREEN TOOLS (SeatPlayer.tsx; John R Reeves III, MHA, 2026-12-05: Adjust layout "may be good for
// tablets, larger iPads or wonky resolution tablets", and the board on a second screen: "external screens are a thing
// now. I add a travel screen to my phone").
//
// REFRESH SCREENS ("Try this first: nobody loses a seat"): the main screen's view starts again, and the station's link
// is closed so the seat comes back through its resume (the drop proof of 2026-12-05: back in 2 s, no write lost). A seat
// with no resume (not yet streaming) refreshes the main screen only.
const refreshBtn = document.getElementById('refresh');
// The relay's credentials are the hand-off's, made once: past ice_expires_at a seat that needs the relay could not come
// back, so then only the main screen is refreshed (never a refresh that loses the seat).
let lastRefresh = 0;
const iceGood = () => !(handoff && typeof handoff.ice_expires_at === 'string' && Date.parse(handoff.ice_expires_at) - 60000 < Date.now());
function refreshScreens() {
  const now = Date.now();
  if (now - lastRefresh < 2000) return;
  lastRefresh = now;
  seatLog.add('refresh', `phase ${state.phase}`);
  if (mainView) { stopMain(); startMain(); }
  if (peer && resume && resume.ms && state.phase === 'streaming' && !state.leaving && !state.roomEnd && iceGood()) {
    say('Refreshing your screens...');
    try { peer.close('refresh'); } catch { /* closed */ }
  }
}
if (refreshBtn && handoff) { refreshBtn.hidden = false; refreshBtn.addEventListener('click', () => { refreshScreens(); refreshBtn.blur(); }); }

// ADJUST LAYOUT: each picture moved (in steps of ADJ_STEP px) and sized (ADJ_SCALE a step, ADJ_MIN to ADJ_MAX), saved on
// this device (localStorage ADJ_KEY), applied on top of the page's own layout, so a phone, an iPad or an odd tablet
// screen can be fitted by hand. Reset puts both back.
const ADJ_KEY = 'doc_place_stream_v1';
const ADJ_STEP = 12, ADJ_SCALE = 0.05, ADJ_MIN = 0.5, ADJ_MAX = 2;
const ADJ_VIEWS = ['main', 'screen'];
const adjBtn = document.getElementById('adjust');
const adjPanel = document.getElementById('adjpanel');
let adjView = 'main';
let place = (() => {
  const d = { main: { x: 0, y: 0, s: 1 }, screen: { x: 0, y: 0, s: 1 } };
  try {
    const p = JSON.parse(window.localStorage.getItem(ADJ_KEY) || 'null');
    for (const v of ADJ_VIEWS) if (p && p[v] && [p[v].x, p[v].y, p[v].s].every(Number.isFinite)) d[v] = { x: p[v].x, y: p[v].y, s: Math.min(ADJ_MAX, Math.max(ADJ_MIN, p[v].s)) };
  } catch { /* the defaults */ }
  return d;
})();
function applyPlace() {
  const root = document.documentElement.style;
  for (const v of ADJ_VIEWS) {
    root.setProperty(`--${v}-mx`, `${place[v].x}px`);
    root.setProperty(`--${v}-my`, `${place[v].y}px`);
    root.setProperty(`--${v}-ms`, String(place[v].s));
  }
}
function savePlace() { try { window.localStorage.setItem(ADJ_KEY, JSON.stringify(place)); } catch { /* this visit only */ } }
function setAdjust(open) {
  if (!adjPanel || !adjBtn) return;
  adjPanel.hidden = !open;
  adjBtn.setAttribute('aria-pressed', String(!!open));
  if (seatInput) { if (open) seatInput.hold('adjust', true); else seatInput.unholdWhenIdle('adjust'); }
}
applyPlace();
if (adjBtn && adjPanel && handoff) {
  adjBtn.hidden = false;
  adjBtn.addEventListener('click', () => { setAdjust(adjPanel.hidden); adjBtn.blur(); });
  for (const b of adjPanel.querySelectorAll('.adjtab')) b.addEventListener('click', () => {
    adjView = b.dataset.view === 'screen' ? 'screen' : 'main';
    for (const o of adjPanel.querySelectorAll('.adjtab')) o.classList.toggle('on', o === b);
  });
  for (const b of adjPanel.querySelectorAll('[data-move]')) b.addEventListener('click', () => {
    const [dx, dy, ds] = b.dataset.move.split(',').map(Number);
    const p = place[adjView];
    const lim = Math.max(window.innerWidth, window.innerHeight);
    place[adjView] = { x: Math.max(-lim, Math.min(lim, p.x + dx * ADJ_STEP)), y: Math.max(-lim, Math.min(lim, p.y + dy * ADJ_STEP)), s: Math.round(Math.min(ADJ_MAX, Math.max(ADJ_MIN, p.s + ds * ADJ_SCALE)) * 100) / 100 };
    applyPlace(); savePlace();
    if (seatPad) seatPad.relayout();
  });
  const reset = document.getElementById('adj-reset');
  if (reset) reset.addEventListener('click', () => { place = { main: { x: 0, y: 0, s: 1 }, screen: { x: 0, y: 0, s: 1 } }; applyPlace(); savePlace(); if (seatPad) seatPad.relayout(); });
  const done = document.getElementById('adj-done');
  if (done) done.addEventListener('click', () => setAdjust(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !adjPanel.hidden) { e.preventDefault(); setAdjust(false); } });
}

// BOARD TO 2ND SCREEN: the main screen in a window of its own (the cabinet's pop-out), to drag to another screen, a
// travel screen, or a phone's desktop mode. The same picture: the window shows this page's main screen stream, so no
// second download. Its sound stays here (the main sound path). While it is out, this page shows the seat's own screen
// alone; closing the window brings the main screen back. A browser that blocks the window: nothing changes.
const boardBtn = document.getElementById('board-out');
let boardWin = null;
let boardPoll = null;
function boardBack() {
  if (boardPoll) { clearInterval(boardPoll); boardPoll = null; }
  boardWin = null;
  if (boardBtn) { boardBtn.setAttribute('aria-pressed', 'false'); boardBtn.textContent = 'Board to 2nd screen'; }
  document.body.classList.remove('board-out');
  if (mainView && mainVideo) { mainVideo.hidden = false; document.body.classList.add('main-on'); }
  layoutKey = ''; if (touchLayout) applyTouchLayout(); fitMain();
  if (seatPad) seatPad.relayout();
}
function boardOut() {
  if (boardWin && !boardWin.closed) { try { boardWin.close(); } catch { /* gone */ } boardBack(); return; }
  const w = window.open('', 'doc-stream-board', 'width=1280,height=520');
  if (!w) return;
  try {
    w.document.title = 'DOC main screen';
    w.document.body.style.cssText = 'margin:0;background:#000;height:100vh;display:flex;align-items:center;justify-content:center';
    const v = w.document.createElement('video');
    v.muted = true; v.autoplay = true; v.playsInline = true;
    v.style.cssText = 'width:100vw;height:100vh;object-fit:contain;background:#000';
    w.document.body.replaceChildren(v);
    v.addEventListener('dblclick', () => { try { w.document.documentElement.requestFullscreen(); } catch { /* not here */ } });
  } catch { try { w.close(); } catch { /* gone */ } return; }
  boardWin = w;
  if (boardBtn) { boardBtn.setAttribute('aria-pressed', 'true'); boardBtn.textContent = 'Board: on your other screen'; }
  document.body.classList.add('board-out');
  if (mainVideo) mainVideo.hidden = true;
  document.body.classList.remove('main-on');
  layoutKey = ''; if (touchLayout) applyTouchLayout(); fitMain();
  if (seatPad) seatPad.relayout();
  const feed = () => {
    if (!boardWin || boardWin.closed) { boardBack(); return; }
    try {
      const v = boardWin.document.querySelector('video');
      const src = mainVideo ? mainVideo.srcObject : null;
      if (v && v.srcObject !== src) { v.srcObject = src; if (src) v.play().catch(() => {}); }
    } catch { /* the window went */ }
  };
  feed();
  boardPoll = setInterval(feed, 1000);
  window.focus(); // the presses stay on the seat, where the browser allows it
  say('The main screen is in its own window. Click this window to keep playing.');
}
// Not on a phone or tablet layout: there window.open is a new tab in front, and the seat behind it slows and takes no
// presses. A phone's travel screen mirrors the phone (the seat page shows there as it is).
if (boardBtn && handoff && typeof window.open === 'function' && !touchLayoutWanted({ roomSeat: true, coarse: coarsePointer(window), vw: window.innerWidth, vh: window.innerHeight })) {
  boardBtn.hidden = false;
  boardBtn.addEventListener('click', () => { if (lowData()) { say('Turn Low data off to show the main screen.'); return; } boardOut(); boardBtn.blur(); });
  window.addEventListener('pagehide', () => { if (boardWin && !boardWin.closed) { try { boardWin.close(); } catch { /* gone */ } } });
}

let mainListening = false;
function startMain() {
  // Under the cabinet page (facadeOn) the main screen is always on: its Low data is the cabinet page's own choice.
  if (!handoff || !metas.expect || !mainVideo || !mainViewSupported() || mainView || (lowData() && !facadeOn)) return;
  const whep = mainWhepUrl(metas.expect.signalHost, handoff.room_tag);
  if (!whep) return;
  try {
    mainView = createMainView({ video: mainVideo, whepUrl: whep, iceServers: () => { relayIceFresh(); return mainViewIceServers(handoff, Date.now()); }, ...(metas.expect.host === true ? { policy: createPublicPolicy({ role: 'seat', signalHosts: [metas.expect.signalHost], lan: metas.expect.hostLan === true }) } : {}), onAudio: (s) => { mainSound = s; if (seatAudio) seatAudio.setMain(s); facadeTell('media', { track: 'main-audio' }); } });
    // On the other screen while the board is out (boardOut): this page keeps the stream, the window shows it.
    const out = !!(boardWin && !boardWin.closed);
    mainVideo.hidden = out;
    if (!out) document.body.classList.add('main-on');
    fitMain();
    if (!mainListening) { mainListening = true; window.addEventListener('resize', fitMain); document.addEventListener('fullscreenchange', () => setTimeout(fitMain, 50)); }
    if (touchLayout) { layoutKey = ''; applyTouchLayout(); }
    mainView.start();
    window.stream.mainView = () => (mainView ? mainView.state() : null);
  } catch (err) {
    mainView = null; mainVideo.hidden = true; document.body.classList.remove('main-on');
    notePage(`main view not started (${String(err && err.message ? err.message : err).slice(0, 60)})`);
  }
}
function fitMain() {
  if (touchLayout || !mainVideo || mainVideo.hidden) return; // the touch layout places both pictures itself
  const full = !!document.fullscreenElement;
  const top = full ? 0 : Math.max(0, stage.getBoundingClientRect().top + window.scrollY);
  const avail = Math.max(240, window.innerHeight - top - (full ? 0 : 12));
  const mw = Math.max(320, Math.min(window.innerWidth - (full ? 0 : 24), avail * 4 / 3));
  const sh = Math.max(150, avail - mw * 3 / 8 - 6);
  stage.style.setProperty('--mw', `${Math.floor(mw)}px`);
  stage.style.setProperty('--sw', `${Math.floor(Math.min(mw, sh * 4 / 3))}px`);
}

// THE PHONE AND TABLET LAYOUT (room-seat-layout.js, docs/seat-phone-layout.md), on a device whose main pointer is a
// finger: the bar, the main screen, the player's own screen and the nine buttons inside the safe area; the header is
// a menu that holds every game input while it is open. A desktop is laid out as the browser seat's desktop page.
const touchPage = !!handoff;
const haptics = touchPage ? (() => { try { return createHaptics({ win: window }); } catch { return null; } })() : null;
let layoutKey = '';
let varNames = [];
let bigPicture = 'screen';
function menuOpen() { return touchPage && document.body.classList.contains('menu-open'); }
// Arranging ends (saved, as Done) when the menu opens or on Escape (John R Reeves III, MHA, 2026-12-16).
function endArranging() { if (seatPad && seatPad.arranging()) seatPad.setArranging(false); }
function setMenu(open) {
  if (open) endArranging();
  if (!touchPage || menuOpen() === !!open) return;
  document.body.classList.toggle('menu-open', !!open);
  if (menuBtn) menuBtn.setAttribute('aria-expanded', String(!!open));
  if (seatInput) { if (open) seatInput.hold('menu', true); else seatInput.unholdWhenIdle('menu'); }
  const to = open ? menuClose : menuBtn;
  if (to) to.focus();
}
function paintHaptic() {
  if (!hapticBtn || !haptics) return;
  hapticBtn.hidden = !(haptics.supported && touchLayout);
  hapticBtn.textContent = haptics.on() ? 'Buzz on Whip and Hold: on' : 'Buzz on Whip and Hold: off';
  hapticBtn.setAttribute('aria-pressed', String(haptics.on()));
}
function applyTouchLayout() {
  if (!touchPage) return;
  const root = document.documentElement;
  const want = touchLayoutWanted({ roomSeat: true, coarse: coarsePointer(window), vw: window.innerWidth, vh: window.innerHeight });
  if (!want) {
    if (!touchLayout) return;
    touchLayout = null; layoutKey = '';
    setMenu(false);
    for (const c of ['touch', 'land', 'port']) { document.body.classList.remove(c); root.classList.remove(c); }
    for (const n of varNames) stage.style.removeProperty(n);
    varNames = [];
    paintHaptic(); fitMain();
    if (seatPad) seatPad.relayout();
    return;
  }
  const L = seatLayout({
    vw: window.innerWidth, vh: window.innerHeight, insets: readInsets(document.getElementById('safe-probe'), window.getComputedStyle),
    main: !!(mainVideo && !mainVideo.hidden), pad: !!(seatPad && seatPad.shown()), large: bigPicture,
  });
  const vars = layoutVars(L);
  const key = `${L.mode}|${JSON.stringify(vars)}|${L.small}|${L.arrangement}`;
  if (key === layoutKey) return;
  layoutKey = key;
  touchLayout = L;
  for (const el of [document.body, root]) { el.classList.add('touch'); el.classList.toggle('land', L.mode === 'landscape'); el.classList.toggle('port', L.mode === 'portrait'); }
  for (const n of varNames) if (!(n in vars)) stage.style.removeProperty(n);
  for (const [n, v] of Object.entries(vars)) stage.style.setProperty(n, v);
  varNames = Object.keys(vars);
  paintHaptic();
  if (seatPad) seatPad.relayout();
}
// The on-screen buttons (room-seat-pad.js, the cabinet seat's touch pad with its stored layout).
function padButtons() {
  if (!seatPad) return;
  padBtn.hidden = false;
  padBtn.textContent = seatPad.shown() ? 'Hide buttons' : 'Show buttons';
  padBtn.setAttribute('aria-pressed', String(seatPad.shown()));
  arrangeBtn.hidden = !seatPad.shown();
  arrangeBtn.textContent = seatPad.arranging() ? 'Done arranging' : 'Arrange buttons';
  applyTouchLayout();
}
function padArrange(on) { if (!seatInput) return; if (on) seatInput.hold('pad-arrange', true); else seatInput.unholdWhenIdle('pad-arrange'); }
function startPhonePage() {
  if (seatInput && padBtn && arrangeBtn && typeof window.matchMedia === 'function') {
    try {
      seatPad = createRoomSeatPad({
        win: window, doc: document, parent: stage, picture: video,
        // The main screen always (measure skips it while hidden): Low data can bring it back after the pad starts.
        chrome: [document.querySelector('header'), noticeEl, mainVideo], lang: padLangFor(handoff && handoff.release),
        press: (a) => !!seatInput && seatInput.padPress(a), release: (a) => !!seatInput && seatInput.padRelease(a),
        releaseAll: () => { if (seatInput) seatInput.padReleaseAll(); }, onArrange: padArrange, onState: padButtons,
        preset: () => (touchLayout && touchLayout.pads ? { slots: padPreset(touchLayout), headerBottom: touchLayout.bar ? touchLayout.bar.b : 0 } : null),
        haptic: (a) => { if (haptics) haptics.pulse(a); },
      });
    } catch (err) { seatPad = null; notePage(`pad not started (${String(err && err.message ? err.message : err).slice(0, 60)})`); }
    if (seatPad) {
      padButtons();
      padBtn.addEventListener('click', () => seatPad.toggle());
      arrangeBtn.addEventListener('click', () => seatPad.setArranging(!seatPad.arranging()));
    }
  }
  if (!touchPage) return;
  try {
    // The screen stays awake for the whole seat, the wait included.
    wakeLock = createWakeLock({ nav: window.navigator, doc: document });
    wakeLock.start();
    window.stream.wakeLock = () => (wakeLock ? wakeLock.state() : null);
    window.stream.layout = () => touchLayout;
    applyTouchLayout();
    window.addEventListener('resize', applyTouchLayout);
    window.addEventListener('orientationchange', () => setTimeout(applyTouchLayout, 50));
    document.addEventListener('fullscreenchange', () => setTimeout(applyTouchLayout, 50));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', applyTouchLayout);
    try { window.matchMedia('(pointer: coarse)').addEventListener('change', applyTouchLayout); } catch { /* no media queries */ }
    guardPlayArea({ root: stage, isPlay: (tg) => !!touchLayout && !(tg && typeof tg.closest === 'function' && tg.closest('#menu-btn, #bar-leave, #bar-msg, #sound-ask, .padarrange')) });
    if (menuBtn) menuBtn.addEventListener('click', () => setMenu(!menuOpen()));
    if (menuClose) menuClose.addEventListener('click', () => setMenu(false));
    if (barLeave) barLeave.addEventListener('click', () => askLeave());
    if (mainVideo) mainVideo.addEventListener('click', () => {
      if (!touchLayout || touchLayout.mode !== 'landscape') return;
      bigPicture = bigPicture === 'screen' ? 'main' : 'screen';
      applyTouchLayout();
    });
    for (const b of [leaveBtn, controlsBtn, arrangeBtn, padBtn, fullBtn, lowDataBtn, refreshBtn, adjBtn, boardBtn]) if (b) b.addEventListener('click', () => setMenu(false));
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (seatPad && seatPad.arranging()) { e.preventDefault(); endArranging(); return; }
      if (menuOpen()) { e.preventDefault(); setMenu(false); }
    });
    if (hapticBtn && haptics) { hapticBtn.addEventListener('click', () => { haptics.set(!haptics.on()); if (haptics.on()) haptics.pulse('whip'); paintHaptic(); }); paintHaptic(); }
    if (barMsg && typeof MutationObserver === 'function') {
      const copy = () => { if (barMsg.textContent !== msg.textContent) barMsg.textContent = msg.textContent; };
      new MutationObserver(copy).observe(msg, { childList: true, characterData: true, subtree: true });
      copy();
    }
  } catch (err) { notePage(`touch layout not started (${String(err && err.message ? err.message : err).slice(0, 60)})`); }
}

// REPORT A PROBLEM (room-seat-report.js, the browser seat's, docs/problem-reports.md): the same panel, the same one
// destination (POST /api/room/report with the hand-off's room token) and the same rules: no card bytes, no token, no
// ticket, no address; nothing is sent before Send. The picture is the station's video; the figures are this page's.
let reportSheet = null;
function reportSnapshot() {
  const id = newReportId();
  const at = Date.now();
  const guard = (f, d = null) => { try { return f(); } catch { return d; } };
  const v = state.video || {};
  const stats = guard(() => ({ video_fps: v.fps ?? null, video_codec: v.codec ?? null, video_w: v.w ?? null, video_h: v.h ?? null, frames_decoded: v.framesDecoded ?? null, frames_dropped: v.framesDropped ?? null,
    packets_lost: v.packetsLost ?? null, freezes: v.freezes ?? null, freeze_s: v.freezeS ?? null, jitter_ms: v.jitterMs ?? null, presses_sent: state.input ? state.input.sent ?? null : null,
    link_opens: state.link.opens, link_closes: state.link.closes, link_resumes: state.link.resumes, picture_lost: state.pictureLost || 0 }), {});
  const seatNow = guard(() => seatState({ state: { phase: state.phase }, extra: {
    mode: 'stream', taken: state.taken, refused: state.refused, room_end: state.roomEndReason || null, writes_got: state.writes.got, writes_acked: state.writes.acked, writes_dup: state.writes.dup, saves_owed: state.writes.queue, saves_held: state.writes.held ?? null,
    new_horse: state.newHorse ? { created: state.newHorse.created, refused: !!state.newHorse.refused } : null, input_held: seatInput ? seatInput.held() : null,
    touch: touchLayout ? touchLayout.mode : null, pad_shown: seatPad ? seatPad.shown() : null, main_on: !!(mainVideo && !mainVideo.hidden), low_data: lowData(),
    seat_sound: state.seatSound ? { attached: state.seatSound.attached, playing: state.seatSound.playing, blocked: state.seatSound.blocked, muted: state.seatSound.muted } : null,
    status_line: msg.textContent,
  } }), {});
  const device = guard(() => deviceFacts({ win: window, nav: navigator, doc: document }), {});
  const picture = capturePicture({ canvas: video, doc: document });
  return {
    picture,
    build: ({ note, picture: pic, pictureNote }) => buildSeatReport({ id, now: at, note, handoff, view: handoff, stats, state: seatNow, device, log: seatLog.lines(), logDropped: seatLog.dropped(), pageBuild: 'room-stream', picture: pic, pictureNote }),
  };
}
function startReport() {
  if (!handoff) return;
  try {
    const reportBtn = document.getElementById('report');
    const reportAsk = document.getElementById('report-ask');
    const sender = createReportSender({ handoff });
    if (!reportBtn || !reportAsk || !sender.ready) return;
    const el = (id) => document.getElementById(id);
    reportBtn.addEventListener('click', () => setMenu(false));
    reportSheet = createReportSheet({
      els: { button: reportBtn, dialog: reportAsk, title: el('report-q'), lead: el('report-lead'), label: el('report-note-label'), note: el('report-note'), status: el('report-status'), send: el('report-send'), cancel: el('report-cancel') },
      copy: reportCopy('en'),
      snapshot: reportSnapshot,
      send: (r) => sender.send(r),
      hold: (on) => { if (!seatInput) return; if (on) seatInput.hold('report', true); else seatInput.unholdWhenIdle('report'); },
      onDone: (r, words) => {
        seatLog.add('report', `${r.outcome}${r.status ? ` (${r.status})` : ''}`);
        if (!words || state.roomEnd) return;
        const before = msg.textContent;
        msg.textContent = words;
        setTimeout(() => { if (msg.textContent === words && !state.roomEnd) msg.textContent = before; }, 6000);
      },
    });
    reportBtn.hidden = false;
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && reportSheet && reportSheet.isOpen() && !reportSheet.busy()) { e.preventDefault(); reportSheet.close(); } });
    window.stream.reportPreview = () => reportSnapshot().build({ note: '', picture: null, pictureNote: 'preview' });
  } catch (err) { notePage(`report not started (${String(err && err.message ? err.message : err).slice(0, 60)})`); }
}

// CAREER NOTE (the cabinet seat's, SeatPlayer.tsx saveNote): a note for the seated horse's Career Log. The seat page
// has no sign-in token, so it goes in by the seat door, POST /api/room/note with the hand-off's room token, as Report a
// problem does; the lobby checks the horse is the member's own. The game's buttons are held while the note is open.
const NOTE_API = '/api/room/note';
function noteOpen() { const d = document.getElementById('note-ask'); return !!d && !d.hidden; }
function startNote() {
  const btn = document.getElementById('note');
  const dlg = document.getElementById('note-ask');
  const text = document.getElementById('note-text');
  const status = document.getElementById('note-status');
  const save = document.getElementById('note-save');
  const close = document.getElementById('note-close');
  const token = handoff && typeof handoff.room_token === 'string' ? handoff.room_token : '';
  if (!btn || !dlg || !text || !save || !close || !token || !handoff.lease_id) return;
  const leaseNow = () => (curView && curView.lease_id) || handoff.lease_id;
  const show = (t) => { if (status) { status.textContent = t || ''; status.hidden = !t; } };
  const open = (on) => {
    dlg.hidden = !on;
    if (seatInput) { if (on) seatInput.hold('note', true); else seatInput.unholdWhenIdle('note'); }
    if (on) { show(''); setTimeout(() => text.focus(), 0); }
  };
  btn.hidden = false;
  btn.addEventListener('click', () => { setMenu(false); open(dlg.hidden); btn.blur(); });
  close.addEventListener('click', () => open(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.hidden) { e.preventDefault(); open(false); } });
  save.addEventListener('click', async () => {
    const note = text.value.trim().slice(0, 500);
    if (!note) { show('Write a note first.'); return; }
    save.disabled = true; show('Saving...');
    let ok = false, words = 'The note could not be saved. Try again.';
    try {
      const r = await fetch(NOTE_API, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-cabinet-token': token }, body: JSON.stringify({ lease_id: leaseNow(), note }) });
      const j = await r.json().catch(() => ({}));
      ok = r.ok && j.ok === true;
      if (!ok && j.error === 'not_in_stable') words = 'This horse is not in your stable yet, so the note was not saved.';
      else if (!ok && j.error === 'too_many') words = 'That is a lot of notes this hour. Try again later.';
    } catch { ok = false; }
    save.disabled = false;
    seatLog.add('note', ok ? 'saved' : 'not saved');
    if (ok) { text.value = ''; show('Saved to the Career Log.'); } else show(words);
  });
}

// ---- the lab's controls ----
// press(bit, ms): one tap; probe(bit): a tap whose press to picture time is measured from the marker (mark=1).
function press(bit, ms = 60) {
  labMask |= 1 << bit;
  inputChanged();
  setTimeout(() => { labMask &= ~(1 << bit); inputChanged(); }, ms);
}
function probe(bit = 9, ms = 60) {
  if (state.probes.length > 400) state.probes.splice(0, 100);
  state.probes.push({ bit, at: performance.now(), seq: null, sentAt: null, seenAt: null, ms: null });
  press(bit, ms);
}
// A RACE OWED AT THE LEAVE (version test 2026-12-21, home host Rev C Rebalanced, race 18838): a Leave during a race or
// its results closed the station before the game wrote the post-race card, so the race never reached the card, and the
// filler that took the station back named the runner in the race record. Now a Leave with a race owed (the lobby names
// one for this lease: lobby.raceOwed) first lets the race finish: the buttons are let go and held, and the page waits
// for the game's next card write of this horse, the card coming out, the seat ending, or LEAVE_RACE_MAX_MS; then the
// leave goes on as before (the room's last look, the close, the saves). The cabinet page hears a say every
// LEAVE_RACE_SAY_MS, which keeps its own way back from firing while the race runs.
const LEAVE_RACE_MAX_MS = 150_000;
const LEAVE_RACE_SAY_MS = 15_000;
const LEAVE_OWED_ASK_MS = 5000;
const LEAVE_OWED_AGAIN_MS = 5000;
const LEAVE_RACE_TEXT = 'Your horse is finishing its race. Its card is saved after the results.';
async function finishOwedRace() {
  if (!lobby || !state.taken || state.phase !== 'streaming' || !state.link.open || !rd.in || (state.newHorse && !state.newHorse.created)) return { owed: false };
  const me = lobby;
  let r = null;
  try { r = await Promise.race([me.raceOwed(), wait(LEAVE_OWED_ASK_MS).then(() => null)]); } catch { r = null; }
  if (!r || r.owed !== true) return { owed: false, asked: r ? 'answered' : 'no answer' };
  const t0 = Date.now();
  const got0 = state.writes.got;
  state.leaveRace = { at: t0, done: null };
  // Nothing more is pressed: the buttons let go now, held from here (the race runs itself; the results time out).
  if (seatInput) seatInput.hold('leaving', true);
  facadeMask = 0; labMask = 0;
  inputChanged();
  say(LEAVE_RACE_TEXT);
  let saidAt = Date.now();
  let done = 'bound';
  // The lobby is asked again every LEAVE_OWED_AGAIN_MS (review of #129): a race whose write landed before the Leave,
  // with its nonce not yet cleared at the first ask, ends the wait at the first fresh answer that owes nothing.
  let askedAt = Date.now();
  let asking = null;
  let settled = false;
  while (Date.now() - t0 < LEAVE_RACE_MAX_MS) {
    if (lobby !== me || state.roomEnd || !state.link.open || goneBack) { done = 'ended'; break; }
    if (settled) { done = 'settled'; break; }
    if (!asking && Date.now() - askedAt >= LEAVE_OWED_AGAIN_MS) {
      askedAt = Date.now();
      asking = Promise.race([me.raceOwed(), wait(LEAVE_OWED_ASK_MS).then(() => null)]).catch(() => null)
        .then((x) => { if (x && x.fresh === true && x.owed === false) settled = true; asking = null; });
    }
    if (state.writes.got > got0 && lastCardWriteAt >= t0) { done = 'write'; break; }
    if (!rd.in) { done = 'card out'; break; }
    if (Date.now() - saidAt >= LEAVE_RACE_SAY_MS) { saidAt = Date.now(); facadeTell('say', { text: LEAVE_RACE_TEXT, phase: state.phase }); }
    await wait(250);
  }
  state.leaveRace.done = done;
  seatLog.add('leave', `race owed: ${done} after ${Math.round((Date.now() - t0) / 1000)} s`);
  if (done === 'write') await wait(500); // the write's save is under way (the saves drain below as for any leave)
  return { owed: true, done };
}
async function leave() {
  if (state.leaving || leaveRaceRun) return;
  leaveRaceRun = true;
  try { await finishOwedRace(); } catch (err) { notePage(`leave race wait (${String(err && err.message ? err.message : err).slice(0, 60)})`); }
  if (state.leaving) return;
  state.leaving = true;
  state.phase = 'leaving';
  say('Leaving: saving your card...');
  // No link: the room still holds the seat in its resume window, so the lease is not closed here (the room server
  // closes it when the seat is taken back); the saves drain as for any other end.
  if (!sendCtl(T.close, utf8('finish'))) { state.phase = 'left'; state.left = { at: Date.now(), reason: 'no link' }; if (handoff) backToLobby(state.leaveWords || 'You have left the seat. Saving your card...'); }
}
Object.assign(window.stream, {
  press, probe, leave,
  hold(mask) { labMask = mask & 0xffff; inputChanged(); },
  holdSaves(on) { holdSaves = !!on; if (!holdSaves) saveLoop(); },
  dropLink(why = 'lab drop') { if (peer) peer.close(why); },
});
// The cabinet page's side of the facade (see the head of this file).
if (facadeOn) {
  window.stream.facade = {
    // The cabinet page's answer to the horse list it was sent (createFacadeChooser): a row's key, 'keep' or 'leave-seat'.
    chooseHorse: (key) => (chooser && typeof chooser.choose === 'function' ? chooser.choose(String(key)) : 'no chooser'),
    // REFRESH (2026-12-06, John R Reeves III, MHA, the "broadcast reset"): the seat's own picture and sound (its link
    // to the room, made again as the page does by itself when the picture stops: the room keeps the station for the
    // resume, so the seat, the card and the race are untouched) and the room's main screen. 'ok' or why not.
    refreshMedia() {
      if (state.phase !== 'streaming' || !state.taken || !peer) return 'not playing yet';
      state.refreshes = (state.refreshes || 0) + 1;
      seatLog.add('refresh', String(state.refreshes));
      if (mainView && typeof mainView.restart === 'function') { try { mainView.restart(); } catch { /* the seat link is the one that matters */ } }
      say('Refreshing your picture...');
      try { peer.close('refresh'); } catch (err) { return `failed: ${String(err && err.message ? err.message : err).slice(0, 60)}`; }
      return 'ok';
    },
    // The seat's own picture and sound (its peer link), and the room's main screen with its sound (room-main-view.js).
    tracks: () => ({ video: facadeTracks.video, audio: facadeTracks.audio, main: mainVideo ? mainVideo.srcObject || null : null, mainAudio: mainSound || null }),
    // The cabinet seat page's input message, {type: 'keydown' | 'keyup', key: action}: the same nine actions.
    key(type, action) {
      const id = Object.prototype.hasOwnProperty.call(SEAT_ACTION_IDS, action) ? SEAT_ACTION_IDS[action] : null;
      if (id === null) return false;
      if (type === 'keydown') facadeMask |= 1 << id; else if (type === 'keyup') facadeMask &= ~(1 << id); else return false;
      lastPlayerInputAt = Date.now(); // the cabinet page's controller: the player's own
      inputChanged();
      return true;
    },
    releaseAll() { facadeMask = 0; inputChanged(); },
    // "I'M HERE" (the cabinet page's button on the sitting-out warning; mp-seat.js here()): one press to the room
    // (T.streamHere), which counts it in this station's report. 'ok' or why not.
    here() {
      if (state.phase !== 'streaming' || !state.taken || seatEnding()) return 'not seated';
      // An older room (no caps.streamHere in its welcome) has no such message: nothing is sent, as before.
      if (!roomCapOf(state.welcome, 'streamHere')) return 'not offered';
      if (!sendCtl(T.streamHere, new Uint8Array(0))) return 'no link';
      seatLog.add('here', 'sent');
      return 'ok';
    },
    leave,
    changeHorse: () => (typeof askChangeHorse === 'function' ? askChangeHorse() : null),
    canChangeHorse: () => !!(document.getElementById('change-horse') && !document.getElementById('change-horse').hidden),
    phase: () => state.phase,
    say: () => (msg ? msg.textContent : ''),
    promptOpen,
  };
  const dlgs = [...document.querySelectorAll('.seat-dlg')];
  let wasOpen = false;
  function promptOpen() { return dlgs.some((d) => !d.hidden && d.id !== 'leave-confirm'); }
  const watch = new MutationObserver(() => { const o = promptOpen(); if (o !== wasOpen) { wasOpen = o; facadeTell('prompt', { open: o }); } });
  for (const d of dlgs) watch.observe(d, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('blur', () => { /* the cabinet page holds the keys; nothing here sticks down */ });
}

// ---- the picture's numbers, and the lab marker ----
const markCanvas = document.createElement('canvas');
markCanvas.width = MARK_BITS * MARK_SIZE;
markCanvas.height = MARK_SIZE;
const mg = markCanvas.getContext('2d', { willReadFrequently: true });
function readMark(now, meta) {
  state.mark.frames++;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw && vh) {
    try {
      // the marker's own strip only: MARK_BITS squares from the left of the bottom row, scaled to the picture's size
      mg.drawImage(video, 0, (MARK_Y * vh) / STREAM_H, (markCanvas.width * vw) / STREAM_W, (MARK_SIZE * vh) / STREAM_H, 0, 0, markCanvas.width, MARK_SIZE);
      const px = mg.getImageData(0, 0, markCanvas.width, MARK_SIZE).data;
      let seq = 0;
      let unsure = 0;
      for (let b = 0; b < MARK_BITS; b++) {
        const i = ((MARK_SIZE >> 1) * markCanvas.width + b * MARK_SIZE + (MARK_SIZE >> 1)) * 4;
        const y = (px[i] + px[i + 1] + px[i + 2]) / 3;
        if (y > 80 && y < 176) unsure++;
        if (y >= 128) seq |= 1 << b;
      }
      if (unsure) state.mark.bad++;
      else {
        state.mark.read++;
        state.mark.last = seq;
        const t = meta && meta.expectedDisplayTime ? meta.expectedDisplayTime : now;
        for (const p of state.probes) {
          if (p.seenAt !== null || p.seq === null) continue;
          if (((seq - (p.seq & 0xffff)) & 0xffff) < 0x8000) { p.seenAt = t; p.ms = Math.round((t - p.at) * 10) / 10; p.sendMs = Math.round((p.sentAt - p.at) * 10) / 10; }
        }
      }
    } catch { state.mark.bad++; }
  }
  video.requestVideoFrameCallback(readMark);
}
if (markOn && video.requestVideoFrameCallback) video.requestVideoFrameCallback(readMark);
let lastDecoded = null;
let lastDecodedAt = Date.now();
setInterval(async () => {
  state.input = { ...sender.stats, seq: sender.seq, mask: sender.mask };
  if (!peer || !state.link.open) return;
  let r = null;
  try { r = await peer.getStats(); } catch { r = null; }
  if (!r) return;
  r.forEach((x) => {
    if (x.type !== 'inbound-rtp' || x.kind !== 'video') return;
    const c = x.codecId ? r.get(x.codecId) : null;
    state.video = { codec: c ? c.mimeType : null, decoder: x.decoderImplementation || null, powerEfficient: x.powerEfficientDecoder ?? null, w: x.frameWidth ?? null, h: x.frameHeight ?? null, fps: x.framesPerSecond ?? null,
      framesReceived: x.framesReceived ?? null, framesDecoded: x.framesDecoded ?? null, framesDropped: x.framesDropped ?? null, packetsLost: x.packetsLost ?? null, freezes: x.freezeCount ?? null, freezeS: x.totalFreezesDuration ?? null,
      jitterMs: x.jitterBufferEmittedCount ? Math.round((x.jitterBufferDelay / x.jitterBufferEmittedCount) * 1000) : null, decodeMs: x.framesDecoded ? Math.round((x.totalDecodeTime / x.framesDecoded) * 10000) / 10 : null, kbps: null };
    if (lastDecoded !== null && x.framesDecoded > lastDecoded) lastDecodedAt = Date.now();
    if (lastDecoded === null && x.framesDecoded > 0) lastDecodedAt = Date.now();
    lastDecoded = x.framesDecoded;
  });
  // The video fails but data flows (design section 6): no new picture for PICTURE_LOST_MS, so the link is made again.
  if (state.phase === 'streaming' && state.taken && Date.now() - lastDecodedAt > PICTURE_LOST_MS) {
    lastDecodedAt = Date.now();
    state.pictureLost = (state.pictureLost || 0) + 1;
    say('Picture lost, reconnecting...');
    peer.close('picture lost');
  }
}, 1000);
setInterval(() => {
  if (handoff) return; // the figures are the lab's; a member's page keeps them in window.stream
  const v = state.video;
  statEl.textContent = `phase ${state.phase}  link opens ${state.link.opens} closes ${state.link.closes} resumes ${state.link.resumes}\n`
    + `writes got ${state.writes.got} saved ${state.writes.saved} acked ${state.writes.acked} dup ${state.writes.dup} queue ${queue.length}\n`
    + (v ? `video ${v.codec} ${v.w}x${v.h} ${v.fps} fps, decoded ${v.framesDecoded}, dropped ${v.framesDropped}, jitter buffer ${v.jitterMs} ms, decoder ${v.decoder}` : 'no video yet');
}, 1000);

// ---- the lobby's way back ----
// The seat is over (its Leave, the room's end, a lost link or the lease's end): land what can be landed, close the
// lease on its own Leave only (the room server closes it when the room ended the seat), then back to the lobby.
// THE LOCKOUT FIX (lockout report row 3; the browser seat's closeHook, mp-seat.js): a seat whose station was never its
// own (the room refused it, the room restarted or the link dropped while it waited) closes its lease too, so the
// member's next start is not refused "seated in another tab" for the lease's last two minutes. No race ran on it, so
// none is owed; a save still owed holds the close (lobby.leave). Not after the lease itself ended, not during a horse
// change, and not a room ticket refused as 'used' (another page may hold this lease's seat).
const neverSeated = () => !state.taken && !state.leaseEnd && !swapRun && state.refused !== 'used';
let goneBack = false;
async function backToLobby(words, { close = false } = {}) {
  if (!handoff || goneBack) return;
  goneBack = true;
  leavePlace();
  markEndNote(close);
  // The lobby's end note stays the seat's own (a refusal is not a Leave); only the lease close follows neverSeated.
  // The speed gate's refusal (never seated): the room server closes the lease server_closed, no fault and no cooldown
  // (manager.mjs slowRefusedClose); a close from here would only race it.
  // Only a room that says so (its welcome's caps.slowClose): an older room server never closes it, so the page does.
  const closeLease = close || neverSeated();
  // The speed gate's refusal: an abandon tagged slow, which the lobby closes no-fault (as mp-seat.js closeHook).
  const slowClose = !close && neverSeated() && state.roomEndReason === SEAT_SLOW_REASON;
  // A new horse whose first save was refused: its card stays in the stash for the staff (mp-seat.js NEW_HORSE_KEPT_TEXT).
  const kept = state.newHorse && !state.newHorse.created && state.newHorse.refused;
  if (kept) say(NEW_HORSE_WORDS.kept); else if (words) say(words);
  // The page goes back only once the saves are done (or their bound): a Leave lands and closes (if nothing is owed),
  // any other end beats once, lands and stops (stream-seat-lobby.js endDrain); what is left stays in the stash.
  if (lobby) {
    // Every lease of the visit (Change horse): the lease playing now as before, and each earlier one lands what it can
    // (the lobby ended those in the swap: no beat, no close; what is left stays in the stash for the late save).
    const older = chain.all().filter((l) => l !== lobby).map((l) => l.endDrain(LEAVE_DRAIN_MS).catch(() => null));
    if (closeLease) { const r = await lobby.leave(undefined, slowClose ? { reason: 'abandon', slow: true } : {}); state.lobbyLeave = r; } else state.lobbyEnd = await lobby.endDrain();
    await Promise.all(older);
  }
  if (facadeOn) { facadeTell('end', { text: msg.textContent || '', returnPath: handoff.return_path }); return; }
  setTimeout(() => location.replace(handoff.return_path), 3000);
}
// THE BROWSER SEAT'S WAY OUT, the same here (mp-seat.js leavePlace, endRoomSeat's note, the hidden title):
//   the place at the room server is given back on every end while the station was never this seat's, and when the
//   tab is closed while it waits (2026-11-24: a reservation left holding a seat for ten minutes);
//   every end leaves the lobby its one-shot note (room-closing.js markSeatEndNote; the lobby has the words), and a
//   room restart its own (markRoomRestartNote), or the waiting note for a seat that never had its station;
//   no hidden window title: the browser seat's says the game may slow, and a streamed seat's game runs in the room.
const wayBack = wayBackWords(handoff ? handoff.return_path : null);
let placeLeft = false;
function leavePlace() {
  if (placeLeft || !handoff || state.taken) return;
  placeLeft = true;
  giveBackRefusedSeat({ roomServerUrl: handoff.room_server_url, reservation: handoff.reservation, roomToken: null, leaseId: null });
}
let endNote = null;
function markEndNote(close) {
  endNote = streamEndNote({ close, leaving: !!state.leaving, taken: !!state.taken, roomEndReason: state.roomEndReason || null, leaseEndKind: state.leaseEnd ? state.leaseEnd.kind : null, refused: state.refused || null, phase: state.phase, linkEverOpen: state.link.opens > 0, closeReason: state.endCause || state.link.lastClose });
  if (endNote === 'restart') markRoomRestartNote(); else markSeatEndNote(endNote);
}
if (handoff && typeof window.addEventListener === 'function') {
  window.addEventListener('pagehide', () => {
    leavePlace();
    if (endNote === 'restart') markRoomRestartNote(); else if (endNote) markSeatEndNote(endNote); // fresh as the page goes
  });
}
const LEASE_END_TEXT = { gone: 'Your seat has ended.', resting: 'Your horse is resting. Try again in a few minutes.', lost: 'The lobby could not be reached, so the seat has ended.' };
let stash = null;
// One lease's card path (createStreamLobby): the seat's first, and each one a horse change opens. Its end is the seat's
// end only while it is the lease playing now and no change is running (a change sorts its own leases' ends out).
function makeLobby(view) {
  let me = null;
  me = createStreamLobby({
    handoff: view, stash,
    onAck: (n) => ack(n),
    onSaves: (qs) => { if (me === lobby) { state.writes.queue = qs.pending; state.writes.held = qs.held; } },
    onNote: (t) => { state.notes = [...(state.notes || []), String(t).slice(0, 120)].slice(-10); },
    onCreated: ({ name }) => {
      const n = state.newHorse;
      if (!n || me !== lobby) return;
      n.created = true; n.name = name || null;
      newHorseKeep = { createdAt: Date.now(), kept: false, lobby: me };
      n.refused = null;
      if (name) curName = name;
      if (newHorseHold) { newHorseHold = false; if (seatInput) seatInput.unholdWhenIdle('new-horse'); inputChanged(); }
      if (!state.roomEnd) say(`${n.name || 'Your new horse'} ${NEW_HORSE_WORDS.saved}`);
      // A new horse's first eject came before its first save landed: its card goes back in now (mp-seat.js).
      const out = state.cardOut || (swapOutAt !== null ? { at: swapOutAt, lobby: me } : null);
      if (handoff && REINSERT_RELEASES.has(handoff.release) && out && out.lobby === me && !rd.in) autoReinsert(out);
      // Every version: a new horse the game left at its card screen is put in for the next race, once the game's own
      // screens are done (quiet), at most twice (mp-seat.js newHorseCreated, the same watch).
      else if (handoff) {
        if (newHorseInsert) newHorseInsert.stop();
        newHorseInsert = newHorseInsertWatch({
          read: () => ({ ended: me !== lobby || seatEnding() || state.phase !== 'streaming', hasCard: !!liveCard && rd.in && !rd.empty,
            gameState: Number.isInteger(rd.state) ? rd.state : null, reinserting: !!reinsertRun, cardGivenBack: !!(state.cardOut && state.cardOut.lobby === me),
            chooserOpen: !!(chooser && chooser.isOpen()), quietMs: Date.now() - Math.max(lastCardWriteAt, lastPlayerInputAt) }),
          fire: () => autoReinsert({ at: Date.now() - REINSERT_MIN_MS, lobby: me }, NEW_HORSE_INSERT_LIMIT),
        });
      }
    },
    onFirstRefused: ({ status, why }) => {
      const n = state.newHorse;
      if (!n || n.created || me !== lobby) return;
      n.refused = { status, why };
      if (!state.roomEnd) say(NEW_HORSE_WORDS.refused[why] || NEW_HORSE_WORDS.refused.refused);
    },
    // Not this lease's horse on the card: no more presses, and the seat leaves (the write stays held: no close).
    onOtherHorse: (x) => otherHorse(x, me),
    onEnd: (i) => {
      if (swapRun) { if (me === swapRun.old) swapRun.oldEnd = i; else if (me === swapRun.session) swapRun.newEnd = i; return; }
      if (me !== lobby) return;
      leaseEnded(i);
    },
  });
  return me;
}
// THE OTHER HORSE (room-save-queue.js onOtherHorse; mp-seat.js otherHorse, the same steps and words): the card the
// game wrote is not this lease's horse (the member made a new horse in the game here). Nothing of it is saved. The
// buttons are held at once; the queue drains; one fresh beat says whether a race is owed. Nothing owed: the lease is
// closed (once this horse's own writes have landed) and the seat leaves, with OTHER_HORSE_TEXT. A race owed, or a beat
// that did not answer: nothing is closed (a close with a race owed is an abandon), the buttons stay held, the member is
// told to leave once the race is done (OTHER_HORSE_OWED_TEXT), and the seat looks again every OTHER_HORSE_RECHECK_MS.
// WHERE THE LOBBY LETS A NEW HORSE BE MADE HERE the foal is kept instead (room-seat-swap.js keepsFoal; mp-seat.js
// keepFoal): a new lease for it, and the card stays where the game wrote it. The room is asked for nothing new, so it
// works with every host's room as it is: only the page's own book of which lease a write belongs to moves on.
const OTHER_HORSE_TEXT = (name) => `The card in your reader is not ${name}. Nothing was saved for the new horse. To make a new horse, go back to Rooms and choose New horse.`;
const OTHER_HORSE_OWED_TEXT = (name) => `The card in your reader is not ${name}. Nothing was saved for the new horse, and your buttons are off. A race is still open for ${name}, so this seat was not closed for you. Press Leave seat to finish.`;
const OTHER_HORSE_CHECK_TEXT = (name) => `The card in your reader is not ${name}. Your buttons are off while this seat checks that no race is open.`;
const KEEP_FOAL_TEXT = SWAP_TEXT.doneAdopt;
const OTHER_HORSE_DRAIN_MS = SAVE_REQUEST_MS + POST_MS;
const OTHER_HORSE_RECHECK_MS = 15000;
// The other horse reported while a change runs: decided once the change is over (otherHorseAfterChange).
let otherHorsePending = null;
function otherHorseAfterChange() {
  const p = otherHorsePending;
  otherHorsePending = null;
  if (p && p.me === lobby && !seatEnding()) otherHorse(p.x, p.me);
}
function otherHorse(x, me) {
  if (state.otherHorse || me !== lobby) return;
  if (swapRun) { otherHorsePending = { x, me }; notePage('the card is another horse (during a change)'); return; }
  const o = { seq: x && x.seq, status: x && x.status, owed: null, timer: null, ending: false, closed: null };
  state.otherHorse = o;
  notePage(`the card is another horse (${o.status}, seq ${o.seq})`);
  // The seat is ending already: its own end says what is left (the write stays held in the stash).
  if (seatEnding()) return;
  if (seatInput) seatInput.hold('other-horse', true); // at once: nothing more is played on this lease
  inputChanged();
  say(OTHER_HORSE_CHECK_TEXT(horseNow()));
  otherHorseCheck(o, me);
}
async function otherHorseCheck(o, me) {
  o.timer = null;
  if (state.otherHorse !== o || o.ending || seatEnding()) return;
  // The seat is on another lease now: this check is over, and the buttons are the new horse's.
  if (me !== lobby) { state.otherHorse = null; if (seatInput) seatInput.unholdWhenIdle('other-horse'); inputChanged(); return; }
  await me.drain(OTHER_HORSE_DRAIN_MS);
  if (state.otherHorse !== o || o.ending || seatEnding()) return;
  const r = await me.raceOwed();
  if (state.otherHorse !== o || o.ending || seatEnding()) return;
  if (r.fresh && r.owed === false) {
    const k = await keepFoal(o, me);
    if (k === 'done' || state.otherHorse !== o || o.ending || seatEnding()) return;
    if (k !== 'race_owed') { otherHorseEnd(o, me); return; }
    r.owed = true;
  }
  if (r.fresh && r.owed) { o.owed = true; say(OTHER_HORSE_OWED_TEXT(horseNow())); }
  o.timer = setTimeout(() => otherHorseCheck(o, me), OTHER_HORSE_RECHECK_MS);
}
// 'done': the foal is the seat's horse now. 'race_owed': the room still has a race in flight (looked at again). null: it
// cannot be kept here, and the seat ends the safe way.
async function keepFoal(o, me) {
  if (!chooser || !seatCalls || swapRun) return null;
  let a = null;
  try { a = (await askHorses()).a; } catch { a = null; }
  if (state.otherHorse !== o || seatEnding() || me !== lobby) return null;
  if (!a || a.network || a.status !== 200 || !keepsFoal(a.body, handoff ? handoff.release : null)) return null;
  const n = me.nOf(o.seq);
  if (n === null || chain.of(topGen) !== me) return null;
  say(KEEP_FOAL_TEXT);
  const r = await changeTo({ ...KEEP_FOAL_PICK, fromN: n });
  if (r && r.outcome === 'done') {
    me.forgetOther();
    if (state.otherHorse === o) { state.otherHorse = null; if (seatInput) seatInput.unholdWhenIdle('other-horse'); inputChanged(); }
    return 'done';
  }
  notePage(`the new horse was not kept (${String((r && r.code) || 'no change').slice(0, 40)})`);
  return r && r.code === 'race_owed' ? 'race_owed' : null;
}
async function otherHorseEnd(o, me) {
  o.ending = true;
  const name = horseNow();
  try { o.closed = await me.closeIfOwnLanded(OTHER_HORSE_DRAIN_MS); } catch { o.closed = { ok: false, status: 0, code: 'threw' }; }
  if (o.closed && !o.closed.ok && o.closed.code !== 'saves owed') notePage(`lease close ${o.closed.status}${o.closed.code ? ` ${o.closed.code}` : ''}`);
  if (seatEnding()) return;
  state.leaveWords = OTHER_HORSE_TEXT(name);
  leave();
}
// THE DOC 2000 RE-INSERT (mp-seat.js autoReinsert, the same steps, timings and words; doc-ops #1471): after the
// game's own eject of the card the lease holds now, the page puts it back for the next race. Each try: one press of
// Insert card (the seat's own input, so every hold still applies); the game took it when its STATE leaves 0 within
// REINSERT_CHECK_MS (the room sends the STATE: mp-room-stream.js gameEv). If not, the reader is emptied, Insert pressed
// with no card, and the same card goes back in under a new generation of the same lease, so the next press is a fresh
// insert. The first press is REINSERT_AFTER_PHASE1_MS after this seat's PHASE 1, never sooner than REINSERT_MIN_MS
// after the eject. It stops when the card is in, or when the seat is no longer simply streaming with this lease (a
// leave, an end, a change or its panel, another horse's card, the link away). After REINSERT_HELP_AFTER tries the
// member is asked to press Insert card as well. A room that never sent the STATE (an older room page): nothing is done.
// (Rev D: mp-seat.js; after the card out chooser's Keep or change, reinsertAfterChoice.)
const REINSERT_RELEASES = new Set(['doc2k', 'revd']);
const REINSERT_TEXT = (name) => `The game has given ${name}'s card back. Putting it back in for the next race.`;
const REINSERT_HELP_TEXT = (name) => `The game has given ${name}'s card back. Press Insert card to put it back in.`;
const REINSERT_AFTER_PHASE1_MS = 8500;
const REINSERT_MIN_MS = 9000;
const REINSERT_PHASE_WAIT_MS = 4000;
const REINSERT_PHASE_GUESS_MS = 1500;
const REINSERT_PRESS_MS = 200; // one press of Insert card
const REINSERT_CHECK_MS = 5000; // a press the game took has its STATE off 0 by then (lab: within a frame or two)
const REINSERT_OUT_MS = 1500; // the reader empty, and its Insert pressed with no card, before the card goes back
// The room takes one card change at most every SWAP_GAP_MS (mp-room-stream.js, 2 s): the card goes back no sooner.
const REINSERT_BACK_MS = 2250; // SWAP_GAP_MS + 250 (a test checks it against mp-room-stream.js)
const REINSERT_RETRY_MS = 10000; // between tries
const REINSERT_HELP_AFTER = 3; // after this many tries the member is asked too (the page keeps trying)
// A BOUNDED RUN (review 3 of #124): the new horse insert (newHorseInsertWatch) runs with a limit, { presses, ms }: at
// most that many Card presses, none after its deadline, no reader out-and-in, no words, and it stops at the player's
// first own key or button (lastPlayerInputAt, never the page's own presses: selfPress).
const reinsertLimitOff = (run) => !!run.limit && (Date.now() > run.limit.until || lastPlayerInputAt > run.limit.from);
function reinsertOff(run) {
  return reinsertRun !== run || reinsertLimitOff(run) || seatEnding() || state.phase !== 'streaming' || !state.link.open || swapRun !== null || lobby !== run.lobby
    || !!state.otherHorse || !liveCard || (state.newHorse && !state.newHorse.created) || chooserAsking || (chooser && chooser.isOpen());
}
const gameTookCard = () => Number.isInteger(rd.state) && rd.state !== 0;
async function pressCard() {
  if (!seatInput) return false;
  selfPress = true;
  try { if (!seatInput.padPress('card')) return false; } finally { selfPress = false; }
  await wait(REINSERT_PRESS_MS);
  selfPress = true;
  try { seatInput.padRelease('card'); } finally { selfPress = false; }
  return true;
}
// The reader: emptied (card null), or the lease's card put back, each under a new generation of the SAME lease (the
// room's board names its writes by it: the chain has it before the room is asked).
async function reinsertSwap(run, b64card) { return readerPut(run.lobby, b64card, { reinsert: true }); }
// The browser seat's words for a card that could not be put back (mp-seat.js READER_STUCK_TEXT).
const READER_STUCK_TEXT = 'Your card could not be put back in the reader. Leave the seat and sit down again to go on with this horse.';
const REFILL_TRIES = 4;
// The lease's card back in the emptied reader: tried again (the link may be away for a while), never under a change.
async function refillWithRetry(l, b64card) {
  for (let i = 0; i < REFILL_TRIES; i++) {
    if (seatEnding() || swapRun !== null || lobby !== l || !rd.empty) return !rd.empty;
    if (state.link.open && await readerPut(l, b64card, { reinsert: true })) return true;
    await wait(REINSERT_BACK_MS + i * 2000);
  }
  return false;
}
// The seat came back: a reader the page left empty is filled again (unless the panel that emptied it is open, or a
// change has its own card to put in), and a DOC 2000 card the game gave back goes back in.
function readerResumed() {
  if (!lobby || seatEnding()) return;
  if (rd.empty && !swapRun && !(chooser && chooser.isOpen()) && liveCard) {
    const l = lobby;
    refillWithRetry(l, liveCard).then((ok) => { if (!ok && !seatEnding() && lobby === l) say(READER_STUCK_TEXT); });
    return;
  }
  if (handoff && REINSERT_RELEASES.has(handoff.release) && state.cardOut && state.cardOut.lobby === lobby && !rd.in && !reinsertRun) autoReinsert(state.cardOut);
}
// The reader emptied (card null) or the lease's own card put back, under a new generation of the SAME lease.
async function readerPut(l, b64card, { reinsert = false } = {}) {
  if (swapWait) return false;
  lastReaderPutAt = Date.now();
  const gen = topGen + 1;
  if (!chain.add(gen, l)) return false;
  topGen = gen;
  const body = JSON.stringify({ card: b64card, gen, ...(reinsert ? { reinsert: true } : {}) });
  const answer = new Promise((resolve) => { swapWait = { gen, resolve, sent: false, body, timer: null, rearmed: false }; armSwapWait(swapWait); });
  if (sendCtl(T.streamSwap, utf8(body))) swapWait.sent = true;
  const a = await answer;
  if (!a || a.ok !== true) { notePage(`reader ${b64card ? 'refill' : 'empty'}: ${String(a && a.why ? a.why : 'no answer').slice(0, 40)}`); return false; }
  rd.in = false; rd.idle = false;
  rd.empty = !b64card;
  return true;
}
// REV C, THE CARD OUT (mp-seat.js cardCameOut, the same steps and words): after the game's own eject of the card the
// lease holds now, once its last save has landed and where the lobby has another horse (or a new one) to offer, the
// page takes the card out of the reader and opens "Which horse next?" by itself. The game's input is held from the
// eject until the member has chosen (or until this gives up). Keep (or Escape) puts the card back; Leave seat puts it
// back and leaves. Where there is nothing to choose, nothing happens: the card stays and the member plays on.
const CARD_OUT_LEAD = (name) => `The game has given ${name}'s card back. Take another horse, or keep ${name}.`;
let cardOutBusy = false;
// asked: the member asked for the chooser at this card out (DOC 2000, changeAsked). Where it does not open, the card goes
// back in as after every race (reinsertAfterChoice).
// The new horse's card back in after DOC II's eject (mp-seat.js keepNewHorseCard): room-seat-swap.js runNewHorseKeep,
// the bounded insert now and again at the next race's entry. If neither takes, the help line says to press Insert card;
// "Which horse next?" is not opened for a horse just made (retest of build 2, 2026-12-21).
let newHorseKeep = null; // { createdAt, kept, lobby }: the last new horse's first save on this page, under its lease (review of #130)
async function keepNewHorseCard(out) {
  const from = Date.now();
  const going = () => lobby === out.lobby && !rd.in && !seatEnding() && state.phase === 'streaming' && !swapRun && !state.otherHorse && !(chooser && chooser.isOpen()) && lastPlayerInputAt <= from;
  const insert = async (p1) => {
    try { await autoReinsert({ at: p1 ?? Date.now() - REINSERT_MIN_MS, lobby: out.lobby }, NEW_HORSE_INSERT_LIMIT); } catch { /* judged below */ }
    return rd.in || !!(state.reinsert && state.reinsert.done === 'in');
  };
  const nextEntry = async (ms) => {
    const p0 = rd.phase1At;
    const until = Date.now() + ms;
    while (going() && Date.now() < until) {
      const p = rd.phase1At;
      if (Number.isFinite(p) && p !== p0) return p;
      await wait(250);
    }
    return null;
  };
  let how = 'stopped';
  try { how = await runNewHorseKeep({ insert, nextEntry, going }); } catch { /* judged below */ }
  seatLog.add('keep', `${how} (${state.reinsert ? `${state.reinsert.done}, ${state.reinsert.tries} presses` : 'no run'})`);
  if (how !== 'in' && !rd.in && !seatEnding() && lobby === out.lobby && !swapRun && !(chooser && chooser.isOpen())) say(REINSERT_HELP_TEXT(horseNow()));
}
async function cardCameOut(out, { asked = false } = {}) {
  let opened = false;
  try { opened = await cardOutOpen(out, asked); }
  finally {
    if (asked && !opened && !seatEnding() && !swapRun && !(chooser && chooser.isOpen()) && lobby) {
      const l = lobby;
      if (rd.empty && liveCard) refillWithRetry(l, liveCard).then((ok) => { if (ok && lobby === l) reinsertAfterChoice(); });
      else reinsertAfterChoice();
    }
  }
}
async function cardOutOpen(out, asked) {
  if (!chooser || !seatCalls || cardOutBusy || seatEnding() || swapRun || chooserAsking || chooser.isOpen() || state.otherHorse) return false;
  if (!handoff || (!cardOutChooser(handoff.release) && !asked)) return false;
  const l = lobby;
  if (!out || out.lobby !== l || state.phase !== 'streaming' || !state.link.open || (state.newHorse && !state.newHorse.created) || !liveCard) return;
  cardOutBusy = true;
  if (seatInput) seatInput.hold('card-out', true);
  inputChanged();
  const off = () => seatEnding() || swapRun !== null || lobby !== l || !!state.otherHorse || chooser.isOpen() || chooserAsking || state.phase !== 'streaming';
  let opened = false;
  try {
    // Its last save: landed, or this is not the moment.
    const d = await l.drain(LEAVE_DRAIN_MS);
    if (off() || rd.in || d.owed > 0) return;
    let r = null;
    try { r = await askHorses(); } catch { r = null; }
    if (off() || rd.in) return;
    if (!r || !r.view || !r.view.ok || !r.view.canSwap || !r.view.rows.some((x) => !x.disabled)) return; // nothing to choose
    if (!(await readerPut(l, null))) return;
    // The card went back in under it (a press in the same moment): the card goes back, and nothing is asked.
    if (off() || rd.in) { if (!seatEnding() && lobby === l && !swapRun) await refillWithRetry(l, liveCard); return; }
    say(CARD_OUT_LEAD(horseNow()));
    chooser.open(r.view, CARD_OUT_LEAD(horseNow()), { focusKeep: true });
    opened = true;
  } catch (err) {
    notePage(`card out (${String(err && err.message ? err.message : err).slice(0, 60)})`);
  } finally {
    cardOutBusy = false;
    // The chooser holds the input itself while it is open.
    if (seatInput) { if (opened) seatInput.hold('card-out', false); else seatInput.unholdWhenIdle('card-out'); }
    inputChanged();
  }
  return opened;
}
// Keep (or Escape): the panel closes; a card the page had taken out goes back (mp-seat.js chooserKeep).
function chooserKeep() {
  if (chooser) chooser.close();
  if (rd.empty && !seatEnding() && !swapRun && lobby && liveCard) { const l = lobby; refillWithRetry(l, liveCard).then((ok) => { if (seatEnding() || lobby !== l) return; say(ok ? SWAP_TEXT.done(horseNow()) : READER_STUCK_TEXT); if (ok) reinsertAfterChoice(); }); }
  else reinsertAfterChoice();
}
// A release that re-inserts (Rev D after its card out chooser, DOC 2000 after the chooser it was asked for or the
// button opened; mp-seat.js reinsertAfterChoice): after Keep or a change the page puts the card back itself, timed from
// the game's eject.
function reinsertAfterChoice() {
  if (!handoff || !REINSERT_RELEASES.has(handoff.release) || seatEnding() || !lobby || rd.in || rd.empty) return;
  // After a change the card out record is gone (readerSwap): the new card goes back timed from that eject (phone lab p6).
  const out = state.cardOut || (swapOutAt !== null ? { at: swapOutAt } : null);
  if (out) autoReinsert({ ...out, lobby });
}
// The panel's Leave seat: the card back first (quietly), then the seat's own Leave.
async function chooserLeaveSeat() {
  if (!chooser || swapRun || seatEnding()) return;
  chooser.close();
  if (rd.empty && lobby && liveCard) { try { await refillWithRetry(lobby, liveCard); } catch { /* the leave goes on */ } }
  if (seatEnding()) return;
  leave();
}
async function autoReinsert(out, limit = null) {
  if (reinsertRun || !out || !rd.game || seatEnding() || state.phase !== 'streaming' || out.lobby !== lobby || !liveCard) return;
  if (state.newHorse && !state.newHorse.created) return; // put back once its first save has landed (onCreated)
  const run = { lobby, tries: 0, at: out.at, done: null, limit: limit ? { presses: limit.presses, from: Date.now(), until: Date.now() + limit.ms } : null };
  reinsertRun = run;
  state.reinsert = { at: run.at, tries: 0, done: null };
  const sayIf = (t) => { if (!run.limit && !reinsertOff(run)) say(t); };
  try {
    sayIf(REINSERT_TEXT(horseNow()));
    const phase1 = () => (Number.isFinite(rd.phase1At) && rd.phase1At >= run.at - 3000 ? rd.phase1At : null);
    while (!reinsertOff(run) && phase1() === null && Date.now() - run.at < REINSERT_PHASE_WAIT_MS) await wait(100);
    const firstAt = Math.max(run.at + REINSERT_MIN_MS, (phase1() ?? run.at + REINSERT_PHASE_GUESS_MS) + REINSERT_AFTER_PHASE1_MS);
    state.reinsert.phase1 = phase1() !== null;
    await wait(Math.max(0, firstAt - Date.now()));
    while (!reinsertOff(run)) {
      if (rd.in && gameTookCard()) { run.done = 'in'; break; }
      // The card goes back only as its last write was saved (a write still owed, or one refused as another horse's,
      // is not put back): owed, this try waits for the next.
      const d = await run.lobby.drain(REINSERT_CHECK_MS);
      if (reinsertOff(run)) break;
      if (d.owed > 0) { await wait(REINSERT_RETRY_MS); continue; }
      if (run.limit && run.tries >= run.limit.presses) { run.done = 'limit'; break; }
      run.tries++;
      state.reinsert.tries = run.tries;
      if (run.tries > REINSERT_HELP_AFTER) sayIf(REINSERT_HELP_TEXT(horseNow()));
      if (await pressCard()) {
        const until = Date.now() + REINSERT_CHECK_MS;
        while (Date.now() < until && !reinsertOff(run) && !gameTookCard()) await wait(250);
        if (reinsertOff(run)) break;
        if (gameTookCard()) { run.done = 'in'; break; }
        // Not taken: the reader out (Insert with no card), then the same card back in for a fresh insert.
        const keep = liveCard;
        if (!run.limit && await reinsertSwap(run, null)) {
          await pressCard();
          await wait(REINSERT_BACK_MS);
          // Back in only under the same lease with no change under way (a change puts its own card in).
          if (swapRun !== null || lobby !== run.lobby || seatEnding()) break;
          if (!(await refillWithRetry(run.lobby, keep))) { run.done = 'reader'; break; }
        }
      }
      await wait(REINSERT_RETRY_MS);
    }
  } catch (err) {
    notePage(`card back in (${String(err && err.message ? err.message : err).slice(0, 60)})`);
  } finally {
    if (reinsertRun === run) reinsertRun = null;
    state.reinsert.done = run.done || 'stopped';
    if (run.done === 'in' && !seatEnding() && (msg.textContent === REINSERT_TEXT(horseNow()) || msg.textContent === REINSERT_HELP_TEXT(horseNow()))) say(SWAP_TEXT.cardNowIn(horseNow()));
    if (run.done === 'reader' && !seatEnding()) say(READER_STUCK_TEXT);
  }
}
function leaseEnded(i) { state.leaseEnd = i; if (peer) peer.close('lease ended'); backToLobby(LEASE_END_TEXT[i.kind] || 'Your seat has ended.'); }
async function startLobby() {
  try { stash = await openStash(globalThis.indexedDB); stash.sweep().catch(() => {}); } catch { stash = null; }
  lobby = makeLobby(handoff);
  curView = handoff;
  curName = handoff.horse_name || '';
  chain.add(0, lobby);
  window.stream.lobby = lobby;
  window.stream.chain = chain;
  const s = await lobby.start();
  if (!s.ok) {
    state.phase = 'refused'; state.refused = `lobby: ${s.why}`;
    backToLobby(s.why === 'stash' ? 'This browser cannot keep your card safe, so the seat did not start.' : 'Your card could not be checked out.');
    return;
  }
  card = { b64: s.card, lastSeq: s.lastSeq };
  liveCard = s.card || null;
  state.card = { has: !!s.card, lastSeq: s.lastSeq };
  if (s.newHorse) state.newHorse = { created: false, name: null, refused: null };
  state.phase = 'connecting';
  say('Connecting to the room...');
  connect();
}

// ---- CHANGE HORSE (PLAN 9.6): the browser seat's change (room-seat-swap.js runHorseSwap, its order and every crash
// point), its panel (room-seat-chooser.js) and its calls (room-seat-net.js), as mp-seat.js has them. Only the reader is
// the room's: the page sends the new card (T.streamSwap) and the room's board puts it in the reader (T.streamSwapped).
// The room itself refuses a change while the card is in the game (mp-room-stream.js cardInPlay); the page asks first,
// from the reader events the room forwards (T.streamReader), so nothing is asked of the lobby for a change that cannot
// happen. ----
const changeBtn = document.getElementById('change-horse');
let curView = null; // the hand-off as the lease playing now reads it (room-lease-session.js leaseView)
let curName = '';
let chooser = null;
let seatCalls = null;
let chooserAsking = false;
let swapRun = null; // { old, session, oldEnd, newEnd }
let swapWait = null; // { gen, resolve, sent, body, timer, rearmed }
let lookWait = null;
// The old card's last look (T.streamLook, the room's station final()): answered after any write it found.
const LOOK_MS = 12000;
// The reader as the room says it is: in (the card is in the game), idle (in, but the game never took it up).
const rd = { in: false, idle: false, outAt: 0, empty: false };
// THE CARD BUTTON AT THE ATTRACT SCREEN ONLY (mp-room-stream.js streamCardOff enforces it in the room; here the page
// matches it so the button never looks pressed in play).
if (seatInput) seatInput.input.setCardGate(() => !Number.isInteger(rd.state) || rd.state === 0);
const CHANGE_NOT_YET_TEXT = 'You can change horses once you are in your seat.';
const CHANGE_ASKING_TEXT = 'Asking for your horses.';
// The room's board answers a card-swap in SWAP_BOARD_MS (10 s, mp-room-stream.js); this page waits a little longer.
const SWAP_ANSWER_MS = 15000;
// After the game gives the card back, its last write may still be on its way: a change waits this long from the eject.
const CARD_SETTLE_MS = 2000;
const TICKET_MARGIN_MS = 5000;
const horseNow = () => curName || 'your horse';
// THE HAND LINE ON A PHONE (format check #29, John's phone 2026-12-11): a computer seat says "[name] is in your hand.
// Press Insert card to put it in." while its card waits at the game's insert card screen (mp-seat.js seatStartText);
// a phone seat said only "Your station is yours. Play!", so nothing told the player to press the card button. Now a
// card horse whose card is still out gets the same line, and the card going in replaces it, as on a computer.
const cardInHand = () => !!(state.card && state.card.has) && !rd.in && !rd.empty;
const handLine = () => SWAP_TEXT.done(horseNow());
function cardWentIn() { if (msg.textContent === handLine()) say(SWAP_TEXT.cardNowIn(horseNow())); }
const cardInPlay = () => rd.in && !rd.idle;
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
function onReader(o) {
  if (o.ev === 'game') {
    // The game's STATE and its PHASE 1 (mp-room-stream.js gameEv): the DOC 2000 re-insert's clock and its check.
    rd.game = true;
    rd.state = Number.isInteger(o.state) ? o.state : null;
    if (seatInput) seatInput.input.cardGateTick();
    if (o.phase1 === true) rd.phase1At = Date.now();
    return;
  }
  if (Number.isSafeInteger(o.gen)) topGen = Math.max(topGen, o.gen);
  // (A press on the reader the page emptied puts no card in the game: mp-seat.js ignores it the same way.)
  if (o.ev === 'card-in') { if (rd.empty) return; rd.in = true; rd.idle = false; if (state.card) state.card.in = true; cardWentIn(); }
  else if (o.ev === 'card-out') {
    const was = rd.in;
    rd.in = false; rd.idle = false; rd.outAt = performance.now(); if (state.card) state.card.in = false;
    // The game's own eject of the card the seat's lease holds now (its gen is that lease's).
    if (was && lobby && chain.of(Number.isSafeInteger(o.gen) ? o.gen : 0) === lobby) {
      state.cardOut = { at: Date.now(), gen: o.gen, lobby };
      // The member asked for the chooser at this card out (DOC 2000's Change horse while the card was in the game).
      const asked = !!changeAsked && changeAsked.lobby === lobby;
      changeAsked = null;
      const nk = newHorseKeep;
      if (handoff && REINSERT_RELEASES.has(handoff.release) && !cardOutChooser(handoff.release) && !asked) autoReinsert(state.cardOut);
      // DOC II's first card out after a new horse's save (room-seat-swap.js newHorseKeepAtCardOut): put back, no chooser.
      else if (handoff && nk && nk.lobby === lobby && newHorseKeepAtCardOut({ release: handoff.release, createdAt: nk.createdAt, kept: nk.kept, asked })) { nk.kept = true; keepNewHorseCard(state.cardOut); }
      else cardCameOut(state.cardOut, { asked });
    }
  }
  else if (o.ev === 'card-idle') rd.idle = true;
}
function onSwapped(o) {
  if (Number.isSafeInteger(o.gen) && o.ok === true) topGen = Math.max(topGen, o.gen);
  const w = swapWait;
  if (w && o.gen === w.gen) { swapWait = null; clearTimeout(w.timer); w.resolve(o); return; }
  // A late answer after this page stopped waiting: the lease of that gen is in the chain already (it was added before
  // the ask), so its writes still save with it; the change itself has ended the seat by now.
  if (o.late) notePage(`late card change answer (gen ${o.gen}, ${o.ok === true ? 'applied' : 'refused'})`);
}
function seatEnding() { return !!state.roomEnd || state.leaving || state.phase === 'left' || state.phase === 'dropped' || state.phase === 'refused' || goneBack; }
function canChangeNow() { return !!(lobby && state.taken && state.phase === 'streaming' && state.link.open && !state.otherHorse); }
// The lobby's list for the lease held now. { a: the answer, view: chooserView or null }.
async function askHorses() {
  const a = await seatCalls.lobby({ action: 'horses', lease_id: curView.lease_id });
  const ok = !!a && !a.network && a.status >= 200 && a.status < 300;
  // The lobby's name for the horse in the seat now outranks the page's own (room-seat-chooser.js currentRowName).
  const listed = ok ? currentRowName(a.body) : '';
  if (listed && !(state.newHorse && !state.newHorse.created)) { curName = listed; if (state.newHorse) state.newHorse.name = listed; }
  return { a, view: ok ? chooserView(a.body, { currentName: state.newHorse && !state.newHorse.created ? '' : horseNow(), mode: 'change' }) : null };
}
// Change horse with the card in the game (mp-seat.js cardStillIn): on DOC 2000 the press is kept, and the game's eject
// after this race opens the chooser; elsewhere the member finishes the game first.
let changeAsked = null;
function cardStillIn() {
  if (handoff && changeAtCardOut(handoff.release) && lobby) { changeAsked = { lobby }; say(SWAP_TEXT.cardInAsked(horseNow())); return; }
  say(SWAP_TEXT.cardIn(horseNow()));
}
async function askChangeHorse() {
  if (!chooser || !seatCalls || seatEnding() || swapRun || chooserAsking || chooser.isOpen()) return;
  if (!canChangeNow()) { say(CHANGE_NOT_YET_TEXT); return; }
  if (cardInPlay()) { cardStillIn(); return; }
  chooserAsking = true;
  // From the press on the Insert button is kept from the game (mp-seat.js: a card that goes in while it is being
  // changed): the panel holds every input itself once it is open.
  if (seatInput) seatInput.hold('change-ask', true);
  const before = msg.textContent;
  say(CHANGE_ASKING_TEXT);
  let opened = false;
  try {
    let r = null;
    try { r = await askHorses(); } catch { r = null; }
    if (seatEnding() || swapRun) return;
    if (msg.textContent === CHANGE_ASKING_TEXT) say(before);
    if (cardInPlay()) { cardStillIn(); return; }
    const a = r ? r.a : null;
    if (!r || !r.view) { say(!a || a.network || a.status >= 500 ? SWAP_TEXT.lobbyUnreachable : refusalWords(a.body, a.status)); return; }
    if (!r.view.ok) { say(SWAP_FALLBACK_TEXT); return; }
    chooser.open(r.view);
    opened = true;
  } finally {
    chooserAsking = false;
    if (seatInput) { if (opened) seatInput.hold('change-ask', false); else seatInput.unholdWhenIdle('change-ask'); }
  }
}
// Step 1: the old horse's writes all landed. The game's last write after its eject is given CARD_SETTLE_MS to arrive.
async function oldCardOut(old, adopt = false) {
  const since = performance.now() - rd.outAt;
  if (rd.outAt && since < CARD_SETTLE_MS) await wait(CARD_SETTLE_MS - since);
  // The board's last look at the card (mp-seat.js oldCardOut's card-final): a write it finds reaches this page first.
  if (!lookWait && sendCtl(T.streamLook)) {
    await new Promise((resolve) => {
      const done = (o) => { clearTimeout(t); resolve(o); };
      const t = setTimeout(() => { if (lookWait === done) lookWait = null; resolve(null); }, LOOK_MS);
      lookWait = done;
    });
  }
  if (seatEnding()) return { ok: false, words: SWAP_FALLBACK_TEXT };
  if (!adopt && cardInPlay()) return { ok: false, words: SWAP_TEXT.cardIn(horseNow()) };
  const d = await old.drain(LEAVE_DRAIN_MS);
  return d.owed > 0 ? { ok: false, words: SWAP_TEXT.cardBusy(horseNow()) } : { ok: true };
}
// Step 4: the lobby changed the lease. The new lease is the seat's from here (beaten at once); the old one is beaten no
// more (the lobby ended it), and its late writes still go to the stash under it. null: the reply does not name the
// lease and the horse asked for.
function adoptLease(run, reply, pick) {
  const lower = (x) => (typeof x === 'string' ? x.toLowerCase() : x);
  const isNew = reply.new_horse === true;
  if (isNew !== (pick.newHorse === true)) return null;
  if (!isNew && lower(reply.horse_id) !== lower(pick.horseId)) return null;
  const view = leaseView(handoff, { lease_id: lower(reply.lease_id), horse_id: lower(reply.horse_id), horse_name: isNew ? '' : pick.name, new_horse: isNew, heartbeat_s: reply.heartbeat_s, expires_at: reply.expires_at, issued_at: Date.now() });
  if (!view) return null;
  let l;
  try { l = makeLobby(view); } catch { return null; }
  run.session = l;
  run.view = view;
  run.old.retire();
  lobby = l;
  curView = view;
  curName = isNew ? '' : pick.name;
  window.stream.lobby = l;
  if (newHorseHold) { newHorseHold = false; if (seatInput) seatInput.unholdWhenIdle('new-horse'); inputChanged(); }
  state.newHorse = null;
  l.beat();
  return l;
}
// Step 5: the new lease's card (none for a new horse) and its own save queue.
async function checkoutLease(l) {
  const r = await l.start({ canRetry: () => !seatEnding() });
  if (!r || !r.ok) return { ok: false, why: r ? r.why : 'checkout' };
  return { ok: true, card: r.card, newHorse: r.newHorse === true, lastSeq: r.lastSeq };
}
// Step 6: the new card into the room's reader, under a new generation that is the new lease's from before the room
// answers (a write of that gen is saved with it, even one that comes before the answer).
// One reader change at a time: a change that comes while another is waiting on the room waits for its answer first
// (the room answers a second ask 'busy' and the shared wait would be lost).
async function swapIdle(ms = SWAP_ANSWER_MS + 2000) {
  const until = Date.now() + ms;
  while (swapWait && Date.now() < until) await wait(100);
  return !swapWait;
}
async function readerSwap(l, co) {
  if (!(await swapIdle())) return { ok: false, why: 'busy' };
  // The room keeps one change at most every 2 s (mp-room-stream.js SWAP_GAP_MS): after a re-insert's, the gap first.
  if (Date.now() - lastReaderPutAt < REINSERT_BACK_MS) await wait(REINSERT_BACK_MS - (Date.now() - lastReaderPutAt));
  liveCard = co.card || null; // before the answer: a write of the new gen may come first (and then it is newer)
  const gen = topGen + 1;
  if (!chain.add(gen, l)) return { ok: false, why: 'gen' };
  topGen = gen;
  const body = JSON.stringify({ card: co.card || null, gen });
  const answer = new Promise((resolve) => {
    swapWait = { gen, resolve, sent: false, body, timer: null, rearmed: false };
    armSwapWait(swapWait);
  });
  // Sent once: if the link is down it goes when the seat comes back (swapResumed); a lost answer comes again with the
  // resume (mp-room-stream.js attach), and a write of the new gen counts as the answer.
  if (sendCtl(T.streamSwap, utf8(body))) swapWait.sent = true;
  const a = await answer;
  if (!a || a.ok !== true) { notePage(`card not changed (${String(a && a.why ? a.why : 'no answer').slice(0, 40)})`); return { ok: false, why: 'reader' }; }
  swapOutAt = state.cardOut ? state.cardOut.at : Date.now();
  state.cardOut = null;
  rd.in = false; rd.idle = false; rd.empty = false;
  if (state.card) state.card.in = false;
  state.newHorse = co.newHorse ? { created: false, name: null, refused: null } : null;
  return { ok: true };
}
// Step 6 for a kept foal: the reader is not touched. The card's generation is the new lease's from here, and the foal's
// writes the first lease was refused go again as the new horse's (their n is still unacknowledged in the room).
function readerKeep(run, l, pick) {
  const foal = recentWrites.filter((x) => x.own === run.old && x.n >= pick.fromN).sort((a, b) => a.n - b.n);
  if (!foal.length) return { ok: false, why: 'no card' };
  if (!chain.hand(topGen, run.old, l)) return { ok: false, why: 'gen' };
  state.newHorse = { created: false, name: null, refused: null };
  state.cardOut = null;
  newHorseWrote();
  for (const w of foal) { w.own = l; l.write(w.n, w.bytes); }
  liveCard = b64(foal[foal.length - 1].bytes);
  return { ok: true };
}
function armSwapWait(w) {
  if (w.timer) clearTimeout(w.timer);
  w.timer = setTimeout(() => { if (swapWait === w) { swapWait = null; w.resolve({ ok: false, gen: w.gen, why: 'no answer' }); } }, SWAP_ANSWER_MS);
}
// The seat came back while a change waited on the room: the ask goes now if it never went, and the wait starts again
// once (the room sends its last answer again on the resume).
function swapResumed() {
  const w = swapWait;
  if (!w) return;
  if (!w.sent && sendCtl(T.streamSwap, utf8(w.body))) w.sent = true;
  if (!w.rearmed) { w.rearmed = true; armSwapWait(w); }
}
function swapDeps(run, pick) {
  return {
    onStep: (name) => { run.step = name; if (state.swap) state.swap.step = name; },
    ended: () => seatEnding(),
    wait,
    cardOut: () => oldCardOut(run.old, pick.adopt === true),
    hold: () => seatCalls.room('hold'),
    releaseHold: () => seatCalls.room('release-hold'),
    // THE SAME REQUEST every time (the lobby's retry rule): the OLD lease id, and the horse or new_horse asked for.
    lobbySwap: () => seatCalls.lobby({ action: 'swap', lease_id: run.oldView.lease_id, ...(pick.newHorse ? { new_horse: true } : { horse_id: pick.horseId }) }),
    oldLeaseLive: async () => {
      if (run.oldEnd) return false;
      const a = await seatCalls.lobby({ action: 'horses', lease_id: run.oldView.lease_id });
      if (a && !a.network && a.status >= 200 && a.status < 300) return true;
      if (a && !a.network && (a.status === 410 || a.status === 404)) return false;
      return run.oldEnd ? false : null;
    },
    adopt: (reply) => adoptLease(run, reply, pick),
    checkout: (l) => checkoutLease(l),
    cardSwap: (l, co) => (pick.adopt ? readerKeep(run, l, pick) : readerSwap(l, co)),
    rebind: (t) => seatCalls.room('rebind', { ticket: t }),
    ticketLive: (expS) => Number.isFinite(expS) && serverNow(handoff, Date.now()) < expS * 1000 - TICKET_MARGIN_MS,
    abandon: (l) => l.abandon(),
  };
}
// A horse was chosen: exactly the browser seat's outcomes (mp-seat.js changeTo): done, kept, leave, aborted.
async function changeTo(pick) {
  try { return await changeToRun(pick); } finally { otherHorseAfterChange(); }
}
async function changeToRun(pick) {
  if (swapRun || seatEnding() || !chooser || !seatCalls || !pick || (pick.adopt && !Number.isSafeInteger(pick.fromN))) return { outcome: 'kept', words: SWAP_FALLBACK_TEXT };
  if (!pick.adopt && cardInPlay()) { const words = SWAP_TEXT.cardIn(horseNow()); chooser.fail(words); return { outcome: 'kept', words }; }
  const run = { old: lobby, oldView: curView, session: null, view: null, step: null, oldEnd: null, newEnd: null };
  swapRun = run;
  state.swap = { to: pick.newHorse ? 'new' : 'horse', step: null, outcome: null, code: null, steps: [] };
  chooser.busy(SWAP_TEXT.working(pick.name));
  leaveBtn.disabled = true; // a Leave waits for the change (seconds; the room's own end still ends the seat)
  if (barLeave) barLeave.disabled = true;
  let r = null;
  try { r = await runHorseSwap(pick, swapDeps(run, pick)); } catch (err) {
    notePage(`horse change threw (${String(err && err.message ? err.message : err).slice(0, 60)})`);
    r = run.session ? { outcome: 'leave', code: 'threw', words: SWAP_TEXT.failed(pick.name), steps: [] } : { outcome: 'kept', code: 'threw', words: SWAP_FALLBACK_TEXT, steps: [] };
  }
  swapRun = null;
  state.swap = { ...state.swap, outcome: r.outcome, code: r.code || null, steps: r.steps };
  seatLog.add('change', `${r.outcome}${r.code ? ` ${r.code}` : ''}`);
  leaveBtn.disabled = false;
  if (barLeave) barLeave.disabled = false;
  if (r.outcome === 'aborted' || seatEnding()) { chooser.close(); return r; }
  if (r.outcome === 'kept') {
    if (run.oldEnd) { chooser.close(); leaseEnded(run.oldEnd); return r; }
    chooser.fail(r.words || SWAP_FALLBACK_TEXT);
    return r;
  }
  if (r.outcome === 'leave') {
    chooser.close();
    notePage(`horse change not finished (${String(r.code || 'refused').slice(0, 40)})`);
    // The seat ends here (mp-seat.js endRoomSeat 'swap'): the room is told the seat is done (it settles the card and
    // takes the station back), and the page goes back with the change's own words; the link's close does not reconnect.
    state.endCause = 'swap';
    state.phase = 'dropped';
    sendCtl(T.close, utf8('finish'));
    backToLobby(r.words || SWAP_TEXT.lost);
    return r;
  }
  state.changes = (state.changes || 0) + 1;
  chooser.close();
  if (run.newEnd) { leaseEnded(run.newEnd); return r; }
  // (A kept foal: its save may have landed already, and then its own line is up.)
  const words = pick.adopt ? SWAP_TEXT.doneAdopt : r.newHorse ? SWAP_TEXT.doneNew : SWAP_TEXT.done(pick.name);
  if (!pick.adopt || (state.newHorse && !state.newHorse.created && !state.newHorse.refused)) say(words);
  if (!pick.adopt) reinsertAfterChoice();
  return { ...r, words };
}
// ---- PHONE LINK (PLAN 9.6; the lobby's api/room/phone-link): the cabinet seat's "load from your phone". The seat asks
// the lobby for a short lived code for its lease and shows its QR (the lobby's /room-phone-qr page, so this page needs
// no QR code of its own). The phone opens the member's stable, signs in as the member, and taps a horse; the pick is
// queued at the lobby, this page finds it (PHONE_POLL_MS) and makes the change with its own Change horse above, then
// tells the phone how it went, in the same words this seat shows. A code is for one lease: after a change it ends. ----
const PHONE_API = '/api/room/phone-link';
const PHONE_POLL_MS = 3000;
// The page's own words for Phone link (PENDING John R Reeves III, MHA's approval); a change says what it says above.
const PHONE_TEXT = Object.freeze({
  asking: 'Getting your code...',
  ready: (code) => `Your code is ${code}. It works for 10 minutes.`,
  notYet: 'Phone link works once your seat has your horse.',
  failed: 'The code could not be made. Try again in a moment.',
  tooMany: 'That is a lot of codes this hour. Try again later.',
  same: (name) => `${name} is already in this seat.`,
  notOffered: 'That horse cannot come to this seat now. Nothing was changed.',
});
let phone = null; // { code, lease, exp, timer, busy }
// An answer the lobby did not take (no network): sent again on the next look; the change itself is never run twice (the
// lobby handed the pick out once: picked -> taking).
let phoneAckOwed = null;
function phoneOpen() { const d = document.getElementById('phone-ask'); return !!d && !d.hidden; }
async function phoneCall(body) {
  try {
    const r = await fetch(PHONE_API, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-cabinet-token': handoff.room_token }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, body: j && typeof j === 'object' ? j : {} };
  } catch { return { status: 0, body: {} }; }
}
function phoneStop() { if (phone && phone.timer) clearInterval(phone.timer); phone = null; }
async function phoneAck(lease, pick, ok, note) {
  const body = { action: 'ack', lease_id: lease, code: pick.code, card_id: pick.card_id, ok, note: note || null };
  const r = await phoneCall(body);
  phoneAckOwed = r.status === 200 || (r.status >= 400 && r.status < 500) ? null : body;
}
// Is the member busy with another panel? A phone pick then waits for the next look.
function seatBusyElsewhere() {
  return (leaveAsk && !leaveAsk.hidden) || noteOpen() || (reportSheet && reportSheet.isOpen()) || (controlsPanel && controlsPanel.isOpen());
}
// One look at the lobby for a pick, and the change if there is one.
async function phonePoll() {
  const p = phone;
  if (!p || p.busy) return;
  if (phoneAckOwed) { p.busy = true; try { const r = await phoneCall(phoneAckOwed); if (r.status === 200 || (r.status >= 400 && r.status < 500)) phoneAckOwed = null; } finally { p.busy = false; } return; }
  if (seatEnding() || Date.now() > p.exp || !curView || curView.lease_id !== p.lease) { phoneStop(); return; }
  // A change, the chooser, or another panel: the pick stays at the lobby for the next look.
  if (swapRun || chooserAsking || (chooser && chooser.isOpen()) || seatBusyElsewhere()) return;
  p.busy = true;
  try {
    const r = await phoneCall({ action: 'poll', lease_id: p.lease });
    const pick = r.status === 200 && r.body.pick && typeof r.body.pick.card_id === 'string' ? r.body.pick : null;
    if (!pick || phone !== p) return;
    seatLog.add('phone', 'pick');
    const name = typeof pick.name === 'string' && pick.name ? pick.name : 'your horse';
    if (curView.horse_id && pick.card_id === String(curView.horse_id).toLowerCase()) { await phoneAck(p.lease, pick, true, PHONE_TEXT.same(horseNow())); return; }
    if (state.otherHorse) { await phoneAck(p.lease, pick, false, OTHER_HORSE_CHECK_TEXT(horseNow())); return; }
    if (!canChangeNow()) { await phoneAck(p.lease, pick, false, CHANGE_NOT_YET_TEXT); return; }
    if (cardInPlay()) { const w = SWAP_TEXT.cardIn(horseNow()); say(w); await phoneAck(p.lease, pick, false, w); return; }
    // The change runs in the chooser's panel, as a pick there does, so the seat shows what is happening. The list is
    // asked as the Change horse button asks it: one ask at a time, the game's input held meanwhile.
    let a = null;
    let chosen = null;
    chooserAsking = true;
    if (seatInput) seatInput.hold('change-ask', true);
    let opened = false;
    try {
      try { a = await askHorses(); } catch { a = null; }
      // Anything that happened meanwhile: the seat ending, a change or a panel the member opened, the card going in.
      if (seatEnding() || phone !== p || swapRun || (chooser && chooser.isOpen()) || seatBusyElsewhere() || !curView || curView.lease_id !== p.lease) { await phoneAck(p.lease, pick, false, SWAP_FALLBACK_TEXT); return; }
      if (cardInPlay()) { await phoneAck(p.lease, pick, false, SWAP_TEXT.cardIn(horseNow())); return; }
      if (!a || !a.view || !a.view.ok) { await phoneAck(p.lease, pick, false, SWAP_TEXT.lobbyUnreachable); return; }
      const row = a.view.rows.find((x) => x.kind === 'horse' && x.pick && String(x.pick.horseId).toLowerCase() === pick.card_id);
      if (!row || row.disabled) { await phoneAck(p.lease, pick, false, a.view.lead || PHONE_TEXT.notOffered); return; }
      setPhone(false);
      chooser.open(a.view);
      opened = true;
      chosen = row.pick || { horseId: pick.card_id, name };
    } finally {
      chooserAsking = false;
      if (seatInput) { if (opened) seatInput.hold('change-ask', false); else seatInput.unholdWhenIdle('change-ask'); }
    }
    const out = await changeTo(chosen);
    const ok = !!out && out.outcome === 'done';
    // A finished change ended this code's lease: the answer goes with the old lease (still this seat's member).
    await phoneAck(p.lease, pick, ok, out && out.words ? out.words : null);
    // The code ends with the old lease, so its answer is sent here until the lobby takes it (a few tries).
    for (let i = 0; ok && phoneAckOwed && i < 3; i++) { await wait(2000); const r = await phoneCall(phoneAckOwed); if (r.status === 200 || (r.status >= 400 && r.status < 500)) phoneAckOwed = null; }
    if (ok) { phoneAckOwed = null; phoneStop(); }
  } finally { p.busy = false; }
}
async function phoneStart() {
  const status = document.getElementById('phone-status');
  const qr = document.getElementById('phone-qr');
  const show = (t) => { if (status) { status.textContent = t || ''; status.hidden = !t; } };
  if (!curView || !lobby || state.phase === 'starting') { show(PHONE_TEXT.notYet); return; }
  if (phone && phone.lease === curView.lease_id && phone.exp - Date.now() > 60000) { show(PHONE_TEXT.ready(phone.code)); return; }
  phoneStop();
  if (qr) { qr.hidden = true; qr.removeAttribute('src'); }
  show(PHONE_TEXT.asking);
  const lease = curView.lease_id;
  const r = await phoneCall({ action: 'start', lease_id: lease });
  if (r.status !== 200 || typeof r.body.code !== 'string' || !/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.body.code)) { show(r.status === 429 ? PHONE_TEXT.tooMany : PHONE_TEXT.failed); return; }
  const exp = Date.parse(r.body.expires_at);
  phone = { code: r.body.code, lease, exp: Number.isFinite(exp) ? exp : Date.now() + 600000, timer: null, busy: false };
  phone.timer = setInterval(phonePoll, PHONE_POLL_MS);
  if (qr) { qr.src = `/room-phone-qr#code=${encodeURIComponent(phone.code)}`; qr.hidden = false; }
  show(PHONE_TEXT.ready(phone.code));
}
function setPhone(on) {
  const dlg = document.getElementById('phone-ask');
  if (!dlg) return;
  dlg.hidden = !on;
  if (seatInput) { if (on) seatInput.hold('phone', true); else seatInput.unholdWhenIdle('phone'); }
  if (on) phoneStart();
}
function startPhoneLink() {
  const btn = document.getElementById('phone-link');
  const close = document.getElementById('phone-close');
  if (!btn || !close || !handoff || typeof handoff.room_token !== 'string' || !chooser) return;
  btn.hidden = false;
  btn.addEventListener('click', () => { setMenu(false); setPhone(true); btn.blur(); });
  close.addEventListener('click', () => setPhone(false));
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && phoneOpen()) { e.preventDefault(); setPhone(false); } });
}
function startChangeHorse() {
  if (!handoff || !changeBtn) return;
  try {
    seatCalls = createSeatCalls({ handoff });
    // Under the cabinet seat page the list is drawn there, with each horse's card facts (room-seat-chooser.js
    // createFacadeChooser): the same calls, the same holds.
    const chooserCalls = {
      onPick: (p) => { changeTo(p); },
      onKeep: chooserKeep,
      onLeave: chooserKeep,
      onLeaveSeat: () => { chooserLeaveSeat(); },
      onOpen: () => { if (seatInput) seatInput.hold('chooser', true); }, onClose: () => { if (seatInput) seatInput.unholdWhenIdle('chooser'); },
    };
    chooser = facadeOn
      ? createFacadeChooser({ tell: (v) => facadeTell('chooser', { view: v }), ...chooserCalls })
      : createHorseChooser({ doc: document, root: document.getElementById('horse-ask'), ...chooserCalls });
  } catch (err) {
    chooser = null; seatCalls = null;
    notePage(`horse chooser not started (${String(err && err.message ? err.message : err).slice(0, 60)})`);
    return;
  }
  changeBtn.hidden = false;
  changeBtn.addEventListener('click', () => { setMenu(false); askChangeHorse(); changeBtn.blur(); });
  // The page going away mid change: the lease the lobby has just opened is closed on the way out, so the horse is free.
  window.addEventListener('pagehide', () => { if (swapRun && swapRun.session && !state.roomEnd) swapRun.session.abandon(); });
}

// ---- start ----
(async () => {
  if (metas.lobby) {
    if (!handoff) { state.phase = 'refused'; state.refused = intake && intake.status ? `hand-off ${intake.status}` : 'no hand-off'; say('Going back to the lobby...'); return; }
    if (!peek || peek.mode !== 'stream') { state.phase = 'refused'; state.refused = 'not a streamed seat ticket'; backToLobby('This seat is not a streamed seat.'); return; }
    if (facadeOn) {
      // Under the cabinet seat page: it has its own sound, main screen, layout, report and note. The horse change and
      // the card prompts stay here (shown when the cabinet page lifts the frame), and the lobby's card path.
      startMain();
      startChangeHorse();
      startLobby();
      facadeTell('ready', { phase: state.phase });
      return;
    }
    startSound();
    startMain();
    startPhonePage();
    startReport();
    startNote();
    startChangeHorse();
    startPhoneLink();
    startLobby();
    return;
  }
  startPhonePage();
  if (!peek || peek.mode !== 'stream' || !leaseId || !seatKey || !stub) { state.phase = 'refused'; state.refused = 'not a streamed seat ticket'; say('This link is not for a streamed seat.'); return; }
  try {
    const r = await stubCall('/seat/checkout', {});
    if (r.status !== 200 || !r.body.ok) throw new Error(r.body && r.body.error ? r.body.error : `checkout ${r.status}`);
    card = { b64: r.body.card_b64 || null, lastSeq: Number(r.body.last_seq) || 0 };
    state.card = { has: !!card.b64, lastSeq: card.lastSeq };
  } catch (err) { state.phase = 'refused'; state.refused = `checkout: ${err && err.message}`; say('Your card could not be checked out.'); return; }
  state.phase = 'connecting';
  say('Connecting to the room...');
  connect();
})();
