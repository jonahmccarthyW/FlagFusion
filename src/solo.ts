// Solo practice. Two kinds:
//   Normal flags: "Name the flag" (see a flag, pick its name from 4) and "Find the flag" (see a name, pick its flag from 4).
//   Flag Fusion: 3 flags mixed like the party game (base pattern, colours, emblem); pick each one from 4 names.

import { flagUrl, loadFlag } from './data';
import { el, esc } from './dom';
import { composeParty, confusable, defaultPlacements, majorColorCount, samePalette, W, H } from './fusion';
import { isCanonical } from './rounds';
import { flagSet, setAllowed, type SetChoice } from './sets';
import type { FlagData, FlagMeta } from './types';

type Mode = 'name' | 'find' | 'fusion';
type Role = 'base' | 'colors' | 'emblem';
const ROLES: Role[] = ['base', 'colors', 'emblem'];
const ROLE_LABEL: Record<Role, string> = { base: 'Base flag (the pattern)', colors: 'Colours from', emblem: 'Emblem from' };
const ROLE_SHORT: Record<Role, string> = { base: 'Base', colors: 'Colours', emblem: 'Emblem' };

const MODES: Record<Mode, { title: string; sub: string }> = {
  name: { title: 'Name the flag', sub: 'See a flag, pick its name' },
  find: { title: 'Find the flag', sub: 'See a name, pick its flag' },
  fusion: { title: 'Guess the 3 flags', sub: '3 flags mixed into one, like the party game' },
};

const SETS: { key: keyof Pick<SetChoice, 'countries' | 'territories' | 'regions' | 'orgs'>; label: string }[] = [
  { key: 'countries', label: 'Countries' },
  { key: 'territories', label: 'Territories' },
  { key: 'regions', label: 'Regions' },
  { key: 'orgs', label: 'Organisations' },
];

// ---------------------------------------------------------------- saved choices (this browser only)

const store = {
  get(k: string): string | null {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k: string, v: string) {
    try { localStorage.setItem(k, v); } catch { /* private mode: not saved */ }
  },
};

function loadSets(): SetChoice {
  try {
    const s = JSON.parse(store.get('ff-solo-sets') ?? 'null');
    if (s && typeof s === 'object') return { countries: s.countries !== false, territories: !!s.territories, regions: !!s.regions, orgs: !!s.orgs };
  } catch { /* fall through */ }
  return { countries: true, territories: false, regions: false, orgs: false };
}

const bestKey = (m: Mode) => `ff-solo-best-${m}`;

// ---------------------------------------------------------------- helpers

const rand = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(a: T[]) => a[rand(a.length)];
function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const thumbs = new Map<string, Uint8Array>();
function thumb(m: FlagMeta): Uint8Array {
  let t = thumbs.get(m.code);
  if (!t) thumbs.set(m.code, (t = Uint8Array.from(atob(m.thumb), (c) => c.charCodeAt(0))));
  return t;
}
/** How different two flags look (small = alike). */
function lookDistance(a: FlagMeta, b: FlagMeta): number {
  const x = thumb(a), y = thumb(b);
  let d = 0;
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]);
  return d / x.length;
}

/** The right answer plus 3 wrong ones: 2 that look like it, 1 random. Never anything in `avoid`. */
function choices(answer: FlagMeta, pool: FlagMeta[], avoid: Set<string>, ok: (m: FlagMeta) => boolean = () => true): FlagMeta[] {
  const chosen: FlagMeta[] = [answer];
  const fine = (m: FlagMeta) =>
    ok(m) && !avoid.has(m.code) && !chosen.some((c) => c.code === m.code || c.name === m.name || c.twins.includes(m.code) || m.twins.includes(c.code));
  const near = pool.filter(fine).sort((x, y) => lookDistance(answer, x) - lookDistance(answer, y)).slice(0, 12);
  for (const m of shuffle(near)) {
    if (chosen.length >= 3) break;
    if (fine(m)) chosen.push(m);
  }
  for (const m of shuffle(pool)) {
    if (chosen.length >= 4) break;
    if (fine(m)) chosen.push(m);
  }
  return shuffle(chosen);
}

// ---------------------------------------------------------------- rounds

interface PlainRound { answer: FlagMeta; options: FlagMeta[] }
interface FusionRound { answer: Record<Role, FlagMeta>; options: Record<Role, FlagMeta[]>; svg: string }

export class Deck {
  pool: FlagMeta[];
  byCode: Map<string, FlagMeta>;
  private recent: string[] = [];

  constructor(all: FlagMeta[], sets: SetChoice, private load: (code: string) => Promise<FlagData> = loadFlag) {
    this.byCode = new Map(all.map((m) => [m.code, m]));
    this.pool = all.filter((m) => flagSet(m.code) !== 'war' && flagSet(m.code) !== 'space' && setAllowed(m.code, sets) && isCanonical(m, this.byCode));
  }

  private fresh(list: FlagMeta[]): FlagMeta[] {
    const f = list.filter((m) => !this.recent.includes(m.code));
    return f.length ? f : list;
  }
  private used(...ms: FlagMeta[]) {
    this.recent.push(...ms.map((m) => m.code));
    while (this.recent.length > Math.min(80, Math.floor(this.pool.length * 0.6))) this.recent.shift();
  }

  plain(): PlainRound {
    const answer = pick(this.fresh(this.pool));
    this.used(answer);
    return { answer, options: choices(answer, this.pool, new Set(answer.twins)) };
  }

  /** Flags with the same pattern as m once emblems are off (either way round). */
  private patternTwins(m: FlagMeta): string[] {
    const back = this.pool.filter((x) => x.patternTwins?.includes(m.code)).map((x) => x.code);
    return [...(m.patternTwins ?? []), ...back, ...m.twins].filter((c) => c !== m.code);
  }
  /** Flags that would also be right in this role. */
  private accepted(role: Role, m: FlagMeta): Set<string> {
    if (role === 'base') return new Set([m.code, ...this.patternTwins(m)]);
    return new Set([m.code, ...confusable(role === 'emblem' ? 'emblem' : 'colors', 'b', m, this.pool)]);
  }

  /** Picks 3 flags the way the party game deals them, so each part can be told apart. */
  async fusion(): Promise<FusionRound> {
    const pool = this.pool;
    const inPool = new Set(pool.map((m) => m.code));
    const colors = (m: FlagMeta) => majorColorCount(m.palette);
    const colorFlags = pool.filter((m) => colors(m) >= 2 && pool.filter((o) => o !== m && samePalette(m, o)).length <= 3);
    const counts = new Map<number, number>();
    for (const m of colorFlags) counts.set(colors(m), (counts.get(colors(m)) ?? 0) + 1);
    const bases = pool.filter((m) => m.fieldColors >= 2 && (counts.get(m.fieldColors) ?? 0) >= 2 && !this.patternTwins(m).some((c) => inPool.has(c)));
    const emblems = pool.filter((m) => m.emblem && (m.emblem[2] * m.emblem[3]) / (W * H) >= 0.01 && !m.emblemTwins.some((c) => inPool.has(c)));
    if (!bases.length || !emblems.length) throw new Error('Not enough flags for fusion. Switch on more flag kinds.');
    const clash = (a: FlagMeta, b: FlagMeta) => a.code === b.code || a.twins.includes(b.code) || b.twins.includes(a.code);

    for (let attempt = 0; attempt < 30; attempt++) {
      const emblem = pick(this.fresh(emblems));
      const okBases = bases.filter((m) => !clash(m, emblem));
      if (!okBases.length) continue;
      const base = pick(this.fresh(okBases));
      const fits = colorFlags.filter((m) => colors(m) === base.fieldColors && !clash(m, base) && !clash(m, emblem));
      if (!fits.length) continue;
      const col = pick(this.fresh(fits));
      const answer: Record<Role, FlagMeta> = { base, colors: col, emblem };
      const [B, C, E] = await Promise.all([this.load(base.code), this.load(col.code), this.load(emblem.code)]);
      const svg = composeParty(B, C, E, defaultPlacements(B, E));
      // No wrong option may also be right for any part, or be one of the 3 answers.
      const avoid = new Set<string>();
      for (const r of ROLES) this.accepted(r, answer[r]).forEach((c) => avoid.add(c));
      const options = {} as Record<Role, FlagMeta[]>;
      for (const r of ROLES)
        options[r] = choices(answer[r], pool, avoid, r === 'emblem' ? (m) => !!m.emblem : r === 'colors' ? (m) => colors(m) >= 2 : undefined);
      this.used(base, col, emblem);
      return { answer, options, svg };
    }
    throw new Error('Could not mix a flag. Try again.');
  }
}

// ---------------------------------------------------------------- screens

export function showSolo(app: HTMLElement, all: FlagMeta[]) {
  let sets = loadSets();
  app.innerHTML = '';
  const screen = el(`
    <div class="solo-menu">
      <h1>Solo</h1>
      <section>
        <h2>Normal flags</h2>
        <div class="solo-modes">
          ${(['name', 'find'] as Mode[]).map((m) => modeButton(m)).join('')}
        </div>
      </section>
      <section>
        <h2>Flag <span>Fusion</span></h2>
        <div class="solo-modes">${modeButton('fusion')}</div>
      </section>
      <section>
        <h2>Flags in play</h2>
        <div class="set-filter solo-sets">
          ${SETS.map((s) => `<label><input type="checkbox" data-set="${s.key}" ${sets[s.key] !== false ? 'checked' : ''}> ${s.label} <small></small></label>`).join('')}
        </div>
      </section>
    </div>`);
  // how many flags each kind adds
  for (const s of SETS) {
    const only: SetChoice = { countries: false, territories: false, regions: false, orgs: false, [s.key]: true };
    const n = all.filter((m) => setAllowed(m.code, only)).length;
    screen.querySelector(`[data-set="${s.key}"]`)!.parentElement!.querySelector('small')!.textContent = String(n);
  }
  screen.querySelectorAll<HTMLInputElement>('[data-set]').forEach((box) => {
    box.onchange = () => {
      const next = { ...sets, [box.dataset.set!]: box.checked };
      if (!SETS.some((s) => next[s.key] !== false)) {
        box.checked = true; // keep at least one kind on
        return;
      }
      sets = next;
      store.set('ff-solo-sets', JSON.stringify(sets));
    };
  });
  screen.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
    b.onclick = () => play(app, all, b.dataset.mode as Mode, sets);
  });
  app.append(screen);
}

function modeButton(m: Mode): string {
  const best = Number(store.get(bestKey(m)) ?? 0);
  return `<button class="solo-mode" data-mode="${m}"><b>${MODES[m].title}</b><small>${MODES[m].sub}</small>${best ? `<em>Best streak ${best}</em>` : ''}</button>`;
}

function play(app: HTMLElement, all: FlagMeta[], mode: Mode, sets: SetChoice) {
  const deck = new Deck(all, sets);
  const st = { score: 0, of: 0, streak: 0, best: Number(store.get(bestKey(mode)) ?? 0) };
  let nextFusion: Promise<FusionRound> | null = null;

  app.innerHTML = '';
  const screen = el(`
    <div class="play-screen solo-play">
      <header>
        <button class="back">&larr; Solo</button>
        <div class="scores">
          <span>Score <b class="score">0</b></span>
          <span>Streak <b class="streak">0</b></span>
          <span>Best <b class="best">${st.best}</b></span>
        </div>
      </header>
      <h2 class="solo-title">${MODES[mode].title}</h2>
      <div class="stage"></div>
    </div>`);
  screen.querySelector<HTMLButtonElement>('.back')!.onclick = () => showSolo(app, all);
  app.append(screen);
  const stage = screen.querySelector<HTMLElement>('.stage')!;

  const scored = (right: number, outOf: number) => {
    st.score += right;
    st.of += outOf;
    st.streak = right === outOf ? st.streak + 1 : 0;
    if (st.streak > st.best) {
      st.best = st.streak;
      store.set(bestKey(mode), String(st.best));
    }
    screen.querySelector('.score')!.textContent = `${st.score}/${st.of}`;
    screen.querySelector('.streak')!.textContent = String(st.streak);
    screen.querySelector('.best')!.textContent = String(st.best);
  };

  const nextButton = (perfect: boolean) => {
    const b = el<HTMLButtonElement>('<button class="big next">Next</button>');
    b.onclick = () => round();
    stage.append(b);
    b.focus({ preventScroll: perfect });
    if (!perfect) b.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const round = async () => {
    stage.innerHTML = '';
    if (deck.pool.length < 4) {
      stage.innerHTML = '<p class="error">Not enough flags. Switch on more flag kinds.</p>';
      return;
    }
    if (mode === 'name') nameRound(deck.plain());
    else if (mode === 'find') findRound(deck.plain());
    else {
      stage.innerHTML = '<div class="loading">Mixing flags…</div>';
      try {
        const r = await (nextFusion ?? deck.fusion());
        nextFusion = deck.fusion(); // get the next one ready while this is played
        nextFusion.catch(() => (nextFusion = null));
        fusionRound(r);
      } catch (e) {
        nextFusion = null;
        stage.innerHTML = `<p class="error">${esc((e as Error).message)} <button class="retry link-btn">Try again</button></p>`;
        stage.querySelector<HTMLButtonElement>('.retry')!.onclick = () => round();
      }
    }
  };

  // See a flag, pick its name.
  const nameRound = ({ answer, options }: PlainRound) => {
    stage.append(el(`<div class="solo-flag"><img src="${flagUrl(answer.code)}" alt="Which flag is this?"></div>`));
    const box = el('<div class="options solo-names"></div>');
    for (const o of options) {
      const b = el<HTMLButtonElement>(`<button class="option" data-code="${o.code}">${esc(o.name)}</button>`);
      b.onclick = () => {
        const ok = o.code === answer.code;
        box.querySelectorAll<HTMLButtonElement>('.option').forEach((x) => {
          x.disabled = true;
          if (x.dataset.code === answer.code) x.classList.add('right');
          else if (x === b) x.classList.add('wrong');
        });
        scored(Number(ok), 1);
        stage.append(el(`<p class="solo-verdict ${ok ? 'good' : 'bad'}">${ok ? 'Right!' : `It's ${esc(answer.name)}`}</p>`));
        nextButton(ok);
      };
      box.append(b);
    }
    stage.append(box);
  };

  // See a name, pick its flag.
  const findRound = ({ answer, options }: PlainRound) => {
    stage.append(el(`<p class="solo-name">${esc(answer.name)}</p>`));
    const box = el('<div class="solo-flags"></div>');
    for (const o of options) {
      const b = el<HTMLButtonElement>(`<button class="solo-flag-btn" data-code="${o.code}"><img src="${flagUrl(o.code)}" alt=""><span hidden>${esc(o.name)}</span></button>`);
      b.onclick = () => {
        const ok = o.code === answer.code;
        box.querySelectorAll<HTMLButtonElement>('.solo-flag-btn').forEach((x) => {
          x.disabled = true;
          x.querySelector('span')!.hidden = false; // show every name, to learn the wrong ones too
          if (x.dataset.code === answer.code) x.classList.add('right');
          else if (x === b) x.classList.add('wrong');
        });
        scored(Number(ok), 1);
        stage.append(el(`<p class="solo-verdict ${ok ? 'good' : 'bad'}">${ok ? 'Right!' : 'Not that one'}</p>`));
        nextButton(ok);
      };
      box.append(b);
    }
    stage.append(box);
  };

  // 3 flags mixed: pick each part from 4 names.
  const fusionRound = (r: FusionRound) => {
    stage.innerHTML = '';
    stage.append(el(`<div class="fused">${r.svg}</div>`));
    const picked: Partial<Record<Role, string>> = {};
    const qs = el('<div class="questions solo-questions"></div>');
    for (const role of ROLES) {
      const q = el(`<div class="question"><h3>${ROLE_LABEL[role]}</h3><div class="options"></div></div>`);
      const box = q.querySelector('.options')!;
      for (const o of r.options[role]) {
        const b = el<HTMLButtonElement>(`<button class="option" data-code="${o.code}">${esc(o.name)}</button>`);
        b.onclick = () => {
          if (picked[role]) return;
          picked[role] = o.code;
          box.querySelectorAll<HTMLButtonElement>('.option').forEach((x) => {
            x.disabled = true;
            if (x.dataset.code === r.answer[role].code) x.classList.add('right');
            else if (x === b) x.classList.add('wrong');
          });
          if (ROLES.every((k) => picked[k])) finish();
        };
        box.append(b);
      }
      qs.append(q);
    }
    stage.append(qs);

    const finish = () => {
      const right = ROLES.map((k) => picked[k] === r.answer[k].code);
      const n = right.filter(Boolean).length;
      scored(n, 3);
      const verdict = n === 3 ? 'Perfect!' : n === 0 ? 'Not this time' : `${n} out of 3`;
      stage.append(el(`
        <div class="reveal">
          <h2 class="${n === 3 ? 'good' : n ? 'half' : 'bad'}">${verdict}</h2>
          <div class="sources">
            ${ROLES.map((k, i) => `<figure class="${right[i] ? 'good' : 'bad'}"><small>${ROLE_SHORT[k]}</small><img src="${flagUrl(r.answer[k].code)}" alt=""><figcaption>${esc(r.answer[k].name)}</figcaption></figure>`).join('')}
          </div>
        </div>`));
      nextButton(n === 3);
    };
  };

  round();
}
