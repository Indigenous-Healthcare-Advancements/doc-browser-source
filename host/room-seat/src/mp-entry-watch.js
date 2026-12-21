// mp-entry-watch.js: M3 R-1, which seats the game itself entered in a race.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Rev C, static decode (the project's link timing boundary
// EVIDENCE E3 to E5 and REPRO; a01-growth-rng slots CLAIM S1). The master
// board keeps each station's STATE as received over the ring in RX slot k
// (byte +43, the top byte of the aligned word at +40). When the master's own
// STATE goes to 2, every satellite builds its race (sat_race_setup), and the
// game gives the player's horse only to a station whose STATE is 6 or more.
// Latching the master's RX states on that frame therefore says which seats
// are in the race, from the room's own board, with nothing taken from the
// seat. To be confirmed in lab run 2 (the slot to ring node mapping too).
// Addresses only; nothing ROM-derived.

export const REVC_GAME = 'drbyocwc.zip';
export const DOC99_GAME = 'derbyoc.zip';
export const REVD_GAME = 'derbyocw.zip';
export const DOC2K_GAME = 'derbyo2k.zip';
// DOC II (derbyoc2, editions D2 and D2E, doc-ops #1472). Its program is a later code generation (its data literals are
// P1 addresses, 0x8Cxxxxxx, and the pair rule of tools/rom-words.mjs finds no PHASE/STATE pair), so Rev C's addresses
// are never used for it. Its words were found by lab RAM scan instead (2026-12-04, below: the master PHASE, the seat
// card, race and lane words, the RX mode bases), and the doc2 and doc2en rooms opened to members on them (2026-12-04).
export const DOC2_GAME = 'derbyoc2.zip';
// The high byte of a linked board's comm2: the station count the game reports once the ring is up. Rev C, Rev D,
// DOC '99 and DOC 2000 report the seats (4 or 8); DOC II (derbyoc2.zip, JP and English) reports the ring's nodes, the
// master counted too (seats + 1): labs d2s8 (4 seats: 0500 to 0504) and d2s9 (8 seats: 0900 to 0908), doc-ops #1472.
export const linkedCount = (seats = 4, game = null) => seats + (String(game || '').toLowerCase() === DOC2_GAME ? 1 : 0);
export const isLinkedStatus = (comm2, seats = 4, game = null) => typeof comm2 === 'string' && comm2 !== '' && parseInt(comm2, 16) >> 8 === linkedCount(seats, game);
// DOC II's master PHASE, found by lab RAM scan 2026-12-04 (doc-ops #1472; Smolcomp runs d2s1 to d2s5, JP derbyoc2,
// core doc2upfix7, lab-only scanner lb-ram-scan.js): the word 0x0C450030 on board0 holds a small sequence number
// that steps through every race cycle, the same in every run. Its raw values, against the master's screens:
//   1 the race schedule (the lobby), from power-on f1616    2 the race intro ("1R ...")   0 a frame or two after 2
//   3 the paddock parade, 4 the runner list (only when a member's horse is entered)
//   5 the starting gate   6 the race   7, 8 the winner   9 the finish   11 the replay   12 the results ranking
//   13 one frame before 1 (the next lobby)
// Without a member's horse the master skips 3, 4, 7, 8 and 11 (2, 0, 5, 6, 9, 12, 1). Satellites never write it
// (it stays 0 there). The room reads the shared PHASE numbers (1 lobby, 2 to 4 entry, 5 to 7 the race, 8 the results,
// 0 between), so doc2PhaseReader translates: 1->1, 2->2, 3->3, 4->4, 5->5, 6->7, 7->7, 8->7, 9 to 13->8, a raw 0 after
// the intro keeps the last value (it is not a lobby), any value not seen in the lab keeps the last value.
export const DOC2_PHASE_WORD = 0x0C450030;
export const DOC2_PHASE_MAP = Object.freeze({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 7, 7: 7, 8: 7, 9: 8, 10: 8, 11: 8, 12: 8, 13: 8 });
// DOC II's STATE (the room's entry latch only needs the master's race build edge, MASTER_BUILD_STATE 2): the raw
// PHASE word itself. Its 2 is the race intro, the first frame the race's runners are fixed (lab d2s4/d2s5: a member's
// horse chosen for the race shows in the runner list that follows); a raw 0 after it reads 0, so the next 2 rises again.
export function doc2StateReader() { return (raw) => ((raw >>> 0) > 0xff ? 0 : raw >>> 0); }
// DOC II's entry slots (labs d2s7 and d2s9, 2026-12-04): the master keeps one 0x68-byte record per station, and byte +2
// of the word at DOC2_MODE_BASE + 0x68 * (k - 1) is that station's mode as the master last heard it: 0 before the link
// is up, 3 a linked station with no choice made (with or without a card), 1 RACE chosen (entered for the next race),
// 2 TRAINING (also the menu's timeout). It stays 1 from the choice until the starting gate (raw PHASE 5 to 6), so at
// the race build (raw PHASE 2) it says which stations race. d2s7 (4 seats): stations 1 and 2 RACE, 3 TRAINING.
// d2s9 (8 seats): stations 1, 5 and 8 RACE (1), 6 TRAINING (2), 2, 3, 4 and 7 no card (3), the stride holds to 8.
// The reader gives the latch the STATE byte it expects (rxStateOf, the top byte): ENTERED_STATE (6) for mode 1, the
// mode itself otherwise (never 6 or more).
export const DOC2_MODE_BASE = 0x0C45355C;
export const DOC2_MODE_STRIDE = 0x68;
export function doc2ModeReader() { return (raw) => { const m = ((raw >>> 0) >>> 16) & 0xff; return ((m === 1 ? 6 : m) << 24) >>> 0; }; }
// DOC II's seat words (lab d2s8, 2026-12-04: board1 carded and entered, board2 carded and not entered (TRAINING),
// board3 no card; satellite frames):
// - DOC2_SEAT_RACE_WORD, byte 0: 1 from this station's own horse's race start (board1 11657) to its end (17319), and
//   0 on every other board through the same race (board2 and board3 never left 0). That is the seat's race_on: the
//   flag rises only for a race this seat's horse runs in.
// - DOC2_SEAT_CARD_WORD, low byte: the card session: 0 no card (also after the game hands the card back), 1 and 2
//   while the card is read, 3 once the member's menu choice (RACE or TRAINING) is made. doc2SeatStateReader gives the
//   seat its STATE as the shared rules read it: 0 no card, ENTERED_STATE (6) at 3, else 1. Since race_on rises only
//   for this seat's own race, the witness (mp-seat-auto.js countWatch: STATE 6 or more at the rise) reads entered for
//   exactly the races its horse runs; and a STATE other than 0 says the game holds the card (mp-seat.js gameTookCard).
export const DOC2_SEAT_RACE_WORD = 0x0C4F76EC;
export const DOC2_SEAT_CARD_WORD = 0x0C434A70;
// - DOC2_SEAT_LANE_WORD, low 16 bits: the lane (0 to 11, the master's rank-record lane: the results board's horse
//   number less one) this station's own horse runs in, written in the paddock and kept until the next race's paddock
//   (labs d2s25 and d2s30, Smolcomp 2026-12-04: board1 lane 4 both races, board2 lane 3 then 0; the board's 11th and
//   12th horses, numbers 4 and 5, were the two lab cards' horse). The master holds no station-to-lane table that the
//   labs could find, so the room learns it from each seat's report (mp-wire.js 'lane'; mp-race-telemetry.js
//   placeDoc2Stations).
export const DOC2_SEAT_LANE_WORD = 0x0C492990;
export function doc2SeatLaneReader() { return (raw) => (raw >>> 0) & 0xffff; }
export function doc2SeatRaceReader() { return (raw) => ((raw >>> 0) & 0xff ? 1 : 0); }
// The card word's low byte as it is (the card trace of the seat's problem report, mp-seat.js cardTrace; DOC II New horse
// put-back, 2026-12-21): doc2SeatStateReader folds every byte but 0 and 3 into 1, and the put-back needs the real one.
export function doc2CardByteReader() { return (raw) => (raw >>> 0) & 0xff; }
export function doc2SeatStateReader() { return (raw) => { const v = (raw >>> 0) & 0xff; return v === 0 ? 0 : v === 3 ? ENTERED_STATE : 1; }; }
export function doc2PhaseReader() {
  let last = 0;
  return (raw) => {
    const w = raw >>> 0;
    if (w > 0xff) return last;
    if (w === 0) { if (last >= 2 && last <= 7) return last; last = 0; return 0; }
    const c = DOC2_PHASE_MAP[w];
    if (c === undefined) return last;
    last = c;
    return c;
  };
}

// The game state words a board watches every frame (lb-board-worker.js),
// per game, under the names the pages read: 'phase' is the master PHASE
// (mp-room.js masterPhase), 'state' the STATE. Only changes are reported.
// Rev C (drbyocwc): tools/probe-page.mjs WATCH.
export const REVC_WATCH = Object.freeze([['scene', 0x0C21A0F0], ['state', 0x0C21A2A8], ['role', 0x0C21A134], ['race_on', 0x0C3C12B8],
  ['recv_state', 0x0C21A2AC], ['phase', 0x0C21A284], ['done_mask', 0x0C21A278], ['rec_104', 0x0C21A610],
  ['station', 0x0C21A144],
  // C+44 of the care block (C = 0x0C21D6B8): the food quizzes' pick after races 10, 15, 23 and 33; mod 4, 2, 3, 2 gives
  // the right plate or Yes / No (doc-ops we_revc.md food-quiz rule; Q2-replies V38). For DOC Home's tester, 2026-11-28.
  ['quiz_c44', 0x0C21D6E4]]);
// DOC '99 (derbyoc): lab run 3 J99 (the lab watch configs' j_phase and
// j_state): PHASE is 1 at the lobby, 2 to 4 at entry, 5 to 7 in the race, 8
// at the results and 0 between, as Rev C's. Only these two are pinned; the
// other Rev C words have no J99 address yet and are not watched.
export const J99_PHASE_WORD = 0x0C211078;
export const J99_STATE_WORD = 0x0C21109C;
export const J99_WATCH = Object.freeze([['state', J99_STATE_WORD], ['phase', J99_PHASE_WORD]]);
// THE RACE FLAG FROM PHASE (doc-ops #1470): a game whose watch has no race_on word (DOC '99) takes its seat's race
// flag from PHASE instead: on while PHASE is 5 to 7 (in the race), off otherwise. Entered is then read from STATE at
// the flag's rise, as Rev C's (mp-seat-auto.js countWatch). null: the game has its own race_on word, or none pinned.
// DOC 2000 (derbyo2k, doc-ops #1471) has no race_on word either. Its PHASE was logged by the master in labs L3 and
// l4-8 (Smolcomp, 2026-12-01, 65 race cycles at 8 seats): every cycle ran 0, 1 (lobby, about 17 s), 5 (the starter,
// about 25 s), 6 (about 2 s), 7 (the race), 8 (results, about 17 s), then 0, with no other value. So the same 5 to 7
// is its race. Entered is read from STATE at the rise as for DOC '99; DOC 2000's STATE values at a member seat are
// still to be seen in lab L5 (the fillers-only labs had no member seat).
export const RACE_PHASES = Object.freeze({
  [DOC99_GAME]: Object.freeze({ from: 5, to: 7 }),
  [DOC2K_GAME]: Object.freeze({ from: 5, to: 7 }),
  [DOC2_GAME]: Object.freeze({ from: 5, to: 7 }),
});
export const racePhasesFor = (game) => { const g = String(game || '').toLowerCase(); return Object.hasOwn(RACE_PHASES, g) ? RACE_PHASES[g] : null; };
// The watch for a game file name: DOC '99's own, else Rev C's (the other
// editions keep today's lab behaviour until their words are pinned).
// Rev D (derbyocw): the same words as Rev C, moved (the project's link timing boundary notes and
// ram_map.json): every game word sits 0x2DCC above Rev C's, the RX bases 0x3410 above. Rev C's own words read 0 on
// Rev D (EDITION_PORTS_REVD_CORE.md), so it must have its own table.
export const REVD_PHASE_WORD = 0x0C21D050;
export const REVD_STATE_WORD = 0x0C21D074;
// Rev D's seat words (doc-ops #1469, 2026-11-30): the rest of Rev C's list, each moved as Rev D's code moved it. Static,
// by code context: every program literal that names the Rev C word, matched to Rev D's program by the instructions
// around it, gave one Rev D word (a04 ram_map.json gives the same; votes in the lab notes, ver-revd-1130). race_on
// moves by 0x3418, not 0x3410: the table it sits in grew. To be confirmed in lab P1 (race_on and done_mask over
// races, station the ring node). Not watched on Rev D: rec_104 (its move is not one word) and quiz_c44 (DOC Home's
// Rev C tester only). The seat page reads race_on, done_mask, station and scene (mp-seat-auto.js countWatch).
export const REVD_WATCH = Object.freeze([['scene', 0x0C21CEBC], ['state', REVD_STATE_WORD], ['role', 0x0C21CF00], ['race_on', 0x0C3C46D0],
  ['recv_state', 0x0C21D078], ['phase', REVD_PHASE_WORD], ['done_mask', 0x0C21D044], ['station', 0x0C21CF10]]);
// DOC 2000 (derbyo2k), found statically 2026-11-13 (Claude): in each game's program ROM (ic22) the PHASE and STATE
// words are the pair of literals 0x24 apart referenced ~30 and ~23 times; that rule picks Rev C's, Rev D's and
// DOC '99's known words first, and in DOC 2000 gives one pair. Its entry and slot_sel words (PHASE + 0x294 and
// PHASE - 0x14C, as on Rev C and Rev D) are referenced 6 and 7 times, as on Rev C and Rev D, and its RX bases are
// the one 0x0C3x literal pair 0x1EF0 apart referenced 6 times each, as Rev C's and Rev D's: World Edition's layout
// (it was built from DOC 2000). To be confirmed in a lab room (the PHASE values per screen).
export const J2K_PHASE_WORD = 0x0C228224;
export const J2K_STATE_WORD = 0x0C228248;
export const J2K_WATCH = Object.freeze([['state', J2K_STATE_WORD], ['phase', J2K_PHASE_WORD]]);
// seat: the board's station (0 the master; 1 and up a satellite: a seat's board or a filler). Only DOC II tells them
// apart: its PHASE byte is the master's own (satellites never write it), so a satellite watches its seat words.
export function gameWatchFor(game, seat = 0) {
  const g = String(game || '').toLowerCase();
  // DOC II: the master's STATE and PHASE, both read from the PHASE word through their own readers (a new one per board).
  if (g === DOC2_GAME) return seat > 0 ? [['state', DOC2_SEAT_CARD_WORD, doc2SeatStateReader()], ['race_on', DOC2_SEAT_RACE_WORD, doc2SeatRaceReader()], ['lane', DOC2_SEAT_LANE_WORD, doc2SeatLaneReader()], ['card_byte', DOC2_SEAT_CARD_WORD, doc2CardByteReader()]]
    : [['state', DOC2_PHASE_WORD, doc2StateReader()], ['phase', DOC2_PHASE_WORD, doc2PhaseReader()]];
  return g === DOC99_GAME ? J99_WATCH : g === REVD_GAME ? REVD_WATCH : g === DOC2K_GAME ? J2K_WATCH : REVC_WATCH;
}
// THE GAME'S LINK WATCHDOG, per game (lb-board-worker.js msg.netWatch, a seat's board and the room's): netErr is the
// NETWORK ERROR flag (the link library's poll result: 1 after more than 32 polls with an unchanged comm packet
// number, the game blinks NETWORK ERROR and goes on), wdCount that poll count (the project's link timing decode,
// a04 first pass). A seat's net_err feeds the room's lost-network rule (room-closing.js), so a wrong word here can
// remove a seat: no game reads another game's words.
// Rev D: the same poll, moved (doc-ops #1469: static, by code context, the flag 0x3410 above Rev C's as a04
// ram_map.json has it, the count 0x33B8 above). Proof (lab P1): the flag stays 0 through races and goes to 1 when
// the link goes silent.
// DOC '99 (doc-ops #1470): never Rev C's address (another word sits there). Its flag was found statically 2026-11-30
// (tools/rom-words.mjs code, Rev C as the reference: both Rev C sites that load the flag match DOC '99 code that loads
// 0x0C3AC948, 21 and 4 votes; it is 0x8AC below DOC '99's RX base as Rev C's is 0x8B0 below its own); lab P1 sights
// it. Its poll count has no literal to match: wdCount null (not read, no wd_max).
// DOC 2000 (derbyo2k, doc-ops #1471): its own flag, found statically 2026-11-30 (tools/rom-words.mjs code, Rev C as the
// reference; research/doc2000-rooms/R2-race-words.md): both Rev C sites that load the flag match DOC 2000 code that
// loads 0x0C3C4484 (10 and 23 votes), and the literal counts beside it line up at Rev C's plus 0xCD3C (the RX bases
// sit at plus 0xCD38). Lab L1 sights it. Its poll count is reached through a base pointer in both games, so there is
// no literal to match: wdCount null (not read, no wd_max).
export const NET_WORDS = Object.freeze({
  [REVC_GAME]: Object.freeze({ netErr: 0x0C3B7748, wdCount: 0x0C40A1B8 }),
  [REVD_GAME]: Object.freeze({ netErr: 0x0C3BAB58, wdCount: 0x0C40D570 }),
  [DOC99_GAME]: Object.freeze({ netErr: 0x0C3AC948, wdCount: null }),
  [DOC2K_GAME]: Object.freeze({ netErr: 0x0C3C4484, wdCount: null }),
  // DOC II (doc-ops #1472): not known yet. null: no net_err word is watched (never Rev C's address).
  [DOC2_GAME]: Object.freeze({ netErr: null, wdCount: null }),
});
export function netWordsFor(game) {
  const g = String(game || '').toLowerCase();
  return Object.hasOwn(NET_WORDS, g) ? NET_WORDS[g] : NET_WORDS[REVC_GAME];
}
export const hasNetWords = (game) => Object.hasOwn(NET_WORDS, String(game || '').toLowerCase());
// The entry latch words per game: entry, slot_sel, and the RX base of the 816-byte (4 seats) and 576-byte (8 seats)
// paths. A row may also give its own station strides (s4, s8; default 816 and 576), entry null (no entry mask word
// known: the latch's mask is then null) and rec0 (the first runner record's offset in a station's slot, default 96;
// null: not known, so no owner words).
// DOC '99 (derbyoc), its own layout, found statically 2026-11-30 (tools/rom-words.mjs code, Rev C as the reference;
// doc-ops research/doc99-word-map-2026-11-30.md): slot_sel 0x0C210F38; the 4-seat RX base 0x0C3AD1F4 with a station
// stride of 820 (0x334, 4 bytes more than Rev C's) and the 8-seat base 0x0C3AF10C with a stride of 580 (0x244). The
// STATE byte is +43 of a station's slot, as on Rev C: lab runs 3 and 4 (2026-11-08) read it there on stations 1 to 4
// (a carded seat 6 and 7 at registration and 8 at the master's STATE 2 edge of the race it entered; 3 at the edge of a
// race it did not). No entry mask word is known, and where the runner records sit in the 820-byte slot is not either.
const ENTRY_WORDS = Object.freeze({
  [REVC_GAME]: Object.freeze({ entry: 0x0C21A518, slotSel: 0x0C21A138, rx4: 0x0C3B7FF8, rx8: 0x0C3B9EE8 }),
  [REVD_GAME]: Object.freeze({ entry: 0x0C21D2E4, slotSel: 0x0C21CF04, rx4: 0x0C3BB408, rx8: 0x0C3BD2F8 }),
  [DOC2K_GAME]: Object.freeze({ entry: 0x0C2284B8, slotSel: 0x0C2280D8, rx4: 0x0C3C4D30, rx8: 0x0C3C6C20 }),
  [DOC99_GAME]: Object.freeze({ entry: null, slotSel: 0x0C210F38, rx4: 0x0C3AD1F4, rx8: 0x0C3AF10C, s4: 820, s8: 580, rec0: null }),
});
const strideOf = (w, seats) => (seats === 8 ? w.s8 ?? 576 : w.s4 ?? 816);
export const hasEntryWatch = (game) => Object.hasOwn(ENTRY_WORDS, String(game || '').toLowerCase()) || String(game || '').toLowerCase() === DOC2_GAME;

export const ENTERED_STATE = 6;
export const MASTER_BUILD_STATE = 2;

// The extra board0 watch words for a room of `seats` (4: the 816-byte RX
// path; 8: the 576-byte path, selector 0x0C21A138), Rev C's or Rev D's;
// a game with its own strides (DOC '99: 820 and 580) uses them.
export function entryWatchFor(seats, game = REVC_GAME) {
  // DOC II: one mode word per station, no entry mask or slot selector.
  if (String(game || '').toLowerCase() === DOC2_GAME) return Array.from({ length: seats }, (_, i) => [`rx${i + 1}`, DOC2_MODE_BASE + DOC2_MODE_STRIDE * i, doc2ModeReader()]);
  const w = ENTRY_WORDS[String(game || '').toLowerCase()] || ENTRY_WORDS[REVC_GAME];
  const [base, size] = [seats === 8 ? w.rx8 : w.rx4, strideOf(w, seats)];
  const out = [...(w.entry === null ? [] : [['entry', w.entry]]), ['slot_sel', w.slotSel]];
  for (let k = 1; k <= seats; k++) out.push([`rx${k}`, base + size * k + 40]);
  return out;
}

// LAB ONLY (the room debug page): which runners each station hosts, as the master holds them. A station's RX slot
// carries one 240-byte record per runner it hosts (from +96); the aligned word at +76 of a record holds the
// runner's controller (byte 0: 13 a CPU horse, below 13 a player's), its lane (byte 1, 0 to 11) and its finish
// state (byte 2). Static decode (the project's virtual station protocol notes, 3.1 and 3.2),
// to be confirmed in a lab room; that lane + 1 is the number on the horse is not established. Four seat rooms
// only (three records a station, the 816-byte path); Rev C, Rev D and DOC 2000 share the layout. Addresses only.
export const OWNER_RECORDS = 3;
// Eight seat rooms (2026-11-23): the 576-byte path, two records on stations 1 to 4 and one on stations 5 to 8 (the
// game's seat table; mp-race-telemetry.js SEAT_RECORDS).
export const OWNER_RECORDS_8 = Object.freeze([2, 2, 2, 2, 1, 1, 1, 1]);
export function ownerWatchFor(seats, game = REVC_GAME) {
  const w = ENTRY_WORDS[String(game || '').toLowerCase()];
  if (!w || (seats !== 4 && seats !== 8)) return [];
  // A game whose record offset is not known (DOC '99) watches no owner words.
  const rec0 = w.rec0 === undefined ? 96 : w.rec0;
  if (rec0 === null) return [];
  const out = [];
  for (let k = 1; k <= seats; k++) for (let j = 0; j < (seats === 8 ? OWNER_RECORDS_8[k - 1] : OWNER_RECORDS); j++) out.push([`own${k}_${j}`, (seats === 8 ? w.rx8 : w.rx4) + strideOf(w, seats) * k + rec0 + 240 * j + 76]);
  return out;
}
export const ownerOf = (word) => ({ controller: word & 0xff, lane: (word >>> 8) & 0xff, finish: (word >>> 16) & 0xff });

// The STATE byte inside an RX slot word (+43 of the slot is byte 3 of +40).
export const rxStateOf = (word) => (word >>> 24) & 0xff;

// The master latch: feed board0 watch changes; returns a new latch on the
// frame the master's STATE goes to MASTER_BUILD_STATE, else null.
export function createEntryLatch() {
  const rx = new Map();
  let masterState = null;
  let entryWord = null;
  let slotSel = null;
  let seq = 0;
  return {
    // frame: the board0 frame the change was sampled on; sizedAt: the hub's
    // per-node sized-frame counts the board read on that frame (both carried
    // on the latch).
    feed(name, value, frame = null, sizedAt = null) {
      if (/^rx\d$/.test(name)) { rx.set(Number(name.slice(2)), rxStateOf(value >>> 0)); return null; }
      if (name === 'entry') { entryWord = value >>> 0; return null; }
      if (name === 'slot_sel') { slotSel = value >>> 0; return null; }
      if (name !== 'state') return null;
      const st = value & 0xff;
      const rising = st === MASTER_BUILD_STATE && masterState !== MASTER_BUILD_STATE;
      masterState = st;
      if (!rising || !rx.size) return null;
      const slots = {};
      for (const [k, s] of rx) slots[k] = { entered: s >= ENTERED_STATE, state: s };
      seq++;
      return { seq, frame: Number.isInteger(frame) ? frame : null, sizedAt: Array.isArray(sizedAt) ? sizedAt : null, slots, mask: entryWord === null ? null : entryWord & 0xff, slotSel };
    },
  };
}

// A slot's RX state is its current occupant's only once that occupant's own
// board has sent enough sized frames since it took the slot: until then the
// hub's cover replays the previous occupant's last frame (lb-net-delay.js
// createSlotCover), so the master would still hold that occupant's STATE.
// The counts are the hub's (NET_STATUS.sized: frames the hub took from each
// board itself, never cover replays), read by board0's worker on the very
// frame it sampled the RX words for the latch (sizedAt), so no allowance for
// later frames is needed. base is the count when the slot's current
// occupant took it (read at the owner change; one read after the snapshot
// only makes the slot stale). RX_FRESH_FRAMES covers the ring and link delay
// from the hub to the master's RX copy (2 s at 60 Hz). Anything not known is
// stale: never entered.
export const RX_FRESH_FRAMES = 120;
export function freshSlots(slots, { sizedAt, baseOf }) {
  const out = {};
  for (const [k, v] of Object.entries(slots || {})) {
    const at = Array.isArray(sizedAt) ? sizedAt[Number(k)] : null;
    const base = baseOf(Number(k));
    const fresh = Number.isInteger(at) && Number.isInteger(base) && ((at - base) | 0) >= RX_FRESH_FRAMES;
    out[k] = fresh ? v : { ...v, entered: false, stale: true };
  }
  return out;
}

// A room slot's owner, watched: each change re-reads the slot's sized-frame
// base and calls onChange; each take by a remote seat steps gen (the room
// server settles a lease whose slot changed hands between two polls).
export function watchSlotOwner(o, { sizedOf, onChange = () => {} }) {
  let owner = o.owner;
  o.gen = 0;
  Object.defineProperty(o, 'owner', {
    enumerable: true,
    get: () => owner,
    set: (v) => { if (v !== owner) { owner = v; o.sizedBase = sizedOf(o.slot); if (v === 'remote') o.gen++; onChange(o); } },
  });
  return o;
}

// A latch taken while PHASE is still at the lobby releases the lobby (the
// page steps its race number) once this many master frames pass with PHASE
// still there, so a STATE 2 that is not a race build cannot hold the lobby
// closed. Counted in master frames, not wall time: about 120 s at the
// master's 30 rendered frames a second (60 s only at 60 Hz). Far longer
// than the STATE 2 to PHASE 2 gap of a real lobby end (to be measured in lab
// run 2); if it ever fires on a real race, that race's seats are not entered
// (the safe direction) and it is logged.
export const LOBBY_LATCH_FRAMES = 3600;
// Without a frame number (not expected), wall time: LOBBY_LATCH_MS.
export const LOBBY_LATCH_MS = 60000;
export function lobbyLatchExpired({ latchFrame, nowFrame, phase, latchMs = null, nowMs = null }) {
  if (phase !== 0 && phase !== 1) return false;
  if (Number.isInteger(latchFrame) && Number.isInteger(nowFrame)) return ((nowFrame - latchFrame) | 0) > LOBBY_LATCH_FRAMES;
  return Number.isFinite(latchMs) && Number.isFinite(nowMs) && nowMs - latchMs > LOBBY_LATCH_MS;
}

// Board watch changes ([frame, name, value, ...]) in frame order, a frame's
// PHASE change first (so a latch on the frame the master returns to the lobby
// takes the new race number).
export const orderChanges = (changes) => [...changes].sort((a, b) => (a[0] - b[0]) || ((b[1] === 'phase') - (a[1] === 'phase')));
