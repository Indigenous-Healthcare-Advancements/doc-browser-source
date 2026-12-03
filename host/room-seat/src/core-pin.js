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
 * The shipped core: Flycast commit 9f61211c3, that is b3e207a43 (the five-board series of doc-browser-source tag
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
  core: '9f61211c3',
  js: '2d86310335f8d720725945cf60b3574722892e7728a4362ef2406b4070bd21cb',
  wasm: '2cee5239ac556e69c451ced2ed55de28e3dfd2941a8d654431dbca751fc752f4',
  editions: Object.freeze(['A', 'B', 'B73', 'J99', 'J2K', 'RD']),
});

export async function sha256Hex(subtle, bytes) {
  const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

/**
 * The edition a room seat of this release runs: 'A' (revc), 'J99' (doc99), 'B' (revcb, the three-fix Rev C
 * Rebalanced), 'B73' (revcb2, the final D-073 Rebalanced, doc-ops #1456), 'RD' (revd, Rev D, doc-ops #1469) or 'J2K'
 * (doc2k, DOC 2000, doc-ops #1471), or null. B and B73 are built in page memory from the stock Rev C files, each from
 * its own recipe (edition-b.js specFor); RD and J2K run their own stock files.
 */
export function releaseEdition(release) {
  return release === 'revc' ? 'A' : release === 'doc99' ? 'J99' : release === 'revcb' ? 'B' : release === 'revcb2' ? 'B73' : release === 'revd' ? 'RD' : release === 'doc2k' ? 'J2K' : null;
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
  const want = release === 'revc' || release === 'revcb' || release === 'revcb2' ? 'drbyocwc' : release === 'doc99' ? 'derbyoc' : release === 'revd' ? 'derbyocw' : release === 'doc2k' ? 'derbyo2k' : null;
  if (!want) return { refused: 'release' };
  if (!settings || typeof settings !== 'object') return { refused: 'settings' };
  const def = linkTagEdition(settings.edition, release);
  if (!def) return { refused: 'edition' };
  if (def.release !== want) return { refused: 'edition' };
  if (settings.game !== `${want}.zip`) return { refused: 'game' };
  // The release names its edition: revc, doc99, revd and doc2k run stock files; revcb (B) and revcb2 (B73) are Rev C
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
