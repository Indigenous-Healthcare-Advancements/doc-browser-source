// edition-b73.js: ROOM ONLY. Registers Edition B73's recipe (edition-b73-spec.js, FIXROM-REVC-D073, the final
// Rebalanced recipe of release revcb2, doc-ops #1456) with edition-b.js specFor. Importing this module is what lets
// a page build B73; a page that does not import it cannot (specFor refuses B73: fail closed).
// Copyright (C) 2026 John R Reeves III
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Imported by the room seat (mp-seat.js), the room page (mp-room.js), the lab cabinet page (lb-page.js) and the
// room server (tools/room-server/release-image.mjs). Never by the stable game (main.js and what it reaches,
// card-stable.js and rom-setup.js included), so the /pilot copy needs neither file (test/edition-graph.test.mjs
// walks both module graphs). A room seat's board worker gets the recipe text in its init message (mp-seat.js
// roomRecipe, game-check.js takeBoardRecipe), so the worker, which the stable game's boards share, never imports it.
// Registration only stores the text; it is parsed and bound on first use (edition-b.js specFor), so importing this
// module never throws on a bad recipe TEXT (a JavaScript-level break of edition-b73-spec.js still fails the import,
// which the seatsim tests catch) and never parses 749 edits on a revc or revcb seat, a room page or the room server.

import { EDITION_B73_SPEC_JSON } from './edition-b73-spec.js';
import { registerRecipe } from './edition-b.js';

registerRecipe('B73', EDITION_B73_SPEC_JSON);
