// Host screen (the laptop): makes the room, shows the join code/QR, holds the settings, starts the game.
// During the game it shows progress and the scores, with Skip turn / End game / remove player.
// At the end: the best-flag vote (if it's on), then every flag made, with buttons to save them.

import './party.css';
import { addHomeButton } from '../home';
import { startChat } from './chat';
import { continentChips, wireContinentChips } from './continentchips';
import { galleryCard, galleryOrder, saveFlag, saveGallery, voteRules, voteSummary } from './gallery';
import { extraFlagToggles, hardSecondsSetting, modeSetting, refreshSettings, roundSteppers, transformsToggle, voteToggles, wireSettings } from './lobbysettings';
import { EXTRA_HARD_BONUS, extraHardBonus, FEWER_OPTIONS, FEWER_PENALTY, FIRST_PART_POINT, GUESS_POINT, HINT_PENALTY, type ServerMsg, STREAK_POINTS, TIE_PER_FLAG, type View, type PlayerView, VOTE_PER_FLAG, WINNER_PER_FLAG } from './protocol';
import { floatReaction } from './reactions';
import { type PlayerButton, scoreBars } from './scorebars';
import { esc, playerBadges, PartySocket, standings, toast } from './socket';

const root = document.getElementById('host')!;
const STORE = 'ff-party-host';

let hosting: Extract<ServerMsg, { t: 'hosting' }> | null = null;
let view: View | null = null;
let screen = '';

/**
 * The host's switches next to each player (lobby list and score bars). The player can change Extra hard,
 * Hard options and their hints themselves too; ½ points is the host's alone.
 */
/** The host's Extra hard button: off → level 1 → 2 → 3 (shorter each time) → off. null = off next. */
const nextHard = (p: PlayerView): number | null => (!p.hard ? 0 : p.hardLevel < EXTRA_HARD_BONUS.length - 1 ? p.hardLevel + 1 : null);
const allHints = (p: PlayerView) => Object.values(p.hintsOn ?? {}).every(Boolean);
const PLAYER_BUTTONS: PlayerButton[] = [
  { label: '½ points', on: (p) => p.half, title: (p) => (p.half ? 'Back to full points' : 'Half points for guessing from now on (handicap; vote points stay full)'), click: (p) => socket.send({ t: 'half', id: p.id, on: !p.half }) },
  // Extra hard: each tap goes off → 3 s → 2 s → 1 s → off (the player can change their level too).
  {
    label: (p) => (p.hard ? `Extra hard ${p.hardSeconds} s` : 'Extra hard'),
    on: (p) => p.hard,
    title: (p) => {
      const next = nextHard(p);
      return next === null ? 'Back to normal (from the next flag)' : `From the next flag: the flag shows for ${view?.settings.hardSeconds[next] ?? '?'} s, +${extraHardBonus(next)} per right part (tap again for shorter)`;
    },
    click: (p) => {
      const next = nextHard(p);
      socket.send(next === null ? { t: 'hard', id: p.id, on: false } : { t: 'hard', id: p.id, on: true, level: next });
    },
  },
  { label: 'Harder multiple choice options', on: (p) => p.lookAlike, title: (p) => (p.lookAlike ? 'Back to random options (from the next flag)' : 'From the next flag: the wrong choices look like the right flags, +1 per right part'), click: (p) => socket.send({ t: 'look-alike', id: p.id, on: !p.lookAlike }) },
  { label: `${FEWER_OPTIONS} options`, on: (p) => p.fewer, title: (p) => (p.fewer ? 'Back to 8 options (from the next flag)' : `Easier: ${FEWER_OPTIONS} names to pick from instead of 8, -${FEWER_PENALTY} per right part (at once)`), click: (p) => socket.send({ t: 'fewer', id: p.id, on: !p.fewer }) },
  { label: 'Hints', on: allHints, title: (p) => (allHints(p) ? 'Switch all their hints off' : `Switch all their hints on (−${HINT_PENALTY} for each right part; they can change them)`), click: (p) => socket.send({ t: 'hints-all', id: p.id, on: !allHints(p) }) },
];
/** Flag art: nobody guesses, so only ½ points is left. */
const buttonsFor = (v: View) => (v.settings.mode === 'art' ? PLAYER_BUTTONS.slice(0, 1) : PLAYER_BUTTONS);

// Main menu links: during a game, ask first (coming back to the host page carries on with this game).
addHomeButton();
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('.menu-link');
  if (!a || !view || view.stage === 'lobby' || view.stage === 'end') return;
  if (!confirm('Go to the main menu? The game keeps going: open the host page again to carry on.')) e.preventDefault();
});

const socket = new PartySocket(
  () => {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    socket.send(saved ? { t: 'host-resume', code: saved.code, token: saved.token } : { t: 'host-create' });
  },
  (msg) => {
    if (msg.t === 'hosting') {
      const renamed = hosting?.token === msg.token && hosting.code !== msg.code; // same room, new code
      hosting = msg;
      localStorage.setItem(STORE, JSON.stringify({ code: msg.code, token: msg.token }));
      playToggle.disabled = false;
      if (playFrame && !renamed) pointFrame(); // a new room (the old one had gone): play in that one
      if (renamed) showJoinCard();
    } else if (msg.t === 'state') {
      view = msg.view;
      render();
    } else if (msg.t === 'reaction') {
      floatReaction(msg, false);
    } else if (msg.t === 'chat') {
      chat.receive(msg);
    } else if (msg.t === 'error') {
      if (msg.fatal) {
        localStorage.removeItem(STORE);
        chat.reset();
        socket.send({ t: 'host-create' });
      } else toast(msg.message);
    }
  },
  (ok) => document.body.classList.toggle('offline', !ok),
);
// Mine: the host's messages, and the host's own player's (sent from the Play too screen).
const chat = startChat(socket, (m) => m.host || (!!m.from && m.from === framePlayerId()));
chat.show(true);

// ---------------------------------------------------------------- playing too
// The host can play in their own game without another tab: the phone page runs in a frame over the
// host screen, and a button switches between the two. The frame stays loaded (and connected) while
// the host screen shows.

const playToggle = document.createElement('button');
playToggle.className = 'play-toggle';
playToggle.textContent = '🎮 Play too';
playToggle.disabled = true; // until the room exists
const playLayer = document.createElement('div');
playLayer.className = 'play-layer';
playLayer.hidden = true;
playLayer.innerHTML = '<div class="play-bar"><b>Your player screen</b><button class="play-back">Back to the host screen</button></div>';
document.body.append(playToggle, playLayer);
let playFrame: HTMLIFrameElement | null = null;

/** The host's player id in this room, if they joined from the Play too screen (the phone page saves it). */
function framePlayerId(): string | null {
  if (!hosting) return null; // the key is only there if this browser joined this room as a player
  try {
    return JSON.parse(localStorage.getItem(`ff-party-${hosting.code}`) ?? 'null')?.id ?? null;
  } catch {
    return null;
  }
}

function pointFrame() {
  const src = `/party.html?room=${hosting!.code}`;
  if (playFrame!.getAttribute('src') !== src) playFrame!.src = src;
}

function showPlayer(on: boolean) {
  if (on && !hosting) return;
  if (on && !playFrame) {
    playFrame = document.createElement('iframe');
    playFrame.title = 'Your player screen';
    playLayer.append(playFrame);
    playToggle.textContent = '🎮 Your player screen';
  }
  if (on) pointFrame();
  playLayer.hidden = !on;
  document.body.classList.toggle('playing', on);
  // Everything behind the player screen can't be reached (Tab would find Skip or End game unseen).
  for (const el of document.body.children) if (el !== playLayer) (el as HTMLElement).inert = on;
  (on ? playLayer.querySelector<HTMLButtonElement>('.play-back')! : playToggle).focus(); // keyboard focus follows the switch
}
playToggle.onclick = () => showPlayer(true);
playLayer.querySelector<HTMLButtonElement>('.play-back')!.onclick = () => showPlayer(false);

function render() {
  if (!view || !hosting) return;
  // The tie-break is a fresh vote screen (only the tied flags).
  const key = view.stage === 'vote' ? (view.vote?.tieBreak ? 'tiebreak' : 'vote') : view.stage === 'lobby' || view.stage === 'end' ? view.stage : 'game';
  if (key !== screen) {
    screen = key;
    root.innerHTML = key === 'lobby' ? lobbyHtml() : key === 'end' ? endHtml() : key === 'vote' || key === 'tiebreak' ? voteHtml() : gameHtml();
    wire();
  }
  update();
}

// ---------------------------------------------------------------- lobby

/** QR code, link and room code (redrawn when the host changes the code). */
function joinCardInner() {
  return `<div class="qr">${hosting!.qrSvg}</div>
        <div class="join-url">${esc(hosting!.joinUrl.replace(/^https?:\/\//, ''))}</div>
        ${hosting!.lanUrl ? `<div class="lan-url muted">Online game. Same Wi-Fi also works: ${esc(hosting!.lanUrl.replace(/^https?:\/\//, ''))}</div>` : ''}
        <div class="room-code">${hosting!.code}</div>
        <button class="change-code" title="Pick your own 5 letter code">✏️ Change code</button>`;
}

function showJoinCard() {
  const box = root.querySelector('.join-info');
  if (box) box.innerHTML = joinCardInner();
  // The Play too screen (if open) got the new code itself and keeps going: no reload.
}

function lobbyHtml() {
  return `
    <div class="host-lobby">
      <section class="join-card">
        <h1>Flag <span>Fusion</span> Party</h1>
        <p class="muted">Join on your phone (same Wi-Fi)</p>
        <div class="join-info">${joinCardInner()}</div>
        <p><a class="link" href="/party.html">Join someone else's game instead</a></p>
      </section>
      <section class="setup">
        <h2>Players <span class="count"></span></h2>
        <ul class="player-list"></ul>

        <h2>Game</h2>
        ${modeSetting()}
        <div class="setting guess-only">
          <div><b>Answers</b><small>How guessers answer</small></div>
          <div class="seg" data-setting="typing">
            <button data-v="false">Multiple choice</button><button data-v="true">Type the names</button>
          </div>
        </div>
        ${roundSteppers()}
        ${transformsToggle()}
        <label class="toggle"><input type="checkbox" data-setting="emblemsOnFlag"><span><b>Keep emblems on the flag</b>
          <small>Makers can't drag or resize an emblem past the edge of the flag.</small></span></label>
        <label class="toggle"><input type="checkbox" data-setting="hideNames"><span><b>Hide names on emblems</b>
          <small>Country names written on emblems (REPÚBLICA DEL PARAGUAY, MAYOTTE, EAC...) are left out, so they don't give the answer away.</small></span></label>
        <div class="setting">
          <div><b>Make timer</b><small>When time runs out the flag is sent as it is on the maker's phone.<span class="art-only"> In Flag art everyone makes at once.</span></small></div>
          <select data-setting="makeSeconds">
            <option value="0">Off</option><option value="30">30 s</option><option value="45">45 s</option>
            <option value="60">60 s</option><option value="90">90 s</option><option value="120">2 min</option><option value="180">3 min</option>
          </select>
        </div>
        ${hardSecondsSetting()}
        <div class="setting guess-only">
          <div><b>Guess timer</b><small>Picks so far count when time runs out</small></div>
          <select data-setting="guessSeconds">
            <option value="0">Off</option><option value="30">30 s</option><option value="45">45 s</option>
            <option value="60">60 s</option><option value="90">90 s</option><option value="120">2 min</option>
          </select>
        </div>

        <h2>Flags in play <small class="muted flag-count"></small></h2>
        ${extraFlagToggles()}

        <h2>Continents <small class="muted">players can change these too</small></h2>
        <div class="continent-chips"></div>

        <h2>Scoring</h2>
        <p class="muted small art-only">🎨 Flag art: points only come from the vote. For each vote your flag gets: +${VOTE_PER_FLAG} per flag made this game; the flag with the most votes: +${WINNER_PER_FLAG} per flag (still tied: +${TIE_PER_FLAG} per flag each).</p>
        <p class="muted small guess-only">+${GUESS_POINT} per right part, ⚡ +${FIRST_PART_POINT} for first right (when 2+ people guess), 🔥 +${STREAK_POINTS} on a 3+ streak, 💡 a hint −${HINT_PENALTY} on that part. Makers score from votes only.</p>
        ${voteToggles()}

        <button class="big start">Start game</button>
        <p class="start-hint muted"></p>
      </section>
    </div>`;
}

// ---------------------------------------------------------------- game in progress

function gameHtml() {
  return `
    <div class="host-game">
      <header class="host-bar">
        <div><span class="round"></span> <span class="diff-tag"></span></div>
        <div class="room-small">Room <b>${hosting!.code}</b></div>
      </header>
      <div class="host-game-main">
        <section>
          <h1 class="stage-line"></h1>
          <p class="muted stage-sub"></p>
          <div class="host-actions">
            <button class="skip">Skip this turn</button>
            <button class="end danger">End game</button>
          </div>
        </section>
        <section>
          <h2>Scores</h2>
          <div class="score-chart"></div>
          <div class="late-join"><div class="qr small">${hosting!.qrSvg}</div><small class="muted">Late? Scan to join.</small></div>
        </section>
      </div>
    </div>`;
}

function voteHtml() {
  const v = view!;
  return `
    <div class="host-vote">
      <header class="host-bar">
        <div>${v.vote?.tieBreak ? "It's a tie! Vote again for the coolest flag" : 'Vote for the coolest flag!'} <span class="muted">(on your phones)</span></div>
        <div class="room-small">Room <b>${hosting!.code}</b></div>
      </header>
      ${voteRules(!!v.vote?.tieBreak, v.vote?.flags ?? 0)}
      <p class="vote-status"><span class="vote-count"></span> <span class="timer"></span></p>
      <div class="gallery">${v.gallery!.map((g, i) => galleryCard(g, i)).join('')}</div>
      <div class="host-actions"><button class="end-vote">Finish voting now</button></div>
    </div>`;
}

function endHtml() {
  const v = view!;
  const items = galleryOrder(v.gallery ?? []);
  return `
    <div class="host-end">
      <h1>Final scores</h1>
      <div class="winner"></div>
      <div class="score-chart big-chart"></div>
      <button class="big again">Play again</button>
    </div>
    ${
      items.length
        ? `<section class="host-gallery">
      <h2>The flags</h2>
      <p class="vote-summary">${voteSummary(items, v.voteResult)}</p>
      <div class="host-actions center-actions"><button class="save-all">💾 Download all flags (one picture)</button></div>
      <div class="gallery revealed">${items.map((g, i) => galleryCard(g, i, { save: true })).join('')}</div>
    </section>`
        : ''
    }`;
}

// ---------------------------------------------------------------- wiring and updates

function wire() {
  const chips = root.querySelector('.continent-chips');
  if (chips) wireContinentChips(chips, () => view, (m) => socket.send(m));
  wireSettings(root, () => view, (m) => socket.send(m));
  root.querySelector('.join-info')?.addEventListener('click', (e) => {
    if (!(e.target as Element).closest?.('.change-code')) return;
    const asked = prompt('New room code (5 letters):', hosting?.code ?? '');
    if (asked === null) return;
    const next = asked.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{5}$/.test(next)) return alert('A room code is 5 letters, like FLAGS.');
    socket.send({ t: 'host-code', code: next });
  });
  root.querySelector<HTMLButtonElement>('.start')?.addEventListener('click', () => {
    socket.send({ t: 'start' });
  });
  root.querySelector<HTMLButtonElement>('.skip')?.addEventListener('click', () => {
    const art = view?.settings.mode === 'art';
    if (confirm(art ? "End this round now? Flags not sent yet are left out." : 'Skip this turn? Nobody scores for it.')) socket.send({ t: 'skip' });
  });
  root.querySelector<HTMLButtonElement>('.end')?.addEventListener('click', () => {
    if (confirm('End the game now and show the final scores?')) socket.send({ t: 'end' });
  });
  const again = root.querySelector<HTMLButtonElement>('.again');
  if (again) {
    // Not straight away: the final scores have only just come up.
    again.disabled = true;
    setTimeout(() => (again.disabled = false), (view?.millisUntilAgain ?? 0) + 300);
    again.onclick = () => socket.send({ t: 'again' });
  }
  root.querySelector<HTMLButtonElement>('.end-vote')?.addEventListener('click', () => {
    if (confirm('Finish voting now? Votes picked so far count.')) socket.send({ t: 'end-vote' });
  });
  const items = view?.gallery ?? [];
  const saveAll = root.querySelector<HTMLButtonElement>('.save-all');
  saveAll?.addEventListener('click', async () => {
    saveAll.disabled = true;
    try {
      await saveGallery(items);
    } catch {
      toast('Could not save the flags.');
    }
    saveAll.disabled = false;
  });
  root.querySelectorAll<HTMLElement>('.g-save').forEach((b) => {
    const save = () => {
      const item = items.find((g) => g.id === b.closest<HTMLElement>('.g-card')!.dataset.id);
      if (item) saveFlag(item).catch(() => toast('Could not save that flag.'));
    };
    b.onclick = save;
    b.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && save();
  });
}

let voteTimer = 0;
function voteClock(millis: number) {
  clearInterval(voteTimer);
  const el = root.querySelector<HTMLElement>('.host-vote .timer');
  if (!el) return;
  const end = Date.now() + millis;
  const tick = () => {
    const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    el.textContent = `${s}s`;
    el.classList.toggle('low', s <= 10);
  };
  tick();
  voteTimer = window.setInterval(tick, 250);
}

/** Reveal: who makes the next flag, and how many Next taps it's waiting for. */
function nextLine(v: View): string {
  const n = v.next;
  if (!n) return '';
  const what = n.then === 'vote' ? 'Next: the coolest flag vote.' : n.then === 'end' ? 'Next: the final scores.' : `Next up: ${n.maker} makes a flag${n.newRound ? ' (new round)' : ''}.`;
  return `${what} ${n.pressed} of ${n.needed} tapped Next on their phones.`;
}

function update() {
  const v = view!;
  const s = v.settings;
  const connected = v.players.filter((p) => p.connected);

  // lobby
  const list = root.querySelector('.player-list');
  if (list) {
    list.innerHTML = v.players.length
      ? v.players
          .map(
            (p) =>
              `<li class="${p.connected ? '' : 'away'}"><span>${esc(p.name)}${playerBadges(p)}${p.connected ? '' : ' <small>(away)</small>'}</span>` +
              buttonsFor(v).map((pb, k) => `<button class="half-btn${pb.on(p) ? ' on' : ''}" data-id="${p.id}" data-k="${k}" title="${esc(pb.title(p))}">${typeof pb.label === 'function' ? pb.label(p) : pb.label}</button>`).join('') +
              `<button class="kick" data-id="${p.id}" title="Remove">&times;</button></li>`,
          )
          .join('')
      : '<li class="muted">Waiting for players…</li>';
    list.querySelectorAll<HTMLButtonElement>('.half-btn').forEach((b) => {
      b.onclick = () => {
        const p = v.players.find((x) => x.id === b.dataset.id);
        if (p) buttonsFor(v)[Number(b.dataset.k)].click(p);
      };
    });
    list.querySelectorAll<HTMLButtonElement>('.kick').forEach((b) => {
      b.onclick = () => {
        const p = v.players.find((x) => x.id === b.dataset.id);
        if (p && confirm(`Remove ${p.name} from the game?`)) socket.send({ t: 'kick', id: p.id });
      };
    });
    root.querySelector('.count')!.textContent = `(${v.players.length})`;
    refreshSettings(root, v);
    root.querySelector('.flag-count')!.textContent = `${v.flagCount} flags in play`;
    root.querySelector('.continent-chips')!.innerHTML = continentChips(v);
    const start = root.querySelector<HTMLButtonElement>('.start')!;
    start.disabled = connected.length < 2;
    const total = s.rounds;
    root.querySelector('.start-hint')!.textContent =
      connected.length < 2
        ? 'Need at least 2 players.'
        : `${total} round${total === 1 ? '' : 's'} × ${connected.length} players = ${total * connected.length} flags to make${s.mode === 'art' ? ', everyone at the same time, then the vote' : ''}.`;
  }

  // game
  const line = root.querySelector('.stage-line');
  if (line) {
    const maker = v.players.find((p) => p.id === v.makerId);
    root.querySelector('.round')!.textContent = `Round ${v.round} of ${v.rounds}`;
    const art = s.mode === 'art';
    const tag = root.querySelector<HTMLElement>('.diff-tag')!;
    tag.textContent = art ? '🎨 Flag art' : 'typing';
    tag.className = 'diff-tag typing';
    tag.hidden = !s.typing && !art;
    const guessers = v.players.filter((p) => p.id !== v.makerId && p.connected);
    const locked = guessers.filter((p) => p.locked).length;
    // Flag art: everyone makes at once; who's done (the flags stay hidden until the vote).
    const done = new Set(v.artDone ?? []);
    const makers = v.players.filter((p) => p.connected || done.has(p.id));
    line.textContent = art
      ? "Everyone's making a flag"
      : v.stage === 'making' ? `${maker?.name ?? 'Someone'} is making a flag` : v.stage === 'guessing' ? 'Everyone is guessing' : 'Reveal';
    root.querySelector('.stage-sub')!.textContent = art
      ? `${makers.filter((p) => done.has(p.id)).length} of ${makers.length} done: ${makers.map((p) => `${done.has(p.id) ? '✓' : '✏️'} ${p.name}`).join(', ')}. The flags stay secret until the vote.`
      : v.stage === 'guessing'
        ? `${locked} of ${guessers.length} locked in`
        : v.stage === 'reveal'
          ? `“${v.reveal?.title ?? ''}”. ${nextLine(v)}`
          : 'Watch your phones!';
    const skip = root.querySelector<HTMLButtonElement>('.skip')!;
    skip.disabled = v.stage === 'reveal';
    skip.textContent = art ? 'End this round' : 'Skip this turn';
  }

  // vote
  if (v.vote) {
    const c = root.querySelector('.vote-count');
    if (c) c.textContent = `${v.vote.doneCount} of ${v.vote.voters} done voting`;
    voteClock(v.vote.millisLeft);
  } else clearInterval(voteTimer);

  // scores (game + end)
  const scores = root.querySelector<HTMLElement>('.score-chart');
  if (scores) {
    const playing = v.stage !== 'end';
    scoreBars(scores, v.players, {
      makerId: playing ? v.makerId : null,
      streaks: playing,
      onKick: playing ? (p) => confirm(`Remove ${p.name} from the game?`) && socket.send({ t: 'kick', id: p.id }) : undefined,
      buttons: playing ? buttonsFor(v) : undefined,
    });
  }
  const winner = root.querySelector('.winner');
  if (winner) {
    const st = standings(v.players);
    const top = st.filter((p) => p.place === 1);
    winner.innerHTML = top.length
      ? top.length > 1
        ? `It's a tie! ${top.map((p) => esc(p.name)).join(' & ')} win`
        : `🏆 ${esc(top[0].name)} wins!`
      : '';
  }
}
