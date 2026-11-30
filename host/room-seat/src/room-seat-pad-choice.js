// room-seat-pad-choice.js: A CONTROLLER PER WINDOW (DOC Home, home mode only; doc-home docs/PHASE-1.md step 4). Today a
// seat plays with the first standard controller, so two DOC Home windows on one PC both read controller 1. Here each
// window plays with ONE chosen controller: the first one pressed in that window that no other DOC Home window holds,
// remembered for this window (sessionStorage: a reload keeps it, another window has its own), and claimed in a list the
// windows share (localStorage, refreshed every second, a claim older than CLAIM_STALE_MS is free again), so two windows
// never take the same controller. A window behind another still reads its controller while it can be seen (doc-home
// spike/NOTES.md 34). Written by Claude (Claude Code) for John R Reeves III, MHA, 2026-11-29.
//
// createPadChoice({ win, session, shared, now, random }): { pick(pads), current(pads), chosen(), forget(), stop() }
//   pick(pads): navigator.getGamepads()'s list in, an array of at most the one chosen pad out (input-map.js then makes
//     it port 0). Before a choice: the first standard pad with a button down that no other live window claims becomes
//     this window's; until then, an empty list (the game reads no controller).
//   current(pads): the chosen pad if connected, else null (the Controls panel shows and maps this one).
//   forget(): no controller chosen (the next pad pressed is chosen again); the claim goes.

export const PAD_CHOICE_KEY = 'doc.padChoice';
export const PAD_WINDOW_KEY = 'doc.padWindow';
export const PAD_CLAIMS_KEY = 'doc.padClaims';
export const CLAIM_REFRESH_MS = 1000;
export const CLAIM_STALE_MS = 5000;

const readJson = (store, key) => { try { const t = store && store.getItem(key); return t ? JSON.parse(t) : null; } catch { return null; } };
const writeJson = (store, key, v) => { try { if (store) store.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };
const usable = (p) => !!(p && p.connected && p.mapping === 'standard');
const pressed = (p) => Array.from(p.buttons || []).some((b) => b && (b.pressed || b.value > 0.5));
const same = (a, b) => !!(a && b && a.index === b.index && a.id === b.id);

// win: the page; its sessionStorage (this window's choice) and localStorage (the claims the windows share) are used when
// session and shared are not given. The seat page passes only win and so names no storage itself.
export function createPadChoice({ win = null, session, shared, now = () => Date.now(), random = Math.random } = {}) {
  if (session === undefined) { try { session = win ? win.sessionStorage : null; } catch { session = null; } }
  if (shared === undefined) { try { shared = win ? win.localStorage : null; } catch { shared = null; } }
  let me = readJson(session, PAD_WINDOW_KEY);
  if (typeof me !== 'string' || !me) { me = `w${Math.floor(random() * 1e9).toString(36)}${now().toString(36)}`; writeJson(session, PAD_WINDOW_KEY, me); }
  let choice = readJson(session, PAD_CHOICE_KEY);
  if (!choice || !Number.isInteger(choice.index) || typeof choice.id !== 'string') choice = null;
  let lastClaim = -Infinity;

  const claims = () => { const c = readJson(shared, PAD_CLAIMS_KEY); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; };
  const othersHold = (pad) => {
    const t = now();
    return Object.entries(claims()).some(([w, c]) => w !== me && c && t - c.at < CLAIM_STALE_MS && same(c, pad));
  };
  function claim(force = false) {
    const t = now();
    if (!force && t - lastClaim < CLAIM_REFRESH_MS) return;
    lastClaim = t;
    const c = claims();
    for (const [w, v] of Object.entries(c)) if (!v || t - v.at >= CLAIM_STALE_MS) delete c[w];
    if (choice) c[me] = { index: choice.index, id: choice.id, at: t }; else delete c[me];
    writeJson(shared, PAD_CLAIMS_KEY, c);
  }
  // The chosen pad, unless another live window holds it now: a window hidden for longer than CLAIM_STALE_MS (no
  // animation frames, so no refresh) may have lost it to a press in another window, and then it yields (the doc-web
  // PR #45 review: otherwise both windows read one pad).
  function current(pads) {
    if (!choice || !pads) return null;
    const list = Array.from(pads).filter(usable);
    const p = list.find((x) => same(x, choice)) || list.find((x) => x.id === choice.id);
    return p && !othersHold(p) ? p : null;
  }
  function pick(pads) {
    if (choice) {
      const list = pads ? Array.from(pads).filter(usable) : [];
      const mine = list.find((x) => same(x, choice));
      if (mine && othersHold(mine)) { forget(); return []; }
      claim();
      const p = current(pads);
      return p ? [p] : [];
    }
    const list = pads ? Array.from(pads).filter(usable) : [];
    const p = list.find((x) => pressed(x) && !othersHold(x));
    if (!p) return [];
    choice = { index: p.index, id: p.id };
    writeJson(session, PAD_CHOICE_KEY, choice);
    claim(true);
    return [p];
  }
  function forget() {
    choice = null;
    try { if (session) session.removeItem(PAD_CHOICE_KEY); } catch { /* storage blocked */ }
    claim(true);
  }
  function stop() { if (choice) { const c = claims(); delete c[me]; writeJson(shared, PAD_CLAIMS_KEY, c); } }
  // Back in view: the claim is refreshed at once (timers and frames are held back while hidden). Closing: it goes.
  const onVisible = () => { try { if (choice && win && win.document && win.document.visibilityState === 'visible') claim(true); } catch { /* no document */ } };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('visibilitychange', onVisible);
    if (win.document && typeof win.document.addEventListener === 'function') win.document.addEventListener('visibilitychange', onVisible);
    win.addEventListener('pagehide', stop);
  }
  return { pick, current, chosen: () => (choice ? { ...choice } : null), forget, stop, window: me };
}
