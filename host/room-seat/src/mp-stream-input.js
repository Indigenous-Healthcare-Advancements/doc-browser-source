// mp-stream-input.js: the streamed seat's buttons on the wire (2026-11-26; mp-room-stream.js, mp-stream-seat.js).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A streamed seat runs no board: its buttons go to the station's board in the room. They travel on the link's
// unordered, no-retransmit frm channel (mp-rtc.js), so a message can be lost or come late. Each message carries
// the WHOLE held mask and a press counter per button (mod 256), so:
//   - the newest message always says what is held now (a lost one costs nothing once the next arrives);
//   - a counter that moved means that button was pressed, even when the message that carried the press was lost
//     and the button is already up again (a short whip tap is never lost). The room turns a moved counter into the
//     board's sticky bit (seat-feel.js), which the board takes before its next frame.
// The sender sends on every change, every HELD_EVERY_MS while anything is held, and every IDLE_EVERY_MS otherwise.
// The room keeps the newest sequence only. Pure: no network, no clock of its own.

export const PRESS_BUTTONS = 16; // the joypad's 16 ids (input-map.js JOYPAD)
export const PRESS_BODY_BYTES = 8 + PRESS_BUTTONS;
export const HELD_EVERY_MS = 33;
export const IDLE_EVERY_MS = 250;
// After this long with no message the room lets every button go (no stuck whip after a drop).
export const PRESS_SILENCE_MS = 1000;
// Ids a player may never set (input-map.js PLAYER_BLOCKED: Coin, Test, Service).
export const PRESS_BLOCKED_MASK = (1 << 2) | (1 << 14) | (1 << 15);
const BUTTONS_MASK = (1 << PRESS_BUTTONS) - 1;

// Body: u32 seq, u32 held mask, then one u8 press counter per button.
export function encodePress({ seq, mask, counters }) {
  const out = new Uint8Array(PRESS_BODY_BYTES);
  const v = new DataView(out.buffer);
  v.setUint32(0, seq >>> 0, true);
  v.setUint32(4, (mask & BUTTONS_MASK) >>> 0, true);
  for (let b = 0; b < PRESS_BUTTONS; b++) out[8 + b] = (counters[b] | 0) & 0xff;
  return out;
}

export function decodePress(body) {
  if (!body || body.length !== PRESS_BODY_BYTES) return null;
  const v = new DataView(body.buffer, body.byteOffset, body.length);
  const counters = new Array(PRESS_BUTTONS);
  for (let b = 0; b < PRESS_BUTTONS; b++) counters[b] = body[8 + b];
  return { seq: v.getUint32(0, true), mask: v.getUint32(4, true) & BUTTONS_MASK, counters };
}

// a is newer than b (sequence numbers wrap at 2^32).
export const seqNewer = (a, b) => ((a - b) | 0) > 0;

// The page's side: set(mask) with the buttons held now; due(now) says whether a message should go now (a change,
// or the repeat interval). message() returns the next message's fields and counts it as sent.
export function createPressSender({ now = () => performance.now() } = {}) {
  let mask = 0;
  let seq = 0;
  let changed = true;
  let lastAt = -Infinity;
  const counters = new Array(PRESS_BUTTONS).fill(0);
  const stats = { sent: 0, presses: 0 };
  return {
    set(next) {
      const m = (next & BUTTONS_MASK) >>> 0;
      const down = m & ~mask;
      for (let b = 0; b < PRESS_BUTTONS; b++) if (down & (1 << b)) { counters[b] = (counters[b] + 1) & 0xff; stats.presses++; }
      if (m !== mask) changed = true;
      mask = m;
    },
    // A press and release between two sends (a tap shorter than the send interval): the counter moves, the held
    // mask does not change.
    tap(bit) { if (bit >= 0 && bit < PRESS_BUTTONS) { counters[bit] = (counters[bit] + 1) & 0xff; stats.presses++; changed = true; } },
    due(t = now()) { return changed || t - lastAt >= (mask ? HELD_EVERY_MS : IDLE_EVERY_MS); },
    message(t = now()) { changed = false; lastAt = t; seq = (seq + 1) >>> 0; stats.sent++; return { seq, mask, counters: counters.slice() }; },
    get mask() { return mask; },
    get seq() { return seq; },
    stats,
  };
}

// The room's side: take(msg, t) applies the newest message (an older or repeated sequence is dropped): the held
// mask goes to write(mask) with the blocked ids removed, and every button whose counter moved goes to tap(bits) (the
// board's sticky bits). silent(t) lets every button go once PRESS_SILENCE_MS has passed with no message.
export function createPressApplier({ write, tap }) {
  // A fresh page's counters start at zero, so its first message's presses count; after a resume (relink) the first
  // message only sets the base (presses made while the link was down are not replayed).
  let last = { seq: 0, counters: new Array(PRESS_BUTTONS).fill(0) };
  let lastAt = null;
  let neutral = true;
  const stats = { taken: 0, stale: 0, presses: 0, perButton: new Array(PRESS_BUTTONS).fill(0), silences: 0, newestSeq: null };
  return {
    take(m, t) {
      if (!m) return false;
      if (last && !seqNewer(m.seq, last.seq)) { stats.stale++; return false; }
      let bits = 0;
      for (let b = 0; b < PRESS_BUTTONS; b++) {
        const d = last ? (m.counters[b] - last.counters[b]) & 0xff : 0;
        // A counter far ahead (more than half the ring) is not a run of presses but a reset: one press at most.
        const n = d === 0 ? 0 : d < 128 ? d : 1;
        if (n && !(PRESS_BLOCKED_MASK & (1 << b))) { bits |= 1 << b; stats.presses += n; stats.perButton[b] += n; }
      }
      const held = m.mask & ~PRESS_BLOCKED_MASK;
      write(held);
      if (bits) tap(bits);
      last = m;
      lastAt = t;
      neutral = held === 0;
      stats.taken++;
      stats.newestSeq = m.seq;
      return true;
    },
    silent(t) {
      if (lastAt === null || neutral || t - lastAt < PRESS_SILENCE_MS) return false;
      write(0);
      neutral = true;
      stats.silences++;
      return true;
    },
    // A new link (a resume): the counters start again from the page's next message.
    relink() { last = null; },
    stats,
  };
}

// ---- the picture and the card writes (mp-room-stream.js sends, mp-stream-seat.js reads) ----
export const STREAM_W = 640;
export const STREAM_H = 480;
// Lab marker (streammark=1): the newest press sequence the board could have taken before this frame (its low 16
// bits), as 16 squares across the bottom row (black 0, white 1), so the lab page can time press to picture. Never on
// a member's stream.
export const MARK_BITS = 16;
export const MARK_SIZE = 16;
export const MARK_Y = STREAM_H - MARK_SIZE;

// Body of T.streamWrite: u32 write number, u32 generation (0 for the card the board booted with), the card bytes.
export function encodeStreamWrite(n, gen, bytes) {
  const out = new Uint8Array(8 + bytes.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, n >>> 0, true);
  v.setUint32(4, (gen ?? 0) >>> 0, true);
  out.set(bytes, 8);
  return out;
}
export function decodeStreamWrite(body) {
  if (!body || body.length < 9) return null;
  const v = new DataView(body.buffer, body.byteOffset, body.length);
  return { n: v.getUint32(0, true), gen: v.getUint32(4, true), bytes: body.slice(8) };
}
// The lab marker's squares for a sequence number (pure, shared with the page's reader).
export function markBits(seq) { const out = []; for (let b = 0; b < MARK_BITS; b++) out.push(((seq >>> b) & 1) === 1); return out; }
