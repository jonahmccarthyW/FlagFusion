# Flag Fusion: status

Last updated: 2026-11-29

## Current task: none in progress

### Last done: real, detailed emblems from Wikimedia
- `scripts/wikimedia.ts` downloads detailed flag SVGs from Wikimedia Commons into `sources/wikimedia/<code>.svg`.
- `hybridSvg()` in `scripts/extract.ts` keeps the flag-icons field and swaps in the Wikimedia emblem, switched on per flag with `"wikimediaEmblem": true` in `scripts/overrides.json`. On for:
  `md bo ec mx gt ht sv ni sm mp sh-ta sh-ac gs lk es me af va vg om sx`
- Broken in the swap, so NOT switched on: ad, fj, bt, br, bz, cc, gd, tj, uz, mw, eg, kz, lb.
- `scripts/compare-emblems.ts <outDir> [codes...]` renders side-by-side sheets (flag-icons | Wikimedia). Render about 12 codes per run.

### Fixed: full extraction ran out of memory
- Each resvg-js render leaks native memory that garbage collection never frees, and the Wikimedia emblems need thousands of renders.
- `extract.ts` now runs the extraction in child processes (`--worker` mode). Each child stops once it passes `WORKER_MB` (2 GB), and the parent starts a new one for the remaining flags. Look-alike detection runs over all flags in the parent afterwards.
- A full run takes about 8 minutes: 270 flags, none failed. `npm test` and `vite build` pass. Twin lists match the earlier backup.

### Not yet done
- The 21 swapped emblems have not been checked by eye in the game.
- Pre-existing issues found in review, not fixed yet:
  - `server/server.ts`: `decodeURIComponent(url.pathname)` throws on a malformed URL, which crashes the server.
  - `server/server.ts`: `again` is accepted mid-game, so any player can reset the game.
  - `src/party/player.ts`: after a server restart, "No game with that code" leaves the player on a dead screen instead of the join screen.

## Earlier in this project (done)
- Marshall Islands colours corrected through overrides.
- "Holy See" renamed to "Vatican" everywhere.
- Thin hairline details in emblems are no longer dropped during extraction (Moldova and many coats of arms).
