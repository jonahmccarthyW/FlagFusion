import { flagSet } from './sets';
import './style.css';
import { showBuild } from './build';
import { goodFusion } from './check';
import { flagUrl, loadFlag, loadIndex } from './data';
import { canFuse, fuseDetail, type FusionKind, KIND_TEXT } from './fusion';
import { isCanonical, makeOptions } from './rounds';
import type { FlagMeta } from './types';
import { el, esc } from './dom';

const app = document.getElementById('app')!;

const KINDS: { kind: FusionKind; weight: number }[] = [
  { kind: 'emblem', weight: 0.4 },
  { kind: 'colors', weight: 0.35 },
  { kind: 'canton', weight: 0.25 },
];

interface Round {
  kind: FusionKind;
  a: FlagMeta;
  b: FlagMeta;
  svg: string;
  optionsA: FlagMeta[];
  optionsB: FlagMeta[];
}

const state = {
  score: 0,
  rounds: 0,
  streak: 0,
  best: Number(localStorage.getItem('ff-best-streak') ?? 0),
};

let index: FlagMeta[] = [];
let allFlags: FlagMeta[] = [];
const byCode = new Map<string, FlagMeta>();
const pairs: Record<FusionKind, [number, number][]> = { colors: [], emblem: [], canton: [] };
const recent: string[] = [];

const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

async function init() {
  app.innerHTML = '<div class="loading">Loading flags…</div>';
  allFlags = await loadIndex();
  // Solo rounds use the classic sets; war and space flags are for the party game and build mode.
  index = allFlags.filter((m) => flagSet(m.code) !== 'war' && flagSet(m.code) !== 'space');
  allFlags.forEach((m) => byCode.set(m.code, m));
  for (const { kind } of KINDS)
    for (let i = 0; i < index.length; i++)
      for (let j = 0; j < index.length; j++)
        if (isCanonical(index[i], byCode) && isCanonical(index[j], byCode) && canFuse(kind, index[i], index[j])) pairs[kind].push([i, j]);
  showMenu();
}

// ---------------------------------------------------------------- menu

function showMenu() {
  app.innerHTML = '';
  const menu = el(`
    <div class="menu">
      <h1>Flag <span>Fusion</span></h1>
      <p class="tag">Fuse 3 flags into one.</p>
      <div class="main-choices">
        <a class="big choice" href="host.html">Host</a>
        <a class="big choice" href="party.html">Join</a>
      </div>
      <button class="big build secondary">Build<small>Make your own flag</small></button>
      <p class="extras">
        <button class="link-btn play">Solo practice</button> <span class="muted">(older mode)</span>
        &middot; <a class="review-link" href="review.html">Review flag parts</a>
        &middot; <a class="review-link" href="flags.html">View flags</a>
      </p>
      <p class="stats">${index.length} flags</p>
    </div>`);
  menu.querySelector<HTMLButtonElement>('.play')!.onclick = () => startPlay();
  menu.querySelector<HTMLButtonElement>('.build')!.onclick = () => showBuild(app, allFlags, showMenu);
  app.append(menu);
}

// ---------------------------------------------------------------- rounds

function pickKind(): FusionKind {
  let r = Math.random();
  for (const k of KINDS) {
    if ((r -= k.weight) <= 0) return k.kind;
  }
  return 'emblem';
}

async function makeRound(): Promise<Round> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const kind = pickKind();
    const [i, j] = pick(pairs[kind]);
    const a = index[i], b = index[j];
    if (attempt < 30 && (recent.includes(a.code) || recent.includes(b.code))) continue;
    const [A, B] = await Promise.all([loadFlag(a.code), loadFlag(b.code)]);
    const res = fuseDetail(kind, A, B);
    if (!(await goodFusion(kind, res, A, index))) continue;
    const exclude = new Set([a.code, b.code, ...a.twins, ...b.twins]);
    recent.push(a.code, b.code);
    while (recent.length > 24) recent.shift();
    return { kind, a, b, svg: res.svg, optionsA: makeOptions(a, exclude, kind, 'a', index), optionsB: makeOptions(b, exclude, kind, 'b', index) };
  }
  throw new Error('Could not build a round');
}

// ---------------------------------------------------------------- play screen

let nextRound: Promise<Round> | null = null;

function startPlay() {
  state.score = 0;
  state.rounds = 0;
  state.streak = 0;
  nextRound = makeRound();
  playRound();
}

async function playRound() {
  app.innerHTML = '';
  const screen = el(`
    <div class="play-screen">
      <header>
        <button class="back">&larr; Menu</button>
        <div class="scores">
          <span>Score <b class="score">${state.score}</b></span>
          <span>Streak <b class="streak">${state.streak}</b></span>
          <span>Best <b class="best">${state.best}</b></span>
        </div>
      </header>
      <div class="stage"><div class="loading">Mixing flags…</div></div>
    </div>`);
  screen.querySelector<HTMLButtonElement>('.back')!.onclick = () => showMenu();
  app.append(screen);

  let round: Round;
  try {
    round = await (nextRound ?? makeRound());
  } catch (e) {
    screen.querySelector('.stage')!.innerHTML = `<p class="error">Something went wrong making a round. <button class="retry">Try again</button></p>`;
    screen.querySelector<HTMLButtonElement>('.retry')!.onclick = () => {
      nextRound = null;
      playRound();
    };
    return;
  }
  nextRound = makeRound(); // prepare the next one while this is played

  const text = KIND_TEXT[round.kind];
  const stage = screen.querySelector('.stage')!;
  stage.innerHTML = '';
  stage.append(
    el(`<p class="hint">${text.hint}</p>`),
    el(`<div class="fused">${round.svg}</div>`),
  );
  const answers: { a?: string; b?: string } = {};

  const question = (key: 'a' | 'b', label: string, options: FlagMeta[]) => {
    const q = el(`<div class="question"><h3>${label}</h3><div class="options"></div></div>`);
    const box = q.querySelector('.options')!;
    for (const o of options) {
      const btn = el(`<button class="option" data-code="${o.code}">${esc(o.name)}</button>`) as HTMLButtonElement;
      btn.onclick = () => {
        if (answers[key]) return;
        answers[key] = o.code;
        const right = round[key].code;
        box.querySelectorAll<HTMLButtonElement>('.option').forEach((b) => {
          b.disabled = true;
          if (b.dataset.code === right) b.classList.add('right');
          else if (b.dataset.code === o.code) b.classList.add('wrong');
        });
        if (answers.a && answers.b) finish();
      };
      box.append(btn);
    }
    return q;
  };

  const qs = el('<div class="questions"></div>');
  qs.append(question('a', text.a, round.optionsA), question('b', text.b, round.optionsB));
  stage.append(qs);

  const finish = () => {
    const okA = answers.a === round.a.code, okB = answers.b === round.b.code;
    state.rounds++;
    state.score += Number(okA) + Number(okB);
    state.streak = okA && okB ? state.streak + 1 : 0;
    if (state.streak > state.best) {
      state.best = state.streak;
      localStorage.setItem('ff-best-streak', String(state.best));
    }
    screen.querySelector('.score')!.textContent = String(state.score);
    screen.querySelector('.streak')!.textContent = String(state.streak);
    screen.querySelector('.best')!.textContent = String(state.best);

    const verdict = okA && okB ? 'Perfect!' : okA || okB ? 'One out of two' : 'Not this time';
    const reveal = el(`
      <div class="reveal">
        <h2 class="${okA && okB ? 'good' : okA || okB ? 'half' : 'bad'}">${verdict}</h2>
        <div class="sources">
          <figure class="${okA ? 'good' : 'bad'}"><img src="${flagUrl(round.a.code)}" alt=""><figcaption>${esc(round.a.name)}</figcaption></figure>
          <span class="plus">+</span>
          <figure class="${okB ? 'good' : 'bad'}"><img src="${flagUrl(round.b.code)}" alt=""><figcaption>${esc(round.b.name)}</figcaption></figure>
        </div>
        <button class="big next">Next round</button>
      </div>`);
    reveal.querySelector<HTMLButtonElement>('.next')!.onclick = () => playRound();
    stage.append(reveal);
    reveal.querySelector<HTMLButtonElement>('.next')!.focus();
  };
}

init();
