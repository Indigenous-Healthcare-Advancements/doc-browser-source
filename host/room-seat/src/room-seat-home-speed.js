// room-seat-home-speed.js: THE HOME SEAT's own speed reading (DOC Home, the local edition; the repository doc-home).
// John R Reeves III, MHA's decision of 2026-11-25 (play modes plan, decision 6): at home the room warns about a slow
// seat and never removes it (mp-seat-speed.js, warn only). This is the warning the player sees: the seat page reads
// its own board's speed and, while it is slow, says so and what to do. Pure: the caller passes the clock.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// THE MEASURE is the room's (mp-seat-speed.js): the board's frames per second of wall time, as a percent of 60. A
// board that needs more than a tick for a vblank is released on every other tick and reads 50 (the laptop on battery,
// 2026-11-25). The board posts a sample every `every` frames (mp-seat.js hashEvery, 300 by default: five seconds at
// full speed) with its frame number; the reading is the move of the frame number over the wall time between samples.
// A frame number that goes back (the board started again) starts the reading again.
//
// THE RULE: slow once the last spanS seconds (at least minS) read under slowPct; back once they read backPct or more
// (the gap keeps one hiccup from making the notice blink). The lab's rows (mp-seat-speed.js MEASURED): 90 still
// finished its race, 88 and below never did.

export const HOME_SPEED = Object.freeze({ slowPct: 90, backPct: 95, spanS: 20, minS: 10, fullHz: 60 });

export function createHomeSpeed(cfg = HOME_SPEED) {
  const looks = []; // { f, t }, oldest first
  let slow = false;
  function note(f, t) {
    if (!Number.isFinite(f) || !Number.isFinite(t)) return;
    const last = looks[looks.length - 1];
    if (last && (f < last.f || t < last.t)) looks.length = 0; // the board started again
    looks.push({ f, t });
    while (looks.length > 2 && t - looks[1].t >= cfg.spanS * 1000) looks.shift();
  }
  // The speed over what there is (at least minS), or null.
  function pct() {
    if (looks.length < 2) return null;
    const a = looks[0];
    const b = looks[looks.length - 1];
    const s = (b.t - a.t) / 1000;
    if (s < cfg.minS) return null;
    return Math.round((1000 * (b.f - a.f)) / (s * cfg.fullHz)) / 10;
  }
  // { pct, slow, changed }: changed is true on the look that turns slow on or off.
  function verdict() {
    const p = pct();
    const was = slow;
    if (p !== null) {
      if (!slow && p < cfg.slowPct) slow = true;
      else if (slow && p >= cfg.backPct) slow = false;
    }
    return { pct: p, slow, changed: slow !== was };
  }
  function reset() { looks.length = 0; slow = false; }
  return { note, pct, verdict, reset, isSlow: () => slow };
}

// The words (plain, no codes): what is wrong, what it does to the race, what to do.
export function homeSlowText(pct) {
  const p = Number.isFinite(pct) ? Math.max(1, Math.min(99, Math.round(pct))) : null;
  return `${p !== null ? `This window's game is running at ${p}% of full speed` : "This window's game is running slowly"}, so your horses fall behind in the race. Plug the PC in, close other programs, or play in fewer windows. You keep your seat.`;
}
