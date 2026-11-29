// lb-field-board.js: the field board, the board worker's half (production
// from the lab's lab-research.js, research branch claude/m3-research-field-board
// 25bd96c). Loaded by lb-board-worker.js only when the room page asks
// (a 'field-start' message), so a seat page never fetches it.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// One room board, the satellite on the highest station N, drives the
// computer runners of every station no player holds (approved for
// production by John R Reeves III, MHA, 2026-11-28). What the lab found
// (LAB-NOTES.txt, research-virtual-station-1123):
//  - A satellite's race setup, per frame tick and slot builder cover
//    CNT[OWN - 1] runners from runner sum(CNT[0 .. OWN - 2]). So with this
//    board's own count = 12 minus the first runner of the lowest field station,
//    and the counts from that station up to N - 1 = 0, the game's own setup and
//    tick make that whole run of runners this board's.
//  - The builder then overruns its send buffer: only the first records reach
//    the published slot. But every field of a record is a plain copy of state
//    still in RAM (the runner object, its driver block T = object + 136 and the
//    160 byte render block), so this module builds every field station's slot
//    frame itself: the header of the frame the core published, and that
//    station's records from RAM.
//  - The consumer runs over stations 1 .. NODES - 1, so NODES is lowered to N
//    on this board: it never consumes its own station, and the zero counts keep
//    the other field stations out.
//  - A station inside the run that a player holds ("enclosed") is taken out of
//    this board's tick after every frame (active word 0) and its runners' driver
//    blocks are written from that station's received records, so this board's
//    own runners see the player's horses where they are.
// Production changes from the lab:
//  - No lab core. The pinned core already exports wasm_get_ram_base (the guest
//    RAM base, &mem_b[0]) and shim_dbg_ram_word; start() cross-checks the two
//    and refuses on any difference.
//  - A read only pre-check (field-map.js precheckProblem) before the first
//    write on a board.
//  - The frames go out through the field table (field-map.js): this board's
//    own node through its override mailbox, the other field stations through
//    their own mailboxes, and the hub takes all of them in THIS board's own
//    exchange, at its release and on its clock (lb-hub-worker.js), never on
//    the hub's tick (the lab's mixed room stutter).
//  - buildAt 'post' (default): the frames are built in the core's publish
//    callback (Module.linkbus.post, synchronous at each slot publish), so
//    there is exactly one per published frame even when one run call spans two
//    vblanks. 'after' builds them after the run call, as the lab did.
// Page code writes guest DATA words only (counts, NODES, active words, driver
// blocks); never code.

import { mailboxViews, readTx, writeTxProxy, SLOT_HEADER_BYTES } from './lb-lockstep.js';
import { RUNNERS, REC_BYTES as REC, SLOT_HDR_BYTES as HDR, firstRunnerOf, precheckAddrs, precheckProblem, FED_WORD, OVER_WORD } from './field-map.js';

const RAM_MASK = 0x1ffffff;
const OBJ_T = 136; // the driver block T within a runner object

// node: this board's ring node (its station N); n: the ring's node count; table: the field table SAB.
export function createFieldBoard({ Module, mailbox, node, n, table, log = () => {} }) {
  const has = typeof Module._wasm_get_ram_base === 'function' && typeof Module._shim_dbg_ram_word === 'function' && !!Module.HEAPU32;
  const own = mailbox ? mailboxViews(mailbox) : null;
  const tbl = table ? new Int32Array(table) : null;
  let base = 0;
  let F = null;
  let lastStats = null;

  const dbg = (a) => Module._shim_dbg_ram_word(a & RAM_MASK) >>> 0;
  const word = (a) => Module.HEAPU32[(base + ((a & RAM_MASK) & ~3)) >>> 2] >>> 0;
  const put = (a, v) => { Module.HEAPU32[(base + ((a & RAM_MASK) & ~3)) >>> 2] = v >>> 0; };

  // The RAM base, checked against the core's own word reader at the words this module uses. False: never write.
  function baseOk(map) {
    if (!has) return false;
    base = Module._wasm_get_ram_base() >>> 0;
    if (!base) return false;
    for (const a of [map.NODES, map.CNT, map.PTRS, map.SEND + 36, map.RX + 36]) if (word(a) !== dbg(a)) return false;
    return true;
  }

  function setTable(fed) {
    if (!tbl) return;
    for (let k = 1; k < n; k++) {
      const mine = Atomics.load(tbl, FED_WORD(k)) === node + 1;
      const want = k !== node && fed.includes(k);
      if (want && !mine) Atomics.store(tbl, FED_WORD(k), node + 1);
      else if (!want && mine) Atomics.store(tbl, FED_WORD(k), 0);
    }
  }

  function writeWords() {
    const S = F.map.STOCK;
    let r = 0;
    for (let k = 1; k < node; k++) { put(F.map.CNT + 4 * (k - 1), r < F.first ? S[k - 1] : 0); r += S[k - 1]; }
    put(F.map.CNT + 4 * (node - 1), RUNNERS - F.first);
    put(F.map.NODES, node); // stations 1 .. N - 1 are consumed; its own, N, never
  }
  const stockWords = (map) => { map.STOCK.forEach((c, i) => put(map.CNT + 4 * i, c)); put(map.NODES, map.seats + 1); };

  // Runner r's record as the builder writes it (RAM byte order), into F.rec.
  function buildRecord(r) {
    const u8 = Module.HEAPU8;
    const e = base + (word(F.map.PTRS + 4 * r) & RAM_MASK);
    const T = e + OBJ_T;
    const o = F.rec;
    o.set(u8.subarray(e + 28, e + 48), 0); // identity bytes
    o.set(u8.subarray(e + 52, e + 84), 20); // identity and appearance
    o.set(u8.subarray(T + 12, T + 16), 52); // speed
    o.set(u8.subarray(T, T + 12), 56); // x, y, z
    for (let i = 0; i < 4; i++) { o[68 + 2 * i] = u8[T + 92 + 4 * i]; o[69 + 2 * i] = u8[T + 93 + 4 * i]; } // low halfwords of T+92, +96, +100, +104
    o[76] = u8[T + 108]; o[77] = u8[T + 139]; o[78] = u8[T + 137]; o[79] = u8[T + 141];
    const rb = base + ((F.map.RENDER + 160 * r) & RAM_MASK);
    o.set(u8.subarray(rb, rb + 160), 80);
    return o;
  }

  // An enclosed station's runners: out of this board's tick, their driver block from the station's received records
  // (the consumer's own unpack: four float words, four halfwords sign extended, + 76 as a long, three bytes). Only
  // while that slot's tag is 16.
  function mirrorStation(mr) {
    const u8 = Module.HEAPU8;
    const at = F.map.RX + F.map.SLOT * mr.node;
    const slot = base + (at & RAM_MASK);
    const tag = word(at + 36);
    for (let j = 0; j < mr.count; j++) {
      const obj = word(F.map.PTRS + 4 * (mr.first + j));
      if (!obj) continue; // no runner object behind this pointer (yet): nothing to stop or mirror
      put(obj, 0);
      if (tag !== 16) { F.stats.mirrorNoTag++; continue; }
      const e = base + (obj & RAM_MASK);
      const T = e + OBJ_T;
      const rec = slot + HDR + REC * j;
      u8.copyWithin(T + 12, rec + 52, rec + 56);
      u8.copyWithin(T, rec + 56, rec + 68);
      for (let i = 0; i < 4; i++) {
        const lo = u8[rec + 68 + 2 * i]; const hi = u8[rec + 69 + 2 * i]; const ext = hi & 0x80 ? 0xff : 0;
        u8[T + 92 + 4 * i] = lo; u8[T + 93 + 4 * i] = hi; u8[T + 94 + 4 * i] = ext; u8[T + 95 + 4 * i] = ext;
      }
      u8[T + 108] = u8[rec + 76]; u8[T + 109] = 0; u8[T + 110] = 0; u8[T + 111] = 0;
      u8[T + 139] = u8[rec + 77]; u8[T + 137] = u8[rec + 78]; u8[T + 141] = u8[rec + 79];
      F.stats.mirrored++;
    }
  }

  // Every field station's slot frame from the newest frame the core published and RAM (once per published frame).
  function build() {
    const t = readTx(own);
    if (!t.txSeq || !t.bytes || t.txSeq === F.lastTx) { F.stats.same++; return; }
    F.lastTx = t.txSeq;
    if (t.bytes.length - SLOT_HEADER_BYTES !== F.map.SLOT) { F.stats.unsized++; return; }
    const u8 = Module.HEAPU8;
    const send = base + (F.map.SEND & RAM_MASK);
    // Self checks: the first records of the run (what the send buffer and the published slot still hold) built from
    // RAM, against the send buffer (ram) and against the published frame (wire).
    let ramBad = 0; let bad = 0;
    for (let j = 0; j < F.map.PER_SLOT && F.first + j < RUNNERS; j++) {
      const rec = buildRecord(F.first + j);
      const at = SLOT_HEADER_BYTES + HDR + REC * j;
      for (let k = 0; k < REC; k++) if (rec[k] !== u8[send + HDR + REC * j + k]) { ramBad++; F.ramBadAt[k]++; }
      for (let k = 0; k < REC; k += 2) if (t.bytes[at + k] !== rec[k + 1] || t.bytes[at + k + 1] !== rec[k]) { bad++; F.wireBadAt[k]++; }
    }
    F.stats.checked++;
    if (bad) { F.stats.checkBadFrames++; F.stats.checkBadBytes += bad; }
    if (ramBad) { F.stats.ramBadFrames++; F.stats.ramBadBytes += ramBad; }
    for (const st of F.stations) {
      const f = t.bytes.slice();
      f[6] = st.node; // SlotFrameHeader.nodeId
      for (let j = 0; j < st.count; j++) {
        const rec = buildRecord(st.first + j);
        const at = SLOT_HEADER_BYTES + HDR + REC * j;
        // The wire carries each halfword of the send buffer with its two bytes swapped.
        for (let k = 0; k < REC; k += 2) { f[at + k] = rec[k + 1]; f[at + k + 1] = rec[k]; }
      }
      writeTxProxy(st.views, f);
      F.stats.sent++;
    }
    // From the first frame in the override mailbox on, the hub reads this node's frames there.
    if (!F.overOn && tbl) { Atomics.store(tbl, OVER_WORD(n, node), 1); F.overOn = true; }
  }

  // m: { map (field-map.js fieldMapFor), stations: [ascending, this node last], fed: { [station]: mailbox SAB },
  //      over: this node's override mailbox SAB, buildAt: 'post' | 'after', precheck: true on a board not yet changed }
  function start(m) {
    if (!own) return { ok: false, why: 'no mailbox' };
    const map = m && m.map;
    if (!map || !Array.isArray(map.STOCK) || map.seats + 1 !== n) return { ok: false, why: 'no field map for this room' };
    if (!baseOk(map)) return { ok: false, why: 'the guest RAM base does not check' };
    const s = [...new Set((m.stations || []).map((x) => x | 0))].sort((a, b) => a - b);
    if (!s.length || s[0] < 1 || s[s.length - 1] !== node) return { ok: false, why: 'the stations must end with this board\'s own' };
    if (m.precheck && !F) {
      const words = precheckAddrs(map).map(word);
      const why = precheckProblem(map, words);
      if (why) { log(`[field] pre-check refused: ${why}`); return { ok: false, why: `pre-check: ${why}`, words }; }
    }
    if (F && (F.map.SLOT !== map.SLOT || F.map.seats !== map.seats)) return { ok: false, why: 'a field with another map is running' };
    const views = (k) => (k === node ? (m.over ? mailboxViews(m.over) : null) : (m.fed && m.fed[k] ? mailboxViews(m.fed[k]) : null));
    for (const k of s) if (!views(k)) return { ok: false, why: `no mailbox for station ${k}` };
    // The counts go back to stock first (a station the field gives up keeps its own count).
    if (F) map.STOCK.forEach((c, i) => put(map.CNT + 4 * i, c));
    const first = firstRunnerOf(map.STOCK, s[0]);
    const enclosed = [];
    for (let k = s[0] + 1; k < node; k++) if (!s.includes(k)) enclosed.push(k);
    const prev = F;
    F = {
      map, first, buildAt: m.buildAt === 'after' ? 'after' : 'post',
      stations: s.map((k) => ({ node: k, views: views(k), first: firstRunnerOf(map.STOCK, k), count: map.STOCK[k - 1] })),
      mirror: enclosed.map((k) => ({ node: k, first: firstRunnerOf(map.STOCK, k), count: map.STOCK[k - 1] })),
      lastTx: prev ? prev.lastTx : -1, overOn: prev ? prev.overOn : false, rec: new Uint8Array(REC),
      ramBadAt: prev ? prev.ramBadAt : new Int32Array(REC), wireBadAt: prev ? prev.wireBadAt : new Int32Array(REC),
      stats: prev ? prev.stats : { frames: 0, unsized: 0, same: 0, sent: 0, checked: 0, checkBadFrames: 0, checkBadBytes: 0, ramBadFrames: 0, ramBadBytes: 0, activeSeen: 0, mirrored: 0, mirrorNoTag: 0, applies: 0 },
    };
    F.stats.applies++;
    setTable(s);
    writeWords();
    log(`[field] on: stations ${s.join(',')}, runners ${first} to ${RUNNERS - 1}${enclosed.length ? `, enclosed ${enclosed.join(',')}` : ''}, frames built ${F.buildAt === 'post' ? 'at each publish' : 'after each run'}`);
    return { ok: true, on: true, stations: s, first, enclosed };
  }

  // The read only pre-check alone (nothing written): is this board linked and as the map expects? A fresh board is
  // asked again until it is (the room page's field fault path), and the field starts only on a yes.
  function check(m) {
    if (!own) return { ok: false, why: 'no mailbox' };
    const map = m && m.map;
    if (!map || !Array.isArray(map.STOCK) || map.seats + 1 !== n) return { ok: false, why: 'no field map for this room' };
    if (F) return { ok: false, why: 'the field is already on' };
    if (!baseOk(map)) return { ok: false, why: 'the guest RAM base does not check' };
    const words = precheckAddrs(map).map(word);
    const why = precheckProblem(map, words);
    return why ? { ok: false, why: `pre-check: ${why}`, words } : { ok: true };
  }

  // The field ends on this board: the hub reads its own frames again, no station is fed by it, the stock words back.
  function stop() {
    if (!F) return { ok: true, on: false, stats: lastStats };
    if (tbl) Atomics.store(tbl, OVER_WORD(n, node), 0);
    setTable([]);
    if (base) stockWords(F.map);
    lastStats = { ...F.stats };
    F = null;
    log('[field] off: the stock words are back');
    return { ok: true, on: false, stats: lastStats };
  }

  // The core's publish callback (Module.linkbus.post, 'linkbus-tx').
  function onPost() { if (F && F.buildAt === 'post') build(); }

  // After every run call.
  function afterFrame() {
    if (!F) return;
    const b = Module._wasm_get_ram_base() >>> 0;
    // The stock words go back where the guest's RAM is now (never through the old base, which is no longer its RAM).
    // The room's fault watch sees the fed stations stand while this board's own frames move, and replaces it.
    if (b !== base) { log(`[field] the guest RAM base moved (${base.toString(16)} to ${b.toString(16)}): the field stops`); base = b; stop(); return; }
    F.stats.frames++;
    let active = 0;
    for (let r = F.first; r < RUNNERS; r++) if (word(word(F.map.PTRS + 4 * r)) !== 0) active++;
    F.stats.activeSeen = active;
    for (const mr of F.mirror) mirrorStation(mr);
    if (F.buildAt === 'after') build();
    writeWords();
  }

  function stats() {
    return { ok: true, on: !!F, stations: F ? F.stations.map((x) => x.node) : null, buildAt: F ? F.buildAt : null, stats: F ? { ...F.stats } : lastStats,
      ramBadAt: F ? Array.from(F.ramBadAt).map((c, k) => [k, c]).filter((x) => x[1] > 0) : null,
      wireBadAt: F ? Array.from(F.wireBadAt).map((c, k) => [k, c]).filter((x) => x[1] > 0) : null };
  }

  function message(m) {
    switch (m.type) {
      case 'field-check': return check(m);
      case 'field-start': return start(m);
      case 'field-stop': return stop();
      case 'field-stats': return stats();
      default: return { ok: false, why: `unknown field message ${m.type}` };
    }
  }

  return { check, start, stop, onPost, afterFrame, stats, message, on: () => !!F };
}
