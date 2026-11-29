# Flag Fusion: status

Last updated: 2026-11-29

## Current task: none in progress

### Latest
- Emblem fixes (not committed yet). New `holes` override in `extract.ts`: pieces painted in the background colour become see-through holes (an SVG mask) in the pieces under them; pieces cut away completely are dropped. The flag itself looks the same. Every other override for that flag counts pieces after the holes are taken out.
  - Holes: India (white inside the wheel), North Korea (red star is a hole in the white disc), Israel (insides of the Star of David), Norfolk Island (white details in the tree), Taiwan (blue ring: emblem is just the white sun).
  - Separate parts: Macau stars vs lotus, Pacific Community star ring vs canoe.
  - Wales: the red dragon body is now the emblem (the old override pointed at the wrong piece), so the base is just white/green.
  - Second batch: Burundi (white disc is base, stars are the emblem), Turkey (red disc is a hole, star its own part), Mongolia (red bits are holes), Kazakhstan (sun and eagle separate; `mergeBoxes` replaced by `groups`), Saudi Arabia (green bits in the writing and sword are holes).
  - Rwanda: the blue ring round the sun is split out of the disc (`replace`) and made a hole in the rays.
  - Full extraction re-run; look-alike changes only involve these flags. Tests: 56 pass.
- Build mode: emblems also snap to the flag's vertical and horizontal middle lines (each on its own); a "Snapping" checkbox under the flag turns all snapping off (remembered in localStorage `ff-build-snap`). Picking colours/base no longer jumps the page to the top (`refreshTab` keeps the page and list scroll). Not checked in a browser.
  - Open: CEFTA's emblem carries a blue diamond (it's the cut in the "C", drawn in the background blue). User asked whether it should; not changed yet. A `holes` override `{cut:[3], from:[1,2]}` would fix it.
- Comoros: crescent and the four stars are now separate emblem parts (override `"km": { "groups": [[5],[6,7,8,9]] }`); full extraction re-run, only `km` changed. Tests: 56 pass. Not committed yet.
- Player header during the vote stage now says "Voting round" instead of "Round N+1/N" (`patch()` in `src/party/player.ts`).
- American Samoa: the black outline under the eagle (leaf 3) was in the field, so the base showed a black bird shape. Override `"as": { "emblem": [3] }`; full extraction re-run. Only `as` changed in index.json (emblem box a bit bigger, it no longer counts as an emblem look-alike of io/dg/va/mx/nz/kn/gb-wls). Tests: 56 pass.
- Half-points handicap. Host taps "½ points" by a player in the lobby list (`'half'` message, host only); `Player.half`, `pointShare()` halves all their points; ½ badge in lists and score bars. Tests: 56 pass.
- host setting `emblemTransforms` (mirror/rotate/stretch). `Placement` has optional r (degrees), f (mirror), a (stretch); `emblemTransform`, `placedBounds`, `onFlag`, `keepOnFlag` handle them; the server refuses them while the setting is off. Plain placements draw exactly as before. Tests: 54 pass.
- flag names sometimes (about 1 in 3) use the third country too: its leading word (Saint/New/North/Central...), its "and ..." ending, "Islands", or a three-way mix (`withThird` in titles.ts).
- Emblem hint: no longer greys out the rest of the flag; just the black-and-yellow box (still visible on white flags like Nepal's).
- Open question to the user: they said an emblem can't be dragged off the flag even with "Keep emblems on the flag" off. No limit was found in the code (only clipping at the flag border). Asked what exactly happens; no answer yet.

### Committed (2e2fa92)
- Continent toggles in the lobby (host and every player): `src/continents.ts` (every flag except the UN has one continent), `settings.continentsOff`, `PartyGame.setContinent`, 'continent' message, chips in `continentchips.ts`. Start now tries 10 deals and refuses with a clear message if the pool is too small. Tests: 52 pass. Party test passes.
- Host lobby on a phone: the QR/join card no longer sticks over the settings (sticky only on wide screens), is smaller, and settings controls wrap instead of running off the screen (party.css, max-width 860px block).

### Committed (988b120)
- Tie-break fix: it used to wait only for connected players, so phones asleep after round 1 were skipped and it ended after the first voter. It now waits for everyone until its timer (at least 60 s). The first round still only waits for connected players. Tests: 50 pass.
- Host setting `emblemsOnFlag` (off by default): the phone stops emblems at the flag edges while dragging and resizing (`keepOnFlag` in fusion.ts), and the server refuses one that's off (`onFlag`). Tests: 49 pass.
- Coolest-flag tie-break: flags tied for the most first-round votes go to a second round (only those flags, 1 vote each, no points per vote). Its winner gets the whole bonus; a tie that stays (or a tie-break nobody votes in) splits it. `server/game.ts` `tieBreak`, `ballot()`, `closeVote(final)`. Tests: 48 pass. `partytest.ts` now plays through the tie-break, and waits for the phones' reveal (that was a timing flake).
- Fix: the colours pie and base hint badges (and 🔥 badges) on the multiple-choice part buttons were wiped on the first update, because the pick text was written into the button's first `<span>`. It now uses its own `.pick-name` span.

### Committed (9bbfe11)
- Online play through a Cloudflare quick tunnel, like the trivia quiz: `npm run party -- --public-url=https://...trycloudflare.com` (or `PUBLIC_URL`). The QR code and join link use the public address; the host page also shows the Wi-Fi one. Requests through the tunnel (Cf-/X-Forwarded headers, or a public IP) can only reach player paths. WebSocket hosting (`host-create`/`host-resume`) is refused for them. Tested with simulated tunnel requests; not yet tried with a real `cloudflared`. See README "Play online".
- Build mode: picking a base shows just the base, without its own emblems; add them from the Emblems tab if wanted. "Reset flag" now clears to the plain base. The old `own` layers are gone from `build.ts`.

### Committed (be83799, 917ebd3)
- Score bar chart (`src/party/scorebars.ts`) on the phone wait and end screens, and on the host game and end screens.
- Maldives: the green panel is now part of the base, and only the crescent is the emblem. A new `replace` override in `extract.ts` and `overrides.json` swaps the white circle plus green cut-out circle for a real crescent path. Full extraction re-run (270 flags, about 5 min). Only Maldives-related look-alike lists changed. Tests pass.
- az, cc, eh and uz crescents fixed the same way (no coloured disc travels with the emblem any more). Moon and stars stay separate emblems.
- Star groups: a new `groups` override in `extract.ts` sets exact emblem parts by piece index, and can split as well as merge. Southern Cross / star groups are now one emblem: ws and cw (via `mergeEmblems`); pg (bird separate), au and hm (Commonwealth star separate) and tk (canoe separate) via `groups`.
- Full extraction re-run: only those 11 flags and their look-alike lists changed. Tests: 46 pass.
- Taiwan's blue ring inside the sun was left as it is, because it's part of the real emblem. The user was told and can still ask for a plain white sun.

### Latest (2026-11-29, committed in 49a2c03)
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
