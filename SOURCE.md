# Source for the browser game cores

Copyright (C) 2026 John R Reeves III. SPDX-License-Identifier: GPL-2.0-or-later.

The Derby Owners Club browser game runs on two Flycast cores built for
WebAssembly. This file says which source each served core comes from and how
to rebuild it. The host page and our patches are free software under the GNU
General Public License, version 2 or (at your option) any later version
(`LICENSE`). The served cores also contain picoTCP (GPL-2.0-only OR
GPL-3.0-only), so each combined core is distributed under version 2 of the
GNU General Public License; see `COPYRIGHT` and section 8. Notices for the
permissive third-party parts are in `THIRD_PARTY_NOTICES.md`.

No game data is here or in the cores. The player supplies the game files,
which stay in the player's browser.

## 1. What is served

The game page at `/pilot` is `host/index.html`, served with these files
beside it:

| Core | Files in the deploy | Used for |
|---|---|---|
| Single-board | `src/core/flycast_libretro.js`, `src/core/flycast_libretro.wasm` | one game board on one page (diagnostics, `?board=single`) |
| Five-board | `src/lb/core/flycast_libretro.js`, `src/lb/core/flycast_libretro.wasm` | the linked five-board cabinet on one page (boards run in workers); a stable game runs on this core |

The page's own JavaScript is `host/src/` of this repository, served as
written (no build step). The six `lb-*.js` modules are deployed one folder
down, in `src/lb/`, with their relative imports adjusted to match;
`host/README.md` gives the mapping. Nothing else is changed.

The room seat page at `/room-seat` is `host/room-seat/mp-seat.html` with the
modules of `host/room-seat/src/` beside it, and one core, in `src/core/`: the
five-board core linked with one more export (section 9), with one Flycast patch
more since 2026-11-28 (section 10) and two more again, patches 0012 and 0013, which let
it link and run DOC II (section 11).

The deployed `flycast_libretro.js` files pass through Git with line-ending
normalisation, so the 16 CRLF line ends the linker writes into each become
LF. The `.wasm` files are copied byte for byte.

## 2. Matching source

Everything below is in this repository except upstream Flycast itself.

| | Single-board core (`/pilot`) | Five-board core (`/pilot`) | Room seat core (`/room-seat`) |
|---|---|---|---|
| Upstream base | Flycast 8412d3d8a391 (https://github.com/flyinghead/flycast) | same | same |
| Patch series | `flycast/patches/0001` to `0023` | `flycast/patches/0001` to `0023`, then `flycast/patches-linkbus2/0001` to `0010` | `flycast/patches/0001` to `0023`, then `flycast/patches-linkbus2/0001` to `0013` |
| Resulting Flycast tree | commit 4cb999d50434, tree 8fee3edf1bc4 | commit b3e207a43bcf, tree 9369df86118d | commit f1f403f01db8, tree 6bc57e43f85d |
| Version string inside the wasm | `v2.6-318-g4cb999d50` | `v2.6-328-gb3e207a43` | `v2.6-331-gf1f403f01` |
| Library build | `scripts/build-win.ps1` | `scripts/build-win.ps1 -SourceDir <ExtRoot>/wt-linkbus2` | the same |
| Link | `scripts/link-win.ps1` | `scripts/link-linkbus2.ps1` at tag `web-2026.11.05-1` | `scripts/link-linkbus2.ps1` |
| Host shim linked in | `host/shim/libretro_shim.c`, `core_config_shim.cpp`, `debug_state_shim.cpp`, `stubs/flycast_stubs.c` | the same plus `host/shim/linkbus_shim.cpp` at tag `web-2026.11.05-1` | the same plus `host/shim/linkbus_shim.cpp` |

The two `/pilot` cores are those of release `web-2026.11.05-1` (single-board:
commit 4cb999d50434; five-board: commit b3e207a43bcf; both built 2026-11-05
by the recipe in section 4). The patch series, shims, stubs and link scripts
in this repository build the single-board core and the room seat core as
served (sections 9 to 11); for the `/pilot` five-board core, use this file
and the scripts at tag `web-2026.11.05-1`. Section 7 says how a release is
tagged.

Upstream submodules used by the build, all pinned by the Flycast tree:
libchdr 5f82799f2, tinygettext 41572a67f (and its tinycmmc 9a51e1380), asio
d3402006e. The others are checked out but not compiled.

## 3. Toolchain

| Tool | Version |
|---|---|
| OS | Windows 11 (the build is not yet scripted for Linux or macOS) |
| Git for Windows | any recent; `core.autocrlf=true` (its default; see 5.3) |
| emsdk | 3.1.74 (emcc 3.1.74, 1092ec30a3fb), installed with `emsdk install 3.1.74` and `emsdk activate 3.1.74` |
| zlib | the emsdk port, zlib 1.2.13 (`embuilder build zlib`; `build-win.ps1` runs it if missing) |
| CMake | 4.4.4 (`py -3.13 -m pip install --user cmake==4.4.4`) |
| Ninja | 1.13.2 (`py -3.13 -m pip install --user ninja==1.13.2`) |
| Python | 3.13 (only to install CMake and Ninja; emsdk brings its own) |
| PowerShell | Windows PowerShell 5.1 |

Nothing needs administrator rights. The scripts set the Emscripten
environment for their own process only.

## 4. Rebuild

Pick a working folder outside this repository, for example
`C:\dev\doc-browser-build\ext` (called `<ExtRoot>`). It holds emsdk, the two
Flycast trees, the build folders and the logs.

```
# 1. emsdk 3.1.74 in <ExtRoot>\emsdk
git clone https://github.com/emscripten-core/emsdk.git <ExtRoot>\emsdk
<ExtRoot>\emsdk\emsdk.bat install 3.1.74
<ExtRoot>\emsdk\emsdk.bat activate 3.1.74

# 2. Flycast trees. The committer settings make git am recreate the exact
#    commits (and so the exact version string); see 5.2.
$env:GIT_COMMITTER_NAME  = 'John R Reeves III'
$env:GIT_COMMITTER_EMAIL = 'johnreevesiii@outlook.com'
foreach ($t in 'wt-8412d3d8a', 'wt-linkbus2') {
  git clone https://github.com/flyinghead/flycast.git <ExtRoot>\$t
  git -C <ExtRoot>\$t checkout --detach 8412d3d8a391
  git -C <ExtRoot>\$t submodule update --init --recursive
  git -C <ExtRoot>\$t am --keep-cr --committer-date-is-author-date <doc-browser-source>\flycast\patches\*.patch
}
git -C <ExtRoot>\wt-linkbus2 am --keep-cr --committer-date-is-author-date <doc-browser-source>\flycast\patches-linkbus2\*.patch

# Checks: wt-8412d3d8a HEAD is 4cb999d50434f7ad00bdbee2ef0d62b68804bdbe;
#         wt-linkbus2 HEAD is f1f403f01db8e5711bd9ed1c11eb0bae51136eea
#         (after patch 0012 it was 4db7d6adf1b702a6c95aeb0fc69f079596424078,
#         after patch 0011 9f61211c35831cbfbbbca0fafa87158b92435cd9,
#         after patch 0010 b3e207a43bcf4d54585f9e04bbde349eccc5cfa4).

# 3. Libraries (about 2 minutes each on 32 threads)
powershell -NoProfile -File <doc-browser-source>\scripts\build-win.ps1 -ExtRoot <ExtRoot>
powershell -NoProfile -File <doc-browser-source>\scripts\build-win.ps1 -ExtRoot <ExtRoot> -SourceDir <ExtRoot>\wt-linkbus2

# 4. Link (about 10 seconds each)
powershell -NoProfile -File <doc-browser-source>\scripts\link-win.ps1      -ExtRoot <ExtRoot>
powershell -NoProfile -File <doc-browser-source>\scripts\link-linkbus2.ps1 -ExtRoot <ExtRoot>
```

Outputs: `<ExtRoot>\build-wasm\link-out\flycast_libretro.{js,wasm}` (single
board) and `<ExtRoot>\build-wasm\link-out-linkbus2\flycast_libretro.{js,wasm}`
(the room seat core). For the `/pilot` five-board core, follow this section at
tag `web-2026.11.05-1`. Each script writes a log and a provenance record to
`<ExtRoot>\build-logs`. The header of each script explains its options;
`build-win.ps1` passes `-DUSE_XBRZ=OFF`, `-DUSE_LIBCDIO=OFF` and
`-DUSE_BUNDLED_GAME_DATA=OFF`, and patch 0023 turns `USE_ISOFS` off by default
in this build (section 8). After building, `build-win.ps1` refuses the library
if it holds an xBRZ, libcdio, ISO 9660 reader or `achievements.cpp` object, or
if any file in `build.ninja` or `ninja -t deps` carries a common GPL version 3
notice (SPDX or licence-header text) that does not also allow version 2. `-CheckOnly` runs only these checks on an
existing build folder.

## 5. Getting the same bytes

The build is deterministic: the same inputs at the same paths give the same
files. Four inputs are easy to miss.

### 5.1 Source path

Flycast's log and assert macros store `__FILE__`, so about 100 absolute source
paths end up in each wasm, for example
`C:/dev/doc-browser-build/ext/wt-8412d3d8a/core/emulator.cpp`. A tree at
another path gives a wasm that differs only in those strings (and, if the path
length differs, in the layout after them). To compare, either build at
`C:\dev\doc-browser-build\ext`, or build at a path of the same length and
swap the prefix in your output before hashing (section 6 did this).

### 5.2 Version string

Flycast's CMake runs `git describe --tags` at configure time and stores the
result. Both trees, rebuilt from the patches with the committer settings
above, are commits 4cb999d50434 and f1f403f01db8 again (9f61211c3583 at tag
`web-2026.11.30-2`, b3e207a43bcf at tag `web-2026.11.05-1`), so the strings
match.

(Until release `web-2026.11.05-1` the five-board core carried the string
`v2.6-323-g888703467`, a commit that existed only on the build PC; section 6
has the history. The cores of `web-2026.11.05-1` are built straight from the
recipe, so this no longer applies.)

### 5.3 Line endings

The `.po` translation files are embedded byte for byte. The served cores were
built from a checkout with `core.autocrlf=true`, so those files have CRLF line
ends. A checkout with LF line ends gives different translation bytes.

### 5.4 Emscripten system libraries

The served cores link the system libraries (libc, libc++, libc++abi,
compiler-rt and the rest) that ship prebuilt inside the emsdk 3.1.74 release
archive, in `emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten`.
Emscripten throws that cache away and rebuilds the libraries locally whenever
its configuration changes, for example when the emsdk folder is moved, copied
or reached through a junction. A local rebuild on Windows embeds a different
source path in one libc++abi assert message
(`../../../system/lib/libcxxabi/src/fallback_malloc.cpp` instead of
`system/lib/libcxxabi/src/fallback_malloc.cpp`), which shifts the data that
follows. Use a fresh emsdk install, do not move it, and do not let the cache be
cleared. Only zlib (`libz.a`) is built locally, by `build-win.ps1`; that build
is path independent.

## 6. Reproduction check, 2026-11-03

Done on the build PC, 2026-11-03, in a scratch folder outside every
repository whose path has the same length as `C:\dev\doc-browser-build\ext`:

1. Clean clone of this repository at the pull request branch.
2. Flycast cloned at 8412d3d8a391 with all submodules at their pinned
   commits (taken from local mirrors of the upstream repositories, the same
   objects as GitHub), then the patch series applied with `git am` as in
   section 4. Single-board: HEAD came out as e2e54ca6cc5e, the same commit.
   Five-board: the tree came out as 4da9f93a87f7, the same tree as 0fb4009b4.
3. Its own copy of emsdk 3.1.74 with the release's prebuilt system libraries
   (5.4), CMake 4.4.4 and Ninja 1.13.2.
4. `build-win.ps1`, `link-win.ps1` and `link-linkbus2.ps1` from the clean
   clone, unchanged. Library builds took about 2 minutes each, links about 20
   seconds.

Results, after swapping only the 28-character source path prefix back
(5.1):

| File | Result |
|---|---|
| single-board `flycast_libretro.js` | identical to the served file, byte for byte, with no swap |
| single-board `flycast_libretro.wasm` | identical to the served file after the path swap (101 path strings) |
| five-board `flycast_libretro.js` | identical to the served file, byte for byte, with no swap |
| five-board `flycast_libretro.wasm`, built from the patch-applied commit | differs only through the version string (5.2): with `v2.6-326-gddd460ecf` in place of `v2.6-323-g888703467` the linker orders the merged string data differently and the file is 2 bytes shorter; code section identical in size |
| five-board `flycast_libretro.wasm`, built with HEAD at 888703467 and the 0fb4009b4 tree as the five uncommitted changes (the state recorded in the build PC's provenance file) | identical to the served file after the path swap (102 path strings) |

So the served five-board core is the code of tree 0fb4009b4, which is exactly
`flycast/patches` plus `flycast/patches-linkbus2` in this repository. Its
version string names a commit that only exists in the build PC's Flycast
repository. Rebuilding and redeploying the five-board core from the
patch-applied tree would make the served file reproducible from this
repository alone (its code would not change).

Not checked here: a build on another machine, on Linux, or with Flycast
cloned from GitHub over the network.

### 6.1 Reproduction check, 2026-11-05 (cores of `web-2026.11.05-1`)

Done on the build PC, 2026-11-05, with its own fresh emsdk 3.1.74 (5.4), in a
working folder at another path, with `__FILE__` paths mapped to
`C:/dev/doc-browser-build/ext/wt-8412d3d8a` and `.../wt-linkbus2` through
`EMCC_CFLAGS=-fmacro-prefix-map=...` (5.1), so the outputs are the files a
build at `C:\dev\doc-browser-build\ext` gives:

1. Flycast at 8412d3d8a391 with its pinned submodules, then the patch series
   of this repository applied with `git am` as in section 4. HEAD came out as
   4cb999d50434 (single-board) and b3e207a43bcf (five-board).
2. `build-win.ps1` and the two link scripts of this repository (the link
   scripts unchanged except that their output and source folders were pointed
   at the working folder).
3. Each core was built twice, in separate build folders; both builds gave the
   same bytes.
4. The same setup rebuilt the previously served single-board core (commit
   e2e54ca6c, before patch 0023) byte for byte, as a check of the setup.
5. `build-win.ps1 -CheckOnly` passed on both build folders (no GPL version 3
   file among 2379 and 2383 compiled sources and headers) and failed on a
   build of the previous five-board tree (it found `isofs.cpp.o`,
   `achievements.cpp.o`, `iso9660.h` and `achievements.cpp`).

The SHA-256 of each released core file is recorded in the deploy's
`source-manifest.json` (section 7).

## 7. Release labels

- Tag the doc-browser-source commit whose patch series and scripts built the deployed
  cores: `web-YYYY.MM.DD-N` (annotated), for example `web-2026.11.03-1`. N
  counts deploys of new cores on the same day. A tag is never moved; a fixed
  build gets the next N.
- When cores are deployed, run from that tag's checkout:

  ```
  node scripts/release-manifest.mjs --deploy <deploy folder> --tag web-2026.11.03-1 --repo-url https://github.com/<owner>/<repo>
  ```

  It writes `source-manifest.json` in the deploy folder with each served core file's
  size and SHA-256, the Flycast version string read from each wasm, the tag,
  the commit, and links to the source tree, the zip archive, this file, the
  notices and the licence. Planned: once the public repository exists, the
  game page will link to the tagged source (that link is added in
  doc-arcade after publishing). Write mode needs `--repo-url` naming the
  public repository; there is no default.
- Before a deploy, `node scripts/release-manifest.mjs --deploy <deploy folder> --check`
  fails if a core differs from the manifest.
- The script reads only `flycast_libretro.js` and `flycast_libretro.wasm`
  under `src/core` and `src/lb/core`. It never reads or hashes game files.
- After the deploy that serves a new tag, write its release record from
  the tag's checkout (`RELEASES/README.md` has the command):
  `node scripts/release-record.mjs --tag <tag> --repo-url <public repository> --room-seat <doc-arcade>/room-assets --pilot <doc-arcade>/pilot-assets`.
  It writes `RELEASES/<tag>.sha256` (every file of the tag) and
  `RELEASES/<tag>.json` (the archive SHA-256, licences, build steps, the
  version in each served core, and every served file with its SHA-256 and
  source file), and refuses a tag that breaks the policy check. Commit the
  two files on a branch after the tag; the tag itself is never moved.

## 8. Licence status of the served cores

| Item | In the served cores? | Evidence |
|---|---|---|
| xBRZ (GPL-3.0) | No | `-DUSE_XBRZ=OFF` (patch 0005); `xbrz.cpp` not in the build graph or the library |
| Bundled third-party game data (flash images, F355 picture, printer fonts, BIOS font) | No | `-DUSE_BUNDLED_GAME_DATA=OFF` (patch 0006); `libflycast-resources.a` holds only the resource index and 8 translation files |
| libcdio `iso9660.h` (GPL-3.0-or-later) | No | Patch 0023: option `USE_ISOFS`, OFF by default for the libretro Emscripten build, leaves out `core/imgread/iso9660.h`, `isofs.cpp` and `isofs.h`; `reios_locate_bootfile` (Dreamcast disc boot only) refuses with an error. Not in either build's `build.ninja` or `ninja -t deps` |
| DuckStation-derived `core/achievements/achievements.cpp` (GPL-3.0 OR CC-BY-NC-ND-4.0) | No | Patch 0023: the libretro build compiles `core/achievements/achievements_stub.cpp` (GPL-2.0-or-later, the savestate stub) instead. Before 0023 only the file's stub was compiled (no RetroAchievements in the libretro build) |
| picoTCP (GPL-2.0-only OR GPL-3.0-only) | Yes | `core/deps/picotcp` is linked through `core/network/picoppp.cpp` (Dreamcast modem and network emulation). Compatible with GPL-2.0 and GPL-3.0 but not with "any later version". With the GPL version 3 sources gone (patch 0023), the combined cores are GPL-2.0, through picoTCP's version 2 option |
| Unclear provenance, not needed for NAOMI: `core/reios/descrambl.cpp`, `core/deps/chdpsr/cdipsr.cpp` | **Yes** | both compiled and linked (reios disc boot; CDI disc images) |
| Unclear provenance, needed for NAOMI: `core/hw/naomi/decrypt.cpp`, `core/hw/aica/dsp_interp.cpp` | Yes (kept on purpose) | NAOMI needs them |

Patch 0023 closes the GPL version 3 rows. A NAOMI game never uses the ISO
9660 reader: `reios_locate_bootfile` is reached only when
`settings.platform.isConsole()`, and `reios_boot` loads a NAOMI game from the
cartridge. The only other user of `IsoFs`, `core/ui/boxart/scraper.cpp`, is
built only without `LIBRETRO`.

Still open: `core/reios/descrambl.cpp` and `core/deps/chdpsr/cdipsr.cpp`
(unclear provenance, no licence header, not needed for NAOMI) are compiled
and linked. A later patch can leave them out the same way.

## 9. The room seat core (five-board core with `shim_nvmem_copy`), 2026-11-22

The room seat page and the rooms themselves run the five-board core linked
with one more exported function, `shim_nvmem_copy`. The game page at `/pilot`
still serves the five-board core of release `web-2026.11.05-1`, which this
change does not touch.

What changed, compared with the five-board core of `web-2026.11.05-1`:

- `host/shim/linkbus_shim.cpp`: one new function, `shim_nvmem_copy(out, cap)`.
  It copies the board's battery backed RAM (NAOMI: 32 KB, through Flycast's own
  `nvmem::getFlashData()`) into a buffer the host page gives it and returns the
  byte count. It reads no guest address, charges nothing to the guest clock and
  writes neither a file nor any emulator state. A room uses it to keep its
  race calendar and track records across a restart
  (`host/room-seat/src/room-nvmem.js`); a seat never calls it.
- `scripts/link-linkbus2.ps1`: `_shim_nvmem_copy` added to the export list.

What did not change: Flycast and its patch series. No patch was added. The
library is the one the five-board core of `web-2026.11.05-1` was linked from
(Flycast b3e207a43bcf: `flycast/patches` 0001 to 0023, then
`flycast/patches-linkbus2` 0001 to 0010); only the link was run again, with
the toolchain of section 3. The version string inside the wasm is still
`v2.6-328-gb3e207a43`. The single-board core is untouched
(`linkbus_shim.cpp` is not linked into it).

To rebuild it, follow section 4 as written: `scripts/link-linkbus2.ps1` of this
commit links the room seat core. To rebuild the five-board core that `/pilot`
serves, use `scripts/link-linkbus2.ps1` and `host/shim/linkbus_shim.cpp` as
they are at tag `web-2026.11.05-1`.

Checks made on the build PC, 2026-11-22:

1. Before anything was changed, the same link with the shims as they were gave
   the five-board core of `web-2026.11.05-1` byte for byte, so the toolchain
   and the library were the released ones.
2. The new core was linked twice and both links gave the same bytes.
3. The old and the new core ran 3,600 frames on six boards (boot and attract
   mode only) and gave identical results.

The page pins the core it loads: `host/room-seat/src/core-pin.js` holds the
SHA-256 digest of `flycast_libretro.js` (as linked, with the 16 CRLF line ends
the linker writes) and of `flycast_libretro.wasm`, and the page refuses any
other core. Those two digests are the reference for a rebuild; a wasm built at
another source path differs in its embedded path strings (5.1).

## 10. The room seat core with patch 0011 (the SH4 context block kept across `setPlatform`), 2026-11-28

The room seat page and the rooms run the core of section 9 with one Flycast
patch more, `flycast/patches-linkbus2/0011`. The game page at `/pilot` still
serves the cores of release `web-2026.11.05-1`, which this change does not
touch.

What changed, compared with the core of section 9:

- Flycast, one patch:
  `0011-addrspace-keep-the-SH4-context-block-across-setPlatf.patch` (2
  files). Without nvmem (the browser build), `addrspace::initMappings` freed
  and allocated again the SH4 context block (`p_sh4rcb`) at every
  `setPlatform`, so also at game load. Four pointers kept from
  `Emulator::init` still held the old address: `Sh4Interpreter::ctx`, the
  `Sh4Cycles` context pointers, `WasmDynarec::sh4ctx` and the argument of the
  wasm mainloop. The core of section 9 works only because the new block
  happens to land where the old one was; with more static data in a build,
  every linked board stops at PC 0 without an error.
  - `core/hw/mem/addrspace.cpp` allocates the block once and frees it only in
    `addrspace::release()`. Its context and its fpcb table are still reset at
    every `initMappings`, as before. The nvmem path is unchanged.
  - `core/rec-wasm/rec_wasm.cpp` checks at the top of `WasmDynarec::mainloop`
    that the context is the live one. If it is not, it logs the three
    addresses and stops the core with an error.
- The patch is made with one line of context (`git format-patch -U1`).
  Applied after 0001 to 0010 as section 4 says, it gives commit
  9f61211c35831cbfbbbca0fafa87158b92435cd9 (tree a3a343d0e871), so the
  version string inside the wasm is `v2.6-329-g9f61211c3`.

What did not change: the host shims (`host/shim/`), the stubs and the link
script are those of section 9. The single-board core is untouched.

To rebuild it, follow section 4 as written: the five-board tree with all
eleven patches of `flycast/patches-linkbus2`, `scripts/build-win.ps1
-SourceDir <ExtRoot>\wt-linkbus2`, then `scripts/link-linkbus2.ps1`. Link with
an emsdk whose system libraries are the release's prebuilt ones (5.4): a
locally rebuilt library cache changes one embedded path.

To rebuild the core of section 9 (served at `/room-seat` until this release),
use this file and the patch series at tag `web-2026.11.26-3`.

Checks made on the build PC, 2026-11-28:

1. The same library build of commit b3e207a43bcf gave the library of the
   section 9 core byte for byte, and the same link of it gave the section 9
   core byte for byte, so the toolchain was the released one.
2. The new core was linked three times and every link gave the same bytes.
3. The old and the new core ran 24,000 frames on six linked boards with four
   seats and gave identical results at all 200 samples, as two runs of the old
   core did. On one board, 6,000 frames: identical at all 101 samples.
4. With 265,792 bytes more static data linked in (a lab build only), the old
   core stopped every ring board at PC 0, and the new core linked and matched
   the unpadded old core at all 25 samples to frame 3,000.

The page pins the core it loads, as in section 9: `host/room-seat/src/core-pin.js`
holds the SHA-256 digest of `flycast_libretro.js` (2d86310335f8..., 234,902
bytes as linked, with the 16 CRLF line ends the linker writes) and of
`flycast_libretro.wasm` (2cee5239ac55..., 4,413,662 bytes), and the page
refuses any other core. The release record (`RELEASES/`) lists both in full.

## 11. The room seat core with patches 0012 and 0013 (DOC II), 2026-12-01

The room seat page and the rooms run the core of section 10 with two Flycast
patches more, `flycast/patches-linkbus2/0012` and `0013`. Together they let
a room run Derby Owners Club II (`derbyoc2`). The game page at `/pilot` still
serves the cores of release `web-2026.11.05-1`, which this change does not
touch.

What changed, compared with the core of section 10:

- Flycast, two patches, each made with one line of context
  (`git format-patch -U1`):
  - `0012-linkbus-accept-the-DOC-II-D2-6-edition-tag.patch` (2 files). The
    page's edition registry gives DOC II link tag 6, shared by the stock
    image and the English one: their rooms' session tags keep them apart.
    The core of section 10 refused tag 6 when the page installed the
    mailbox, so a DOC II board could not link.
    - `core/network/linkbus.h` adds `Edition::D2 = 6` and accepts it in
      `linkbusEditionKnown`. Frames whose tag differs from the board's own
      are still dropped and counted, as for every other tag.
    - `tests/linkbus/linkbus_test.cpp` adds one unit test: tags 1 to 6
      known, 0 and 7 not; a DOC II board drops every other edition's frames
      and theirs drop DOC II's; a DOC II frame with another session tag is
      refused.
  - `0013-card_reader-DOC-II-gets-the-CRP-1231BR-reader-as-DOC.patch` (1
    file, 1 line). `card_reader::derbyInit` gave every Derby game but DOC WE
    the CRP-1231LR card reader. DOC II talks to the CRP-1231BR, as DOC WE
    does, so a linked DOC II seat stayed on its card initialising message.
    The patch adds DOC II's game id (`" DERBY OWNERS CLUB II-----------"`)
    to the BR case. Every other game id takes the reader it took before.
- Applied after 0001 to 0011 as section 4 says, 0012 gives commit
  4db7d6adf1b702a6c95aeb0fc69f079596424078 (tree 95d4e310254f) and 0013
  gives commit f1f403f01db8e5711bd9ed1c11eb0bae51136eea (tree
  6bc57e43f85d), so the version string inside the wasm is
  `v2.6-331-gf1f403f01`.

What did not change: the host shims (`host/shim/`), the stubs and the link
script are those of section 10. The single-board core is untouched.

To rebuild it, follow section 4 as written: the five-board tree with all
thirteen patches of `flycast/patches-linkbus2`, `scripts/build-win.ps1
-SourceDir <ExtRoot>\wt-linkbus2`, then `scripts/link-linkbus2.ps1`, with an
emsdk whose system libraries are the release's prebuilt ones (5.4).

To rebuild the core of section 10 (served at `/room-seat` until this release),
use this file and the patch series at tag `web-2026.11.30-2`.

Checks made on the build PC, 2026-12-01, before 0013 (on a core of 0001 to
0012, commit 4db7d6adf, built with the build of section 10):

1. Of its library's 237 members, 235 were byte for byte those of the section
   10 core's library. The two that differed were `libretro.cpp.o`, which
   carries the version string, and `linkbus_web.cpp.o`, which makes the tag
   check.
2. The same link of the section 10 core's library gave the section 10 core
   byte for byte, so the toolchain was the released one. The 0012 core was
   linked three times and every link gave the same bytes. Its
   `flycast_libretro.js` was byte for byte the one of section 10.
3. The LinkBus unit tests (`tests/linkbus/run-tests.sh`): 32 tests, 4,207
   checks, 0 failures.
4. Linked runs, 3,600 frames each, every sample compared: the editions with
   tags 1 to 5 (A, B, J99, J2K and RD) at four and at eight seats, each on
   the 0012 core and on the section 10 core, gave identical results in all
   10 pairs. B73 links under B's tag 2.
5. DOC II under its own tag 6, at four and at eight seats: every seat linked
   with 0 errors, and every seat stayed on its card initialising message.
6. A lab build with 0013's change on top: at four seats every seat passed
   card init and reached the attract screen, with 0 errors.

Checks of the release build, commit f1f403f01, 2026-12-01 (built on the
build PC with the build of section 10; the seat runs of check 4 on a second
lab PC):

1. Of its library's 237 members, 235 were byte for byte those of the 0012
   core's library. The two that differed were `card_reader.cpp.o` (the
   patch) and `libretro.cpp.o` (the version string). Library SHA-256
   `86a2152634ce375a8ba65b9def2cb1b3d4af4ba7e18a6614be6dea92c87987d7`.
2. The same link of the section 10 core's library gave the section 10 core
   byte for byte, so the toolchain was the released one. The release core
   was linked three times and every link gave the same bytes. Its
   `flycast_libretro.js` was byte for byte the one of section 10, and the
   version string inside its wasm was `v2.6-331-gf1f403f01`.

   ```
   SHA-256 flycast_libretro.js    2d86310335f8d720725945cf60b3574722892e7728a4362ef2406b4070bd21cb  (234,902 bytes)
   SHA-256 flycast_libretro.wasm  61108d31d709b18011cfba98b22eeb9447c3c21629d6c669f6389c7f6508ab41  (4,413,710 bytes)
   ```

3. DOC II under tag 6 at four seats, 6,000 frames: finished with 0 errors,
   every seat linked, and every seat past card init on the attract screen.
4. Linked runs, 3,600 frames each, every sample compared: A, B, J99, RD and
   J2K at four and at eight seats, each on the release core and on the
   section 10 core, gave identical results in all 10 pairs.
5. DOC II at eight seats on the release core is still to run; it is added
   here when it is made.

The page pins the core it loads, as in section 10: `host/room-seat/src/core-pin.js`
holds the SHA-256 digests of `flycast_libretro.js` and
`flycast_libretro.wasm`, and the page refuses any other core. The pin lists
the editions a room seat may load the core for; DOC II joins the list with
this core. The release record (`RELEASES/`) lists both digests in full.
