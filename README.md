# Flag Fusion

Two flags fused into one, with every part kept where it belongs. Guess which flags they came from.

## Run it

```
npm install
npm run dev
```

Open the address it prints (usually http://localhost:5173). The parts review page is at `/review.html`. All the flags, plain, are at `/flags.html` (View flags on the home screen).

## How it works

1. **Flags**: SVGs from the [flag-icons](https://github.com/lipis/flag-icons) package (MIT), all on the same 640×480 canvas.
2. **Splitting** (`npm run extract`, `scripts/extract.ts`): every flag is broken into pieces. Each piece is measured by rendering it alone, then sorted into:
   - **field**: big pieces that reach the edges (stripes, crosses, triangles)
   - **emblem groups**: everything else, grouped when they overlap or are repeated copies (rings of stars)
   - **canton**: the top-left corner, when there is one
   Output goes to `public/data/` (one JSON per flag + `index.json`).
3. **Fixes**: `scripts/overrides.json` corrects the flags the automatic split gets wrong. Check them on `/review.html`.
4. **Fusion** (`src/fusion.ts`):
   - *colors*: flag A's pattern in flag B's colors (matched by how much area each colour covers)
   - *emblem*: B's emblem in A's emblem spot (or in B's original spot if A has none), never stretched
   - *canton*: B's corner on A
5. **Quality checks** (`src/check.ts`): a round is thrown away if the new part is hard to see or the result looks like a real flag. Wrong answers never include a flag that would also be correct (France/Italy for a pattern, any Union Jack flag for a Union Jack corner).

## Build mode

`src/build.ts`: pick a base flag (shown without its emblems), optionally paint it in another flag's colors, and add emblems from any flag (click to add at its original spot, or drag onto the flag). Emblems can be moved, resized, nudged with arrow keys (+/- to resize) and removed with Delete, and they snap to their original spot, the base's emblem spot, the four corners and the middle lines when dragged close to them. **Save image** downloads a PNG.

## Party mode (play on phones)

```
npm run party
```

Builds the game and starts the party server on port 8080. On the laptop open http://localhost:8080/host. It shows a QR code and room code. Everyone joins on their phone (same Wi-Fi). If Windows asks, allow Node.js on private networks.

- **🎨 Flag art** (host setting **Game mode**): a second way to play, with no guessing. Everyone makes a flag at the same time, just to make the coolest-looking one. Each phone gets its own hand of 3 flags per part, the same as the normal game. You pick a base and colours, and **as many emblems as you like** (tap to add one, tap again to take it off, even none); each emblem shape can be moved, resized and turned on its own. One flag each per round (the Rounds setting); the round ends when everyone has sent theirs or the make timer runs out (unfinished flags are sent as they are; the host's **End this round** leaves them out). The host screen shows who's done, but the flags stay secret until the coolest-flag vote after the last round, which is always on in this mode. Points only come from the vote (they grow with the number of flags made: +0.5 per flag for each vote, +1.5 per flag for the winner). Hints, extra hard, hard options and the guess settings are hidden. Players who join mid-round get a hand straight away.
- **Continents** (`src/continents.ts`): switch Africa, Asia, Europe, North America, South America, Oceania or Antarctica on or off. The host and every player can change these in the lobby. South America or Antarctica alone don't have enough flags, and Start says so.
- **Host plays too**: the host screen has a **🎮 Play too** button. It opens your own player screen on top of the host screen (join with your name as usual), and **Back to the host screen** switches back. Both stay connected, so there's no need for a second tab or device.
- **Phone lobby**: **How to play** (rules and points for the current settings) and **Game settings** (continents, rounds, extra flag sets…) are dropdowns, closed until tapped. How to play is also there while someone makes a flag.
- **Main menu**: every page has the same **⌂ Menu** button in the top left corner (during a game it asks first). The game keeps going: the host page carries on when opened again, and a player rejoins with the same room code and name.
- **Solo** (home page): practise on your own. **Normal flags**: *Name the flag* (see a flag, pick its name from 4) and *Find the flag* (see a name, pick its flag from 4). **Flag Fusion**: *Guess the 3 flags* (3 flags mixed like the party game: base pattern, colours, emblem; pick each from 4 names). Choose which kinds of flags are in play (countries, territories, regions, organisations). Best streak per mode is kept in the browser. Code in `src/solo.ts`.
- **Lobby settings for everyone**: besides continents, any player can change the number of rounds, mirror/rotate/stretch emblems, the extra flags (territories, regions, organisations), the coolest flag vote and voting for your own flag. The other settings stay with the host.
- **Regions in country groups**: with 🏰 Regions on, a row of chips picks which countries' regions are in: UK, Spain, Portugal, France, Italy, Germany, Switzerland, Netherlands, US states, Canada, Australia, Brazil (each shows how many flags it adds; at least one stays on). Build mode has the same row, and View flags can filter regions by country. The list is in `src/extraflags.ts` (`reg(...)` lines, Wikimedia Commons file names).
- **Half points** (handicap): the host can tap **½ points** next to a player, in the lobby or during the game (in the host's score list). From then on, every guessing point that player earns (right parts, bonuses, first, streaks) is halved; their vote points stay full. A ½ shows next to their name for everyone. Every amount is a whole or half number, so halving gives at worst a step of 0.25: scores are never rounded.
- **Hard options and Extra hard** (per player): each player switches them on or off for themselves in the lobby and while waiting (someone making a flag, after locking in, the reveal), never while guessing, and the host can switch them for anyone with the **Hard options** and **Extra hard** buttons next to their name. Both count from the next flag that goes out, and each gives a bonus for every part they get right (hard options +0.5, extra hard +2 to +4; they add up).
  - **🎯 Hard options**: the 8 names to pick from are look-alikes of the answers instead of random (each player gets their own list; not in typing mode).
  - **⏱ Extra hard**: the flag isn't shown straight away. The player taps **Show the flag**, a big 3, 2, 1 counts down, then the flag flashes up for a moment and hides. Each player picks one of three levels: **+2**, **+3** or **+4** per right part, the flag showing for **3 s**, **1 s** or **0.2 s** (the slowest by default; the host's **Extra hard** button next to a player picks it too: each tap goes off → level 1 → 2 → 3 → off). The host can change the three times in the lobby (**Extra hard times**, typed, decimals allowed; they're kept slowest first, between 0.05 and 10 s). **👀 Show it again** brings the flag back for the rest of that flag, but then there's no extra hard bonus and each right part is worth +2 instead of +4 (hard options, 4 options, hints, ⚡ first and 🔥 streak still count). Reloading the page doesn't show it again: the phone remembers the tap, and the server only sends the flag after Show the flag is tapped, and stops 7 seconds after the countdown and their time are up, until they've locked in or shown it again. Switching on the 📍 emblem hint after the flash shows the flag once more for the same short time (no countdown), with the emblem moved back to its own spot.
- **Mode badges** (`modeBadge` in `src/party/socket.ts`): next to each name, one chip shows how hard that player is playing, and looks the part. The bonus per right part (extra hard + hard options) minus 1 for each hint switched on (and 0.5 for 4 options) decides it: 🌱 green **easy** (all hints or 4 options, no bonus), soft green 💡 (some hints), orange (+2), pulsing red (+3 or more), and an animated rainbow ☠️ **legend** chip only for the fastest extra hard level with hard options (and no hints). Half points shows as a cursed ½: dark purple with a sickly green glow that flickers.
- **Hints for a player** (host): the **Hints** button next to a player switches all three of their hints on (or off) at once. They can still change them.
- Lobby setting **Mirror, rotate and stretch emblems** (off by default, anyone in the lobby can change it): the maker gets ↔ Mirror, ⟲ ⟳ (15° steps), Wider, Taller and Straighten buttons for the selected emblem.
- Host setting **Hide names on emblems** (off by default): country names written on emblems are left out, so they don't give the answer away (REPÚBLICA DEL PARAGUAY, EL SALVADOR, NICARAGUA, REPÚBLICA DOMINICANA, BOLIVIA, MAYOTTE, GUAM, OUANALAO, the EAC's name and the US Virgin Islands' V I). Mottos stay. The pieces are marked with `writing` in `scripts/overrides.json`.
- Emblems snap flush into a corner of the flag when dragged close to one.
- Host setting **Keep emblems on the flag** (off by default): makers can't drag or resize an emblem past the flag's edges.
- Anyone in the lobby picks the number of rounds and extra flag sets (territories, regions, organisations). The host picks multiple choice or typing and the make and guess timers.
- **Make timer** (host setting, 60 s by default, can be off): the maker sees it count down, and so do the others while they wait. When it runs out, the flag is sent as it is on the maker's phone: the parts showing (the first of each row until they tap another), the emblem where it was put and the name typed. If the phone never sent anything (it didn't load), random parts from the hand are used.
- On your turn you get 3 flags for each part (base, colours, emblem). Pick one of each, move and resize the emblem, and send it.
- Everyone else guesses which country gave each part: from 8 names (random, or look-alikes for players with hard options on), or by typing names (spelling is forgiving, look-alikes count).
- All point values are in `src/party/protocol.ts`.
- Guessers: +4 per part right, ⚡ +1 for the first to lock in the right answer on each part (only when 2 or more people guessed that flag, so a lone guesser never gets it for free), 🔥 +2 per part on a streak of 3+ in a row (per part). No bonus for all three. **🌱 4 options** (easier, per player): −0.5 per right part. A right part is worth 0.5 at least (shown again + hint + 4 options) and 11.5 at most. No score is ever rounded (`partScore` in `server/game.ts`, tested for every combination).
- Maker: 0 for the flag itself (they can earn points from the coolest flag vote at the end).
- **💡 Hints** (`src/party/hints.ts`): stuck on a part? Tap its hint button, any time (lobby, waiting, reveal, or while guessing, when it shows straight away). Using a hint costs 1 point on that part if you get it right: colours right with the colours hint is +3 instead of +4 (its ⚡ and 🔥 bonuses aren't touched). The other parts aren't affected. A hint is for one flag: they all switch off after each flag you guess. Once you've seen it on a flag it counts for that flag. Only your own phone gets your hints.
  - **🥧 Colours**: a pie chart of the colours flag's real colours, showing how much of the flag each covers.
  - **🔲 Base**: a tiny, blurry version of the base flag.
  - **📍 Emblem**: the flag you see has the emblem moved back to where it sits on its own flag, at its own size and the right way round (not where the maker put it).
- **Flag names**: each flag gets a funny name made from its countries (France + Japan → "The Grand Duchy of Frapan", `src/party/titles.ts`). The maker can tap 🎲 for another one or type their own. Guessers only see it after the reveal.
- **Next** (after each reveal): it moves on once more than 20% of the players have tapped it (1 tap up to 4 players, 2 for 5 to 9, 3 for 10 to 12). The button shows the count, and the line above it says who makes the next flag (or that the vote or final scores come next).
- **Flags made so far**: while someone makes a flag, the others can open a list of every flag made this game, with names, makers and parts.
- **Coolest flag vote** (lobby setting, on by default): after the last round everyone votes for the best-looking flags. Voting for your own flag is a lobby setting, on by default. Makers aren't shown during the vote. With more flags you get more votes: 1 for every 4 flags, up to 3. Points grow with the number of flags made this game: makers get +0.5 per flag for each vote, and the winner +1.5 per flag (8 flags: +4 a vote, +12 for the winner). Votes are never halved by ½ points. If flags tie for the most votes, there's a tie-break round: only the tied flags, 1 vote each, and the winner gets the whole winner bonus (tie-break votes don't give points). The tie-break lasts at least a minute and waits for everyone, even phones that went to sleep after the first round. If it's still a tie, each tied flag gets +1 per flag made (nothing is split).
- **Gallery**: the end screen always shows every flag made, with its name, maker and parts, plus votes if there was a vote. The host and every player can save each flag as a PNG, or all of them as one picture.
- **Score chart** (`src/party/scorebars.ts`): scores as sliding bars, like the trivia quiz. Shown on the phones while a flag is being made and at the end, and on the host screen.
- **Final scores**: Play again only works 2 seconds after they come up, so a tap meant for the vote doesn't start a new game.
- **Chat** (`src/party/chat.ts`, like the trivia quiz): a chat button in the corner of every phone and the host screen, any time. The host's messages are marked HOST. The room keeps the last 100 messages for people who join later.
- **Emoji reactions** (👍 😂 😮 🔥 👏 😢 ❤️ 🤯, as in the trivia quiz): phones get a row of emoji during reveals, the vote and the end. Each one floats up every screen with the sender's name.

Code: `server/game.ts` (rules, tested by `npm test`), `server/server.ts` (rooms, WebSockets, static files), `src/party/` (host and phone pages). `scripts/partytest.ts` plays whole games against a running server.

## Play online (Cloudflare Tunnel)

To play with people who aren't on your Wi-Fi, a free Cloudflare Tunnel gives the game a public `https://` address. It needs no Cloudflare account and no router changes.

**Install cloudflared (once):**

```
winget install --id Cloudflare.cloudflared
```

Then open a new PowerShell window so the `cloudflared` command is found.

**Host a game online.** You need two windows.

1. **Window 1, start the tunnel:**

   ```
   cloudflared tunnel --url http://localhost:8080
   ```

   After a few seconds it prints an address like `https://some-random-words.trycloudflare.com`. Copy it.

2. **Window 2, start the game with that address**, from the project folder:

   ```
   npm run party -- --public-url=https://some-random-words.trycloudflare.com
   ```

3. On the laptop, open http://localhost:8080/host. The QR code and join link now use the online address, so anyone can join from anywhere. Send them the link. People on your Wi-Fi can use it too, or the local address shown under it.

4. When you're done, press Ctrl+C in both windows. The address stops working as soon as the tunnel stops.

Every time you start `cloudflared` this way you get a new random address, so repeat steps 1 and 2.

**What people online can do:** only join and play. Anything coming through the tunnel can reach only the phone page, its files and the flag pictures. The host screen, its buttons (start, skip, kick, end), build mode, the review page and the View flags page all answer "This page isn't available online", so always host from the computer running the game.

## Host it on Render (always online)

Render runs the game on its own server, so people can play while your laptop is off. The free plan sleeps after about 15 minutes with nobody on it; the next visit wakes it in under a minute.

**Set up (once):**

1. Sign up at render.com with your GitHub account.
2. New > Web Service, pick the FlagFusion repo.
3. Settings: Language **Node**, Branch **main**, Build command `npm ci && npm run build`, Start command `npm start`, Instance type **Free**. Create it.
4. When the log says "Flag Fusion Party is running online", the address at the top of the page (like `https://flag-fusion.onrender.com`) is live.

**Play:** open `https://<your address>/host` on any computer or phone to make a room. The QR code and join link use the online address. Build mode is at the address itself.

On Render anyone can host, and everything works the same as on the laptop. Every push to `main` redeploys it (games running at that moment are lost, as with a restart). Rooms only live in memory, so a restart or the free plan going to sleep also ends any game in progress.

## Host from an Android phone (Termux)

No laptop needed: the phone runs the server and friends join its hotspot.

1. Install **Termux** from F-Droid or github.com/termux/termux-app/releases (`arm64-v8a` for a Pixel). The "built for an older version of Android" warning is expected.
2. In Termux, once:
   ```
   pkg update -y
   pkg install -y nodejs git gh net-tools
   gh auth login            (only if the repo is private: GitHub.com, HTTPS, login with a web browser)
   gh repo clone jonahmccarthyW/FlagFusion
   cd FlagFusion
   npm install
   ```
3. Turn on the phone's hotspot and have friends connect to it.
4. In Termux: `termux-wake-lock` (keeps Termux running when the screen is off), then `npm run party`.
5. In Chrome, open `localhost:8080/host` and show the QR code. To play too, tap **🎮 Play too** on the host screen.

If it says it couldn't find the phone's address: with the hotspot on, run `ifconfig` in Termux and look for an `inet` address starting with `192.168.` or `10.` (not `127.0.0.1`), then start with `npm run party -- --lan-ip=<that address>`. Later: `cd FlagFusion && git pull` to update.

## Scripts

| command | what |
|---|---|
| `npm run extract` | rebuild `public/data` from the SVGs (add flag codes to do only some) |
| `npm run sheet -- <dir> [codes]` | PNG contact sheets of the split, for checking |
| `npx tsx scripts/roundtest.ts <out.png> [n] [seed]` | simulate n game rounds, print the questions, render the flags |
