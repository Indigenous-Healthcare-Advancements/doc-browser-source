// field-map.js: where the field board's words sit in guest RAM, per edition
// and seat count (the field board: one room board that runs every computer
// runner of the stations no player holds; lb-field-board.js, mp-room-field.js).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Addresses only (guest RAM words the game itself reads and writes); no game
// bytes. Each was read on running boards before any write, and the writes
// proved in lab rooms (doc-lab research-virtual-station-1123 LAB-NOTES.txt,
// "ADDRESSES CONFIRMED FIRST HAND", 2026-11-23): Rev C (link tag 1) at four
// and eight seats, and Rev C Rebalanced (link tag 2, built in page memory
// from Rev C's game file) at eight seats, where every word read the same.
// Approved for production by John R Reeves III, MHA, 2026-11-28 ("plan
// approved with your recommendations").
// Rev D (link tag 5, edition RD, release revd; doc-ops #1469): the same words, moved as the static map of
// Rev D's code places them (the node and count words 0x2DCC above Rev C's, PTRS 0x3414 above, RENDER and the
// send and receive words 0x3410 above), proved in lab field rooms at four and eight seats on 2026-11-30
// (lab proof P3, C:\dev\doc-lab\ver-revd-1130\run-1130b): the read-only pre-check passed, the field began, and
// six races ran at each count.
//
// Words (u32 unless said):
//   NODES   the ring's node count the game consumes up to (seats + 1 stock)
//   CNT     the count table: runners per station, one u32 per station
//   PTRS    the runner object pointer table (12 pointers)
//   RENDER  the packed render blocks (160 bytes per runner)
//   SEND    this board's send buffer (slot size mode); its tag at + 36 is 16
//   RX      the receive slots (slot size mode): station k's at RX + SLOT k
//   SLOT    the slot payload bytes; PER_SLOT records of 240 bytes after 96
//   STOCK   the stock count table
// Any other edition or seat count has no map: fieldMapFor gives null and a
// room refuses field mode (config.mjs, mp-room.js) and runs stock.
// B73 (release revcb2, the final D-073 recipe, doc-ops #1456) shares B's link
// tag 2 and its map: proved on B73 itself in lab field rooms at four and eight
// seats on 2026-11-30 (doc-ops #1469 shared item 7, C:\dev\doc-lab\ver-revd-1130\run-1130b):
// the read-only pre-check passed, the field began, and six races ran at each.

export const RUNNERS = 12;
export const REC_BYTES = 240;
export const SLOT_HDR_BYTES = 96;
export const SEND_TAG = 16;

const REV_C = Object.freeze({
  NODES: 0x0C21A130, CNT: 0x0C21A48C, PTRS: 0x0C21B604, RENDER: 0x0C222C68,
  4: Object.freeze({ SEND: 0x0C3B7CC8, RX: 0x0C3B7FF8, SLOT: 816, PER_SLOT: 3, STOCK: Object.freeze([3, 3, 3, 3]) }),
  8: Object.freeze({ SEND: 0x0C3B9CA8, RX: 0x0C3B9EE8, SLOT: 576, PER_SLOT: 2, STOCK: Object.freeze([2, 2, 2, 2, 1, 1, 1, 1]) }),
});

// DOC 2000 (derbyo2k, edition J2K, link tag 4), found statically 2026-11-30 (Claude, DOC 2000 lane, doc-ops #1471,
// research note research/doc2000-rooms/R2-race-words.md): the code that loads each Rev C word was matched in DOC 2000
// (tools/rom-words.mjs code) and loads these; the literal counts around each agree. NODES and CNT at Rev C's plus
// 0xDFA0 (CNT is the race-entry loop's table in the knowledge base, 0x0C22842C), PTRS at plus 0xDEF8 (15 of 15 table
// words line up), RENDER at plus 0xCC80 (four sites, each beside the 160-byte stride), the send and RX slots at plus
// 0xCD38 (station strides 816 and 576 as Rev C's). Proved on J2K by lab L4
// (2026-12-01: the read-only pre-check on linked boards, then field room races at four and eight seats; PROVED_ON).
const DOC2K = Object.freeze({
  NODES: 0x0C2280D0, CNT: 0x0C22842C, PTRS: 0x0C2294FC, RENDER: 0x0C22F8E8,
  4: Object.freeze({ SEND: 0x0C3C4A00, RX: 0x0C3C4D30, SLOT: 816, PER_SLOT: 3, STOCK: Object.freeze([3, 3, 3, 3]) }),
  8: Object.freeze({ SEND: 0x0C3C69E0, RX: 0x0C3C6C20, SLOT: 576, PER_SLOT: 2, STOCK: Object.freeze([2, 2, 2, 2, 1, 1, 1, 1]) }),
});

// Rev D (link tag 5, edition RD): its own layout, proved 2026-11-30 (see the header).
const REV_D = Object.freeze({
  NODES: 0x0C21CEFC, CNT: 0x0C21D258, PTRS: 0x0C21EA18, RENDER: 0x0C226078,
  4: Object.freeze({ SEND: 0x0C3BB0D8, RX: 0x0C3BB408, SLOT: 816, PER_SLOT: 3, STOCK: Object.freeze([3, 3, 3, 3]) }),
  8: Object.freeze({ SEND: 0x0C3BD0B8, RX: 0x0C3BD2F8, SLOT: 576, PER_SLOT: 2, STOCK: Object.freeze([2, 2, 2, 2, 1, 1, 1, 1]) }),
});

// By link tag (editions.js linkTag): 1 Rev C, 2 Rev C Rebalanced (the same RAM layout: B proved at eight seats, four
// seats on B mapped on the same reasoning; B73 proved at four and eight seats, 2026-11-30), 4 DOC 2000, 5 Rev D (its
// own).
const BY_TAG = new Map([[1, REV_C], [2, REV_C], [4, DOC2K], [5, REV_D]]);
// The editions each tag's map was proved on. A tag can name two editions (2: B and B73), and only these have a map.
// Tag 4 (J2K) was proved at 4 and 8 seats on 2026-12-01 (doc-ops #1471 labs l4-4 and l4-8: the pre-check passed, the
// field board fed every field, and each field race's results board matched its record).
const PROVED_ON = new Map([[1, Object.freeze(['A'])], [2, Object.freeze(['B', 'B73'])], [4, Object.freeze(['J2K'])], [5, Object.freeze(['RD'])]]);

// THE FIELD TABLE: one Int32 SharedArrayBuffer of 2 n words shared by the cabinet (lb-cabinet.js), the field board's
// worker (lb-field-board.js) and the hub (lb-hub-worker.js runNet), n the ring's node count:
//   word k       node k's slot frames are made by the field board on node F: F + 1 (0: not fed)
//   word n + j   1: the hub reads node j's own slot frames from j's field override mailbox, not from j's mailbox
//                (the field board's own station: what the core publishes there carries the wrong runners)
export const fieldTableBytes = (n) => 8 * n;
export const FED_WORD = (k) => k;
export const OVER_WORD = (n, j) => n + j;

/**
 * The field map for a link tag, a seat count and the room's edition (registry id, REQUIRED), or null when that
 * edition or seat count has none. The edition must be one the tag's map was proved on (PROVED_ON): an edition that
 * shares a tag but was not proved on it gets null, and so does a call that leaves the edition out (fail closed for
 * a shared tag).
 */
export function fieldMapFor(linkTag, seats, edition) {
  if (!(PROVED_ON.get(linkTag) || []).includes(edition)) return null;
  const ed = BY_TAG.get(linkTag);
  const g = ed ? ed[seats] : null;
  if (!g) return null;
  return Object.freeze({ NODES: ed.NODES, CNT: ed.CNT, PTRS: ed.PTRS, RENDER: ed.RENDER, SEND: g.SEND, RX: g.RX, SLOT: g.SLOT, PER_SLOT: g.PER_SLOT, STOCK: g.STOCK, seats });
}

/** The first runner of station k (1 based) under a stock count table. */
export const firstRunnerOf = (stock, k) => stock.slice(0, k - 1).reduce((a, b) => a + b, 0);

/** The words the read only pre-check reads on a linked board, before any write. */
export function precheckAddrs(map) {
  return [map.NODES, ...map.STOCK.map((_, i) => map.CNT + 4 * i), ...Array.from({ length: RUNNERS }, (_, i) => map.PTRS + 4 * i), map.SEND + 36];
}

const inRam = (a) => a >>> 0 >= 0x0C000000 && a >>> 0 < 0x0E000000;

/**
 * The read only pre-check (pure): the words precheckAddrs read, in that order, on a board that is linked and has
 * NOT been changed yet. Null when they look as the map expects (stock node count, stock counts, twelve runner
 * pointers in RAM, the send tag), else why not. A board that fails it is never written.
 */
export function precheckProblem(map, words) {
  if (!Array.isArray(words) || words.length !== 1 + map.STOCK.length + RUNNERS + 1) return 'no words';
  const w = words.map((x) => x >>> 0);
  if (w[0] !== map.seats + 1) return `node count ${w[0]}, not ${map.seats + 1}`;
  for (let i = 0; i < map.STOCK.length; i++) if (w[1 + i] !== map.STOCK[i]) return `station ${i + 1} count ${w[1 + i]}, not ${map.STOCK[i]}`;
  for (let i = 0; i < RUNNERS; i++) if (!inRam(w[1 + map.STOCK.length + i])) return `runner ${i} pointer ${w[1 + map.STOCK.length + i].toString(16)} is not in RAM`;
  if (w[w.length - 1] !== SEND_TAG) return `send tag ${w[w.length - 1]}, not ${SEND_TAG}`;
  return null;
}
