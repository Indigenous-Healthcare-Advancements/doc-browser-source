// mp-game-cache.js: LAB ONLY (multiplayer room M2). Opt-in cache of the two
// game files a lab seat page picked (cachegame=1 on mp-seat.html), so a
// later seat in the same browser profile does not need them picked again.
// The files stay on this machine: they go only into this page origin's own
// Origin Private File System (folder CACHE_DIR, apart from the player game's
// "roms" folder), with a record of each file's name, size and SHA-256. The
// record never leaves the browser and nothing here prints or logs it. No
// network code (test/policy.test.mjs).
// Before cached files are used, they pass the same checks a picked set
// does: the core's file-name and size rules (rom-store.js checkRomName,
// checkRomSize), the lab game set (lab-game-set.js pickLabGameSet: the
// edition's game file and naomi.zip), and the size and SHA-256 stored when
// they were cached, so a damaged or swapped copy is refused, not booted.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later

import { checkRomName, checkRomSize, ROM_DIR_NAME } from './rom-store.js';
import { pickLabGameSet } from './lab-game-set.js';
import { filesEditionOf } from './editions.js';

export const CACHE_DIR = 'mp-lab-game-cache';
export const CACHE_RECORD = 'cache.json';
const HEX64 = /^[0-9a-f]{64}$/;

async function sha256Hex(bytes, subtle) {
  const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
  let s = '';
  for (const b of d) s += b.toString(16).padStart(2, '0');
  return s;
}

function defaultGetRoot() {
  const nav = globalThis.navigator;
  if (!nav || !nav.storage || typeof nav.storage.getDirectory !== 'function') throw new Error('OPFS is not available in this browser');
  return nav.storage.getDirectory();
}

// The checks a set of [name, ArrayBuffer] pairs must pass to boot: exactly
// the edition's game file and naomi.zip, names and sizes the core accepts.
// Returns null when fine, or a short reason.
export function gameSetProblem(files, edition = 'A') {
  if (!Array.isArray(files) || files.length !== 2) return 'need exactly the game file and naomi.zip';
  for (const [name, bytes] of files) {
    const n = checkRomName(name);
    if (n) return `${n}`;
    const z = checkRomSize(bytes && bytes.byteLength);
    if (z) return `${z}`;
  }
  const names = files.map(([name]) => String(name).toLowerCase());
  const set = pickLabGameSet(names, edition);
  if (set.error) return set.error;
  if (!names.includes(set.game) || !names.includes('naomi.zip')) return `need ${set.game} and naomi.zip`;
  return null;
}

// THE PLAYER GAME'S OWN FILES, READ ONLY (the first visit of 2026-11-24). The player game on this origin keeps a
// member's game files in its own folder (rom-store.js ROM_DIR_NAME). A room seat with nothing cached may offer them:
// this looks for the named files there and returns them as File objects, or null when the folder or any of them is
// missing. It never creates, writes or removes anything, and what it returns passes the same checks as a picked set
// before it is used (mp-seat.js: the pick's own path).
export async function playerGameFiles(names, { getRoot = defaultGetRoot } = {}) {
  try {
    const d = await (await getRoot()).getDirectoryHandle(ROM_DIR_NAME, { create: false });
    const out = [];
    for (const n of names) {
      if (checkRomName(n)) return null;
      const f = await (await d.getFileHandle(n, { create: false })).getFile();
      if (checkRomSize(f.size)) return null;
      out.push(f);
    }
    return out;
  } catch { return null; }
}

// createGameCache({ getRoot, subtle }): getRoot returns the OPFS root
// (injectable for tests); subtle is Web Crypto's SubtleCrypto.
//
// ONE COPY PER FILES GROUP (2026-12-08): each group (editions.js filesFrom: A for Rev C and both Rebalanced
// editions, J99, J2K, RD, D2, D2E) keeps its own two files and record in its own folder, CACHE_DIR/<group>/, so
// a member who plays Rev C and then Rev D is not asked for the Rev C files again (before, one record served the
// whole cache and a pick for another version replaced it). The site's game files page (doc-arcade /game-files)
// writes the same layout. A record left at the top of CACHE_DIR by an older page is still read for its own group,
// and is removed when that group is stored again.
export const groupDirName = (edition) => { const g = filesEditionOf(edition); return g && /^[A-Z0-9]{1,8}$/.test(g) ? g : null; };

export function createGameCache({ getRoot = defaultGetRoot, subtle = globalThis.crypto && globalThis.crypto.subtle } = {}) {
  const top = async (create) => (await getRoot()).getDirectoryHandle(CACHE_DIR, { create });
  const groupDir = async (edition, create) => {
    const g = groupDirName(edition);
    if (!g) throw new Error('unknown edition');
    return (await top(create)).getDirectoryHandle(g, { create });
  };

  async function writeFile(d, name, data) {
    const h = await d.getFileHandle(name, { create: true });
    const w = await h.createWritable();
    try { await w.write(data); await w.close(); } catch (err) { if (typeof w.abort === 'function') await w.abort(); throw err; }
  }

  // files: [[name, ArrayBuffer], ...] that already passed gameSetProblem.
  async function store(files, edition = 'A') {
    const why = gameSetProblem(files, edition);
    if (why) throw new Error(`not cached: ${why}`);
    if (!subtle) throw new Error('not cached: no Web Crypto');
    const d = await groupDir(edition, true);
    const record = { v: 1, edition, files: [] };
    for (const [name, bytes] of files) {
      await writeFile(d, name, new Uint8Array(bytes));
      record.files.push({ name, size: bytes.byteLength, sha256: await sha256Hex(bytes, subtle) });
    }
    await writeFile(d, CACHE_RECORD, new TextEncoder().encode(JSON.stringify(record)));
    await dropLegacy(edition);
    return { names: record.files.map((f) => f.name) };
  }

  // An older page's single record at the top of CACHE_DIR, for this group only: its files are removed with it.
  async function legacyRecord(t, edition) {
    try {
      const rec = JSON.parse(await (await (await t.getFileHandle(CACHE_RECORD)).getFile()).text());
      return rec && filesEditionOf(rec.edition) === filesEditionOf(edition) ? rec : null;
    } catch { return null; }
  }
  async function dropLegacy(edition) {
    let t;
    try { t = await top(false); } catch { return; }
    const rec = await legacyRecord(t, edition);
    if (!rec) return;
    for (const f of Array.isArray(rec.files) ? rec.files : []) { if (f && !checkRomName(f.name)) { try { await t.removeEntry(f.name); } catch { /* gone */ } } }
    try { await t.removeEntry(CACHE_RECORD); } catch { /* gone */ }
  }

  async function readSet(d, edition) {
    let record;
    try { record = JSON.parse(await (await (await d.getFileHandle(CACHE_RECORD)).getFile()).text()); } catch { return { ok: false, reason: 'none' }; }
    const group = filesEditionOf(edition);
    if (!record || record.v !== 1 || !group || filesEditionOf(record.edition) !== group || !Array.isArray(record.files) || record.files.length !== 2) return { ok: false, reason: 'record' };
    if (!subtle) return { ok: false, reason: 'no Web Crypto' };
    const files = [];
    for (const f of record.files) {
      if (!f || checkRomName(f.name) || !Number.isInteger(f.size) || !HEX64.test(String(f.sha256))) return { ok: false, reason: 'record' };
      let bytes;
      try { bytes = await (await (await d.getFileHandle(f.name)).getFile()).arrayBuffer(); } catch { return { ok: false, reason: 'missing' }; }
      if (bytes.byteLength !== f.size || (await sha256Hex(bytes, subtle)) !== f.sha256) return { ok: false, reason: 'changed' };
      files.push([f.name, bytes]);
    }
    const why = gameSetProblem(files, edition);
    if (why) return { ok: false, reason: why };
    return { ok: true, files };
  }

  // Returns { ok: true, files } with the cached [name, ArrayBuffer] pairs,
  // or { ok: false, reason } ('none' when nothing is cached for this group).
  // A group serves every edition that runs its files (editions.js filesFrom): A, B and B73 all run the stock Rev C
  // files, so a member moving between revc, revcb and revcb2 seats is not asked for them again. What is loaded is
  // still the stock files, checked here (sizes, SHA-256, the wanted edition's game set) and by the seat (game-check).
  async function load(edition = 'A') {
    if (!groupDirName(edition)) return { ok: false, reason: 'record' };
    let d = null;
    try { d = await groupDir(edition, false); } catch { d = null; }
    if (d) return readSet(d, edition);
    let t;
    try { t = await top(false); } catch { return { ok: false, reason: 'none' }; }
    if (!(await legacyRecord(t, edition))) return { ok: false, reason: 'none' };
    return readSet(t, edition);
  }

  // forget(edition): that group's copy only (and an older page's record for it). forget(): every group.
  async function forget(edition) {
    if (edition === undefined) {
      try { await (await getRoot()).removeEntry(CACHE_DIR, { recursive: true }); } catch { /* nothing cached */ }
      return;
    }
    const g = groupDirName(edition);
    if (!g) return;
    try { await (await top(false)).removeEntry(g, { recursive: true }); } catch { /* nothing cached */ }
    await dropLegacy(edition);
  }

  return { store, load, forget };
}
