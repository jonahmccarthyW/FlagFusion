// Phone screen: join, make a flag on your turn, guess on everyone else's, see the reveal,
// vote for the coolest flag at the end, and send emoji reactions.
//
// The screen is only rebuilt when it really changes (new stage/turn, or you locked in). Other
// updates (scores, who's locked in, timer) are patched in place so taps aren't lost.

import './party.css';
import { addHomeButton } from '../home';
import { loadFlag } from '../data';
import { composeParty, defaultPlacements, emblemGroups, emblemTransform, flagArea, flagBox as flagAreaOf, flagW, keepOnFlag, mergeEmblems, onFlag, type Placement, snapToCorner, withoutWriting } from '../fusion';
import type { FlagData } from '../types';
import { startChat } from './chat';
import { continentChips, wireContinentChips } from './continentchips';
import { galleryCard, galleryOrder, saveFlag, saveGallery, voteRules, voteSummary } from './gallery';
import { HINT_ICON, HINT_WHAT, miniHint } from './hints';
import { shortName } from './names';
import { extraFlagToggles, refreshSettings, roundSteppers, transformsToggle, voteToggles, wireSettings } from './lobbysettings';
import { EXTRA_HARD_BONUS, EXTRA_HARD_COUNTDOWN, extraHardBonus, FEWER_OPTIONS, FEWER_PENALTY, FIRST_PART_POINT, PEEK_POINT, LOOK_ALIKE_BONUS, GUESS_POINT, HINT_PENALTY, type Hints, MAX_TITLE, type Picks, ROLE_NAME, ROLES, type Role, type ServerMsg, STREAK_LENGTH, STREAK_POINTS, TIE_PER_FLAG, type Typed, type View, VOTE_PER_FLAG, WINNER_PER_FLAG } from './protocol';
import { floatReaction, reactionTray } from './reactions';
import { scoreBars } from './scorebars';
import { esc, fireBadges, playerBadges, PartySocket, standings, toast } from './socket';
import { cleanTitle, funnyTitle } from './titles';

const HANDLE_R = 26; // flag units: the resize handle as drawn
const HANDLE_TOUCH = 60; // ...and how close a finger has to be to grab it
const TOUCH_PAD = 14; // flag units around an emblem's box that still pick it
const TAP_SLOP = 6; // flag units a finger can wobble and still count as a tap
const CORNER_SNAP = 20; // flag units: how close to a corner an emblem snaps into it (a bit more than build mode, for fingers)

const root = document.getElementById('player')!;
// Main menu links: during a game, ask first (join again with the same code and name to carry on).
addHomeButton();
document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest?.('.menu-link');
  if (!a || !view || view.stage === 'lobby' || view.stage === 'end') return;
  if (!confirm(`Go to the main menu? You can come back: join room ${view.code} again with the same name.`)) e.preventDefault();
});
// Extra hard level buttons (switch it on at that level) and "show the flag again".
root.addEventListener('click', (e) => {
  const t = e.target as Element;
  if (!(t instanceof Element) || !me) return;
  const level = t.closest<HTMLButtonElement>('.hard-level');
  if (level) socket.send({ t: 'hard', id: me.id, on: true, level: Number(level.dataset.level) });
  if (t.closest('.peek-btn')) socket.send({ t: 'peek' });
});
// Hint switches (on several screens): tap to switch that part's hint on or off.
root.addEventListener('click', (e) => {
  const t = e.target as Element;
  const b = t instanceof Element ? t.closest<HTMLButtonElement>('.hint-btn') : null;
  if (!b || !me || !view) return;
  const r = b.dataset.role as Role;
  socket.send({ t: 'hint', role: r, on: !view.yourHintsOn?.[r] });
});
// Extra hard mode switch (on several screens): your own, from the next flag on.
root.addEventListener('change', (e) => {
  const box = e.target as HTMLInputElement;
  if (box.classList?.contains('hard-box') && me) socket.send({ t: 'hard', id: me.id, on: box.checked });

  if (box.classList?.contains('look-box') && me) socket.send({ t: 'look-alike', id: me.id, on: box.checked });
  if (box.classList?.contains('fewer-box') && me) socket.send({ t: 'fewer', id: me.id, on: box.checked });
});
const params = new URLSearchParams(location.search);
let code = (params.get('room') ?? '').toUpperCase();
const tokenKey = (c: string) => `ff-party-${c}`;

let me: { id: string; token: string } | null = null;
let view: View | null = null;
let screenKey = '';
let joining = false;
let joinTimer = 0;

/** Same phone = same device id, so a join whose reply got lost can just be repeated. */
const deviceId = (() => {
  let d = localStorage.getItem('ff-device');
  if (!d) localStorage.setItem('ff-device', (d = Math.random().toString(36).slice(2) + Date.now().toString(36)));
  return d;
})();

const socket = new PartySocket(
  () => {
    // Back after a drop: rejoin silently with our token.
    const saved = code ? JSON.parse(localStorage.getItem(tokenKey(code)) ?? 'null') : null;
    if (saved) socket.send({ t: 'join', code, name: '', token: saved.token, device: deviceId });
    else if (!me && screenKey !== 'join') showJoin();
  },
  onMessage,
  (ok) => {
    document.body.classList.toggle('offline', !ok);
    const status = root.querySelector('.conn-status');
    if (status) status.textContent = ok ? '' : 'Connecting to the game…';
  },
);
const showTray = reactionTray(socket);
const chat = startChat(socket, (m) => !!me && m.from === me.id);
chat.show(false);

function onMessage(msg: ServerMsg) {
  if (msg.t === 'joined') {
    code = msg.code;
    me = { id: msg.id, token: msg.token };
    localStorage.setItem(tokenKey(code), JSON.stringify(me));
    history.replaceState(null, '', `?room=${code}`);
    stopJoining();
  } else if (msg.t === 'state') {
    view = msg.view;
    render();
  } else if (msg.t === 'reaction') {
    if (me) floatReaction(msg, msg.id === me.id);
  } else if (msg.t === 'chat') {
    if (me) chat.receive(msg);
  } else if (msg.t === 'error') {
    stopJoining();
    if (msg.fatal) {
      localStorage.removeItem(tokenKey(code));
      me = null;
      view = null;
      screenKey = '';
      chat.reset();
      showJoin(msg.message);
      return;
    }
    // A saved token for a game that's gone: forget it and show the join form.
    if (!me && localStorage.getItem(tokenKey(code))) {
      localStorage.removeItem(tokenKey(code));
      chat.reset();
      showJoin(msg.message);
      return;
    }
    toast(msg.message);
    root.querySelectorAll<HTMLButtonElement>('button[data-busy]').forEach((b) => {
      b.disabled = false;
      delete b.dataset.busy;
    });
  }
}

// ---------------------------------------------------------------- join

function showJoin(error = '') {
  screenKey = 'join';
  showTray(false);
  chat.show(false);
  root.innerHTML = `
    <div class="join">
      <h1>Flag <span>Fusion</span> Party</h1>
      <form class="join-form">
        <label>Room code<input name="code" maxlength="5" autocomplete="off" autocapitalize="characters" value="${esc(code)}" required></label>
        <label>Your name<input name="name" maxlength="20" autocomplete="nickname" value="${esc(localStorage.getItem('ff-name') ?? '')}" required></label>
        <button class="big join-btn" type="submit">Join</button>
        <p class="conn-status muted center">${socket.connected ? '' : 'Connecting to the game…'}</p>
        <p class="error">${esc(error)}</p>
      </form>
    </div>`;
  const form = root.querySelector<HTMLFormElement>('.join-form')!;
  if (code) form.querySelector<HTMLInputElement>('[name=name]')!.focus();
  form.onsubmit = (e) => {
    e.preventDefault();
    if (joining) return;
    const fd = new FormData(form);
    code = String(fd.get('code')).toUpperCase().trim();
    const name = String(fd.get('name')).trim();
    localStorage.setItem('ff-name', name);
    joining = true;
    const btn = form.querySelector<HTMLButtonElement>('.join-btn')!;
    btn.disabled = true;
    btn.textContent = 'Joining…';
    form.querySelector('.error')!.textContent = '';
    socket.send({ t: 'join', code, name, device: deviceId }); // waits for the connection if it's down
    // Never leave the button stuck: if nothing comes back, let them try again.
    joinTimer = window.setTimeout(() => {
      if (!joining) return;
      stopJoining();
      const err = root.querySelector('.join-form .error');
      if (err) err.textContent = "No answer from the game yet. Check you're on the same Wi-Fi as the laptop, then tap Join again.";
    }, 8000);
  };
}

function stopJoining() {
  joining = false;
  clearTimeout(joinTimer);
  const btn = root.querySelector<HTMLButtonElement>('.join-btn');
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Join';
  }
}

// ---------------------------------------------------------------- screens

function render() {
  if (!view || !me) return;
  const v = view;
  const isMaker = v.makerId === me.id;
  const locked = !!(v.yourPicks || v.yourTyped);
  const art = v.settings.mode === 'art';
  const key = `${v.stage}:${v.turn}:${isMaker}:${art && v.stage === 'making' ? !!v.hand : ''}:${v.stage === 'guessing' ? locked : ''}:${v.vote?.done ?? ''}:${v.vote?.tieBreak ?? ''}`;
  if (key !== screenKey) {
    screenKey = key;
    root.innerHTML = '';
    root.append(topBar());
    const body = document.createElement('main');
    body.className = 'phone';
    root.append(body);
    if (v.stage === 'lobby') lobbyScreen(body);
    else if (v.stage === 'making') art ? (v.hand ? makeScreen(body) : artWaitScreen(body)) : isMaker ? makeScreen(body) : waitScreen(body);
    else if (v.stage === 'guessing') !isMaker && !locked ? guessScreen(body) : lockedScreen(body);
    else if (v.stage === 'reveal') revealScreen(body);
    else if (v.stage === 'vote') !v.vote!.done && v.vote!.votesEach > 0 ? voteScreen(body) : voteWaitScreen(body);
    else endScreen(body);
    window.scrollTo(0, 0);
  }
  showTray(v.stage === 'reveal' || v.stage === 'vote' || v.stage === 'end');
  chat.show(true);
  patch();
}

function topBar() {
  const bar = document.createElement('header');
  bar.className = 'phone-bar';
  bar.innerHTML = `<span class="who"></span><span class="round-info"></span><span class="my-score"></span>`;
  return bar;
}

/** Small in-place updates that don't rebuild the screen. */
function patch() {
  const v = view!;
  const mine = v.players.find((p) => p.id === me!.id);
  const set = (sel: string, html: string) => root.querySelectorAll(sel).forEach((e) => (e.innerHTML = html));
  set('.who', esc(mine?.name ?? ''));
  // 4 options switched on mid-flag: the names to pick from shrink at once (before the switches below, as it redraws the 4 options switch)
  if (v.stage === 'guessing' && choice?.area.isConnected && v.options && v.options.length !== choice.options.length) choiceGuess(choice.area, v.options, v.hints ?? {});
  root.querySelectorAll<HTMLInputElement>('.hard-box').forEach((b) => (b.checked = !!mine?.hard));
  root.querySelectorAll<HTMLInputElement>('.look-box').forEach((b) => (b.checked = !!mine?.lookAlike));
  root.querySelectorAll<HTMLInputElement>('.fewer-box').forEach((b) => (b.checked = !!mine?.fewer));
  root.querySelectorAll<HTMLElement>('.look-toggle, .fewer-toggle').forEach((t) => (t.hidden = v.settings.typing)); // typing mode has no names to pick from
  set('.fewer-when', v.stage === 'guessing' && !mine?.fewer && v.options?.length === FEWER_OPTIONS ? 'Back to 8 from the next flag.' : '');
  // switched while a flag is being guessed: it counts from the next one
  set('.hard-when', v.stage === 'guessing' ? 'Counts from the next flag.' : '');
  root.querySelectorAll<HTMLButtonElement>('.hard-level').forEach((b) => {
    const i = Number(b.dataset.level);
    b.classList.toggle('on', !!mine?.hard && i === mine.hardLevel);
    b.textContent = `${v.settings.hardSeconds[i]} s · +${EXTRA_HARD_BONUS[i]}`; // the host sets the times
  });
  // Extra hard: shown again (after "show it again"), the flag stays for the rest of the guessing.
  const gone = root.querySelector<HTMLElement>('.fused.flag-gone');
  if (gone && v.stage === 'guessing' && v.peeked && v.svg) {
    gone.classList.remove('flag-gone');
    gone.innerHTML = v.svg.replace(/ width="\d+" height="\d+"/, '');
    gone.dataset.svg = v.svg;
  }
  // Hint switches, the hints on the part buttons, and the flag (the emblem hint moves the emblem).
  const guessing = v.stage === 'guessing' && v.makerId !== me!.id && !v.yourPicks && !v.yourTyped;
  root.querySelectorAll<HTMLButtonElement>('.hint-btn').forEach((b) => {
    const r = b.dataset.role as Role;
    const on = !!v.yourHintsOn?.[r];
    const showing = guessing && !!v.hints && hintShown(v.hints, r);
    b.classList.toggle('on', on || showing);
    b.setAttribute('aria-pressed', String(on));
  });
  set('.hint-when', guessing ? 'tap one to see it now' : 'for the next flag only');
  root.querySelectorAll<HTMLElement>('.mini-slot').forEach((slot) => (slot.innerHTML = miniHint(v.hints ?? {}, slot.dataset.role as Role)));
  const fused = root.querySelector<HTMLElement>('.fused');
  if (guessing && fused && v.svg && !fused.classList.contains('flag-gone') && fused.dataset.svg !== v.svg) {
    if (fused.dataset.svg !== undefined) fused.innerHTML = v.svg.replace(/ width="\d+" height="\d+"/, '');
    fused.dataset.svg = v.svg;
  }
  set('.my-score', `${mine?.score ?? 0} pts`);
  const art = v.settings.mode === 'art';
  set(
    '.round-info',
    v.stage === 'lobby' || v.stage === 'end'
      ? `Room ${v.code}`
      : v.stage === 'vote'
        ? 'Voting round'
        : `Round ${v.round}/${v.rounds}${art ? ' <span class="diff-tag typing">🎨 art</span>' : v.settings.typing ? ' <span class="diff-tag typing">typing</span>' : ''}`,
  );
  // Flag art hides what's only for guessing (hints, extra hard, hard options), and the reverse.
  root.querySelectorAll<HTMLElement>('.guess-only').forEach((e) => (e.hidden = art));
  root.querySelectorAll<HTMLElement>('.art-only').forEach((e) => (e.hidden = !art));
  set('.mode-line', art ? '🎨 <b>Flag art</b>: everyone makes a flag at the same time, then you vote for the coolest.' : '🕵️ <b>Guess the flag</b>: take turns making a flag, everyone else guesses.');
  if (art && v.stage === 'making') {
    const done = new Set(v.artDone ?? []);
    const makers = v.players.filter((p) => p.connected || done.has(p.id));
    set('.art-count', `${makers.filter((p) => done.has(p.id)).length} of ${makers.length} done`);
    set('.art-list', makers.map((p) => `<li class="${done.has(p.id) ? 'done' : ''}">${done.has(p.id) ? '✓' : '✏️'} ${esc(p.name)}</li>`).join(''));
  }
  if (v.stage === 'lobby') {
    set('.continent-chips', continentChips(v));
    set('.flag-total', `${v.flagCount} flags in play`);
    const settings = root.querySelector('.lobby-settings');
    if (settings) refreshSettings(settings, v);
  }
  set('.player-names', v.players.map((p) => `<li class="${p.connected ? '' : 'away'}">${esc(p.name)}${playerBadges(p)}</li>`).join(''));
  const guessers = v.players.filter((p) => p.id !== v.makerId && p.connected);
  set('.locked-count', `${guessers.filter((p) => p.locked).length} of ${guessers.length} locked in`);
  set('.locked-list', guessers.map((p) => `<li class="${p.locked ? 'done' : ''}">${p.locked ? '✓' : '…'} ${esc(p.name)}</li>`).join(''));
  set(
    '.scoreboard',
    standings(v.players)
      .map((p) => `<li class="${p.id === me!.id ? 'me' : ''}"><span class="place">${p.place}</span><span class="nm">${esc(p.name)}${playerBadges(p)}${fireBadges(p.streaks)}</span><b>${p.score}</b></li>`)
      .join(''),
  );
  // Bar chart of the scores (waiting for a flag to be made, and the end)
  root.querySelectorAll<HTMLElement>('.score-chart').forEach((box) =>
    scoreBars(box, v.players, { me: me!.id, makerId: v.stage === 'making' ? v.makerId : null, streaks: v.stage !== 'end' }),
  );
  if (v.vote) set('.vote-progress', `${v.vote.doneCount} of ${v.vote.voters} done voting`);
  patchNext(v);
  const how = root.querySelector('.how-to .fold-body');
  if (how) how.innerHTML = howToPlay(v);
  startTimer();
}

/** "How to play" dropdown, closed at first (lobby, and while someone makes a flag). patch() fills it. */
function howToFold() {
  return `<details class="fold how-to"><summary>How to play</summary><div class="fold-body"></div></details>`;
}

/** Rules and scoring for the current settings (in the How to play dropdown, updates as the settings change). */
function howToPlay(v: View) {
  const s = v.settings;
  const rounds = `${s.rounds} round${s.rounds === 1 ? '' : 's'}`;
  const row = (icon: string, what: string, pts: string) => `<li><span>${icon}</span><span>${what}</span><b>${pts}</b></li>`;
  if (s.mode === 'art')
    return `
    <ol class="rules">
      <li><b>Flag art:</b> nobody guesses. Just make the coolest-looking flag you can.</li>
      <li>Everyone makes a flag at the same time, from their own hand: 3 flags for each part.</li>
      <li>Pick a <b>base</b> and <b>colours</b>, and as many <b>emblems</b> as you like (tap one to add it, tap again to take it off).</li>
      <li>${rounds}, one flag each per round${s.makeSeconds ? `, ${s.makeSeconds} s to make it` : ''}. The flags stay secret until the vote.</li>
    </ol>
    <p class="tip">Drag an emblem to move it, drag its corner to resize.</p>
    <h3>Points</h3>
    <ul class="points">
      ${row('🗳️', 'Each vote your flag gets', `+${VOTE_PER_FLAG} per flag made`)}
      ${row('👑', 'The flag with the most votes', `+${WINNER_PER_FLAG} per flag made`)}
      ${row('🤝', 'Still tied after the tie-break', `+${TIE_PER_FLAG} per flag made, each`)}
    </ul>`;
  return `
    <ol class="rules">
      <li>Take turns making a flag: pick a <b>base</b>, <b>colours</b> and <b>emblem</b>, then place the emblem.</li>
      <li>Everyone else guesses the country behind each part (${s.typing ? 'type the names' : '8 choices'}).</li>
      <li>${rounds}${s.makeSeconds ? `, ${s.makeSeconds} s to make a flag` : ''}${s.guessSeconds ? `, ${s.guessSeconds} s to guess` : ''}.</li>
    </ol>
    <p class="tip">Making: drag the emblem to move it, drag its corner to resize.</p>
    <h3>Points</h3>
    <ul class="points">
      ${row('✓', 'Right part', `+${GUESS_POINT}`)}
      ${row('⚡', 'First to lock in a right part (when 2+ people guess)', `+${FIRST_PART_POINT}`)}
      ${row('🔥', `Same part right ${STREAK_LENGTH}+ in a row`, `+${STREAK_POINTS}`)}
      ${row('💡', 'Used a hint? That part is worth less', `+${GUESS_POINT - HINT_PENALTY} instead of +${GUESS_POINT}`)}
      ${row('🎨', 'Making a flag', s.bestFlagVote ? 'points from votes' : '0')}
      ${s.bestFlagVote ? row('🗳️', 'Coolest flag vote at the end: each vote your flag gets', `+${VOTE_PER_FLAG} per flag made`) : ''}
      ${s.bestFlagVote ? row('👑', 'The flag with the most votes', `+${WINNER_PER_FLAG} per flag made`) : ''}
      ${s.bestFlagVote ? row('🤝', 'Still tied after the tie-break', `+${TIE_PER_FLAG} per flag made, each`) : ''}
    </ul>
    <h3>Want it harder?</h3>
    <p class="tip">Switch these on for yourself in the lobby or while you wait for the next flag. Each one gives you more for every part you get right, and you can use both.</p>
    <ul class="points">
      ${s.typing ? '' : row('🎯', '<b>Harder multiple choice options</b>: the wrong choices look like the right flags', `+${LOOK_ALIKE_BONUS} a part`)}
      ${EXTRA_HARD_BONUS.map((b, i) => row('⏱', `<b>Extra hard ${s.hardSeconds[i]} s</b>: tap Show the flag, 3, 2, 1, then it shows for ${s.hardSeconds[i]} second${s.hardSeconds[i] === 1 ? '' : 's'}`, `+${b} a part`)).join('')}
      ${row('👀', 'Extra hard: showed the flag again (no bonus)', `+${PEEK_POINT} a right part instead of +${GUESS_POINT}`)}
    </ul>
    ${s.typing ? '' : `<h3>Want it easier?</h3>
    <p class="tip">Switch on <b>${FEWER_OPTIONS} options</b> for yourself any time, even while you're guessing: you pick from ${FEWER_OPTIONS} countries instead of 8. Your tag looks plainer while it's on.</p>
    <ul class="points">${row('🌱', `<b>${FEWER_OPTIONS} options</b>: fewer countries to pick from`, `−${FEWER_PENALTY} a right part`)}</ul>`}
    <h3>Hints</h3>
    <p class="tip">Stuck on a part? Tap its hint button. You can do it any time, even while you're guessing.</p>
    <p class="tip"><b>The cost:</b> −${HINT_PENALTY} on that part if you get it right. Get the colours right with the colours hint on and you get +${GUESS_POINT - HINT_PENALTY} instead of +${GUESS_POINT}. The other parts aren't affected.</p>
    <p class="tip">A hint is for one flag only: tap it again for the next one if you still want it.</p>
    <ul class="points hint-list">
      ${ROLES.map((r) => row(HINT_ICON[r], `<b>${ROLE_NAME[r]}</b>: ${HINT_WHAT[r]}`, `−${HINT_PENALTY}`)).join('')}
    </ul>`;
}

let timerHandle = 0;
function startTimer() {
  clearInterval(timerHandle);
  const v = view!;
  const els = root.querySelectorAll<HTMLElement>('.timer');
  if (!els.length) return;
  const left = v.stage === 'vote' ? v.vote?.millisLeft : v.millisLeft;
  if (left == null) {
    els.forEach((e) => (e.hidden = true));
    return;
  }
  const end = Date.now() + left;
  const tick = () => {
    const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    els.forEach((e) => {
      e.hidden = false;
      e.textContent = s > 0 ? `${s}s` : "Time's up";
      e.classList.toggle('low', s <= 10);
    });
    const note = root.querySelector<HTMLElement>('.timeout-note');
    if (note) note.hidden = s > 10;
  };
  tick();
  timerHandle = window.setInterval(tick, 250);
}

function lobbyScreen(body: HTMLElement) {
  body.innerHTML = `
    <div class="center-msg">
      <h2>You're in!</h2>
      <p class="muted">Waiting for the host to start the game.</p>
      <p class="mode-line small"></p>
    </div>
    <h3>Players</h3>
    <ul class="player-names chips"></ul>
    <div class="guess-only">
      ${hardToggle()}
      ${hintSwitches()}
    </div>
    ${howToFold()}
    <details class="fold">
      <summary>Game settings <small class="muted">anyone can change these · <span class="flag-total"></span></small></summary>
      <div class="fold-body">
        <h3>Continents <small class="muted">tap to switch on or off</small></h3>
        <div class="continent-chips"></div>
        <section class="lobby-settings">
          <h3>Game</h3>
          ${roundSteppers()}
          ${transformsToggle()}
          ${voteToggles()}
          <h3>Flags in play</h3>
          ${extraFlagToggles()}
        </section>
      </div>
    </details>
    <button class="leave link">Leave game</button>`;
  body.querySelector<HTMLButtonElement>('.leave')!.onclick = leave;
  wireContinentChips(body.querySelector('.continent-chips')!, () => view, (m) => socket.send(m));
  wireSettings(body.querySelector('.lobby-settings')!, () => view, (m) => socket.send(m));
}

function leave() {
  if (!confirm('Leave this game?')) return;
  socket.send({ t: 'leave' });
  localStorage.removeItem(tokenKey(code));
  me = null;
  view = null;
  chat.reset();
  showJoin();
}

function waitScreen(body: HTMLElement) {
  const maker = view!.players.find((p) => p.id === view!.makerId);
  const made = [...(view!.gallery ?? [])].reverse(); // newest first
  body.innerHTML = `
    <div class="center-msg">
      <div class="spinner"></div>
      <h2>${esc(maker?.name ?? 'Someone')} is making a flag…</h2>
      <p class="timer" hidden></p>
      <p class="muted">Get ready to guess the base, colours and emblem.</p>
    </div>
    ${hintSwitches()}
    ${hardToggle()}
    ${howToFold()}
    ${
      made.length
        ? `<details class="made-flags">
      <summary>Browse the flags made so far (${made.length})</summary>
      <div class="gallery">${made.map((g, i) => galleryCard(g, i)).join('')}</div>
    </details>`
        : ''
    }
    <h3>Scores</h3>
    <div class="score-chart"></div>`;
}

/** Flag art: your flag is sent, the others are still making theirs. */
function artWaitScreen(body: HTMLElement) {
  const sent = view!.artDone?.includes(me!.id);
  body.innerHTML = `
    <div class="center-msg">
      <div class="spinner"></div>
      <h2>${sent ? 'Flag sent! Waiting for the others…' : 'Waiting for the next round…'}</h2>
      <p class="timer" hidden></p>
      <p class="muted art-count"></p>
    </div>
    <ul class="locked-list art-list"></ul>
    ${howToFold()}
    <h3>Scores</h3>
    <div class="score-chart"></div>`;
}

// ---------------------------------------------------------------- making (your turn)

function makeScreen(body: HTMLElement) {
  const hand = view!.hand!;
  const countOf = (r: Role, code: string) => hand[r].find((f) => f.code === code)?.colors ?? 0;
  const matching = (base: string) => hand.colors.filter((f) => f.colors === countOf('base', base));
  const choice: Record<Role, string> = {
    base: hand.base[0].code,
    colors: (matching(hand.base[0].code)[0] ?? hand.colors[0]).code,
    emblem: hand.emblem[0].code,
  };
  // Flag art: any number of emblem flags (tap to add or take off), drawn as one merged emblem flag.
  const art = view!.settings.mode === 'art';
  let emblems: string[] = [hand.emblem[0].code];
  let merged: FlagData | null = null; // the emblems picked, merged (rebuilt when they change)
  const flags = new Map<string, FlagData>();
  let places: Placement[] | null = null; // one per emblem of the emblem flag
  let sel = 0; // which emblem the resize handle is on

  const sub: Record<Role, string> = { base: 'the pattern', colors: 'paints the base', emblem: art ? 'tap to add or take off, as many as you like' : 'goes on top' };
  body.innerHTML = `
    <div class="guess-head"><h2 class="turn-title">${art ? 'Make the coolest flag' : 'Your turn! Make a flag'}</h2><span class="timer" hidden></span></div>
    <p class="muted small">${art ? 'Pick a base and colours, and any emblems you like.' : 'Pick one flag for each part.'} Drag an emblem to move it. Resize with the corner handle or two fingers. Where emblems overlap, tap again to pick the one underneath.</p>
    <div class="preview"><div class="loading">Loading flags…</div></div>
    <div class="preview-tools"><span class="multi-hint muted small"></span><label class="snap-toggle" title="Emblems snap into the flag's corners when you drag them close"><input type="checkbox" class="snap"> Snapping</label><button class="reset-emblem">Reset emblems</button></div>
    <div class="turn-tools" hidden>
      <button data-do="mirror" title="Mirror left-right">↔ Mirror</button>
      <button data-do="left" title="Rotate left 15°">⟲</button>
      <button data-do="right" title="Rotate right 15°">⟳</button>
      <button data-do="wider" title="Stretch wider">Wider</button>
      <button data-do="taller" title="Stretch taller">Taller</button>
      <button data-do="straight" title="Undo mirror, rotate and stretch">Straighten</button>
    </div>
    <section class="name-pick">
      <h3>Name your flag <small>${art ? 'shown in the vote' : 'shown after everyone has guessed'}</small></h3>
      <div class="name-row"><input class="title-input" maxlength="${MAX_TITLE}" autocomplete="off" placeholder="Type a name, or tap the dice"><button class="reroll" title="Another funny name" aria-label="Another funny name">🎲</button></div>
    </section>
    ${ROLES.map(
      (r) => `
      <section class="role-pick" data-role="${r}">
        <h3>${ROLE_NAME[r]} <small>${sub[r]}</small></h3>
        <p class="match-hint muted small"></p>
        <div class="pair">${hand[r]
          .map(
            (f) => `<button class="flag-card" data-code="${f.code}"><img src="flags/${f.code}.svg" alt=""><span title="${esc(f.name)}">${esc(shortName(f.name))}</span>${
              f.colors ? `<em class="count">${f.colors} colours</em>` : ''
            }</button>`,
          )
          .join('')}</div>
      </section>`,
    ).join('')}
    <button class="big send">Send it</button>`;

  const preview = body.querySelector<HTMLElement>('.preview')!;
  // Snapping into corners on or off (remembered on this phone, shared with Build mode).
  const SNAP_KEY = 'ff-build-snap';
  let snapping = true;
  try { snapping = localStorage.getItem(SNAP_KEY) !== 'off'; } catch {}
  const snapBox = body.querySelector<HTMLInputElement>('.snap')!;
  snapBox.checked = snapping;
  snapBox.onchange = () => {
    snapping = snapBox.checked;
    try { localStorage.setItem(SNAP_KEY, snapping ? 'on' : 'off'); } catch {}
  };
  const sendBtn = body.querySelector<HTMLButtonElement>('.send')!;
  sendBtn.disabled = true;

  // The flag's name: a funny one made from the picked countries, until the maker types their own.
  const titleInput = body.querySelector<HTMLInputElement>('.title-input')!;
  let customTitle = false;
  const countryNames = () =>
    ROLES.map((r) => hand[r].find((f) => f.code === (r === 'emblem' && art ? (emblems[0] ?? choice.colors) : choice[r]))?.name ?? hand.colors.find((f) => f.code === choice.colors)?.name ?? '');
  /** What goes to the server: Flag art sends the list of emblem flags. */
  const picked = () => ({ ...choice, emblem: art ? [...emblems] : choice.emblem });
  const newTitle = () => {
    titleInput.value = funnyTitle(countryNames());
    customTitle = false;
  };
  // The flag so far goes to the server as it changes: if the make timer runs out, it's sent as it is.
  let draftTimer = 0;
  const saveDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = window.setTimeout(() => socket.send({ t: 'make-draft', ...picked(), places: places ?? undefined, title: cleanTitle(titleInput.value) }), 400);
  };
  titleInput.oninput = () => {
    customTitle = titleInput.value.trim() !== '';
    saveDraft();
  };
  body.querySelector<HTMLButtonElement>('.reroll')!.onclick = () => {
    newTitle();
    saveDraft();
  };
  newTitle();

  /** Highlight the picks; colours that don't match the base's number of colours can't be picked. */
  const marks = () => {
    const need = countOf('base', choice.base);
    body.querySelectorAll<HTMLElement>('.role-pick').forEach((sec) => {
      const r = sec.dataset.role as Role;
      sec.querySelectorAll<HTMLButtonElement>('.flag-card').forEach((c) => {
        c.classList.toggle('chosen', r === 'emblem' && art ? emblems.includes(c.dataset.code!) : c.dataset.code === choice[r]);
        if (r === 'colors') c.disabled = countOf('colors', c.dataset.code!) !== need;
      });
      if (r === 'colors') sec.querySelector('.match-hint')!.textContent = `The base has ${need} colours, so pick a flag with ${need} colours.`;
    });
  };

  const emblemFlag = () => {
    if (!art) return flags.get(choice.emblem)!;
    merged ??= mergeEmblems(emblems.map((c) => flags.get(c)!));
    return merged;
  };
  const groupsOf = () => emblemGroups(emblemFlag());

  const draw = () => {
    const [b, c] = [flags.get(choice.base), flags.get(choice.colors)];
    if (!b || !c || !(art ? emblems.every((x) => flags.has(x)) : flags.has(choice.emblem))) return;
    const e = emblemFlag();
    places ??= defaultPlacements(b, e);
    sel = Math.max(0, Math.min(sel, places.length - 1));
    preview.innerHTML = composeParty(b, c, e, places);
    const svg = preview.querySelector('svg')!;
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    svg.insertAdjacentHTML('beforeend', '<g class="handles"></g>');
    drawHandles();
    const n = places.length;
    body.querySelector('.multi-hint')!.textContent =
      n > 1 ? `${art && emblems.length > 1 ? 'These emblems have' : 'This emblem has'} ${n} parts. Tap one to move or resize it.` : art && !n ? 'No emblem: tap one below to add it.' : '';
    sendBtn.disabled = false;
    saveDraft();
  };

  /** The emblem's box before rotating (x, y, size), its rotation, and its own size on its flag. */
  const boxOf = (k: number) => {
    const b = emblemFlag().groups[groupsOf()[k]].b;
    const p = places![k];
    return { x: p.x, y: p.y, w: b[2] * p.s * (p.a ?? 1), h: b[3] * p.s, r: p.r ?? 0, from: b };
  };

  /** Dashed outline on every emblem; the selected one is bright and has the resize handle. */
  const drawHandles = () => {
    const h = preview.querySelector('.handles');
    if (!h || !places) return;
    if (!places.length) {
      h.innerHTML = '';
      return;
    }
    let out = '';
    places.forEach((_, k) => {
      const { x, y, w, h: ht, r } = boxOf(k);
      const turn = r ? ` transform="rotate(${r} ${x + w / 2} ${y + ht / 2})"` : ''; // outlines turn with the emblem
      out +=
        k === sel
          ? `<rect x="${x}" y="${y}" width="${w}" height="${ht}"${turn} fill="none" stroke="#fff" stroke-width="4" pointer-events="none"/>` +
            `<rect x="${x}" y="${y}" width="${w}" height="${ht}"${turn} fill="none" stroke="#f5b83d" stroke-width="2" stroke-dasharray="8 5" pointer-events="none"/>`
          : `<rect x="${x}" y="${y}" width="${w}" height="${ht}"${turn} fill="none" stroke="#ffffffaa" stroke-width="1.5" stroke-dasharray="5 5" pointer-events="none"/>`;
    });
    // Resize handle on the bottom-right corner, turned with the emblem.
    const s = boxOf(sel);
    const t = (s.r * Math.PI) / 180;
    const [hx, hy] = [s.w / 2, s.h / 2];
    const cx = s.x + hx + hx * Math.cos(t) - hy * Math.sin(t), cy = s.y + hy + hx * Math.sin(t) + hy * Math.cos(t);
    out += `<circle cx="${cx}" cy="${cy}" r="${HANDLE_R}" fill="#f5b83d" stroke="#1a1405" stroke-width="3" pointer-events="none"/>`;
    h.innerHTML = out;
    handleAt = [cx, cy];
  };
  let handleAt: [number, number] | null = null; // the resize handle's centre (flag units)

  /** Whether a point (flag units) is inside emblem k's outline box, turned with it, with some room around it for fingers. */
  const inBox = (k: number, x: number, y: number) => {
    const { x: bx, y: by, w, h, r } = boxOf(k);
    const t = (-r * Math.PI) / 180;
    const [dx, dy] = [x - (bx + w / 2), y - (by + h / 2)];
    const [ux, uy] = [dx * Math.cos(t) - dy * Math.sin(t), dx * Math.sin(t) + dy * Math.cos(t)];
    return Math.abs(ux) <= w / 2 + TOUCH_PAD && Math.abs(uy) <= h / 2 + TOUCH_PAD;
  };
  /** The emblems under a point, top one first. */
  const emblemsAt = (x: number, y: number) => places!.map((_, k) => k).filter((k) => inBox(k, x, y)).reverse();

  /** Resize emblem k to `factor` times its size in `from`, keeping its centre where it is. */
  const scaleEmblem = (k: number, factor: number, from: Placement) => {
    const p = places![k];
    const b = boxOf(k).from;
    const a = from.a ?? 1;
    const [cx, cy] = [from.x + (b[2] * from.s * a) / 2, from.y + (b[3] * from.s) / 2];
    p.s = Math.max(20 / b[2], from.s * factor);
    p.x = cx - (b[2] * p.s * a) / 2;
    p.y = cy - (b[3] * p.s) / 2;
    if (view!.settings.emblemsOnFlag) fitOnFlag(k, true);
    moveEmblem(k);
  };

  const moveEmblem = (k: number) => {
    preview.querySelector(`[data-emblem="${k}"]`)?.setAttribute('transform', emblemTransform(emblemFlag(), groupsOf()[k], places![k]));
    drawHandles();
    saveDraft();
  };

  // Drag an emblem to move it, drag the corner of the selected one to resize, or pinch with two fingers
  // to resize the selected one. Emblems are picked by their outline box (thin or tiny ones are easy to
  // hit). A tap (no drag) on the selected one where others overlap it picks the next one down.
  let drag: { mode: 'move' | 'size'; k: number; sx: number; sy: number; p: Placement; moved: boolean; under: number[]; wasSel: boolean } | null = null;
  const fingers = new Map<number, [number, number]>(); // pointers down (screen px)
  let pinch: { d0: number; p: Placement; k: number } | null = null;
  const pt = (e: PointerEvent) => {
    const svg = preview.querySelector('svg')!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  preview.addEventListener('pointerdown', (e) => {
    if (!places?.length) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) {
      // a second finger: pinch the selected emblem instead of dragging it
      const [a, b] = [...fingers.values()];
      drag = null;
      pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, p: { ...places[sel] }, k: sel };
      preview.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (fingers.size > 2) return;
    const [x, y] = pt(e);
    const under = emblemsAt(x, y);
    const wasSel = under.includes(sel);
    let mode: 'move' | 'size' | null = null;
    if (handleAt && Math.hypot(x - handleAt[0], y - handleAt[1]) <= HANDLE_TOUCH) mode = 'size';
    else if (under.length) {
      if (!wasSel) sel = under[0]; // the selected one stays picked while it's under the finger (drag it out from under another)
      mode = 'move';
    }
    preview.setPointerCapture(e.pointerId); // tracked even off the emblems, so a pinch can start anywhere on the flag
    e.preventDefault();
    if (!mode) return;
    drag = { mode, k: sel, sx: x, sy: y, p: { ...places[sel] }, moved: false, under, wasSel };
    drawHandles();
  });
  preview.addEventListener('pointermove', (e) => {
    if (!places) return;
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch) {
      if (fingers.size >= 2) {
        const [a, b] = [...fingers.values()];
        scaleEmblem(pinch.k, Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d0, pinch.p);
      }
      return;
    }
    if (!drag) return;
    const [x, y] = pt(e);
    if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < TAP_SLOP) return; // still a tap
    drag.moved = true;
    const p = places[drag.k];
    if (drag.mode === 'move') {
      p.x = drag.p.x + x - drag.sx;
      p.y = drag.p.y + y - drag.sy;
      p.s = drag.p.s; // keeping it on Nepal's pennant may shrink it: only while it needs to
      // Snap flush into a corner when dragged close to one (not on Nepal's outline, which has no corners there).
      const { w, h } = boxOf(drag.k);
      const corner = !snapping || flagArea(flags.get(choice.base)!) ? null : snapToCorner(p.x, p.y, w, h, CORNER_SNAP, flagW(flags.get(choice.base)!));
      if (corner) [p.x, p.y] = corner;
    } else {
      const { from } = boxOf(drag.k);
      const a = p.a ?? 1;
      const min = 20 / from[2];
      if (!p.r) {
        // Corner stays put; the handle follows the finger (a stretched emblem is a wider, so divide by it).
        p.s = Math.max(min, drag.p.s + (x - drag.sx) / (from[2] * a));
      } else {
        // Turned: grow from the centre by how far the finger is from it, so the handle stays under it.
        const w0 = from[2] * drag.p.s * a, h0 = from[3] * drag.p.s;
        const [cx, cy] = [drag.p.x + w0 / 2, drag.p.y + h0 / 2];
        const d0 = Math.hypot(drag.sx - cx, drag.sy - cy) || 1;
        p.s = Math.max(min, drag.p.s * (Math.hypot(x - cx, y - cy) / d0));
        const w = from[2] * p.s * a, h = from[3] * p.s;
        p.x = cx - w / 2;
        p.y = cy - h / 2;
      }
    }
    // Host setting: emblems stop at the edges of the flag (resizing stops growing there, it doesn't push the emblem away).
    if (view!.settings.emblemsOnFlag) fitOnFlag(drag.k, drag.mode === 'size');
    moveEmblem(drag.k);
  });
  const end = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
    if (pinch) {
      if (!fingers.size) pinch = null; // lifting one finger of two doesn't start a drag
      return;
    }
    // a tap on the selected emblem where others overlap it: pick the next one down
    if (drag && !drag.moved && drag.mode === 'move' && drag.wasSel && drag.under.length > 1 && e.type === 'pointerup') {
      sel = drag.under[(drag.under.indexOf(sel) + 1) % drag.under.length];
      drawHandles();
    }
    drag = null;
  };
  preview.addEventListener('pointerup', end);
  preview.addEventListener('pointercancel', end);

  /** "Keep emblems on the flag": shrink (when resizing) or slide the emblem back inside. */
  const fitOnFlag = (k: number, resizing: boolean) => {
    const p = places![k];
    const F = emblemFlag(), gi = groupsOf()[k];
    const area = flagAreaOf(flags.get(choice.base)!); // the base's own size (and outline: Nepal)
    const min = 20 / boxOf(k).from[2];
    if (resizing) while (p.s > min && !onFlag(F, gi, p, area)) p.s = Math.max(min, p.s * 0.98);
    Object.assign(p, keepOnFlag(F, gi, p, area));
  };

  body.querySelector<HTMLButtonElement>('.reset-emblem')!.onclick = () => {
    places = null;
    draw();
  };

  // Lobby setting: mirror, rotate and stretch the selected emblem.
  const turnTools = body.querySelector<HTMLElement>('.turn-tools');
  if (turnTools) {
    turnTools.hidden = !view!.settings.emblemTransforms;
    turnTools.onclick = (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-do]');
      if (!b || !places?.length) return;
      const p = places[sel];
      const { w, h } = boxOf(sel);
      const [cx, cy] = [p.x + w / 2, p.y + h / 2]; // changes keep the emblem's centre where it is
      const d = b.dataset.do;
      if (d === 'mirror') p.f = !p.f;
      else if (d === 'left' || d === 'right') p.r = (((p.r ?? 0) + (d === 'left' ? -15 : 15)) % 360 + 360) % 360;
      else if (d === 'wider') p.a = Math.min(4, (p.a ?? 1) * 1.15);
      else if (d === 'taller') p.a = Math.max(0.25, (p.a ?? 1) / 1.15);
      else if (d === 'straight') Object.assign(p, { r: 0, f: false, a: 1 });
      const n = boxOf(sel);
      p.x = cx - n.w / 2;
      p.y = cy - n.h / 2;
      if (view!.settings.emblemsOnFlag) fitOnFlag(sel, false);
      moveEmblem(sel);
    };
  }

  body.querySelectorAll<HTMLElement>('.role-pick').forEach((sec) => {
    const r = sec.dataset.role as Role;
    sec.querySelectorAll<HTMLButtonElement>('.flag-card').forEach((btn) => {
      btn.onclick = () => {
        if (r === 'emblem' && art) {
          // Flag art: add or take off this emblem (any number, even none).
          const c = btn.dataset.code!;
          emblems = emblems.includes(c) ? emblems.filter((x) => x !== c) : [...emblems, c];
          merged = null;
          places = null;
          sel = 0;
          if (!customTitle) newTitle();
          marks();
          draw();
          return;
        }
        if (choice[r] === btn.dataset.code) return;
        choice[r] = btn.dataset.code!;
        if (r === 'base' && countOf('colors', choice.colors) !== countOf('base', choice.base)) {
          // keep the colours valid: switch to one with the same number of colours
          choice.colors = (matching(choice.base)[0] ?? hand.colors[0]).code;
        }
        if (r !== 'colors') {
          places = null; // new base or emblem: start from the default spots
          sel = 0;
        }
        if (!customTitle) newTitle();
        marks();
        draw();
      };
    });
  });

  sendBtn.onclick = () => {
    if (!places) return;
    sendBtn.disabled = true;
    sendBtn.dataset.busy = '1';
    socket.send({ t: 'make', ...picked(), places, title: cleanTitle(titleInput.value) });
  };

  marks();
  Promise.all(ROLES.flatMap((r) => hand[r].map((f) => loadFlag(f.code).then((d) => flags.set(f.code, view!.settings.hideNames ? withoutWriting(d) : d)))))
    .then(draw)
    .catch(() => (preview.innerHTML = '<p class="error">Could not load the flags. Check your connection.</p>'));
}

// ---------------------------------------------------------------- guessing

/** Whether a hint for this part is showing on this flag. */
function hintShown(h: Hints, r: Role): boolean {
  return r === 'colors' ? !!h.colors : r === 'base' ? !!h.base : !!h.emblem;
}

function flagBox(svg: string) {
  return `<div class="fused">${svg.replace(/ width="\d+" height="\d+"/, '')}</div>`;
}


/**
 * Extra hard mode: the flag isn't shown straight away. The player taps Show the flag, a 3, 2, 1 counts
 * down, then it shows for `seconds` (their level) and hides. The tap time is remembered for the tab, so
 * reloading doesn't start it again (and the server only sends the flag for a short while after the tap).
 */
function extraHardFlag(box: HTMLElement, seconds: number, level: number) {
  const v = view!;
  if (v.peeked) return; // already shown again: it stays
  const key = `ff-hard-${v.code}-${v.turn}-${me!.id}`;
  // A saved tap only counts if the server knows about it: turn numbers start again in a new game,
  // and an old tap from the last game would skip straight to "Flag hidden" with no Show button.
  if (!v.flagShown) sessionStorage.removeItem(key);
  let pressed = Number(sessionStorage.getItem(key)) || 0;
  const note = document.createElement('p');
  note.className = 'hard-note center';
  box.after(note);
  box.classList.add('flag-gone'); // patch() leaves the box alone while it has this
  let tick = 0;
  const hide = () => {
    clearInterval(tick);
    box.classList.add('flag-gone');
    box.innerHTML = `<div><b>🙈 Flag hidden</b><small>Extra hard: +${extraHardBonus(level)} for each part you get right</small>
      <button class="peek-btn">👀 Show it again <small>(no bonus, right parts +${PEEK_POINT} instead of +${GUESS_POINT})</small></button></div>`;
    note.remove();
  };
  let showing = false;
  const step = () => {
    const el = Date.now() - pressed;
    const count = EXTRA_HARD_COUNTDOWN - Math.floor(el / 1000);
    if (count > 0) {
      const n = String(count);
      if (box.dataset.count !== n) {
        box.dataset.count = n;
        box.innerHTML = `<div class="countdown">${n}</div>`; // a fresh element each second, so it pops again
      }
      note.textContent = `Get ready: the flag shows for ${seconds} s`;
      return;
    }
    const left = seconds * 1000 - (el - EXTRA_HARD_COUNTDOWN * 1000);
    if (left <= 0) return hide();
    const svg = view?.svg;
    if (!svg) {
      note.textContent = 'Loading the flag…';
      return;
    }
    if (!showing) {
      showing = true;
      delete box.dataset.count;
      box.classList.remove('flag-gone');
      box.innerHTML = svg.replace(/ width="\d+" height="\d+"/, '');
      box.dataset.svg = svg;
    }
    note.textContent = `Look quick! ${(left / 1000).toFixed(1)} s`;
  };
  const run = () => {
    clearInterval(tick);
    step();
    tick = window.setInterval(step, 50);
  };
  if (pressed) return run(); // reloaded mid-way
  if (v.flagShown) return hide(); // tapped earlier, from this phone before a reload that lost it
  box.innerHTML = `<div><b>⏱ Extra hard</b><small>The flag shows for just ${seconds} s, after a 3, 2, 1.</small>
    <button class="big show-flag-btn">Show the flag</button></div>`;
  note.textContent = '';
  box.querySelector<HTMLButtonElement>('.show-flag-btn')!.onclick = () => {
    pressed = Date.now();
    sessionStorage.setItem(key, String(pressed));
    socket.send({ t: 'show-flag' });
    run();
  };
}

/**
 * Your hint switches, one per part. They stay on for every flag. While you guess, switching one on
 * shows it at once (and that part scores HINT_PENALTY less); switching it off then only counts from the next flag.
 */
function hintSwitches() {
  return `<div class="hint-switches"><div class="hint-head"><b>💡 Hints</b><small class="muted">Halves the points for that part · <span class="hint-when"></span></small></div>
    <div class="hint-btns">${ROLES.map((r) => `<button class="hint-btn" data-role="${r}" title="${ROLE_NAME[r]} hint: ${HINT_WHAT[r]}">${HINT_ICON[r]} ${ROLE_NAME[r]}</button>`).join('')}</div></div>`;
}

/** Easier: 4 names to pick from instead of 8. Can be switched on while you guess too (it counts at once). */
function fewerToggle() {
  return `<label class="toggle hard-toggle fewer-toggle"><input type="checkbox" class="fewer-box"><span><b>🌱 ${FEWER_OPTIONS} options −${FEWER_PENALTY}</b>
    <small>Easier: pick from ${FEWER_OPTIONS} countries instead of 8. −${FEWER_PENALTY} for each right part, and your tag looks plainer. <span class="fewer-when"></span></small></span></label>`;
}

/** Your challenge switches, Hard options and Extra hard (and the easier 4 options), on the screens where you wait. */
function hardToggle() {
  return `${fewerToggle()}<label class="toggle hard-toggle look-toggle"><input type="checkbox" class="look-box"><span><b>🎯 Harder multiple choice options +${LOOK_ALIKE_BONUS}</b>
    <small>The wrong choices look like the right flags. +${LOOK_ALIKE_BONUS} for each right part. <span class="hard-when"></span></small></span></label>
  <div class="hard-toggle-wrap"><label class="toggle hard-toggle"><input type="checkbox" class="hard-box"><span><b>⏱ Extra hard</b>
    <small>The flag only shows for a few seconds. Shorter = more points. <span class="hard-when"></span></small></span></label>
    <div class="hard-levels">${EXTRA_HARD_BONUS.map((b, i) => `<button class="hard-level" data-level="${i}">+${b}</button>`).join('')}</div></div>`;
}

function guessScreen(body: HTMLElement) {
  const v = view!;
  const maker = v.players.find((p) => p.id === v.makerId);
  body.innerHTML = `
    <div class="guess-head"><h2>${esc(maker?.name ?? 'Someone')}'s flag</h2><span class="timer" hidden></span></div>
    ${flagBox(v.svg ?? '')}
    ${hintSwitches()}
    <p class="timeout-note" hidden>Not finished? When time runs out, whatever you've picked so far counts.</p>
    <div class="guess-area"></div>`;
  if (v.extraHard) extraHardFlag(body.querySelector<HTMLElement>('.fused')!, v.extraHard, v.extraHardLevel ?? 0);
  const area = body.querySelector<HTMLElement>('.guess-area')!;
  const hints = v.hints ?? {};
  if (v.settings.typing) typingGuess(area, hints);
  else choiceGuess(area, v.options!, hints);
}


/** The guess area on screen now, so 4 options switched on mid-flag can redraw it (keeping the picks that are still there). */
let choice: { area: HTMLElement; options: string[]; picks: Partial<Picks> } | null = null;

function choiceGuess(area: HTMLElement, options: string[], hints: Hints) {
  const picks: Partial<Picks> = {};
  if (choice?.area === area) {
    for (const r of ROLES) {
      const i = choice.picks[r] === undefined ? -1 : options.indexOf(choice.options[choice.picks[r]!]);
      if (i >= 0) picks[r] = i;
    }
  }
  choice = { area, options, picks };
  let active: Role = 'base';
  area.innerHTML = `
    <div class="role-tabs">${ROLES.map((r) => `<button data-role="${r}"><small>${ROLE_NAME[r]}<span class="mini-slot" data-role="${r}">${miniHint(hints, r)}</span>${myStreak(r)}</small><span class="pick-name">?</span></button>`).join('')}</div>
    <p class="muted small pick-hint"></p>
    <div class="options">${options.map((o, i) => `<button class="option" data-i="${i}"><span class="tag"></span>${esc(shortName(o))}</button>`).join('')}</div>
    ${fewerToggle()}
    <button class="big lock" disabled>Lock in</button>`;
  const fewer = view?.players.find((p) => p.id === me?.id)?.fewer;
  area.querySelector<HTMLInputElement>('.fewer-box')!.checked = !!fewer; // sits under the names it changes
  const lock = area.querySelector<HTMLButtonElement>('.lock')!;

  const refresh = () => {
    area.querySelectorAll<HTMLButtonElement>('.role-tabs button').forEach((b) => {
      const r = b.dataset.role as Role;
      b.classList.toggle('active', r === active);
      b.classList.toggle('filled', picks[r] !== undefined);
      b.querySelector('.pick-name')!.textContent = picks[r] !== undefined ? shortName(options[picks[r]!]) : '?'; // not the first span: hint and 🔥 badges are spans too
    });
    area.querySelectorAll<HTMLButtonElement>('.option').forEach((b) => {
      const i = Number(b.dataset.i);
      const role = ROLES.find((r) => picks[r] === i);
      b.classList.toggle('picked', !!role);
      b.querySelector('.tag')!.textContent = role ? ROLE_NAME[role] : '';
    });
    area.querySelector('.pick-hint')!.textContent = `Tap the country that gave the ${ROLE_NAME[active].toLowerCase()}.`;
    lock.disabled = !ROLES.every((r) => picks[r] !== undefined);
  };

  area.querySelectorAll<HTMLButtonElement>('.role-tabs button').forEach((b) => {
    b.onclick = () => {
      active = b.dataset.role as Role;
      refresh();
    };
  });
  area.querySelectorAll<HTMLButtonElement>('.option').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.i);
      // a country can only play one role: take it off any other role
      for (const r of ROLES) if (picks[r] === i) delete picks[r];
      picks[active] = i;
      active = ROLES.find((r) => picks[r] === undefined) ?? active;
      refresh();
      socket.send({ t: 'draft', picks: { ...picks } }); // counts if time runs out
    };
  });
  lock.onclick = () => {
    lock.disabled = true;
    lock.dataset.busy = '1';
    socket.send({ t: 'guess', picks: picks as Picks });
  };
  refresh();
  if (Object.keys(picks).length) socket.send({ t: 'draft', picks: { ...picks } });
}

function typingGuess(area: HTMLElement, hints: Hints) {
  area.innerHTML = `
    <form class="typing">
      ${ROLES.map(
        (r) =>
          `<label><span>${ROLE_NAME[r]}<span class="mini-slot" data-role="${r}">${miniHint(hints, r)}</span>${myStreak(r)}</span><input name="${r}" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Country name">${
            ''
          }</label>`,
      ).join('')}
      <p class="muted small">Spelling doesn't have to be perfect. Short names like USA or UK are fine.</p>
      <button class="big lock" type="submit">Lock in</button>
    </form>`;
  const form = area.querySelector<HTMLFormElement>('form')!;
  const typedNow = () => {
    const fd = new FormData(form);
    return Object.fromEntries(ROLES.map((r) => [r, String(fd.get(r) ?? '')])) as Typed;
  };
  let draftTimer = 0;
  const sendDraft = () => socket.send({ t: 'draft', typed: typedNow() }); // counts if time runs out
  form.addEventListener('input', () => {
    clearTimeout(draftTimer);
    draftTimer = window.setTimeout(sendDraft, 300);
  });
  form.addEventListener('focusout', sendDraft);
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const typed = Object.fromEntries(ROLES.map((r) => [r, String(fd.get(r) ?? '')])) as Typed;
    if (ROLES.every((r) => !typed[r].trim())) {
      toast('Type at least one country.');
      return;
    }
    if (ROLES.some((r) => !typed[r].trim()) && !confirm('Lock in with some left blank?')) return;
    const btn = form.querySelector<HTMLButtonElement>('.lock')!;
    btn.disabled = true;
    btn.dataset.busy = '1';
    socket.send({ t: 'guess', typed });
  };
}

function lockedScreen(body: HTMLElement) {
  const v = view!;
  const isMaker = v.makerId === me!.id;
  body.innerHTML = `
    <div class="guess-head"><h2>${isMaker ? 'Your flag' : 'Locked in!'}</h2><span class="timer" hidden></span></div>
    ${flagBox(v.svg ?? '')}
    <p class="center muted locked-count"></p>
    <ul class="locked-list"></ul>
    ${isMaker ? '' : hintSwitches()}
    ${hardToggle()}`;
}

// ---------------------------------------------------------------- reveal and end

function revealScreen(body: HTMLElement) {
  const v = view!;
  const rv = v.reveal!;
  const isMaker = v.makerId === me!.id;
  const maker = v.players.find((p) => p.id === v.makerId);
  const mine = rv.rows.find((r) => r.id === me!.id);
  const mark = (ok: boolean) => (ok ? '<span class="ok">✓</span>' : '<span class="no">✗</span>');
  // What a first or streak point was really worth: halved by ½ points (a hint doesn't touch them).
  const worth = (row: { half: boolean }, _r: Role, pts: number) => pts * (row.half ? 0.5 : 1);

  const headline = isMaker
    ? 'Your flag: here is how everyone did'
    : mine?.picks
      ? `+${mine.points} point${mine.points === 1 ? '' : 's'}${mine.first.length ? ` <small>⚡ first on ${mine.first.map((r) => ROLE_NAME[r].toLowerCase()).join(', ')}</small>` : ''}${mine.hard ? (mine.peeked ? ` <small>👀 shown again: no extra hard bonus, right parts +${PEEK_POINT}</small>` : ` <small>⏱ extra hard +${extraHardBonus(mine.hardLevel)} a part</small>`) : ''}${mine.lookAlike ? ` <small>🎯 harder multiple choice options +${LOOK_ALIKE_BONUS} a part</small>` : ''}${mine.fewer ? ` <small>🌱 ${FEWER_OPTIONS} options −${FEWER_PENALTY} a part</small>` : ''}${mine.auto ? ' <small class="muted">(time ran out, your picks so far counted)</small>' : ''}`
      : 'No guess this time';

  body.innerHTML = `
    <h2 class="center">${headline}</h2>
    <p class="flag-title">“${esc(rv.title)}” <small>by ${esc(maker?.name ?? 'the maker')}</small></p>
    ${hardToggle()}
    ${hintSwitches()}
    ${flagBox(v.svg!)}
    <div class="answers">${ROLES.map((r) => {
      const guessed = !!mine?.picks;
      const right = !!mine?.correct[r];
      const yourCode = mine?.pickCodes?.[r] ?? null;
      const yourFlag = yourCode
        ? `<img src="flags/${yourCode}.svg" alt="">`
        : `<div class="no-flag small-no-flag">${mine?.picks?.[r] ? '?' : '–'}</div>`;
      const hinted = !!mine?.hinted.includes(r);
      const extras = [
        hinted ? `<span class="hint-tag">${HINT_ICON[r]} hint: −${HINT_PENALTY}${mine?.half ? ' (½)' : ''}</span>` : '',
        mine?.first.includes(r) ? `<span class="first-tag">⚡ first +${worth(mine, r, FIRST_PART_POINT)}</span>` : '',
        mine?.streakBonus.includes(r)
          ? `<span class="fire big-fire">🔥 ${mine.streaks[r]} in a row +${worth(mine, r, STREAK_POINTS)}</span>`
          : mine && mine.streaks[r] >= 2
            ? `<span class="fire">🔥${mine.streaks[r]}</span>`
            : '',
      ].join('');
      // Three parts side by side: the answer, and under it (if wrong) a small copy of what you said.
      return `
      <div class="answer ${guessed ? (right ? 'right' : 'wrong') : ''}">
        <small>${ROLE_NAME[r]} ${guessed ? mark(right) : ''}</small>
        <img src="flags/${rv.answers[r].code}.svg" alt="">
        <b title="${esc(rv.answers[r].name)}">${esc(shortName(rv.answers[r].name))}</b>
        ${extras ? `<div class="answer-extras">${extras}</div>` : ''}
        ${
          guessed && !right
            ? `<div class="your-wrong"><small>You said</small>${yourFlag}<span>${esc(shortName(mine!.picks![r] || 'nothing'))}</span></div>`
            : ''
        }
      </div>`;
    }).join('')}</div>
    <h3>Guesses</h3>
    <table class="guess-table">
      <thead><tr><th></th>${ROLES.map((r) => `<th>${ROLE_NAME[r]}</th>`).join('')}<th>+</th></tr></thead>
      <tbody>${rv.rows
        .map(
          (row) => `<tr class="${row.id === me!.id ? 'me' : ''}"><td>${esc(row.name)}${row.hard ? (row.peeked ? ` <span class="hard-tag" title="Extra hard, shown again: no bonus, right parts +${PEEK_POINT}">👀</span>` : ` <span class="hard-tag" title="Extra hard ${row.hardSeconds} s: +${extraHardBonus(row.hardLevel)} a right part">⏱+${extraHardBonus(row.hardLevel)}</span>`) : ''}${row.lookAlike ? ` <span class="hard-tag look-tag" title="Harder multiple choice options: +${LOOK_ALIKE_BONUS} a right part">🎯+${LOOK_ALIKE_BONUS}</span>` : ''}${row.fewer ? ` <span class="hard-tag fewer-tag" title="${FEWER_OPTIONS} options: −${FEWER_PENALTY} a right part">🌱−${FEWER_PENALTY}</span>` : ''}${row.auto ? ' <span title="Time ran out: picks so far">⏱</span>' : ''}</td>${ROLES.map(
            (r) => `<td>${row.picks ? `${mark(row.correct[r])} ${row.pickCodes?.[r] ? `<img class="mini-flag" src="flags/${row.pickCodes[r]}.svg" alt="">` : ''}${esc(shortName(row.picks[r] || '–'))}` : '<span class="muted">–</span>'}${row.hinted.includes(r) ? ' <span class="hint-tag" title="Had a hint: −${HINT_PENALTY} if right">💡</span>' : ''}${row.first.includes(r) ? ` <span class="first-tag" title="First to get it right: +${worth(row, r, FIRST_PART_POINT)}">⚡</span>` : ''}${row.streaks[r] >= 2 ? ` <span class="fire${row.streakBonus.includes(r) ? ' paid' : ''}" title="${row.streaks[r]} in a row${row.streakBonus.includes(r) ? `: +${worth(row, r, STREAK_POINTS)}` : ''}">🔥${row.streaks[r]}</span>` : ''}</td>`,
          ).join('')}<td><b>${row.points}</b></td></tr>`,
        )
        .join('')}
      </tbody>
    </table>
    <h3>Scores</h3>
    <ol class="scoreboard"></ol>
    <p class="next-up"></p>
    <button class="big next">Next</button>`;

  const next = body.querySelector<HTMLButtonElement>('.next')!;
  nextHoldOver = false;
  const turn = v.turn;
  setTimeout(() => {
    if (view?.turn !== turn) return;
    nextHoldOver = true;
    patch();
  }, (v.millisUntilNext ?? 0) + 300);
  next.onclick = () => {
    next.disabled = true;
    socket.send({ t: 'next' });
  };
}

let nextHoldOver = false; // the reveal has been up long enough for Next to work

/** Who makes the next flag (beside the Next button), and how many taps Next still needs. */
function patchNext(v: View) {
  const n = v.next;
  const btn = root.querySelector<HTMLButtonElement>('.next');
  const info = root.querySelector<HTMLElement>('.next-up');
  if (!n || !btn || !info) return;
  info.innerHTML =
    n.then === 'vote'
      ? 'Next: vote for the coolest flag'
      : n.then === 'end'
        ? 'Next: the final scores'
        : n.makerId === me!.id
          ? `Next up: <b>you</b> make the flag!${n.newRound ? ' <small class="muted">(new round)</small>' : ''}`
          : `Next up: <b>${esc(n.maker ?? '')}</b> makes the flag${n.newRound ? ' <small class="muted">(new round)</small>' : ''}`;
  const more = Math.max(0, n.needed - n.pressed);
  btn.disabled = !nextHoldOver || n.youPressed;
  btn.textContent = n.youPressed
    ? `Waiting for ${more} more to tap Next…`
    : n.needed > 1
      ? `Next (${n.pressed}/${n.needed})`
      : 'Next';
}

// ---------------------------------------------------------------- coolest-flag vote

function voteScreen(body: HTMLElement) {
  const v = view!;
  const max = v.vote!.votesEach;
  let mine = [...v.vote!.yourVotes];
  body.innerHTML = `
    <div class="guess-head"><h2>${v.vote!.tieBreak ? "It's a tie! Vote again" : 'Vote for the coolest flag!'}</h2><span class="timer" hidden></span></div>
    ${voteRules(!!v.vote!.tieBreak, v.vote!.flags)}
    <p class="votes-left"></p>
    <div class="gallery vote-grid">${v.gallery!.map((g, i) => galleryCard(g, i, { button: true })).join('')}</div>
    <button class="big vote-done">Done</button>`;
  const left = body.querySelector('.votes-left')!;
  const refresh = () => {
    body.querySelectorAll<HTMLButtonElement>('.g-card').forEach((c) => {
      c.classList.toggle('voted', mine.includes(c.dataset.id!));
      c.disabled = !v.settings.voteOwnFlag && c.classList.contains('yours');
    });
    const n = max - mine.length;
    left.innerHTML = v.vote!.tieBreak
      ? `These flags tied. Tap your favourite${v.settings.voteOwnFlag ? ' (yours too)' : ' (not your own)'}.`
      : `Tap the flags you like best${v.settings.voteOwnFlag ? ' (yours count too)' : ' (not your own)'}. ${n ? `<b>${n} of ${max} vote${max === 1 ? '' : 's'} left</b>` : '<b>All votes used</b>: tap one to take it back.'}`;
  };
  body.querySelectorAll<HTMLButtonElement>('.g-card').forEach((c) => {
    c.onclick = () => {
      const id = c.dataset.id!;
      if (mine.includes(id)) mine = mine.filter((x) => x !== id);
      else if (mine.length >= max) {
        toast(`You only have ${max} vote${max === 1 ? '' : 's'}. Tap a flag you picked to take it back.`, 'info');
        return;
      } else mine.push(id);
      socket.send({ t: 'vote', ids: mine });
      refresh();
    };
  });
  const done = body.querySelector<HTMLButtonElement>('.vote-done')!;
  done.onclick = () => {
    if (!mine.length && !confirm('Finish without voting for any flag?')) return;
    done.disabled = true;
    done.dataset.busy = '1';
    socket.send({ t: 'vote-done' });
  };
  refresh();
}

function voteWaitScreen(body: HTMLElement) {
  const v = view!;
  body.innerHTML = `
    <div class="center-msg">
      <h2>${v.vote!.votesEach > 0 ? 'Thanks for voting!' : 'Everyone is voting for the coolest flag'}</h2>
      <p class="muted">${v.vote!.votesEach > 0 ? 'Waiting for the others…' : "All the flags are yours, so there's nothing for you to vote on."}</p>
      <p class="locked-count vote-progress"></p>
      <span class="timer" hidden></span>
    </div>`;
}

// ---------------------------------------------------------------- end

function endScreen(body: HTMLElement) {
  const st = standings(view!.players);
  const top = st.filter((p) => p.place === 1);
  const mine = st.find((p) => p.id === me!.id);
  body.innerHTML = `
    <div class="center-msg">
      <h2>${top.length > 1 ? `It's a tie! ${top.map((p) => esc(p.name)).join(' & ')}` : `🏆 ${esc(top[0]?.name ?? '')} wins!`}</h2>
      <p class="muted">${mine ? `You came ${ordinal(mine.place)} with ${mine.score} points.` : ''}</p>
    </div>
    <div class="score-chart"></div>
    <button class="big again">Play again</button>
    ${
      view!.gallery?.length
        ? `<h3>The flags</h3>
    <p class="vote-summary">${voteSummary(view!.gallery, view!.voteResult)}</p>
    <div class="host-actions center-actions"><button class="save-all">💾 Download all flags (one picture)</button></div>
    <div class="gallery revealed">${galleryOrder(view!.gallery).map((g, i) => galleryCard(g, i, { save: true })).join('')}</div>`
        : ''
    }`;
  // Not straight away: a tap meant for the vote shouldn't start a new game.
  const again = body.querySelector<HTMLButtonElement>('.again')!;
  again.disabled = true;
  setTimeout(() => (again.disabled = false), (view!.millisUntilAgain ?? 0) + 300);
  again.onclick = () => socket.send({ t: 'again' });
  // Save the flags, like the host can: each one, or all of them on one picture.
  const items = view!.gallery ?? [];
  const saveAll = body.querySelector<HTMLButtonElement>('.save-all');
  saveAll?.addEventListener('click', async () => {
    saveAll.disabled = true;
    try {
      await saveGallery(items);
    } catch {
      toast('Could not save the flags.');
    }
    saveAll.disabled = false;
  });
  body.querySelectorAll<HTMLElement>('.g-save').forEach((b) => {
    const save = () => {
      const item = items.find((g) => g.id === b.closest<HTMLElement>('.g-card')!.dataset.id);
      if (item) saveFlag(item).catch(() => toast('Could not save that flag.'));
    };
    b.onclick = save;
    b.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && save();
  });
}

/** My current streak for a part, as a small 🔥 badge (2+ in a row). */
function myStreak(r: Role): string {
  const n = view?.players.find((p) => p.id === me?.id)?.streaks[r] ?? 0;
  return n >= 2 ? ` <span class="fire">🔥${n}</span>` : '';
}

function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Show the form straight away unless we're about to rejoin with a saved seat.
if (!code || !localStorage.getItem(tokenKey(code))) showJoin();
