# Flag Fusion: status

Last updated: 2026-11-29

## Current task: none in progress

### Latest (2026-11-29, not committed yet)
- All points are doubled (values in `src/party/protocol.ts`): +2 per right part, +2 for first, +1 for first with a hint, +2 streak, +4 sweet spot, +2 per vote, +6 winner (split on a tie). The older notes below use the old numbers.
- No "first" points with a single guesser (2-player games). Host setting `voteOwnFlag` (off by default).
- Plainer flag names; name box under the flag preview; compact side-by-side reveal; shorter lobbies; small hints shown on the part buttons; no gold border in the gallery download.

### Last done (2026-11-29): catch-up hints
- 2 misses in a row on a part switch that part's hint on automatically, until the player gets it right: colours pie chart, blurry base thumbnail, or a box where the emblem sits on its own flag. 4 misses in a row add a 50/50 (crossed-out names, or first letter and length in typing mode). Being ⚡ first with a hint is worth +0.5.
- The code is in `server/game.ts` (`hintsComing`, `hintsFor`, misses counted in `doReveal`), `src/party/hints.ts` and `player.ts`. Tests: 43 pass. Party test passes in both modes.
- Note: stopping the background `npx tsx server/server.ts` task leaves the node process running on Windows. Check port 8099 and kill it by PID.

### Earlier (2026-11-29): party end-of-game features
- Funny flag names (`src/party/titles.ts`). The maker can tap 🎲 for a new one or type their own. Names show from the reveal on.
- Coolest flag vote after the last round. There is a host setting `bestFlagVote`, which is on by default. Each player gets 1 vote per 4 flags (up to 3) and can't vote for their own flag. Makers get +1 per vote; the winner gets +3, split evenly between tied flags (so scores can have decimals, like 1.5). The vote ends when everyone presses Done, when the timer runs out (30 s + 3 s per flag, up to 120 s), or when the host ends it.
- The gallery of every flag is always shown at the end. The server serves the images at `/g/ROOM/ID.svg`. The host can download one flag or all of them as a PNG (`src/party/gallery.ts`).
- Emoji reactions like the trivia quiz (`src/party/reactions.ts`), during reveals, the vote and the end.
- `npm test` (39 pass) and `scripts/partytest.ts` (choice and typing modes) both pass. Not yet checked by eye in a real phone or laptop browser.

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
- Fixed and pushed (found in review):
  - A malformed URL crashed the server. It now gets a 400.
  - "Play again" was accepted mid-game. `playAgain()` now only works once the game has ended (with a test).
  - After a server restart, players were left on a dead screen. "No game with that code" is now a fatal error, so they get the join form back.

## Earlier in this project (done)
- Marshall Islands colours corrected through overrides.
- "Holy See" renamed to "Vatican" everywhere.
- Thin hairline details in emblems are no longer dropped during extraction (Moldova and many coats of arms).
