// room-closing.js: DOC '99 rooms, L2 lease closing (doc-arcade
// docs/rooms/jp-close-grace.md, revision 9). What a
// lease reply says about closing, which clock applies, and when a seat must
// be ejected so its eject save lands before closing_until. Pure and
// browser-safe: the room server (tools/room-server/manager.mjs) uses it for
// its race, result and seat_ip replies, and a seat's lease client can use it
// for its heartbeat reply (same shape).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The reply shapes (section 5, section 8, and the lease route):
//   200 { ok: true, closing: true, closing_until, race_nonce, ... }     a heartbeat on a closing lease (never extended)
//   200 { ok: true, closing: true, do_not_enter: true, ... }            a race_enter while closing (recorded while_closing)
//   200 { ok: true, closing: true, closing_until, closing_reason }      seat_ip at the household cap ('ip_cap')
//   200 { ok: true, closing: true, closing_until, closing_reason, already: true }   a retried seat_ip
//   409 { ok: false, error: 'closing', closing_until }                  a lease already in closing (seat_ip at the cap, race_enter, checkout)
//   200 { ok: true, closing: true, closing_until }                      a double close
// And the cap signal, closing or not (section 3): eject_after_race: true on
// the race_enter reply and the heartbeat reply.

// G and H (section 5). closing_until from the reply is the only clock (section 5, "closing_until is the only clock");
// these are used only when a reply names no closing_until. G is per family (closeBudget below): 30 s on every release
// but the Japanese ones (what the live rooms run on), 90 s on a Japanese release (docs/seat-1d-plan.md section 11,
// ruling 3, 2026-11-09: at least twice the measured 33 s post-race write), counted from the room server's result report.
export const CLOSE_GRACE_S = 30;
export const JP_CLOSE_GRACE_S = 90;
export const INSERTED_HOLD_S = 600;
// THE JAPANESE ROOM RELEASES (the editions.js family 'jp' as room releases): their seats never press CARD, their
// game writes the card after every race it entered, and their lease may be L2 closing (doc-arcade
// docs/rooms/jp-close-grace.md). The room server keys its closing hint and its eject on this list (manager.mjs). DOC
// '99 (doc99) and DOC 2000 (doc2k, doc-ops #1471: its game writes the card after each race it entered, as DOC '99's).
// DOC II Japanese (doc2, doc-ops #1472) joins with the same Japanese room rules (approved by John R Reeves III, MHA,
// 2026-12-04). DOC II English (doc2en) is the same game with English text, so it takes the same room rules (John,
// 2026-12-06: "we need to make sure that all of our rooms operate the same").
export const JP_ROOM_RELEASES = Object.freeze(['doc99', 'doc2k', 'doc2', 'doc2en']);
export const isJpRelease = (release) => JP_ROOM_RELEASES.includes(String(release || ''));
// The save at a seat's end (section 4; section 11 for the Japanese games). No CARD is pressed on any game any more
// (section 11 (b), checklist item 1: in this core the press reloads the card), so the save is the same on every
// game: the board's last card look, the settle, the post.
export const CARD_FINAL_MS = 12000; // leave(): the board's last card look (its timeout, mp-seat.js)
export const LEAVE_SETTLE_MS = 300; // leave(): the last write reaches the link worker before the close
export const POST_MS = 3000; // the write and the close over the reliable channel, and the room's post
export const SAVE_MS = CARD_FINAL_MS + LEAVE_SETTLE_MS + POST_MS; // 15300
export const REVC_SAVE_MS = SAVE_MS; // the same save since the press went (kept for its readers)
// Every release but the Japanese ones keeps the live rooms' budget (the integrator, 2026-11-30: one lane's change must
// not move another game's behaviour): the save as it was budgeted with the old 11 s CARD wait, now slack.
export const EJECT_SAVE_MS = SAVE_MS + 11000; // 26300
// A Japanese game writes the card on its own about 33 to 39 s into PHASE 8 (the results) of every race the horse
// entered (lab run 4, Part 2). Bounded here at 45 s: ruling 3's line, past which the background tab lab check makes
// G twice the measured write.
export const POST_RACE_WRITE_MS = 45000;
// Section 11 (c), checklist items 4 and 7: a Japanese seat asked to leave with a race owed finishes that race, and
// its post-race write is the save: the write's bound, then the save's own.
export const FINISH_RACE_MS = POST_RACE_WRITE_MS + SAVE_MS; // 60300
// The room page lets the seat do its save for at most the grace, and never past closing_until less a margin; with a
// race still running the room server asks for the eject at its result, or at the latest the lead before
// closing_until (ejectDue). Every release but the Japanese ones: the grace is the save, the lead the save and the
// margin (the live numbers). A Japanese release: the grace runs to closing_until less the margin (the seat's own bound
// for its owed race: mp-seat.js finishRace), at most G less the margin, since the eject goes at the result and G
// counts from it; the lead is the owed race's write, the save and the margin.
export const DEADLINE_MARGIN_MS = 3000;
export const EJECT_GRACE_MAX_MS = EJECT_SAVE_MS; // 26300
export const EJECT_GRACE_MIN_MS = 2000;
export const EJECT_LEAD_MS = EJECT_SAVE_MS + DEADLINE_MARGIN_MS; // 29300
export const JP_EJECT_GRACE_MAX_MS = JP_CLOSE_GRACE_S * 1000 - DEADLINE_MARGIN_MS; // 87000
export const JP_EJECT_LEAD_MS = FINISH_RACE_MS + DEADLINE_MARGIN_MS; // 63300
// DOC 2000 (doc2k) writes later than DOC '99: lab L2 (doc-ops #1471, 2026-12-03) measured its post-race write 40.2 to
// 47.2 s into PHASE 8 (the race 5 write the latest, 46.7 and 47.2 s), past DOC '99's 45 s bound. Its own bound is 55 s
// (about 8 s over the latest measured write); its G stays 90 s, which still holds the owed race, the save and the
// margin. Every other release (DOC '99 included) keeps its numbers.
export const DOC2K_POST_RACE_WRITE_MS = 55000;
export const DOC2K_FINISH_RACE_MS = DOC2K_POST_RACE_WRITE_MS + SAVE_MS; // 70300
export const DOC2K_EJECT_LEAD_MS = DOC2K_FINISH_RACE_MS + DEADLINE_MARGIN_MS; // 73300
// THE BUDGETS BY FAMILY. graceS: G; saveMs: the seat's drain bound from its end (mp-seat.js ejectDrain, which keeps
// its own floor); ejectGraceMaxMs and ejectLeadMs as above. DOC 2000 (doc2k) is a Japanese release with its own
// later post-race write (DOC2K_EJECT_LEAD_MS above): the Japanese budget with that lead.
export const CLOSE_BUDGETS = Object.freeze({
  other: Object.freeze({ graceS: CLOSE_GRACE_S, saveMs: EJECT_SAVE_MS, ejectGraceMaxMs: EJECT_GRACE_MAX_MS, ejectLeadMs: EJECT_LEAD_MS }),
  jp: Object.freeze({ graceS: JP_CLOSE_GRACE_S, saveMs: SAVE_MS, ejectGraceMaxMs: JP_EJECT_GRACE_MAX_MS, ejectLeadMs: JP_EJECT_LEAD_MS }),
  doc2k: Object.freeze({ graceS: JP_CLOSE_GRACE_S, saveMs: SAVE_MS, ejectGraceMaxMs: JP_EJECT_GRACE_MAX_MS, ejectLeadMs: DOC2K_EJECT_LEAD_MS }),
});
// A room release's budget (unknown or absent: every other release's, the live numbers).
export const closeBudget = (release) => (String(release || '') === 'doc2k' ? CLOSE_BUDGETS.doc2k : isJpRelease(release) ? CLOSE_BUDGETS.jp : CLOSE_BUDGETS.other);

const HEX64 = /^[0-9a-f]{64}$/;
const at = (v) => {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

// closingFromReply(body, { nowMs, raceRunning }) -> null when the reply does
// not say closing, else
//   { untilMs, atMs, reason, raceNonce, raceRunning, doNotEnter, already, clock }
// clock names where untilMs came from: 'closing_until' (the reply), or the
// section 5 table when the reply names none: 'closing_at + G' (no race
// running) or 'closing_at + H' (a race running: entered, no result). Without
// closing_at the table starts from nowMs.
export function closingFromReply(body, { nowMs = Date.now(), raceRunning = false, release = null } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const closing = body.closing === true || body.error === 'closing' || body.code === 'closing';
  if (!closing) return null;
  const atMs = at(body.closing_at);
  const given = at(body.closing_until);
  const reason = typeof body.closing_reason === 'string' && /^[a-z_]{1,32}$/.test(body.closing_reason) ? body.closing_reason : null;
  const n = typeof body.race_nonce === 'string' ? body.race_nonce.toLowerCase() : '';
  const raceNonce = HEX64.test(n) ? n : null;
  // The heartbeat names the running race's nonce, or null (section 5).
  const running = raceRunning === true || raceNonce !== null;
  let untilMs = given;
  let clock = 'closing_until';
  if (untilMs === null) {
    untilMs = (atMs ?? nowMs) + (running ? INSERTED_HOLD_S : closeBudget(release).graceS) * 1000;
    clock = running ? 'closing_at + H' : 'closing_at + G';
  }
  return { untilMs, atMs, reason, raceNonce, raceRunning: running, doNotEnter: body.do_not_enter === true, already: body.already === true, clock };
}

// The cap signal (section 3): eject after this race, closing or not.
export const ejectAfterRace = (body) => !!body && typeof body === 'object' && body.eject_after_race === true;

// Two views of one lease's closing. A hint (hint: true, the seat's own
// report, the player's) is weaker than every value from this server's own
// lease call, computed or named: a server value after a hint is taken
// outright, and a hint never replaces a server value. Between two server
// values (or two hints) the newer wins when it names closing_until (the
// server's clock), and a computed deadline never replaces a named one,
// except that a do_not_enter race reply (the race runs; the server holds the
// seat to closing_at + H) never lowers the deadline below its own. Between
// two computed hints the earlier deadline stays (a hint without
// closing_until must not slide on every poll).
export function mergeClosing(prev, next) {
  if (!prev) return next;
  if (!next) return prev;
  if (prev.hint && !next.hint) return { ...next, reason: next.reason ?? prev.reason ?? null, atMs: next.atMs ?? prev.atMs ?? null, ejectNow: !!next.ejectNow, hint: false };
  if (next.hint && !prev.hint) return prev;
  const serverNext = next.clock === 'closing_until';
  const serverPrev = prev.clock === 'closing_until';
  let keep = serverPrev && !serverNext ? prev : next;
  if (next.doNotEnter && keep !== next && next.untilMs > keep.untilMs) keep = next;
  if (prev.hint && next.hint && !serverPrev && !serverNext && prev.untilMs <= next.untilMs) keep = prev;
  return { ...keep, reason: keep.reason ?? prev.reason ?? next.reason, atMs: keep.atMs ?? prev.atMs ?? next.atMs, ejectNow: !!(prev.ejectNow || next.ejectNow), hint: !!(prev.hint && next.hint) };
}

// The running race's result arrived while closing (section 5 table, row 3):
// closing_until = least(closing_at + H, now + G), unless the result reply
// itself names closing_until (then that, through mergeClosing). G is the
// release's (closeBudget).
export function afterResult(c, nowMs, release = null) {
  if (!c) return c;
  const hold = c.atMs !== null && c.atMs !== undefined ? c.atMs + INSERTED_HOLD_S * 1000 : c.untilMs;
  return { ...c, untilMs: Math.min(hold, nowMs + closeBudget(release).graceS * 1000), raceRunning: false, clock: c.clock === 'closing_until' ? 'least(closing_at + H, result + G)' : c.clock };
}

// When the seat must be ejected. With a race running the eject waits for its
// result (the race's post-race write is the save, section 11 (c)), or until
// closing_until less the eject lead, whichever is first; with none it is now.
// ejectNow (L1's closed: the lease is closed already, nothing waits for a
// save) is at once. The lead is the release's (closeBudget).
export function ejectDue(c, { raceRunning, nowMs, release = null }) {
  if (!c) return false;
  if (c.ejectNow) return true;
  if (!raceRunning) return true;
  return nowMs >= c.untilMs - closeBudget(release).ejectLeadMs;
}

// How long the room page lets the seat do its own save before it ends the
// seat itself: to closing_until less the margin (a Japanese seat finishes its
// owed race first, mp-seat.js finishRace), within the grace's bounds. With no
// closing (the cap's eject after race), the whole grace. The bounds are the
// release's (closeBudget).
export function ejectGraceMs(c, nowMs, release = null) {
  const max = closeBudget(release).ejectGraceMaxMs;
  const left = c ? c.untilMs - nowMs - DEADLINE_MARGIN_MS : max;
  return Math.max(EJECT_GRACE_MIN_MS, Math.min(max, Math.floor(left)));
}

// Batch 1: the room seat's notice for a closing room or a last race (mp-seat.js showClosingNotice). c is the seat's
// state.leaseClosing ({ until, reason, ejectAfterRace, closing } or null). jp: a Japanese seat, whose cap signal
// alone says nothing to the member: its horse stays in after the stint cap (docs/plans 01-doc99 decision 5, approved:
// the post-race card is saved by the game's own write and the same horse goes on, as a cabinet's eject then insert),
// so "your card comes out" would not be true.
export function closingNoticeText(c, fmt = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), { jp = false } = {}) {
  if (!c) return '';
  if (c.closing) {
    const t = c.until ? Date.parse(c.until) : NaN;
    return `This room is closing${Number.isFinite(t) ? ` at ${fmt(t)}` : ' soon'}. Finish your race; your card is saved and you go back to the rooms.`;
  }
  if (c.ejectAfterRace && !jp) return 'This is your last race on this seat. Your card comes out and is saved after it.';
  return '';
}

// THE ROOM RESTART (the community pilot, 2026-11-24; approved by John R Reeves III, MHA). A room whose master board
// is stuck at a race build is restarted by the room server (mp-room.js hang watchdog, tools/room-server/manager.mjs).
// Before the room stops its hub it tells every seat, through the control message a seat already takes (T.eject, with
// this reason in place of 'closing'), so the seat page can say so at once, save what it still owes on its live
// lease, and go back to its return_path with a one-shot note for the lobby. The seat closes NO lease for this: a
// seat's own close is 'seat_closed' (a leave), and the no-fault endings are the room server's alone. The room page
// marks each told seat as ended by the room (mp-room-return.js markRoomEnd, why room_restart), and the room server
// closes its lease 'server_closed' after any owed 'server_lost' (doc-arcade docs/rooms/mid-race-leave.md: no fault,
// no rest, and a race with still no result is void).
export const ROOM_RESTART_REASON = 'restarting';
// The seats are told this long before the hub stops (their save queues post in that time).
export const ROOM_RESTART_NOTICE_MS = 5000;
// The build hang with no station changed: the restart is asked this long after the hang was seen (the hang dump's
// second sample is 5 s after it, its answers at most 3 s more).
export const HANG_FAST_RESTART_MS = 20000;
export const ROOM_RESTART_TEXT = 'The room is restarting. Your horse is safe. You will go back to the lobby in a moment; join again in about a minute.';
// The note for the lobby (doc-arcade lib/roomSeatHandoff takeRoomRestartNote): the time it was set, in sessionStorage
// (per tab, same origin, never a URL), read once and removed there. The lobby's words for it: "The room restarted.
// Your horse is as it was after its last saved race. You can join again now."
export const ROOM_RESTART_NOTE_KEY = 'doc.roomRestartNote';
export function markRoomRestartNote(now = Date.now(), storage = (() => { try { return globalThis.sessionStorage || null; } catch { return null; } })()) {
  if (!storage) return false;
  try { storage.setItem(ROOM_RESTART_NOTE_KEY, String(now)); return true; } catch { return false; }
}
// EVERY OTHER SEAT END (the first visit of 2026-11-24: a seat the room ended after 90 s went back to the lobby with its
// words in the status line for four seconds, which nobody saw). The seat page leaves a one-shot note for its way
// back at every end, the restart note's pattern: "<code>:<time>" in sessionStorage. The code names the end (the
// page's own why, or 'files': no game files were chosen); the lobby has the words (doc-arcade lib/roomSeatHandoff
// takeRoomSeatEndNote), and a code it does not know gets a plain line.
export const SEAT_END_NOTE_KEY = 'doc.roomSeatEndNote';
export function markSeatEndNote(code, now = Date.now(), storage = (() => { try { return globalThis.sessionStorage || null; } catch { return null; } })()) {
  if (!storage || !/^[a-z_]{1,24}$/.test(String(code))) return false;
  try { storage.setItem(SEAT_END_NOTE_KEY, `${code}:${Math.floor(now)}`); return true; } catch { return false; }
}
// THE ROOM WENT AWAY WHILE THE SEAT WAITED (2026-11-24): a seat page that was linked to its room but had no station
// yet (choosing its game files, or waiting for the race in progress) when the room or the room server restarted.
// Its note's code; the lobby's words: "The room restarted while you were waiting. You can join again now."
export const SEAT_WAITING_END_CODE = 'waiting_restart';
// THE SEAT THAT CANNOT KEEP UP, AND THE OPERATOR'S END (the community pilot, 2026-11-24; asked for by John R Reeves III,
// MHA). The room ends one seat and says why with the control message a seat already takes (T.eject) and one of these
// reasons in place of 'closing':
//   'slow'      the seat's board does not run at full speed (the room's speed test, mp-seat-speed.js): either it was
//               not handed its station (the gate, while it waited on its shadow link), or it lost it (the watch);
//   'operator'  the operator ended this one seat (the room server's debug port, POST /rooms/debug/end-seat).
// The seat page says the words at once, saves what it still owes on its live lease, and goes back to its return_path
// with a one-shot note for the lobby (markSeatEndNote, the codes below; the lobby has the same words). As for the
// restart, the seat closes NO lease for this: a seat that held its station is marked as ended by the room
// (mp-room-return.js markRoomEnd, why slow_seat or operator_end) and the room server closes its lease
// 'server_closed' (no fault, no rest, a race with no result is void; card saves already made stay made). A seat that
// never held the station gives its place back itself, as every seat that ends while it waits does.
export const SEAT_SLOW_REASON = 'slow';
export const SEAT_OPERATOR_REASON = 'operator';
// One note for the gate and for the watch (John R Reeves III, MHA: the same note).
// The words (0.9.6 version test, 2026-12-21: the old words blamed the player's device and Wi-Fi on a wired office PC,
// where the room's own load is as likely): what happened, that it costs nothing (the room server closes a refused
// seat's lease server_closed: no cooldown; a seat the watch removes is closed so too), and what to do.
export const SEAT_SLOW_TEXT = 'The game could not keep full speed on this seat, so you were not seated. No cooldown applies and your horse is as it was. Please try again in a moment.';
export const SEAT_OPERATOR_TEXT = 'An operator ended your seat.';
// The lobby's note codes (room-closing.js markSeatEndNote: lower case letters and underscores, at most 24).
export const SEAT_SLOW_NOTE = 'slow_device';
export const SEAT_OPERATOR_NOTE = 'operator_end';
// WHAT THE ROOM CAN DO (0.9.7, 2026-12-21): the room's welcome announces it (welcome.caps), so a newer seat page
// served by the site against an older room server (the house tree) keeps that room's own behaviour. A welcome
// with no caps (an older room) offers none of them.
//   slowClose: the room server closes a speed-gate refused seat's lease itself (manager.mjs slowRefusedClose), so the
//     page does not close it; without it the page closes the lease 'abandon' as before.
//   streamHere: the room counts a streamed seat's "I'm here" (T.streamHere); without it the page sends nothing.
export const ROOM_CAPS = Object.freeze({ slowClose: true, streamHere: true });
export function roomCapOf(welcome, name) {
  const caps = welcome && typeof welcome === 'object' ? welcome.caps : null;
  return !!(caps && typeof caps === 'object' && caps[name] === true);
}
// THE SEAT WHOSE OWN GAME LOST THE NETWORK (DOC Home, 2026-11-27; doc-home spike/NOTES.md 21 and 24): 'network', a
// seat on its shadow link whose game already shows a network error (its report's net_err). Handed the station it
// would never race (its station goes stale, it is never entered), so it is not seated and can join again. Seen when
// the seat's page is held back (a covered or minimized window, a PC saving power on battery) or too slow. No window
// advice (John R Reeves III, MHA, 2026-11-29, "Drop it there too"): a browser seat's hidden window shows in its title
// instead (room-seat-handoff.js hiddenSeatTitle), with the lobby's line (SEAT_END_NOTE_TEXT.seat_network).
export const SEAT_NETWORK_REASON = 'network';
export const SEAT_NETWORK_TEXT = 'Your game lost the race network while it was getting ready, so you were not seated. Plug the computer in and join again.';
export const SEAT_NETWORK_NOTE = 'seat_network';
// THE FIELD FAULT (field rooms, 2026-11-28; docs/field-rooms-plan.md decision 3, John R Reeves III, MHA, option A: "a
// is okay"). One board runs every computer horse of a field room (mp-room-field.js). If it fails in a race, that race
// is void for everyone: the room ends each seat entered in it (mp-room.js endSeatByRoom, kind 'field'; markRoomEnd why
// field_fault: no fault, no rest, the horse as it was after its last saved race) and the seat goes back to the lobby,
// free to join again. The room keeps running, so the restart's words are not quite true; these are the fault's own.
// The seat page takes the reason as it takes the two above (roomEndOfSeat) and leaves the lobby its note.
export const SEAT_FIELD_REASON = 'field';
// Wording approved by John R Reeves III, MHA, 2026-11-28 ("wording okay"), with the lobby's line (doc-arcade
// lib/roomSeatHandoff SEAT_END_NOTE_TEXT.field_fault).
export const SEAT_FIELD_TEXT = 'A fault in the room stopped this race. It does not count: your horse is as it was after its last saved race. You will go back to the lobby in a moment and can join again.';
export const SEAT_FIELD_NOTE = 'field_fault';
// THE IDLE SEAT (2026-11-29; John R Reeves III, MHA chose "Free idle seats": "A seat that sits out 3 races in a row
// without entering is closed after the next race. Frees a forgotten tab quickly."). The room server counts, for each
// seated lease, the races in a row the master latched without it (manager.mjs, idle-seats.mjs). At the results of
// the race after the third, it ends the seat (mp-room.js idleEndSeat, endSeatByRoom kind 'idle'; markRoomEnd why
// idle_seat): no fault, no race charged, the lease closes server_closed. Never mid race: the seat is in no race and
// the end comes at a results screen. A seat page that did not name this reason in its hello is never ended for it
// (an older page would take a reason it does not know as the closing eject).
export const SEAT_IDLE_REASON = 'idle';
// Wording approved by John R Reeves III, MHA, 2026-11-29 ("Approve as written"), with the lobby's line (doc-arcade lib/roomSeatHandoff
// SEAT_END_NOTE_TEXT.idle_seat).
export const SEAT_IDLE_TEXT = 'Your seat sat out four races in a row, so it was freed for other players. Your horse is unchanged. You will go back to the lobby in a moment and can join again.';
export const SEAT_IDLE_NOTE = 'idle_seat';
// The warning before it (mp-wire.js T.notice kind 'idle'; 2026-12-06, wording delegated to Claude by John R Reeves III,
// MHA): the cabinet's "Still there?", in the room's own rule (races sat out, not time).
export const SEAT_IDLE_WARN_TEXT = (races) => `Still there? Your seat has sat out ${Number.isInteger(races) && races > 0 ? races : 'several'} races in a row. Play the next race, or your seat is freed for other players when it ends.`;
/** A notice from the room (T.notice body), or null: { kind: 'idle', races } with races a whole number 0 to 99. */
export function seatNoticeOf(text) {
  let o = null;
  try { o = JSON.parse(String(text)); } catch { return null; }
  if (!o || typeof o !== 'object' || o.kind !== 'idle' || !Number.isInteger(o.races) || o.races < 0 || o.races > 99) return null;
  return { kind: 'idle', races: o.races };
}
// THE SEAT WHOSE GAME LOST THE NETWORK (2026-11-29; John R Reeves III, MHA, "Build both"): a seated seat whose own
// game has shown a network error (its seat report's net_err) for 30 s or more without a break, and whose station the
// master latched out of the race, is freed at that race's results (manager.mjs netlostStep, config networkSeatEnd;
// mp-room.js netlostEndSeat, endSeatByRoom kind 'netlost'; markRoomEnd why network_lost): no fault, no race charged,
// the lease closes server_closed. Its game cannot race until it is back on the network, and nothing else ends such a
// seat (the hang watchdogs watch the room's own boards; a DOC Home tester sat 4 minutes in NETWORK ERROR). Only a
// seat page that named this reason in its hello is freed for it (an older page would take it as the closing eject).
export const SEAT_NETLOST_REASON = 'netlost';
// Wording approved by John R Reeves III, MHA, 2026-11-29 ("Approve shorter": no window advice), with the lobby's line
// (doc-arcade lib/roomSeatHandoff SEAT_END_NOTE_TEXT.seat_netlost).
export const SEAT_NETLOST_TEXT = 'Your game lost its connection to the race and sat out a race, so your seat was freed for other players. Your horse is unchanged. You will go back to the lobby in a moment and can join again.';
export const SEAT_NETLOST_NOTE = 'seat_netlost';
// THE STREAMED SEAT KILL SWITCH (doc-ops #1481, PLAN 9.3; the room server's stream-switch.mjs): when streamed seats
// are switched off, every streamed seat is ended as the operator ends one (markRoomEnd why operator_end: no fault, no
// race charged, the lease closes server_closed), and told these words if its page named the reason in its hello (any
// other is told the operator's). Wording approved by John R Reeves III, MHA, 2026-12-05.
export const SEAT_STREAM_OFF_REASON = 'stream_off';
export const SEAT_STREAM_OFF_TEXT = 'Streamed seats are closed for now. Your horse is as it was after its last saved race.';
export const SEAT_STREAM_OFF_NOTE = 'stream_off';
// What a seat page does with an eject reason of this kind: { note, text } or null (any other reason).
export function roomEndOfSeat(reason) {
  if (reason === SEAT_SLOW_REASON) return { note: SEAT_SLOW_NOTE, text: SEAT_SLOW_TEXT };
  if (reason === SEAT_OPERATOR_REASON) return { note: SEAT_OPERATOR_NOTE, text: SEAT_OPERATOR_TEXT };
  if (reason === SEAT_NETWORK_REASON) return { note: SEAT_NETWORK_NOTE, text: SEAT_NETWORK_TEXT };
  if (reason === SEAT_FIELD_REASON) return { note: SEAT_FIELD_NOTE, text: SEAT_FIELD_TEXT };
  if (reason === SEAT_IDLE_REASON) return { note: SEAT_IDLE_NOTE, text: SEAT_IDLE_TEXT };
  if (reason === SEAT_NETLOST_REASON) return { note: SEAT_NETLOST_NOTE, text: SEAT_NETLOST_TEXT };
  if (reason === SEAT_STREAM_OFF_REASON) return { note: SEAT_STREAM_OFF_NOTE, text: SEAT_STREAM_OFF_TEXT };
  return null;
}
// WHICH SEAT PAGES KNOW A REASON. A seat page from before the field fault takes an eject reason it does not know as
// the closing eject (mp-seat.js: its card leave, closed as a finish), which a field fault must never be. So a seat
// page names the room end reasons it has its own words for (SEAT_END_REASONS) in the hello its link worker sends
// (mp-seat.js gives them in the link's init; mp-seat-link-worker.js puts them in each hello, a relink's too), the
// room's link worker passes them on cleaned (seatEndReasons), and the room page keeps them with the seat (mp-room.js
// s.seatEnds). The room sends SEAT_FIELD_REASON only to a seat that named it; any other seat (an older page names
// none) is told the restart, whose words every seat page has (fieldEndReason). MP_BUILD does not change for this.
export const SEAT_END_REASONS = Object.freeze([ROOM_RESTART_REASON, SEAT_SLOW_REASON, SEAT_OPERATOR_REASON, SEAT_FIELD_REASON, SEAT_IDLE_REASON, SEAT_NETLOST_REASON, SEAT_STREAM_OFF_REASON]);
// A hello's list as it came over the link, cleaned: at most SEAT_END_REASONS_MAX names, each as an eject reason goes
// (here lower case letters and underscores, at most 40), no repeats. Anything else is none.
export const SEAT_END_REASONS_MAX = 16;
export function seatEndReasons(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const r of v.slice(0, SEAT_END_REASONS_MAX)) if (typeof r === 'string' && /^[a-z_]{1,40}$/.test(r) && !out.includes(r)) out.push(r);
  return out;
}
// The reason a field fault is told with: its own to a seat whose hello named it, else the restart's.
export function fieldEndReason(ends) {
  return Array.isArray(ends) && ends.includes(SEAT_FIELD_REASON) ? SEAT_FIELD_REASON : ROOM_RESTART_REASON;
}
// May the room end this seat as idle? Only a seat whose hello named the idle reason (it has the words); any other is
// left seated (no other words fit, and an unknown reason would be its closing eject).
export function idleEndKnown(ends) {
  return Array.isArray(ends) && ends.includes(SEAT_IDLE_REASON);
}
// May the room free this seat because its game lost the network? The same rule: only a seat whose hello named it.
export function netlostEndKnown(ends) {
  return Array.isArray(ends) && ends.includes(SEAT_NETLOST_REASON);
}
// The reason the kill switch's end is told with: its own to a seat whose hello named it, else the operator's.
export function streamOffReason(ends) {
  return Array.isArray(ends) && ends.includes(SEAT_STREAM_OFF_REASON) ? SEAT_STREAM_OFF_REASON : SEAT_OPERATOR_REASON;
}
// The room waits this long between telling a seat and ending its link, so the words arrive and the seat's own
// close and saves go first.
export const SEAT_ROOM_END_NOTICE_MS = 5000;
// Did a station change boards around this build? The filler reboots of the hang watchdog (its steps 1 and 2) were
// made for that case only; with no change they have never freed a stuck master (0 of 4 on the live room), so the
// room goes to its restart. slots: the room's stations ({ slot, owner, returnedMs, takenAt }); buildAt and
// nowPerf on the page clock (performance.now), nowWall the wall clock (takenAt is wall time). Returns the station
// numbers that changed (an empty list: none).
const HANG_CHANGING_OWNERS = new Set(['returning', 'opening', 'connecting', 'handing', 'broken']);
export function hangChangedStations(slots, { buildAt, nowPerf, nowWall, recentMs }) {
  const buildWall = nowWall - (nowPerf - buildAt);
  const out = [];
  for (const x of slots) {
    const changed = HANG_CHANGING_OWNERS.has(x.owner)
      || (Number.isFinite(x.returnedMs) && buildAt - x.returnedMs < recentMs)
      || (Number.isFinite(x.takenAt) && x.takenAt > 0 && buildWall - x.takenAt < recentMs);
    if (changed) out.push(x.slot);
  }
  return out;
}
