// room-seat-swap.js: the order of work of a HORSE CHANGE in the room seat, and what happens at each point it can
// break (doc-arcade docs/rooms/seat-horse-switch.md, the lobby's contract; docs/seat-contract.md here). Pure: the
// page (mp-seat.js) gives it the calls, so the order and every crash point are tested without a browser.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// One seat visit holds the station; horses come and go. A change runs in this order, and never in another:
//   card      the old card's last look, and the old horse's save queue drained (nothing of it is owed)
//   hold      POST <room server>/hold { reservation }: 200 only with no race entry or result in flight; from then
//             the room server enters no race for the station
//   lobby     POST /api/room/lease { action: "swap", lease_id: <old>, horse_id | new_horse }: the lobby ends the old
//             lease and opens the new one in one step, and answers with a seat ticket for the new lease
//   lease     the page takes the new lease: the old beat stops, the new lease is beaten at once (adopt)
//   checkout  the new lease's card (none for a new horse)
//   reader    the board's card-swap: the new card in the reader (or an empty reader), a new card generation
//   rebind    POST <room server>/rebind { reservation, ticket }: the room server binds the station to the new lease
//   done
//
// What each failure does (the outcome's `outcome`):
//   kept     NOTHING CHANGED: the old lease is live, the hold (if it was given) is released, the member plays on.
//            `words` is what to show: the lobby's own for a lobby refusal, the room server's for a refused hold.
//   leave    the seat has no usable lease (the old one ended, or the change could not be finished after the lobby
//            made it): the page ends the seat with `words`. Where a new lease was taken it is closed first.
//   done     the new horse's card is in the reader and the station is bound to the new lease.
//   aborted  the seat ended while the change ran (the page's own end path owns everything from there).
// The points, one by one:
//   hold refused (409)            kept, with the room server's words (mid race: "You can change horses after this race.")
//   hold with no answer           two more tries, then kept
//   lobby refusal                 kept, the hold released, the lobby's words; 410 or lease_ended: leave
//   lobby with no answer          the SAME request again (the lobby answers a repeat of a change that happened with
//                                 resumed: true); after SWAP_LOBBY_TRIES sends the old lease is asked after: live means
//                                 kept, ended means the change happened and the request goes on being sent
//   swapped: true (ticket refused) the change stands: the new lease is taken and beaten, the station stays on hold,
//                                 and the same request is sent again for the ticket
//   checkout or reader failure    the new lease is closed, leave
//   rebind failure                the same ticket once more (a lost reply answers already: true), then a fresh
//                                 ticket through the lobby's retry rule, at most SWAP_TICKET_TRIES tickets; a rebind
//                                 told to wait (a race in flight) waits and asks again; for good: the new lease is
//                                 closed, leave
// A page reload cannot be handled here (the page is gone): docs/seat-contract.md says how it recovers.

export const SWAP_STEPS = Object.freeze(['card', 'hold', 'lobby', 'lease', 'checkout', 'reader', 'rebind', 'done']);
/** Sends of the same swap request that get no answer before the old lease is asked after. */
export const SWAP_LOBBY_TRIES = 3;
/** Sends of the swap request that ask for a seat ticket of the new lease, at most (the change's own send is the first). */
export const SWAP_TICKET_TRIES = 4;
/** Rebind calls for one change at most. */
export const SWAP_REBIND_TRIES = 10;
export const SWAP_RETRY_MS = 3000;
/** A rebind the room server told to wait (a race still in flight for the station). */
export const SWAP_REBIND_WAIT_MS = 5000;

/** The lobby's own sentence for an answer it has no words for (seat-horse-switch.md section 4). */
export const SWAP_FALLBACK_TEXT = 'You cannot change horses right now. Try again in a minute.';
/** The line a card held out of the reader gets ("[name] is in your hand. ..."): true only until the card goes in. */
const HAND_LINE_END = ' is in your hand. Press Insert card to put it in.';
export const isHandLine = (text) => typeof text === 'string' && text.endsWith(HAND_LINE_END);
/** The seat's own lines (things the lobby never sees): plain words, no codes. */
// THE RELEASES WHOSE SEATS OPEN "Which horse next?" WHEN THE GAME GIVES THE CARD BACK (and whose lobby changes horses
// in the seat: doc-arcade lib/roomSeatSwap SWAP_ROMS). Rev C, and Rev C Rebalanced (both editions), which runs from the
// stock Rev C files (editions.js filesFrom 'A'), so its eject is Rev C's (John R Reeves III, MHA, 2026-12-06: "all of
// our rooms operate the same"). DOC II and DOC II English joined 2026-12-07 after the seat horse change lab (Smolcomp
// swap-1206); Rev D joined after lab revd-r2 (the page puts its card back after the choice); DOC '99 joined 2026-12-07
// (doc-ops #1481: its game keeps the card while the member plays on, and gives it back when they stop, as Rev D's).
export const CARD_OUT_CHOOSER_RELEASES = Object.freeze(['revc', 'revcb', 'revcb2', 'doc2', 'doc2en', 'revd', 'doc99']);
export const cardOutChooser = (release) => CARD_OUT_CHOOSER_RELEASES.includes(String(release || ''));
// THE RELEASES WHOSE GAME GIVES THE CARD BACK AFTER EVERY RACE (DOC 2000, doc-ops #1471): the page puts it back by
// itself for the next race, so "Which horse next?" does not open at each one. Change horse pressed while the card is
// in the game ASKS for it: at the next card out the chooser opens instead of the card going back (doc-ops #1481).
export const CHANGE_AT_CARD_OUT_RELEASES = Object.freeze(['doc2k']);
export const changeAtCardOut = (release) => CHANGE_AT_CARD_OUT_RELEASES.includes(String(release || ''));

export const SWAP_TEXT = Object.freeze({
  cardBusy: (name) => `${name}'s card is still being saved. Try again in a moment.`,
  cardIn: (name) => `${name} is still in the game. Finish this game first: when the game gives the card back you can change horses.`,
  // CHANGE_AT_CARD_OUT_RELEASES: Change horse pressed while the card is in the game.
  cardInAsked: (name) => `When this race is over the game gives ${name}'s card back, and "Which horse next?" opens.`,
  roomUnreachable: 'The room did not answer, so nothing was changed. You can keep playing, or try again in a moment.',
  lobbyUnreachable: 'The rooms did not answer, so nothing was changed. You can keep playing, or try again in a moment.',
  roomRefused: 'This room cannot change horses right now. Nothing was changed.',
  failed: (name) => `The change to ${name} could not be finished, so this seat has to close. Nothing was lost. Go back to the rooms and sit down again.`,
  lost: 'The rooms did not answer the change, so this seat has to close. Nothing was lost. Go back to the rooms and sit down again.',
  working: (name) => `Changing to ${name}. One moment.`,
  done: (name) => `${name}${HAND_LINE_END}`,
  // The card went in (the insert button, or the game wrote it): the "in your hand" line is no longer true.
  cardNowIn: (name) => `${name}'s card is in the game.`,
  doneNew: 'The reader is empty. Make your new horse in the game. It can race once it is saved.',
  doneAdopt: 'Saving the new horse you made. Your buttons are off until it is saved.',
});

/**
 * THE SEAT'S OWN LINE ONCE THE CARD IS IN THE GAME (the seat test of 2026-11-24: it read "Seat 1. You can enter the
 * next race." through a whole race). What is true at each stage, from what the seat's own board says:
 *   the card in, no race on                    "[name]'s card is in the game."
 *   a race on that this seat entered           "[name]'s card is in the game. Your race is running."
 *   a race on that it did not enter            "[name]'s card is in the game. This race started without you. You can enter the next one."
 *   for RACE_OVER_MS after its own race ended  "[name]'s card is in the game. The race is over."
 * null while the card is not in the game (the page's other lines say what to do then). cardIn: the reader has the
 * card; raceOn: the board's race flag; entered: this seat was entered when it went up; overMs: ms since a race this
 * seat ran ended, or null.
 */
export const RACE_OVER_MS = 45000;
export function stationLine({ name, cardIn = false, raceOn = false, entered = false, overMs = null } = {}) {
  if (!cardIn) return null;
  const base = SWAP_TEXT.cardNowIn(name);
  if (raceOn) return entered ? `${base} Your race is running.` : `${base} This race started without you. You can enter the next one.`;
  if (typeof overMs === 'number' && overMs >= 0 && overMs < RACE_OVER_MS) return `${base} The race is over.`;
  return base;
}
/** The lines the page puts up when the station is the seat's ("Seat 1 in room r1.", "Seat 1. You can enter the next race."): stationLine may replace them, and nothing else that is not its own. */
// A NEW HORSE's first line, the steps for its version (DOC @ Home 0.9.6, doc-lab NEWHORSE-FINDINGS-1221: players
// waited at the title screen, not knowing the game makes the horse). Rev C, Rebalanced and Rev D: Start on the title
// screen opens the sire screen, then the dam, then "Name your horse" (a letter grid ending in End; tester/README, the
// first new horse 2026-11-27). DOC '99 and DOC 2000 show the same sire and dam offer with a katakana name grid (its
// last key's label is not checked, so the line does not name it). DOC II's screens are not walked yet: its line says
// to follow the game. Any other release keeps the general line.
export const NEW_HORSE_STEPS = Object.freeze({
  cabinet: 'New horse: press Start on the game\'s title screen, choose a sire and then a dam, then type its name and choose End.',
  jp: 'New horse: press Start on the game\'s title screen, choose a sire and then a dam, then type its name.',
  // DOC II's name grid (0.9.6 version test): the letter under the cursor shows in the name box before it is typed,
  // and End does nothing until the name has 2 letters; the game says neither, so the line does.
  doc2: 'New horse: press Start on the game\'s title screen, then follow the game\'s steps to make your horse. A name needs at least 2 letters, and the letter under the cursor is only added when you press OK.',
  any: 'New horse: make your horse in the game.',
});
export const NEW_HORSE_SAVED_LATER = 'It can race once it is saved.';
export function newHorseStartText(release) {
  const r = String(release || '');
  const steps = r === 'revc' || r === 'revcb' || r === 'revcb2' || r === 'revd' ? NEW_HORSE_STEPS.cabinet
    : r === 'doc99' || r === 'doc2k' ? NEW_HORSE_STEPS.jp
      : r === 'doc2' || r === 'doc2en' ? NEW_HORSE_STEPS.doc2 : NEW_HORSE_STEPS.any;
  return `${steps} ${NEW_HORSE_SAVED_LATER}`;
}
// AFTER A NEW HORSE'S FIRST SAVE (DOC @ Home 0.9.6; live test 2026-12-21: the saved DOC II English horse sat out
// until the player pressed I): the page presses Insert card for it when the game is back at its card screen (STATE 0)
// with the card still in the seat's reader, nothing else is putting it back, no chooser is open and the game has not
// given the card back (that is the card-out chooser's, or DOC 2000 and Rev D's own re-insert).
// AFTER THE GAME'S OWN SCREENS (review 2 of #124): DOC II reads STATE 0 all through its creation screens (no card
// session), so STATE 0 alone is not the card screen. The press waits for QUIET: no card write and no key or button of
// the player's for NEW_HORSE_INSERT_QUIET_MS (the creation screens take presses; the card screen waits for the card).
// One run (NEW_HORSE_INSERT_TRIES), itself bounded (NEW_HORSE_INSERT_LIMIT: 2 presses, 45 s, stopped by the player's own
// key or button), only within NEW_HORSE_INSERT_WINDOW_MS of the save; then the player's own Insert card is the way.
export const NEW_HORSE_INSERT_AFTER_MS = 4000;
export const NEW_HORSE_INSERT_QUIET_MS = 8000;
export const NEW_HORSE_INSERT_TRIES = 1;
// The one run the watch starts (mp-seat.js and mp-stream-seat.js autoReinsert's limit): at most 2 presses, within 45 s.
export const NEW_HORSE_INSERT_LIMIT = Object.freeze({ presses: 2, ms: 45_000 });
// DOC II KEEPS ITS NEW HORSE (version test 2026-12-21, 3 of 3: doc2, doc2en and a home host): right after a new horse's
// first save the game's paddock menu opens on Quit (やめる) with its timer running, and the timer takes Quit, so the game
// gives the brand-new card back. That first card out is not the member's "Which horse next?": the page puts the card
// straight back in (runNewHorseKeep below: the bounded insert, NEW_HORSE_INSERT_LIMIT, now and at the next entry), for
// the first card out within NEW_HORSE_KEEP_MS of the save. It never opens the chooser (retest of build 2).
export const NEW_HORSE_KEEP_RELEASES = Object.freeze(['doc2', 'doc2en']);
export const NEW_HORSE_KEEP_MS = 120_000;
export function newHorseKeepAtCardOut({ release, createdAt, kept, asked = false, now = Date.now() }) {
  return !asked && !kept && NEW_HORSE_KEEP_RELEASES.includes(String(release || '')) && Number.isFinite(createdAt) && now - createdAt >= 0 && now - createdAt <= NEW_HORSE_KEEP_MS;
}
// THE KEEP'S TWO ROUNDS (retest of build 2, 2026-12-21, home host DOC II EN): the game's menu timer can give the new
// card back just as the race's entry closes, so the bounded insert right after the eject is not taken, and opening
// "Which horse next?" then asked the member about a horse they had just made. So the keep tries twice: at once (the
// entry may still be open), then at the next race's PHASE 1 (the entry, timed as DOC 2000's re-insert is). It stops
// at the member's own key or button, a chooser, a change or the seat's end. If neither round takes, the page says
// "Press Insert card" (the help line), never the chooser. insert(phase1At): one bounded run (null: now), true when
// the game took the card; nextEntry(ms): the next PHASE 1's time, or null; going(): still this keep's to run.
export const NEW_HORSE_KEEP_NEXT_ENTRY_MS = 360_000;
export async function runNewHorseKeep({ insert, nextEntry, going }) {
  if (await insert(null)) return 'in';
  if (!going()) return 'stopped';
  const p1 = await nextEntry(NEW_HORSE_KEEP_NEXT_ENTRY_MS);
  if (!going()) return 'stopped';
  if (p1 === null) return 'no entry';
  if (await insert(p1)) return 'in';
  return going() ? 'not taken' : 'stopped';
}
// THE GAME'S STATE AS THE CARD RULES READ IT (mp-seat.js gameStateNow: the card gate, cardInPlay, gameTookCard, the new
// horse's insert watch). st: the board's STATE now; cardOut: the page's last game eject ({ gen, state: STATE at the
// eject, moved: STATE changed since }); gen: the reader's card generation now. A non-zero STATE unchanged since the
// game's own eject of this card is left over, not the game holding a card, so it reads 0 (the live test of 2026-12-21,
// DOC II English New horse, lease bd237378: the seat card word stayed non-zero at the attract screen after the eject).
// The releases the rule applies to (mp-seat.js gameStateNow): DOC II only (review of #138).
export const STALE_CARD_STATE_RELEASES = Object.freeze(['doc2', 'doc2en']);
//
// RUN 5 OF 2026-12-22 (サナ, the fifth deadlock in a row): the rule above ended at any STATE move and at the page's own
// press, and the page's own press then shut the card gate under itself (room-seat-input.js masks the card bit while
// STATE is not 0), so the put-back's press never reached the game, its check read the left-over STATE as the game
// taking the card ('in' with no press), the page said "still in the game", and the I key stayed dead. Now: from the
// eject of this card until the reader's own card-in (the insert button's edge, the page's press or the player's, as the
// board posts it), any STATE reads 0: the card is out. The values the game left while it was out are kept (staleState;
// staleByte, DOC II's card byte as it is). After the card-in the game holds the card once its card byte (without one,
// its STATE) leaves the value it held while out; from then (taken) STATE is the game's own again.
// RUN 6 (2026-12-24, カカ): the rule no longer ends at a new card generation. After the game's own hand-back the page
// empties the reader (gen 1) and Keep fills it again (gen 2), so the old gen test ended the rule with the card in the
// member's hand and DOC II's attract byte (1) shut the I key. Only the game taking a card ends it now (taken).
// (gen is kept in the signature for the callers; it is not read.)
export function cardStateAfterEject(st, cardOut, gen, byte = null) { // eslint-disable-line no-unused-vars
  if (!Number.isInteger(st) || st === 0 || !cardOut || cardOut.taken === true) return st;
  if (cardOut.back !== true) return 0;
  if (byte === 0) return 0; // DOC II's card byte: no card in the game
  if (Number.isInteger(cardOut.staleByte) && Number.isInteger(byte)) return byte === cardOut.staleByte ? 0 : st;
  return st === cardOut.staleState ? 0 : st;
}
/** The eject's bookkeeping on every watch change (mp-seat.js): the left-over values while out, taken once the card is back and the game moved on. */
export function cardOutWatch(cardOut, st, byte = null) {
  if (!cardOut || cardOut.taken === true) return cardOut;
  if (cardOut.back !== true) {
    if (Number.isInteger(st) && st !== 0) cardOut.staleState = st;
    if (Number.isInteger(byte) && byte !== 0) cardOut.staleByte = byte;
    return cardOut;
  }
  if (Number.isInteger(st) && st !== 0 && cardStateAfterEject(st, cardOut, cardOut.gen, byte) !== 0) cardOut.taken = true;
  return cardOut;
}
/** A new eject's record: the generation, its time, and the values the game shows at it (0 is no left-over). */
/**
 * The card gate's answer on DOC II (mp-seat.js setCardGate; run 6, 2026-12-24): the card button may reach the game when
 * the game's STATE as the card rules read it is 0, or when the member holds the card (a horse in the reader, not in the
 * game: cardIn false). DOC II's seat card byte sits at 1 on the attract screen with no card (run 6: 14:38:36 to 14:40:12
 * after the game's hand-back, and before the first New horse), which read as "the game holds a card".
 */
export function cardGateOpen({ st, stale = false, cardIn = false, hasCard = false, empty = false }) {
  if (!Number.isInteger(st) || st === 0) return true;
  return !!stale && !cardIn && !!hasCard && !empty;
}
/**
 * NO NEW HORSE WITH A CARD IN HAND (DOC II, run 7 of 2026-12-24): after Keep, with カカサ in the member's hand, Start
 * ran the game's whole Create New Horse flow on the reader holding カカサ's card; the site refused the save ("the card is
 * another horse") 4.5 minutes later and the seat closed. While the member holds a card (in the reader, not in the
 * game) on DOC II, Start does not reach the game and the seat says why at the press (startGateOpen, NEW_HORSE_HELD_TEXT).
 * If the game enters creation anyway (its seat card byte reads 5 or 6 with no card in: run 6's New horse values,
 * DOC2_NEW_HORSE_BYTES), the same words go up at once (newHorseWhileHeld).
 */
export const DOC2_NEW_HORSE_BYTES = Object.freeze([5, 6]);
export function holdsCardOnly({ stale = false, cardIn = false, hasCard = false, empty = false }) {
  return !!stale && !cardIn && !!hasCard && !empty;
}
export function startGateOpen(hold) { return !holdsCardOnly(hold); }
export function newHorseWhileHeld(hold, byte) { return holdsCardOnly(hold) && DOC2_NEW_HORSE_BYTES.includes(byte); }
// The game entered creation anyway (the byte 5 or 6 trigger): no Insert card advice, the card in hand cannot go in now.
export const NEW_HORSE_HELD_MAKING_TEXT = (name) => `You hold ${name}, so this new horse can't be saved. Let the game finish its steps (nothing will be saved), or go back to Rooms and choose New horse.`;
export const NEW_HORSE_HELD_TEXT = (name) => `${name} is in your hand. A new horse can't be made while you hold a card. Press Insert card to play ${name}, or go back to Rooms and choose New horse.`;
// The two lines above are true only while the card is in the member's hand, like the hand line (run 8, 2026-12-24: the
// refusal stayed up 90 s after the card went in and the game ran the horse). The card going in takes either down and
// says "[name]'s card is in the game." (mp-seat.js cardNowIn).
export const isHeldLine = (text, name) => typeof text === 'string' && (text === NEW_HORSE_HELD_TEXT(name) || text === NEW_HORSE_HELD_MAKING_TEXT(name));
export const isCardInHandLine = (text, name) => isHandLine(text) || isHeldLine(text, name);
// DOC II's saving line (mp-seat.js newHorseWrote, run 8): due NEW_HORSE_SAVING_SAY_MS after new horse write w only
// while that write is still owed: the same new horse (current), no newer write, not saved, not answered (torn or
// refused), its buttons still held, the seat not ending (ended) and its queue not stopped (stopped).
export function savingLineDue(n, w, ended, stopped, current) {
  return !!n && current === n && n.writes === w && !n.created && !n.refused && !!n.held && !ended && !stopped;
}
export function newCardOut({ gen, at, n, st, byte = null }) {
  return { at, gen, n, state: st, staleState: Number.isInteger(st) && st !== 0 ? st : null, staleByte: Number.isInteger(byte) && byte !== 0 ? byte : null, back: false, taken: false };
}
/** A card write after the game's eject of this card, before it went back in: the card file's last flush, not the game holding the card (run 5, 2026-12-22: write 3 came after the save and set the card in again). */
// Before the card-in the game cannot hold a card from the reader, so any write while the record is not back and not
// taken is the ejected card's last flush, even after Keep's refill (review of #141: a late flush after the refill must
// not count the card in). Another horse or a New horse clears the record on DOC II (mp-seat.js readerSwap), so a new
// horse the game writes with no press is never taken for a flush. (gen and empty: kept for the callers, not read.)
export function writeAfterEject(cardOut, gen, empty = false) { // eslint-disable-line no-unused-vars
  return !!cardOut && cardOut.taken !== true && cardOut.back !== true;
}
/**
 * The eject record at each card event, as mp-seat.js wires it (the run-5 replay test drives these same calls).
 * onWrite: true when the write is the trailing flush (the page does not count the card in); a write after the
 * card-in proves the game holds the card (taken). onCardIn: the card is back in the reader. onChange: one watch
 * change at a time (review of #140: a card byte that moves away and back inside one batch is still seen).
 */
export function cardOutOnWrite(cardOut, gen, empty = false) {
  if (writeAfterEject(cardOut, gen, empty)) return true;
  // Any other write proves the game holds a card: the rule ends (after the card-in, or a card the game made itself).
  if (cardOut) cardOut.taken = true;
  return false;
}
export function cardOutOnCardIn(cardOut) { if (cardOut) cardOut.back = true; return cardOut; }
export function cardOutOnChange(cardOut, counts, w) {
  if (cardOut && w && (w[1] === 'state' || w[1] === 'card_byte')) cardOutWatch(cardOut, counts.state, counts.cardByte);
  return cardOut;
}
export const NEW_HORSE_INSERT_WINDOW_MS = 180_000;
export function newHorseInsertDue({ ended, hasCard, gameState, reinserting, cardGivenBack, chooserOpen, quietMs = Infinity }) {
  return !ended && !!hasCard && gameState === 0 && !reinserting && !cardGivenBack && !chooserOpen && quietMs >= NEW_HORSE_INSERT_QUIET_MS;
}
/**
 * The watch both seat pages run after a new horse's first save: every pollMs it reads the seat (read(): the fields of
 * newHorseInsertDue, quietMs included) and calls fire() when due, at most NEW_HORSE_INSERT_TRIES times, the next try
 * no sooner than a new quiet spell after the last; it stops at the window's end, at stop(), or when read() says ended.
 */
export function newHorseInsertWatch({ read, fire, now = Date.now, setTimer = setInterval, clearTimer = clearInterval, pollMs = 1000, startAt = null }) {
  const t0 = startAt ?? now();
  let tries = 0, lastFire = -Infinity, timer = null;
  const stop = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const step = () => {
    const t = now();
    if (t - t0 > NEW_HORSE_INSERT_WINDOW_MS || tries >= NEW_HORSE_INSERT_TRIES) { stop(); return; }
    if (t - t0 < NEW_HORSE_INSERT_AFTER_MS) return;
    const s = read();
    if (!s || s.ended) { stop(); return; }
    if (t - lastFire < NEW_HORSE_INSERT_QUIET_MS) return;
    if (!newHorseInsertDue(s)) return;
    tries++; lastFire = t;
    try { fire(); } catch { /* the page's own press reports itself */ }
  };
  timer = setTimer(step, pollMs);
  return { stop, step, tries: () => tries };
}
// The seat start line's second sentence (mp-seat.js puts it up; isSeatStartLine matches it). One constant, alone on
// its own line, so the words live in one place.
export const NEXT_RACE_TEXT =
  'You can enter the next race.';
const escapeForRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SEAT_START_RE = new RegExp(`^Seat [0-9]{1,2}(?: in room [\\w-]{1,64})?\\.(?: ${escapeForRegExp(NEXT_RACE_TEXT)})?$`);
export const isSeatStartLine = (text) => typeof text === 'string' && SEAT_START_RE.test(text);

const isWords = (s) => typeof s === 'string' && s.trim().length > 0 && !/^[a-z0-9_]+$/.test(s.trim());
const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 300);
/**
 * What to show for a refusal: the sender's own words (`error`, or `message` in a horses answer), as they are. A body
 * with no words (a bare code, or nothing), and a 400 or 401 (whose text is for a programmer), get the lobby's own
 * fallback sentence. Never an invented reason.
 */
export function refusalWords(body, status = 0) {
  const b = body && typeof body === 'object' ? body : {};
  const own = isWords(b.error) ? b.error : isWords(b.message) ? b.message : null;
  if (!own) return SWAP_FALLBACK_TEXT;
  if ((status === 400 || status === 401) && typeof b.code !== 'string') return SWAP_FALLBACK_TEXT;
  return clean(own);
}
const codeOf = (body) => (body && typeof body.code === 'string' && /^[a-z0-9_]{1,40}$/.test(body.code) ? body.code : null);
const okReply = (r) => !!r && !r.network && r.status >= 200 && r.status < 300 && !!r.body && r.body.ok !== false;
const noAnswer = (r) => !r || r.network === true || r.status >= 500 || r.status === 0;

// A FOAL BRED IN THE SEAT (Discord, 2026-12-27: a member retired a horse at race 20, bred it, and the foal was lost).
// The game writes the foal over the card in the reader, so its first save is refused as another horse's. On the real
// stable, where the lobby lets a new horse be made in this room, the seat keeps it by itself: the same change as
// "New horse", with the card the game wrote taken as the new horse's. No question is asked (the only other choice was
// to lose the foal). Not on DOC II, whose rooms do not keep a foal (its queue has dropped that card already).
export const KEEP_FOAL_PICK = Object.freeze({ newHorse: true, name: 'your new horse', adopt: true });
export function keepsFoal(body, release) {
  return !!body && body.ok === true && body.scope === 'stable' && body.new_horse === true && body.can_swap === true
    && typeof release === 'string' && !STALE_CARD_STATE_RELEASES.includes(release);
}

/**
 * runHorseSwap(choice, deps) -> { outcome, code, words, session, steps, ... }
 *   choice  { horseId, name } for one of the member's horses, or { newHorse: true, name } (adopt: true when the card
 *           the game already wrote is the new horse's)
 *   deps    cardOut()            -> { ok } | { ok: false, words }   the old card's last look and its queue's drain
 *           hold()               -> { status, body } | { network: true }
 *           releaseHold()        -> anything (best effort; never throws)
 *           lobbySwap(choice)    -> { status, body } | { network: true }   the SAME request every time
 *           oldLeaseLive()       -> true | false | null (not known)
 *           adopt(reply)         -> the new lease's session (the old beat stopped, the new one started), or null
 *           checkout(session)    -> { ok: true, card, newHorse } | { ok: false, why }
 *           cardSwap(session, co)-> { ok: true } | { ok: false, why }
 *           rebind(ticket)       -> { status, body } | { network: true }
 *           ticketLive(expS)     -> the ticket can still be used (its exp, unix seconds, against the servers' clock)
 *           abandon(session)     -> closes the new lease (best effort)
 *           ended()              -> the seat has ended (the change stops at its next step)
 *           wait(ms), onStep(name)
 */
export async function runHorseSwap(choice, deps) {
  const d = deps;
  const steps = [];
  const step = (s) => { steps.push(s); try { if (d.onStep) d.onStep(s); } catch { /* the page's */ } };
  const out = (o) => ({ code: null, words: null, session: null, ...o, steps });
  const quiet = async (fn) => { try { return await fn(); } catch { return null; } };
  const ended = () => { try { return !!d.ended(); } catch { return false; } };
  const name = choice && choice.name ? choice.name : 'your horse';

  // 1. The old card.
  step('card');
  const c = await quiet(() => d.cardOut());
  if (ended()) return out({ outcome: 'aborted' });
  if (!c || c.ok !== true) return out({ outcome: 'kept', code: 'card', words: (c && c.words) || SWAP_FALLBACK_TEXT });

  // 2. The hold.
  step('hold');
  let h = null;
  for (let tries = 1; tries <= 3; tries += 1) {
    h = await quiet(() => d.hold());
    if (ended()) return out({ outcome: 'aborted' });
    if (!(noAnswer(h) || h.status === 429)) break;
    if (tries < 3) await d.wait(SWAP_RETRY_MS);
  }
  if (!okReply(h)) {
    if (noAnswer(h) || h.status === 429) return out({ outcome: 'kept', code: 'room_unreachable', words: SWAP_TEXT.roomUnreachable });
    // A refusal with the room server's own words (409: a race in flight, or a cap of the visit); any other answer
    // (an older room server: 404) means this room cannot change horses.
    if (h.status === 409) return out({ outcome: 'kept', code: codeOf(h.body) || 'hold_refused', words: refusalWords(h.body, 409), status: 409 });
    return out({ outcome: 'kept', code: 'no_hold', words: SWAP_TEXT.roomRefused, status: h.status });
  }
  const kept = async (o) => { await quiet(() => d.releaseHold()); return out({ outcome: 'kept', ...o }); };

  // 3. The lobby's swap. One request, sent again as it is whenever it got no answer.
  step('lobby');
  let session = null;
  let tickets = 0;
  // One send. Returns { reply } (a 200 with a ticket, or a swapped: true body), { refused } or { none }.
  const send = async () => {
    const r = await quiet(() => d.lobbySwap(choice));
    if (noAnswer(r)) return { none: true };
    if (okReply(r) && typeof r.body.ticket === 'string' && r.body.ticket) return { reply: r.body, ticket: true };
    // The change stands and only the ticket was refused (swapped: true); a 2xx that names a new lease and no ticket
    // is read the same way (never as "nothing changed").
    if (r.body && (r.body.swapped === true || (okReply(r) && typeof r.body.lease_id === 'string'))) return { reply: r.body, ticket: false, wait: Number(r.body.retry_after_s) > 0 ? Math.min(60000, Number(r.body.retry_after_s) * 1000) : SWAP_RETRY_MS };
    return { refused: r };
  };
  let first = null;
  let sends = 0;
  let asked = false;
  for (;;) {
    const a = await send();
    sends++;
    if (ended()) return out({ outcome: 'aborted' });
    if (a.reply) { first = a; break; }
    if (a.refused) {
      const r = a.refused;
      const words = refusalWords(r.body, r.status);
      const code = codeOf(r.body);
      // The old lease is gone (410, or the step refused after it ended it): the seat has no lease.
      if (r.status === 410 || (r.body && r.body.lease_ended === true)) { await quiet(() => d.releaseHold()); return out({ outcome: 'leave', code: code || 'lease_ended', words, status: r.status }); }
      if (r.status === 401) { await quiet(() => d.releaseHold()); return out({ outcome: 'leave', code: 'token', words, status: 401 }); }
      // Any other refusal: nothing has changed.
      return kept({ code, words, status: r.status, body: r.body });
    }
    // No answer. After SWAP_LOBBY_TRIES sends the old lease says whether the change happened.
    if (sends >= SWAP_LOBBY_TRIES && !asked) {
      asked = true;
      const live = await quiet(() => d.oldLeaseLive());
      if (ended()) return out({ outcome: 'aborted' });
      if (live !== false) return kept({ code: 'unreachable', words: SWAP_TEXT.lobbyUnreachable });
      // The old lease has ended: the change happened. The same request is the only way to its ticket.
    }
    if (sends >= SWAP_LOBBY_TRIES * 2) { await quiet(() => d.releaseHold()); return out({ outcome: 'leave', code: 'swap_lost', words: SWAP_TEXT.lost }); }
    await d.wait(SWAP_RETRY_MS);
    if (ended()) return out({ outcome: 'aborted' });
  }

  // 4. The new lease: taken at once (its beat starts), with or without a ticket yet.
  step('lease');
  session = d.adopt(first.reply);
  if (!session) { await quiet(() => d.releaseHold()); return out({ outcome: 'leave', code: 'bad_reply', words: SWAP_TEXT.lost }); }
  const forGood = async (code) => {
    await quiet(() => d.abandon(session));
    await quiet(() => d.releaseHold());
    return out({ outcome: 'leave', code, words: SWAP_TEXT.failed(name), session });
  };
  let ticket = first.ticket ? { t: first.reply.ticket, exp: first.reply.exp } : null;
  tickets = 1; // the change's own send asked for one, given or not
  let ticketWait = first.ticket ? 0 : first.wait;
  // A ticket for the new lease through the lobby's retry rule (the same request again). null: none to be had.
  const freshTicket = async () => {
    while (tickets < SWAP_TICKET_TRIES) {
      if (ticketWait > 0) { await d.wait(ticketWait); if (ended()) return null; }
      tickets++;
      const a = await send();
      if (ended()) return null;
      if (a.reply && a.ticket) { ticketWait = 0; return { t: a.reply.ticket, exp: a.reply.exp }; }
      if (a.refused && !noAnswer(a.refused) && a.refused.status !== 429) return null; // the lobby says no for good (410: not this change)
      ticketWait = a.reply && a.wait ? a.wait : SWAP_RETRY_MS;
    }
    return null;
  };

  // 5. The new lease's card.
  step('checkout');
  const co = await quiet(() => d.checkout(session));
  if (ended()) return out({ outcome: 'aborted', session });
  if (!co || co.ok !== true) return forGood('checkout');

  // 6. The reader.
  step('reader');
  const sw = await quiet(() => d.cardSwap(session, co));
  if (ended()) return out({ outcome: 'aborted', session });
  if (!sw || sw.ok !== true) return forGood('reader');

  // 7. The rebind.
  step('rebind');
  let sameAgain = false;
  for (let tries = 0; tries < SWAP_REBIND_TRIES; tries++) {
    if (!ticket || !d.ticketLive(ticket.exp)) {
      ticket = await freshTicket();
      sameAgain = false;
      if (ended()) return out({ outcome: 'aborted', session });
      if (!ticket) return forGood('ticket');
    }
    const r = await quiet(() => d.rebind(ticket.t));
    if (ended()) return out({ outcome: 'aborted', session });
    if (okReply(r)) { step('done'); return out({ outcome: 'done', session, newHorse: co.newHorse === true, repeat: r.body.already === true }); }
    if (noAnswer(r) || r.status === 429) {
      // The reply may be lost: the same ticket once more (the room server answers a repeat as done), then a fresh one.
      if (sameAgain) ticket = null;
      sameAgain = true;
      await d.wait(SWAP_RETRY_MS);
      if (ended()) return out({ outcome: 'aborted', session });
      continue;
    }
    const code = codeOf(r.body);
    if (r.status === 409 && (code === 'race_owed' || code === 'settling')) { await d.wait(SWAP_REBIND_WAIT_MS); if (ended()) return out({ outcome: 'aborted', session }); continue; }
    // A ticket the room server would not take (used, run out, its clock): a fresh one. Anything else is for good.
    if (r.status === 403 && code === null) { ticket = null; sameAgain = false; continue; }
    return forGood(code || 'rebind');
  }
  return forGood('rebind');
}
