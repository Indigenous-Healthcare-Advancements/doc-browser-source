// core-pin.js: the room seat's core pin (M3 step 1d commit 2,
// docs/seat-1d-plan.md section 6). The board worker of a ROOM seat loads the
// core only through here: it fetches the glue and the wasm beside it
// (./core/, same origin), digests both with crypto.subtle, and refuses
// unless both equal the SHIPPED_CORE constants below. The glue is then
// imported from a blob: URL of the very bytes that were checked (never
// fetched a second time), and the checked wasm goes to the core as
// wasmBinary (with locateFile, so the glue never resolves a URL against the
// blob). Any throw on the way is a refusal ('throw'), never a stuck board.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The constants are the source of truth: no pin file is fetched, so a core
// copied before or without its pin file can never pass with freshly computed
// hashes, and there is no deploy order to get wrong. A future core change is
// a reviewed commit that changes these constants. doc-arcade's
// sync-pilot-game only copies the core and refuses on a mismatch with the
// same constants (A1).
// What the pin is for: an accidental or stale core mismatch (an old core left
// in a cache or a deploy, a wrong build copied, or a core built for other
// editions). It is NOT a
// guard against a same-origin attacker, who could replace both the core and
// this page.
// A future CSP needs script-src blob: (and worker-src as fits) for the glue.

import { EDITION_REGISTRY, editionDef } from './editions.js';

export const CORE_JS_FILE = 'flycast_libretro.js';
export const CORE_WASM_FILE = 'flycast_libretro.wasm';

/**
 * The shipped core: Flycast commit 2026f7f79 (doc-ops #1472, DOC II; doc-browser-source records the source), that is
 * 9f61211c3 (below) plus flycast/patches-linkbus2 0012 to 0016: upstream Flycast f6dead8c39 "naomi: derbyoc2 support.
 * fix eeprom mismatch with multiboard slaves." (0012) and 8542ff2dc4 "naomi network QoL improvements. fix jvs eeprom
 * regression" (0013), cherry-picked; the one-line rename that follows them in our net_handshake.cpp (0014); DOC II's
 * link tag 6, edition D2 (0015); and 9f61211c3's default EEPROM table kept (0016), so every board but a graphics
 * partner boots the same bytes as on 9f61211c3. Linked with the same host shims and recipe as 9f61211c3
 * (scripts/BUILD.md). What it changes: DOC II's main unit and its graphics partner run (the partner no longer sees the
 * network board, M3 off; it reads and writes no EEPROM file), every Derby set but DOC '99 gets the BR card reader
 * (DOC II's card initialises), and board0 of a " DERBY" multiboard pair reads and writes <game>-main.eeprom
 * (room-nvmem.js coreEepromPath). Lab gates on Smolcomp, 2026-12-03 (doc-ops #1472, core doc2upfix7): A, B, J99, RD
 * and J2K at 4 and 8 seats against 9f61211c3, board0 and every satellite hash-identical through f3600 (the partner
 * differs from f60, as intended); DOC II at 4 and 8 seats runs its races.
 * Before it: Flycast commit 9f61211c3, that is b3e207a43 (the five-board series of doc-browser-source tag
 * web-2026.11.05-1) plus flycast/patches-linkbus2/0011, which keeps the SH4 context block across setPlatform
 * (scripts/BUILD.md, change note 2026-11-28), linked with the host shims of the 2026-11-22 core (with the export
 * shim_nvmem_copy, which copies the battery memory out for the room server, room-nvmem.js). Earlier links:
 * b3e207a43 with shim_nvmem_copy, js a0b6f61a... wasm 428cc0cc... (2026-11-22); b3e207a43 without that export,
 * js d7bd2e87... wasm 6b4022ed... (web-2026.11.05-1).
 * editions: the registry ids a room seat may load this core for. B73 (release revcb2, doc-ops #1456) is on the list
 * with the same core: it links under B's tag 2, which this core already takes, and its session tag comes from its
 * own built image. The list changed, the core did not. RD (release revd, Rev D, doc-ops #1469) is on it the same way:
 * this core's linkbus already takes Rev D's tag 5 (b3e207a43, "linkbus: accept the J99 (3), J2K (4) and RD (5)
 * edition tags"), and Rev D runs its own stock files (derbyocw.zip), as DOC '99 does. J2K (release doc2k, DOC 2000,
 * doc-ops #1471) is on it the same way: the same linkbus takes its tag 4, it runs its own stock files (derbyo2k.zip),
 * and labs l4-4 and l4-8 ran DOC 2000 rooms of 4 and 8 seats on this core (field-map.js PROVED_ON tag 4).
 */
export const SHIPPED_CORE = Object.freeze({
  core: '2026f7f79',
  js: '61c6a28f8392dd455c81ae9e1f6e5c2e03474cdd70e829a767c32aceae435f30',
  wasm: 'ce8e9057a3a50de16cd33fd7b0fd42053205e8b0cc663c99600492701f8b11f6',
  editions: Object.freeze(['A', 'B', 'B73', 'J99', 'J2K', 'RD', 'D2', 'D2E']),
});
// The core before 2026f7f79 is 9f61211c3, js 2d863103... wasm 2cee5239... (doc-browser-source web-2026.12.03-3 records
// both in full; its rollback is that tag's core). Only the shipped core's two digests are written out here: doc-arcade's
// scripts/sync-room-seat.mjs refuses a served core-pin.js that carries any other file digest.

export async function sha256Hex(subtle, bytes) {
  const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

/**
 * The edition a room seat of this release runs: 'A' (revc), 'J99' (doc99), 'B' (revcb, the three-fix Rev C
 * Rebalanced), 'B73' (revcb2, the final D-073 Rebalanced, doc-ops #1456), 'RD' (revd, Rev D, doc-ops #1469) or 'J2K'
 * (doc2k, DOC 2000, doc-ops #1471), 'D2' (doc2, DOC II Japanese) or 'D2E' (doc2en, DOC II English; doc-ops #1472), or
 * null. B and B73 are built in page memory from the stock Rev C files, each from its own recipe (edition-b.js specFor);
 * RD, J2K, D2 and D2E run their own files (D2 and D2E both derbyoc2.zip, told apart by their game pin sets).
 */
export function releaseEdition(release) {
  return release === 'revc' ? 'A' : release === 'doc99' ? 'J99' : release === 'revcb' ? 'B' : release === 'revcb2' ? 'B73' : release === 'revd' ? 'RD' : release === 'doc2k' ? 'J2K' : release === 'doc2' ? 'D2' : release === 'doc2en' ? 'D2E' : null;
}

/**
 * The registry row a link tag names for a room release, or null. A tag can name more than one edition (B and B73
 * share tag 2), so the release decides: its own edition when that edition carries the tag, else the first row with
 * the tag (no release, or a release whose edition has another tag: the caller then refuses the mismatch).
 */
export function linkTagEdition(tag, release = null) {
  if (!Number.isInteger(tag)) return null;
  const own = editionDef(releaseEdition(release));
  if (own && own.linkTag === tag) return own;
  return EDITION_REGISTRY.find((e) => e.linkTag === tag) || null;
}

/**
 * The seat's edition, from the hand-off's release and the room's welcome:
 * { edition } or { refused } (a reason word). The welcome's link tag names
 * the edition (read together with the release, linkTagEdition); its release
 * must be the hand-off's, its game file that release's set, and the edition
 * the release's own.
 */
export function seatEdition(release, settings) {
  const want = release === 'revc' || release === 'revcb' || release === 'revcb2' ? 'drbyocwc' : release === 'doc99' ? 'derbyoc' : release === 'revd' ? 'derbyocw' : release === 'doc2k' ? 'derbyo2k' : release === 'doc2' || release === 'doc2en' ? 'derbyoc2' : null;
  if (!want) return { refused: 'release' };
  if (!settings || typeof settings !== 'object') return { refused: 'settings' };
  const def = linkTagEdition(settings.edition, release);
  if (!def) return { refused: 'edition' };
  if (def.release !== want) return { refused: 'edition' };
  if (settings.game !== `${want}.zip`) return { refused: 'game' };
  // The release names its edition: revc, doc99, revd, doc2k, doc2 and doc2en run their own files (doc2 and doc2en share
  // tag 6 and derbyoc2.zip; linkTagEdition reads the tag with the release; their rooms are apart by release, and config.mjs refuses one game path for both); revcb (B) and revcb2 (B73) are Rev C
  // Rebalanced, built in page memory from the stock Rev C files, each from its own recipe (edition-b.js; the seat
  // checks the rebuilt image against the room's session tag, which is what keeps a B room and a B73 room apart).
  if (def.id !== releaseEdition(release)) return { refused: 'build' };
  return { edition: def.id };
}

/**
 * Fetch and check the pinned core in `base` (a URL of the core folder)
 * against `pin` (SHIPPED_CORE): { ok: true, pin, glue, wasm } (the checked
 * bytes) or { ok: false, why } with why one of 'edition', 'fetch', 'js',
 * 'wasm', 'throw'.
 */
export async function checkCore({ base, edition, subtle, fetchFn = globalThis.fetch, pin = SHIPPED_CORE }) {
  if (!pin.editions.includes(edition)) return { ok: false, why: 'edition', pin };
  const get = async (name) => {
    const r = await fetchFn(new URL(name, base), { cache: 'no-store', credentials: 'same-origin' });
    if (!r || !r.ok) throw new Error(`core file ${name}: ${r ? r.status : 0}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  let glue;
  let wasm;
  try {
    glue = await get(CORE_JS_FILE);
    wasm = await get(CORE_WASM_FILE);
  } catch { return { ok: false, why: 'fetch', pin }; }
  try {
    if (await sha256Hex(subtle, glue) !== pin.js) return { ok: false, why: 'js', pin };
    if (await sha256Hex(subtle, wasm) !== pin.wasm) return { ok: false, why: 'wasm', pin };
  } catch { return { ok: false, why: 'throw', pin }; }
  return { ok: true, pin, glue, wasm };
}

/**
 * Load the pinned core: { ok: true, create, options } (create is the glue's
 * factory, options go into its Module argument) or { ok: false, why }.
 * makeUrl turns the checked glue bytes into a blob: URL; importFn imports it;
 * revokeUrl drops it once the import is done (a revoke that throws changes nothing).
 * Never throws: any throw is { ok: false, why: 'throw' }.
 */
export async function loadPinnedCore({ base, edition, subtle, importFn, makeUrl, revokeUrl = () => {}, fetchFn, pin = SHIPPED_CORE }) {
  let c;
  try { c = await checkCore({ base, edition, subtle, fetchFn, pin }); } catch { return { ok: false, why: 'throw', pin }; }
  if (!c.ok) return c;
  let url;
  try { url = makeUrl(c.glue); } catch { return { ok: false, why: 'throw', pin }; }
  let mod;
  let failed = false;
  try { mod = await importFn(url); } catch { failed = true; }
  try { revokeUrl(url); } catch { /* the import's outcome stands */ }
  if (failed || !mod || typeof mod.default !== 'function') return { ok: false, why: 'import', pin };
  // wasmBinary: the checked bytes; locateFile: the glue never builds a URL
  // against its blob: base (it would fetch nothing, the bytes are given).
  return { ok: true, create: mod.default, options: { wasmBinary: c.wasm, locateFile: (f) => f }, pin };
}
