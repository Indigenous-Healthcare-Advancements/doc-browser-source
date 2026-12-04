// editions.js: the browser game's edition registry (doc-ops
// research/engine-bible/browser/EDITION_MODEL.md). One row per edition: a
// release (the arcade set it runs) plus how its game image is made.
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The same table lives in doc-arcade src/lib/browserEdition.ts; the two
// must agree on every id, name, release, build, filesFrom, linkTag and
// buildable value of the rows both hold. Ids are permanent (they are stored
// with every horse and signed into every card version). Editions never mix
// (D-059, D-062).
//
// B73 is a ROOM edition only (ROOM_ONLY_EDITIONS): the final Rebalanced
// recipe (D-073) run as its own room release, revcb2 (doc-ops #1456 Plan v2;
// D-077, doc-ops PR #1458), beside B (release revcb, the three-fix D-072
// recipe). Its horses
// live in the lobby's room stable under revcb2, never in the /pilot browser
// card store (A and B only; no card key pair for B73), so doc-arcade's
// browserEdition.ts does not carry it and the stable game never takes it
// (card-stable.js EDITIONS, rom-setup.js BUILDABLE_EDITIONS). It shares B's
// link tag 2 (no core change): the session tag, made from the built image's
// hash, keeps a B link and a B73 link apart, and each lookup by link tag
// names the room release too (core-pin.js linkTagEdition). Its player name
// is B's, "Rev C Rebalanced" (John, 2026-11-30): a name never tells editions
// apart. The edition id, the release key and the built image hash do, and
// logs and internal labels use those. B73's recipe is room only as well: it
// is registered by edition-b73.js, which the stable game never imports.
//
// D2 is DOC II Japanese (derbyoc2, the stock files; doc-ops #1472, plan
// 04-doc2.md item A1): a ROOM edition only, like B73 (house rooms, never the
// stable game or a player's own host, PARITY-PLAN), so doc-arcade's
// browserEdition.ts does not carry it. Its family is 'doc2': DOC II horses
// never mix with the 'eng' or 'jp' families. Link tag 6: the core 2026f7f79
// (core-pin.js SHIPPED_CORE, approved by John R Reeves III, MHA 2026-12-03)
// accepts it; the earlier core 9f61211c3 refused it.
// D2E is DOC II English (release doc2en, doc-ops #1472): the member's own
// English DOC II set, the one the cabinets and DOC Host 3.3.0 run, under the
// same file name derbyoc2.zip. Only its program member (epr-22306b.ic22,
// the English text patch) differs from D2's stock set; the eleven mask ROMs
// are the same files (game-pin.js set "D2E"). Same family 'doc2' and the same
// link tag 6 as D2. A stock edition's link carries the fixed session tag, so
// what keeps a D2 room and a D2E room apart is the room server: each release
// has its own room, its own folder and file (config.mjs refuses doc2 and
// doc2en on one game path) and each seat checks its own files against its
// own set (game-check.js).
// Room only, like D2.
//
// A new edition registers by flipping `buildable` to true here and in
// doc-arcade, in its own lane's PR, once its port works. Until then the game
// refuses it everywhere (rom-setup.js editionProblem 'not-built'), it has no
// link tags (edition-b.js LINK_EDITION), and the stable never offers it.
//
// build: 'stock' = the stored game file as it is; 'edition-b' = rebuilt in
// page memory from the stock Rev C set (edition-b.js, D-072).
// filesFrom: the edition whose stored game files this edition runs from.
// linkTag: the LinkBus edition tag (linkbus/linkbus.h enum Edition). Tags of
// editions that are not buildable are reserved only: the core refuses them
// until the core/link lane adds them.
// manifest: a built edition's recipe, by manifest id (edition-b.js specFor
// refuses a recipe that names another): B builds FIXROM-REVC (D-072, three
// fixes, edition-b-spec.js) and B73 builds FIXROM-REVC-D073 (D-073, 17
// fixes, edition-b73-spec.js). Both recipes say "edition": "B", the recipe
// family; what keys saves and links is the registry id and the built image,
// never "B" alone (doc-ops editionb README, "Edition key"). null when stock.

const row = (r) => Object.freeze(r);

export const EDITION_REGISTRY = Object.freeze([
  row({ id: 'A', name: 'Rev C', release: 'drbyocwc', build: 'stock', filesFrom: 'A', linkTag: 1, family: 'eng', buildable: true, manifest: null }),
  row({ id: 'B', name: 'Rev C Rebalanced', release: 'drbyocwc', build: 'edition-b', filesFrom: 'A', linkTag: 2, family: 'eng', buildable: true, manifest: 'FIXROM-REVC' }),
  row({ id: 'B73', name: 'Rev C Rebalanced', release: 'drbyocwc', build: 'edition-b', filesFrom: 'A', linkTag: 2, family: 'eng', buildable: true, manifest: 'FIXROM-REVC-D073' }),
  row({ id: 'J99', name: "DOC '99", release: 'derbyoc', build: 'stock', filesFrom: 'J99', linkTag: 3, family: 'jp', buildable: false, manifest: null }),
  row({ id: 'J2K', name: 'DOC 2000', release: 'derbyo2k', build: 'stock', filesFrom: 'J2K', linkTag: 4, family: 'jp', buildable: false, manifest: null }),
  row({ id: 'RD', name: 'Rev D', release: 'derbyocw', build: 'stock', filesFrom: 'RD', linkTag: 5, family: 'eng', buildable: false, manifest: null }),
  row({ id: 'D2', name: 'DOC II Japanese', release: 'derbyoc2', build: 'stock', filesFrom: 'D2', linkTag: 6, family: 'doc2', buildable: false, manifest: null }),
  row({ id: 'D2E', name: 'DOC II English', release: 'derbyoc2', build: 'stock', filesFrom: 'D2E', linkTag: 6, family: 'doc2', buildable: false, manifest: null }),
]);

const BY_ID = new Map(EDITION_REGISTRY.map((e) => [e.id, e]));

export const EDITION_IDS = Object.freeze(EDITION_REGISTRY.map((e) => e.id));
/** The editions this build of the game can run, in registry order. */
export const BUILDABLE = Object.freeze(EDITION_REGISTRY.filter((e) => e.buildable).map((e) => e.id));
/** Room editions only (see the header): the room page and the room seat run them, the stable game never does. */
export const ROOM_ONLY_EDITIONS = Object.freeze(['B73', 'D2', 'D2E']);
/** The editions the /pilot stable game runs and its card store holds: BUILDABLE less the room-only ones (A and B). */
export const STABLE_EDITIONS = Object.freeze(BUILDABLE.filter((id) => !ROOM_ONLY_EDITIONS.includes(id)));

export function editionDef(id) { return (typeof id === 'string' && BY_ID.get(id)) || null; }
export function isEditionId(v) { return editionDef(v) !== null; }
export function isBuildable(v) { const d = editionDef(v); return !!(d && d.buildable); }
export function editionName(id) { const d = editionDef(id); return d ? d.name : null; }
export function linkTagOf(id) { const d = editionDef(id); return d ? d.linkTag : null; }
export function filesEditionOf(id) { const d = editionDef(id); return d ? d.filesFrom : null; }
/** The manifest id of a built edition's recipe, or null (a stock edition, or an unknown id). */
export function manifestOf(id) { const d = editionDef(id); return d ? d.manifest : null; }

/**
 * The OPFS record (folder "roms") that lists the stored files an edition
 * runs from. Rev C (A, and B and B73 built from it) keeps "doc-setup.json" exactly
 * as before; every other files group has its own record, so setting up one
 * release never replaces another's files. null for an unknown id.
 */
export function setupFileFor(id) {
  const g = filesEditionOf(id);
  if (!g) return null;
  return g === 'A' ? 'doc-setup.json' : `doc-setup-${g}.json`;
}
