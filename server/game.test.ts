// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { composeParty, defaultPlacements, majorColors, mergeEmblems } from '../src/fusion';
import { NameMatcher } from '../src/party/names';
import { FEWER_OPTIONS as FO, FEWER_PENALTY as FP, FIRST_PART_POINT as F, GUESS_POINT as G, ROLES, type Role, HINT_PENALTY as HP, STREAK_POINTS as S, extraHardBonus, EXTRA_HARD_BONUS, PEEK_POINT as PK, LOOK_ALIKE_BONUS as LB, votePoint, winnerPoints, tiePoints, DEFAULT_HARD_SECONDS } from '../src/party/protocol';
import type { FlagData, FlagMeta } from '../src/types';
/** What votes are worth in this game (they grow with the number of flags made). */
const votePts = (g: { gallery: unknown[] }) => ({ V: votePoint(g.gallery.length), W: winnerPoints(g.gallery.length), T: tiePoints(g.gallery.length) });
import { CHAT_GAP_MS, CHAT_KEEP, GameError, nextNeeded, PartyGame, partScore, scrubIds } from './game';

const ROOT = path.resolve(import.meta.dirname, '..');
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const cache = new Map<string, FlagData>();
const loadFlag = (c: string) => {
  if (!cache.has(c)) cache.set(c, JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${c}.json`), 'utf8')));
  return cache.get(c)!;
};

function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

function setup(names: string[], opts: { seed?: number } = {}) {
  let t = 1000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  let n = 0;
  const g = new PartyGame('ABCD', { index, loadFlag, rand: seeded(opts.seed ?? 7), now: clock.now, revealHoldMs: 0, endHoldMs: 0, makeId: () => `id${n++}` });
  const players = names.map((nm) => g.join(nm));
  return { g, players, clock };
}

const meta = (c: string) => index.find((m) => m.code === c)!;
const colorCount = (c: string) => majorColors(meta(c).palette).length;

describe('which colours count', () => {
  const cols = (c: string) => majorColors(meta(c).palette).map((p) => p.c);
  it('bold emblem colours count, like China and Vietnam stars', () => {
    assert.equal(colorCount('cn'), 2);
    assert.equal(colorCount('vn'), 2);
  });
  it('near-identical shades are one colour (two yellows on one flag are one yellow)', () => {
    const cols = majorColors([{ c: '#ff0000', a: 0.5 }, { c: '#ffe800', a: 0.3 }, { c: '#ffdd00', a: 0.2 }]);
    const yellows = cols.filter((p) => p.shades.includes('#ffe800') || p.shades.includes('#ffdd00'));
    assert.equal(cols.length, 2);
    assert.equal(yellows.length, 1);
    assert.ok(yellows[0].shades.includes('#ffe800') && yellows[0].shades.includes('#ffdd00'));
  });
  it('Brazil: blue counts as colours, not on the base', () => {
    assert.equal(colorCount('br'), 3);
    assert.equal(meta('br').fieldColors, 2);
  });
  it("Dominica: the red disc counts, the parrot's colours don't", () => {
    assert.equal(colorCount('dm'), 5);
    assert.ok(!cols('dm').includes('#804bff'));
  });
});

/** Maker picks the first base and emblem, the first colours that match the base, default emblem spots. */
function makeFirst(g: PartyGame) {
  const base = g.hand!.base[0];
  const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
  const choice = { base, colors, emblem: g.hand!.emblem[0] };
  g.make(g.makerId!, choice, defaultPlacements(loadFlag(choice.base), loadFlag(choice.emblem)));
  return choice;
}

/** Picks (option indexes) with `wrong` parts wrong, in the list `id` sees (the random list without an id). */
const picksFor = (g: PartyGame, wrong: Role[] = [], id?: string) => {
  const opts = id ? g.optionsFor(id) : g.made!.options.easy;
  const ans = g.made!.answer;
  const idx = (code: string) => opts.indexOf(code);
  const picks = Object.fromEntries(ROLES.map((r) => [r, idx(ans[r])])) as Record<Role, number>;
  // swap wrong roles onto unused options
  const used = new Set(Object.values(picks));
  const spare = opts.map((_, i) => i).filter((i) => !used.has(i));
  for (const r of wrong) picks[r] = spare.shift()!;
  return picks;
};

describe('lobby', () => {
  it('refuses empty and duplicate names, and starting alone', () => {
    const { g } = setup(['Ana']);
    assert.throws(() => g.join('  '), GameError);
    assert.throws(() => g.join('ana'), GameError);
    assert.throws(() => g.start(), GameError);
  });

  it('rejoins with the same token instead of adding a player', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.setConnected(players[0].id, false);
    const again = g.join('whatever', players[0].token);
    assert.equal(again.id, players[0].id);
    assert.equal(g.players.length, 2);
    assert.ok(again.connected);
  });

  it('lets the same phone repeat a join whose reply was lost', () => {
    const { g } = setup([]);
    const first = g.join('Ana', undefined, 'phone-1');
    const again = g.join('ana', undefined, 'phone-1'); // still marked connected: the drop wasn't noticed yet
    assert.equal(again.id, first.id);
    assert.equal(g.players.length, 1);
  });

  it("gives a seat back by name once its phone has dropped, but not while it's connected", () => {
    const { g } = setup([]);
    const ana = g.join('Ana', undefined, 'phone-1');
    assert.throws(() => g.join('Ana', undefined, 'phone-2'), GameError);
    g.setConnected(ana.id, false);
    assert.equal(g.join('Ana', undefined, 'phone-2').id, ana.id);
  });

  it('keeps at least one round', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 0 });
    assert.equal(g.totalRounds, 1);
  });
});

describe('turns and rounds', () => {
  it('gives everyone one turn per round, then ends', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const makers: string[] = [];
    while (g.stage !== 'vote') {
      assert.equal(g.stage, 'making');
      makers.push(g.makerId!);
      makeFirst(g);
      for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g));
      assert.equal(g.stage, 'reveal');
      g.next(null);
    }
    assert.equal(makers.length, 6);
    assert.equal(g.gallery.length, 6);
    assert.deepEqual(new Set(makers.slice(0, 3)).size, 3);
  });

  it('deals 3 different flags for each role', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    for (const r of ROLES) assert.equal(g.hand![r].length, 3);
    const all = ROLES.flatMap((r) => g.hand![r]);
    assert.equal(new Set(all).size, 9);
    for (const c of g.hand!.emblem) assert.ok(index.find((m) => m.code === c)!.emblem);
  });

  it('only deals countries unless other sets are switched on', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    assert.ok(!g.pool().some((m) => ['gb-sct', 'eu', 'pr'].includes(m.code)));
    g.finish();
    g.playAgain();
    g.updateSettings({ territories: true, regions: true, orgs: true });
    assert.ok(['gb-sct', 'eu', 'pr'].every((c) => g.pool().some((m) => m.code === c)));
  });

  it('only goes back to the lobby once the game has ended', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    assert.throws(() => g.playAgain(), GameError);
    assert.equal(g.stage, 'making');
  });

  it("refuses a flag that isn't in the maker's hand", () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    const choice = Object.fromEntries(ROLES.map((r) => [r, g.hand![r][0]])) as Record<Role, string>;
    const places = defaultPlacements(loadFlag(choice.base), loadFlag(choice.emblem));
    assert.throws(() => g.make(g.makerId!, { ...choice, base: 'xx' }, places), GameError);
    const other = g.players.find((p) => p.id !== g.makerId)!;
    assert.throws(() => g.make(other.id, choice, places), GameError);
  });

  it('every base in the hand has colours to match, and mismatched colours are refused', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { g } = setup(['Ana', 'Ben'], { seed });
      g.start();
      for (const b of g.hand!.base) assert.ok(g.hand!.colors.some((c) => colorCount(c) === meta(b).fieldColors), `seed ${seed}: no colours for ${b}`);
      for (const c of g.hand!.colors) assert.ok(g.hand!.base.some((b) => meta(b).fieldColors === colorCount(c)), `seed ${seed}: useless colours ${c}`);
      const base = g.hand!.base[0];
      const wrong = g.hand!.colors.find((c) => colorCount(c) !== meta(base).fieldColors);
      if (wrong) {
        const emblem = g.hand!.emblem[0];
        assert.throws(() => g.make(g.makerId!, { base, colors: wrong, emblem }, defaultPlacements(loadFlag(base), loadFlag(emblem))), GameError);
      }
    }
  });

  it('never deals a base whose pattern another flag in play shares (France/Italy, Mexico without its eagle)', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { g } = setup(['Ana', 'Ben'], { seed });
      g.start();
      const inPool = new Set(g.pool().map((m) => m.code));
      for (const b of g.hand!.base) {
        const m = meta(b);
        const shared = index.filter((x) => x.code !== b && !m.twins.includes(x.code) && inPool.has(x.code) && (m.patternTwins.includes(x.code) || x.patternTwins.includes(b)));
        assert.deepEqual(shared.map((x) => x.code), [], `seed ${seed}: base ${b}`);
      }
      for (const plain of ['fr', 'it', 'de', 'pl', 'mx', 'es']) assert.ok(!g.hand!.base.includes(plain));
    }
  });

  it('a flag with two emblems (Kiribati) brings both, each placed separately', () => {
    const ki = loadFlag('ki');
    const both = defaultPlacements(loadFlag('de'), ki);
    assert.equal(both.length, 2);
    const svg = composeParty(loadFlag('de'), loadFlag('fr'), ki, [both[0], { ...both[1], x: 10, y: 10 }]);
    assert.equal((svg.match(/data-emblem="/g) ?? []).length, 2);
  });

  it('skips the turn when the maker leaves', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.start();
    const first = g.makerId!;
    g.remove(first);
    assert.equal(g.stage, 'making');
    assert.notEqual(g.makerId, first);
  });

  it('reveals when the guess timer runs out', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 30 });
    g.start();
    makeFirst(g);
    clock.advance(29_000);
    g.tick();
    assert.equal(g.stage, 'guessing');
    clock.advance(2_000);
    g.tick();
    assert.equal(g.stage, 'reveal');
  });
});

describe('the fused flag sent to guessers', () => {
  it('does not contain flag codes in ids', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    const choice = makeFirst(g);
    const svg = g.viewFor(g.players.find((p) => p.id !== g.makerId)!.id).svg!;
    for (const c of Object.values(choice)) assert.ok(!new RegExp(`id="${c}-`).test(svg), `found ${c} id`);
  });

  it('scrubIds keeps references working', () => {
    const out = scrubIds('<svg><defs><clipPath id="us-a"/></defs><g clip-path="url(#us-a)"><use href="#us-a"/></g></svg>');
    assert.equal(out, '<svg><defs><clipPath id="i0"/></defs><g clip-path="url(#i0)"><use href="#i0"/></g></svg>');
  });

  it('offers 8 different names including the 3 answers, random and look-alike', () => {
    for (const seed of [3, 4]) {
      const { g } = setup(['Ana', 'Ben'], { seed });
      g.start();
      const choice = makeFirst(g);
      for (const opts of [g.made!.options.easy, g.made!.options.hard]) {
        assert.equal(opts.length, 8);
        assert.equal(new Set(opts).size, 8);
        for (const c of Object.values(choice)) assert.ok(opts.includes(c));
      }
    }
  });
});

describe('scoring', () => {
  it('guessers: points per part, more for the first right on each part, nothing extra for all three', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy', 'Dee']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    makeFirst(g);
    const [b, c, d] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(d.id, picksFor(g, ['base', 'colors'])); // first in, only the emblem right
    clock.advance(100);
    g.guess(b.id, picksFor(g, ['colors'])); // base + emblem right
    clock.advance(100);
    g.guess(c.id, picksFor(g)); // all three right, but last in
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.deepEqual(rows[d.id].first, ['emblem']);
    assert.deepEqual(rows[b.id].first, ['base']);
    assert.deepEqual(rows[c.id].first, ['colors']);
    assert.equal(rows[d.id].points, 1 * G + F);
    assert.equal(rows[b.id].points, 2 * G + F);
    assert.equal(rows[c.id].points, 3 * G + F); // no bonus for getting all three
    // the flags they actually picked come along, so wrong guesses can be shown as flags
    const dPicks = g.guesses.get(d.id)!.picks!;
    assert.equal(rows[d.id].pickCodes!.base, g.made!.options.easy[dPicks.base!]);
    assert.notEqual(rows[d.id].pickCodes!.base, g.made!.answer.base);
    assert.equal(rows[d.id].pickCodes!.emblem, g.made!.answer.emblem);
  });

  it('maker scores 0 for the flag', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    makeFirst(g);
    const [b, c] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, picksFor(g));
    g.guess(c.id, picksFor(g, ['colors']));
    assert.equal(g.players.find((p) => p.id === g.makerId)!.score, 0);
  });

  it('nobody can guess twice or guess their own flag', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.start();
    makeFirst(g);
    const guesser = g.players.find((p) => p.id !== g.makerId)!;
    assert.throws(() => g.guess(g.makerId!, picksFor(g)), GameError);
    g.guess(guesser.id, picksFor(g));
    assert.throws(() => g.guess(guesser.id, picksFor(g)), GameError);
  });
});

describe('streaks (per part, like the trivia game)', () => {
  /** Plays one turn where `who` gets `wrong` parts wrong; everyone else gets all three right. */
  function turn(g: PartyGame, who: string, wrong: Role[]) {
    makeFirst(g);
    for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g, p.id === who ? wrong : []));
    const row = g.reveal!.rows.find((r) => r.id === who);
    g.next(null);
    return row;
  }

  it('keeps an emblem streak going while colours are wrong, and pays from the 3rd in a row', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 6, guessSeconds: 0 });
    g.start();
    const ana = players[0].id;
    const rows = [];
    while (rows.length < 4 && g.stage !== 'end') {
      if (g.makerId === ana) {
        // Ana's own turn as maker: her streaks don't change
        const before = { ...g.players[0].streaks };
        turn(g, players[1].id, []);
        assert.deepEqual(g.players[0].streaks, before);
        continue;
      }
      rows.push(turn(g, ana, rows.length === 2 ? ['colors', 'base'] : ['colors'])!);
    }
    assert.deepEqual(rows.map((r) => r.streaks.emblem), [1, 2, 3, 4]);
    assert.deepEqual(rows.map((r) => r.streaks.colors), [0, 0, 0, 0]);
    assert.deepEqual(rows.map((r) => r.streaks.base), [1, 2, 0, 1]);
    assert.deepEqual(rows.map((r) => r.streakBonus), [[], [], ['emblem'], ['emblem']]);
    // 3rd turn: only the emblem right + emblem streak; no "first" with a single guesser
    assert.equal(rows[2].points, G + S);
  });

  it('a missed part resets only that part', () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 3, guessSeconds: 0 });
    g.start();
    const ana = players[0].id;
    let row;
    while (g.stage !== 'end') {
      if (g.makerId === ana) {
        turn(g, players[1].id, []);
        continue;
      }
      row = turn(g, ana, []);
      if (row!.streaks.base === 3) break;
    }
    assert.deepEqual(row!.streakBonus, ['base', 'colors', 'emblem']);
    assert.equal(row!.points, 3 * G + 3 * S + row!.first.length * F);
  });
});

describe('when the timer runs out', () => {
  it("scores what each player had picked so far, but they can't be first on a part", () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy', 'Dee']);
    g.updateSettings({ guessSeconds: 30 });
    g.start();
    makeFirst(g);
    const [b, c, d] = g.players.filter((p) => p.id !== g.makerId);
    const right = picksFor(g);
    g.draft(b.id, { base: right.base, colors: right.colors }); // two of three, never locked in
    g.draft(c.id, right); // all three right, never locked in
    // d does nothing at all
    clock.advance(31_000);
    g.tick();
    assert.equal(g.stage, 'reveal');
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.deepEqual(rows[b.id].correct, { base: true, colors: true, emblem: false });
    assert.equal(rows[b.id].points, 2 * G);
    assert.ok(rows[b.id].auto);
    assert.equal(rows[b.id].picks!.emblem, '');
    assert.equal(rows[c.id].points, 3 * G); // no "first" for a guess that wasn't locked in
    assert.deepEqual(rows[c.id].first, []);
    assert.equal(rows[d.id].picks, null);
    assert.equal(rows[d.id].points, 0);
  });

  it('ignores the draft of someone who locked in', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 30 });
    g.start();
    makeFirst(g);
    const [b] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, picksFor(g));
    g.draft(b.id, picksFor(g, ['base', 'colors', 'emblem']));
    clock.advance(31_000);
    g.tick();
    const row = g.reveal!.rows.find((r) => r.id === b.id)!;
    assert.equal(row.auto, false);
    assert.equal(row.points, 3 * G); // all right, but nobody else guessed: no "first"
  });

  it('no "first" points when only one person guessed', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.start();
    makeFirst(g);
    const [b, c] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, picksFor(g));
    g.remove(c.id);
    const row = g.reveal!.rows.find((r) => r.id === b.id)!;
    assert.deepEqual(row.first, []);
    assert.equal(row.points, 3 * G);
  });

  it('uses typed text so far in typing mode', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 30, typing: true });
    g.start();
    const choice = makeFirst(g);
    const [b] = g.players.filter((p) => p.id !== g.makerId);
    g.draft(b.id, undefined, { base: index.find((m) => m.code === choice.base)!.name, colors: '', emblem: '' });
    clock.advance(31_000);
    g.tick();
    const row = g.reveal!.rows.find((r) => r.id === b.id)!;
    assert.deepEqual(row.correct, { base: true, colors: false, emblem: false });
    assert.ok(row.auto);
  });
});

describe('typing mode', () => {
  const m = new NameMatcher(index);

  it('matches names, short names, accents and small typos', () => {
    assert.equal(m.match('france'), 'fr');
    assert.equal(m.match('USA'), 'us');
    assert.equal(m.match('the uk'), 'gb');
    assert.equal(m.match('Ivory Coast'), 'ci');
    assert.equal(m.match('Cote d’Ivoire'), 'ci');
    assert.equal(m.match('turkey'), 'tr');
    assert.equal(m.match('St Lucia'), 'lc');
    assert.equal(m.match('Argentna'), 'ar');
    assert.equal(m.match('Philipines'), 'ph');
    assert.equal(m.match('xyzzy'), null);
  });

  it('scores typed answers, and accepts look-alikes', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ typing: true, guessSeconds: 0 });
    g.start();
    const choice = makeFirst(g);
    assert.equal(g.viewFor(null).options, undefined);
    const name = (c: string) => index.find((x) => x.code === c)!.name;
    const [b, c] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, undefined, { base: name(choice.base).toUpperCase(), colors: name(choice.colors), emblem: 'nowhere' });
    g.guess(c.id, undefined, { base: '', colors: '', emblem: name(choice.emblem) });
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.deepEqual(rows[b.id].correct, { base: true, colors: true, emblem: false });
    assert.deepEqual(rows[c.id].correct, { base: false, colors: false, emblem: true });
    assert.equal(rows[b.id].picks!.emblem, 'nowhere');
    assert.equal(rows[b.id].pickCodes!.base, choice.base);
    assert.equal(rows[b.id].pickCodes!.emblem, null); // typed name not recognised: no flag to show
  });
});

/** Plays every turn (everyone guesses right) until the game reaches the vote or the end. */
function playAll(g: PartyGame) {
  while (g.stage === 'making') {
    makeFirst(g);
    for (const p of g.players) if (p.id !== g.makerId && p.connected) g.guess(p.id, picksFor(g));
    g.next(null);
  }
}

describe('gallery and coolest-flag vote', () => {
  const game = (names: string[], rounds = 1) => {
    const s = setup(names);
    s.g.updateSettings({ rounds, guessSeconds: 0, voteOwnFlag: false });
    s.g.start();
    playAll(s.g);
    return s;
  };
  const shotsOf = (g: PartyGame, id: string) => g.gallery.filter((s) => s.makerId === id).map((s) => s.id);
  const others = (g: PartyGame, id: string) => g.gallery.filter((s) => s.makerId !== id).map((s) => s.id);

  it('keeps every played flag with a funny name, and hides makers until the vote is over', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
    assert.equal(g.stage, 'vote');
    assert.equal(g.gallery.length, 3);
    for (const s of g.gallery) assert.ok(s.title.length > 0);
    const v = g.viewFor(players[0].id);
    assert.equal(v.gallery!.length, 3);
    assert.ok(v.gallery!.every((x) => x.maker === undefined && x.parts === undefined && !x.img.includes(x.title)));
    assert.equal(v.gallery!.filter((x) => x.yours).length, 1);
    assert.ok(!JSON.stringify(v).includes('<svg'), 'the gallery view has no SVGs in it (they are served as images)');
  });

  it('uses the name the maker typed, trimmed', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    const base = g.hand!.base[0];
    const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
    const choice = { base, colors, emblem: g.hand!.emblem[0] };
    g.make(g.makerId!, choice, defaultPlacements(loadFlag(base), loadFlag(choice.emblem)), '   The   Best Land  ');
    assert.equal(g.made!.title, 'The Best Land');
    assert.equal(g.viewFor(null).reveal, undefined, 'no name shown while guessing');
  });

  it('shows the gallery at the end even with the vote switched off', () => {
    const s = setup(['Ana', 'Ben']);
    s.g.updateSettings({ rounds: 1, guessSeconds: 0, bestFlagVote: false });
    s.g.start();
    playAll(s.g);
    assert.equal(s.g.stage, 'end');
    const v = s.g.viewFor(null);
    assert.equal(v.gallery!.length, 2);
    assert.ok(v.gallery!.every((x) => x.maker && x.parts && x.votes === undefined));
    assert.equal(v.voteResult, null);
  });

  it('gives more votes with more flags, never more than the flags you can vote for', () => {
    assert.equal(game(['Ana', 'Ben']).g.votesEach('id0'), 1); // 2 flags: 1 vote, and only 1 flag isn't yours
    const { g, players } = game(['Ana', 'Ben', 'Cy'], 2); // 6 flags
    assert.equal(g.votesEach(players[0].id), 2);
    const big = game(['A', 'B', 'C', 'D', 'E', 'F'], 2); // 12 flags
    assert.equal(big.g.votesEach(big.players[0].id), 3);
  });

  it('lets players vote for their own flag by default', () => {
    assert.equal(setup(['Ana']).g.settings.voteOwnFlag, true);
  });

  it('refuses votes for your own flag (when switched off), unknown flags and too many flags', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy'], 2);
    const ana = players[0].id;
    assert.throws(() => g.vote(ana, [shotsOf(g, ana)[0]]), GameError);
    assert.throws(() => g.vote(ana, ['nope']), GameError);
    assert.throws(() => g.vote(ana, others(g, ana).slice(0, 3)), GameError);
    g.vote(ana, others(g, ana).slice(0, 2));
    assert.deepEqual(g.viewFor(ana).vote!.yourVotes, others(g, ana).slice(0, 2));
  });

  it('scores points per vote and a winner bonus, then shows makers and votes', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
    const { V, W } = votePts(g);
    const [ana, ben, cy] = players.map((p) => p.id);
    const before = Object.fromEntries(g.players.map((p) => [p.id, p.score]));
    g.vote(ben, shotsOf(g, ana));
    g.vote(cy, shotsOf(g, ana));
    g.vote(ana, shotsOf(g, ben));
    for (const id of [ana, ben, cy]) g.doneVoting(id);
    assert.equal(g.stage, 'end');
    const score = (id: string) => g.players.find((p) => p.id === id)!.score - before[id];
    assert.equal(score(ana), 2 * V + W);
    assert.equal(score(ben), V);
    assert.equal(score(cy), 0);
    const v = g.viewFor(null);
    assert.deepEqual(v.voteResult, { winners: shotsOf(g, ana), winnerPoints: W, tieBreak: false });
    const won = v.gallery!.find((x) => x.winner)!;
    assert.equal(won.maker, 'Ana');
    assert.equal(won.votes, 2);
  });

  it('breaks a tie with a second round on only the tied flags, one vote each', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
    const { V, W } = votePts(g);
    const [ana, ben, cy] = players.map((p) => p.id);
    const before = Object.fromEntries(g.players.map((p) => [p.id, p.score]));
    g.vote(cy, shotsOf(g, ana));
    g.vote(ana, shotsOf(g, ben));
    for (const id of [ana, ben, cy]) g.doneVoting(id);
    // Ana's and Ben's flags tied on 1 vote each: tie-break
    assert.equal(g.stage, 'vote');
    const tied = [...shotsOf(g, ana), ...shotsOf(g, ben)].sort();
    assert.deepEqual([...g.tieBreak!].sort(), tied);
    const v = g.viewFor(cy);
    assert.equal(v.vote!.tieBreak, true);
    assert.equal(v.vote!.votesEach, 1);
    assert.deepEqual(v.gallery!.map((x) => x.id).sort(), tied, 'only the tied flags are shown');
    assert.throws(() => g.vote(cy, shotsOf(g, cy)), GameError, 'a flag that did not tie');
    assert.throws(() => g.vote(cy, tied), GameError, 'only one vote');
    // first-round votes already paid
    for (const id of [ana, ben]) assert.equal(g.players.find((p) => p.id === id)!.score - before[id], V);
    g.vote(cy, shotsOf(g, ben));
    g.vote(ana, shotsOf(g, ben));
    g.vote(ben, shotsOf(g, ana));
    for (const id of [ana, ben, cy]) g.doneVoting(id);
    assert.equal(g.stage, 'end');
    assert.deepEqual(g.voteResult, { winners: shotsOf(g, ben), winnerPoints: W, tieBreak: true });
    // tie-break votes don't pay per vote; the winner gets the whole bonus
    assert.equal(g.players.find((p) => p.id === ben)!.score - before[ben], V + W);
    assert.equal(g.players.find((p) => p.id === ana)!.score - before[ana], V);
    assert.equal(g.gallery.find((s) => s.makerId === ben)!.votes, 1, 'the gallery shows first-round votes');
  });

  it('gives each flag still tied after the tie-break tiePoints (nothing is split)', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
    const { V, T } = votePts(g);
    const [ana, ben, cy] = players.map((p) => p.id);
    const before = Object.fromEntries(g.players.map((p) => [p.id, p.score]));
    g.vote(ana, shotsOf(g, ben));
    g.vote(ben, shotsOf(g, cy));
    g.vote(cy, shotsOf(g, ana));
    g.finish(); // host ends the first round: 3-way tie
    assert.equal(g.stage, 'vote');
    assert.equal(g.tieBreak!.length, 3);
    g.vote(ana, shotsOf(g, ben));
    g.vote(ben, shotsOf(g, cy));
    g.vote(cy, shotsOf(g, ana));
    g.finish(); // host ends the tie-break: still a 3-way tie
    assert.equal(g.stage, 'end');
    assert.equal(g.voteResult!.winners.length, 3);
    assert.equal(g.voteResult!.winnerPoints, T);
    assert.equal(g.voteResult!.tieBreak, true);
    for (const id of [ana, ben, cy]) assert.equal(g.players.find((p) => p.id === id)!.score - before[id], V + T);
    assert.equal(T, g.gallery.length * 1, '+1 per flag made');
  });

  it("waits for everyone in the tie-break, even phones that went to sleep, until its timer", () => {
    const { g, players, clock } = game(['Ana', 'Ben', 'Cy']);
    const [ana, ben, cy] = players.map((p) => p.id);
    g.vote(cy, shotsOf(g, ana));
    g.vote(ana, shotsOf(g, ben));
    for (const id of [ana, ben, cy]) g.doneVoting(id);
    assert.ok(g.tieBreak, 'tie-break started');
    // Ana and Ben put their phones down: they drop off
    g.setConnected(ana, false);
    g.setConnected(ben, false);
    g.vote(cy, shotsOf(g, ben));
    g.doneVoting(cy);
    assert.equal(g.stage, 'vote', "doesn't end after the only connected voter");
    assert.equal(g.viewFor(cy).vote!.voters, 3);
    // Ben wakes up and votes
    g.setConnected(ben, true);
    g.vote(ben, shotsOf(g, ana));
    g.doneVoting(ben);
    assert.equal(g.stage, 'vote', 'still waiting for Ana');
    clock.advance(59_000);
    g.tick();
    assert.equal(g.stage, 'vote', 'the tie-break lasts at least a minute');
    clock.advance(2_000);
    g.tick();
    assert.equal(g.stage, 'end');
    assert.equal(g.voteResult!.winners.length, 2, '1 vote each: still a tie');
  });

  it('keeps the tie when nobody votes in the tie-break', () => {
    const { g, players, clock } = game(['Ana', 'Ben', 'Cy']);
    const [ana, ben, cy] = players.map((p) => p.id);
    g.vote(cy, shotsOf(g, ana));
    g.vote(ana, shotsOf(g, ben));
    g.finish();
    assert.equal(g.stage, 'vote');
    clock.advance(10 * 60_000);
    g.tick();
    assert.equal(g.stage, 'end');
    assert.equal(g.voteResult!.winners.length, 2);
    assert.equal(g.voteResult!.winnerPoints, votePts(g).T);
  });

  it('counts votes not yet finished when the timer runs out, and no winner if nobody voted', () => {
    const { g, players, clock } = game(['Ana', 'Ben', 'Cy']);
    g.vote(players[1].id, shotsOf(g, players[0].id));
    clock.advance(10 * 60_000);
    g.tick();
    assert.equal(g.stage, 'end');
    assert.deepEqual(g.voteResult!.winners, shotsOf(g, players[0].id));

    const none = game(['Ana', 'Ben']);
    none.g.finish();
    assert.deepEqual(none.g.voteResult, { winners: [], winnerPoints: 0, tieBreak: false });
  });

  it("doesn't wait for players who left, and play again clears the gallery", () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
    g.doneVoting(players[0].id);
    g.doneVoting(players[1].id);
    g.setConnected(players[2].id, false);
    assert.equal(g.stage, 'end');
    g.playAgain();
    assert.equal(g.gallery.length, 0);
  });
});

describe('reactions', () => {
  it('only takes reaction emoji, at the right times, and not too fast', () => {
    const { g, players, clock } = setup(['Ana', 'Ben']);
    const ana = players[0].id;
    assert.equal(g.react(ana, '👍'), null, 'not in the lobby');
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    makeFirst(g);
    g.guess(players[1].id, picksFor(g));
    assert.equal(g.stage, 'reveal');
    assert.equal(g.react(ana, '💩'), null);
    assert.equal(g.react(ana, '😂'), 'Ana');
    assert.equal(g.react(ana, '😂'), null, 'too soon');
    clock.advance(400);
    assert.equal(g.react(ana, '🔥'), 'Ana');
    assert.equal(g.react(null, '👏'), 'Host');
    assert.equal(g.react('stranger', '👏'), null);
  });
});

describe('hints (switched on by each player)', () => {
  /** A game with Ana guessing the first flag (Ben makes it). */
  const anaGuessing = (names = ['Ana', 'Ben']) => {
    const s = setup(names);
    s.g.updateSettings({ rounds: 4, guessSeconds: 0 });
    s.g.start();
    const ana = s.players[0].id;
    if (s.g.makerId === ana) {
      makeFirst(s.g);
      for (const p of s.g.players) if (p.id !== ana) s.g.guess(p.id, picksFor(s.g));
      s.g.next(null);
    }
    return { ...s, ana };
  };

  it('shows a hint switched on beforehand, only to that player, and halves that part', () => {
    const { g, ana } = anaGuessing();
    g.setHint(ana, 'colors', true); // while someone makes the flag
    assert.deepEqual(g.viewFor(ana).yourHintsOn, { base: false, colors: true, emblem: false });
    makeFirst(g);
    const h = g.viewFor(ana).hints!;
    assert.ok(h.colors && h.colors.length >= 2);
    assert.ok(Math.abs(h.colors.reduce((s, c) => s + c.a, 0) - 1) < 0.01);
    assert.equal(h.base, undefined);
    assert.equal(h.emblem, undefined);
    const ben = g.players.find((p) => p.id !== ana)!.id;
    assert.equal(g.viewFor(ben).hints, undefined);
    assert.equal(g.viewFor(null).hints, undefined);
    g.guess(ana, picksFor(g));
    const row = g.reveal!.rows.find((r) => r.id === ana)!;
    assert.deepEqual(row.hinted, ['colors']);
    assert.equal(row.points, 2 * G + G - HP);
    g.next(null);
    assert.equal(g.viewFor(ana).yourHintsOn!.colors, false, 'off again for the next flag');
  });

  it('shows a hint switched on while guessing at once; switched off, it still counts for that flag', () => {
    const { g, ana } = anaGuessing();
    makeFirst(g);
    assert.equal(g.viewFor(ana).hints, undefined);
    g.setHint(ana, 'base', true);
    const h = g.viewFor(ana).hints!;
    assert.equal(Buffer.from(h.base!, 'base64').length, 16 * 12 * 3);
    assert.equal(h.base, meta(g.made!.answer.base).thumb);
    g.setHint(ana, 'base', false); // seen already
    assert.ok(g.viewFor(ana).hints?.base);
    g.guess(ana, picksFor(g));
    assert.deepEqual(g.reveal!.rows.find((r) => r.id === ana)!.hinted, ['base']);
    assert.equal(g.viewFor(ana).yourHintsOn!.base, false, 'off for the next flag');
  });

  it("emblem hint: the emblem's own flag, tiny and blurry (the flag itself doesn't change)", () => {
    const { g, ana } = anaGuessing();
    makeFirst(g);
    const plain = g.viewFor(ana).svg!;
    g.setHint(ana, 'emblem', true);
    const v = g.viewFor(ana);
    assert.equal(v.hints!.emblem, meta(g.made!.answer.emblem).thumb);
    assert.equal(v.svg, plain);
    const other = g.players.find((p) => p.id !== ana)!.id;
    assert.equal(g.viewFor(other).hints, undefined, 'nobody else sees it');
  });

  it("takes HINT_PENALTY off a hinted right part, but doesn't touch first and streak points", () => {
    const { g, ana, clock } = anaGuessing(['Ana', 'Ben', 'Cy']);
    makeFirst(g);
    g.setHint(ana, 'colors', true);
    g.guess(ana, picksFor(g)); // first in, all right
    for (const p of g.players)
      if (p.id !== ana && p.id !== g.makerId) {
        clock.advance(10);
        g.guess(p.id, picksFor(g));
      }
    const row = g.reveal!.rows.find((r) => r.id === ana)!;
    assert.deepEqual([...row.first].sort(), ['base', 'colors', 'emblem']);
    assert.equal(row.points, 2 * (G + F) + (G + F - HP) + row.streakBonus.length * S);
  });

  it("doesn't add a hint after locking in, and refuses unknown parts", () => {
    const { g, ana } = anaGuessing();
    makeFirst(g);
    g.guess(ana, picksFor(g));
    assert.equal(g.stage, 'reveal');
    g.setHint(ana, 'colors', true);
    assert.deepEqual(g.reveal!.rows.find((r) => r.id === ana)!.hinted, []);
    assert.throws(() => g.setHint(ana, 'flag', true), GameError);
    assert.throws(() => g.setHint('nobody', 'base', true), GameError);
  });

  it('gives nobody "first" in a 2-player game', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    makeFirst(g);
    const guesser = players.find((p) => p.id !== g.makerId)!.id;
    g.guess(guesser, picksFor(g));
    const row = g.reveal!.rows.find((r) => r.id === guesser)!;
    assert.deepEqual(row.first, []);
    assert.equal(row.points, 3 * G);
  });
});

describe('voting for your own flag', () => {
  it('is allowed when the host switches it on, and counts', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 1, guessSeconds: 0, voteOwnFlag: true });
    g.start();
    playAll(g);
    assert.equal(g.stage, 'vote');
    const [ana, ben] = players.map((p) => p.id);
    const own = g.gallery.find((s) => s.makerId === ana)!.id;
    assert.equal(g.votesEach(ana), 1);
    g.vote(ana, [own]);
    g.vote(ben, [own]);
    g.finish();
    assert.equal(g.gallery.find((s) => s.id === own)!.votes, 2);
    assert.deepEqual(g.voteResult!.winners, [own]);
  });
});

describe('keep emblems on the flag (host setting)', () => {
  it('refuses an emblem past the edge only when switched on', async () => {
    const { onFlag, keepOnFlag, flagBox, flagW, H: FH } = await import('../src/fusion');
    const widthOf = (x: { choice: { base: string } }) => flagW(loadFlag(x.choice.base)); // the base's own width
    const play = (on: boolean) => {
      const { g } = setup(['Ana', 'Ben']);
      g.updateSettings({ guessSeconds: 0, emblemsOnFlag: on });
      g.start();
      const base = g.hand!.base[0];
      const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
      const choice = { base, colors, emblem: g.hand!.emblem[0] };
      const places = defaultPlacements(loadFlag(base), loadFlag(choice.emblem));
      return { g, choice, places };
    };
    const off = play(false);
    off.places[0].x = widthOf(off) - 10; // hanging off the right edge
    off.g.make(off.g.makerId!, off.choice, off.places);
    assert.equal(off.g.stage, 'guessing');

    // Off: a big emblem pushed far up, mostly hidden above the flag, is fine too; broken numbers aren't.
    const up = play(false);
    up.places[0] = { ...up.places[0], s: up.places[0].s * 30, y: -3 * FH };
    up.g.make(up.g.makerId!, up.choice, up.places);
    assert.equal(up.g.stage, 'guessing');
    const bad = play(false);
    bad.places[0] = { ...bad.places[0], y: NaN };
    assert.throws(() => bad.g.make(bad.g.makerId!, bad.choice, bad.places), /isn't valid/);

    const on = play(true);
    on.places[0].x = widthOf(on) - 10;
    assert.throws(() => on.g.make(on.g.makerId!, on.choice, on.places), GameError);
    // the phone's clamp always gives a position the server accepts
    const em = loadFlag(on.choice.emblem);
    const gis = (await import('../src/fusion')).emblemGroups(em);
    const area = flagBox(loadFlag(on.choice.base));
    const fixed = on.places.map((p, k) => keepOnFlag(em, gis[k], { ...p, s: p.s * 50 }, area));
    assert.ok(fixed.every((p, k) => onFlag(em, gis[k], p, area)));
    assert.ok(fixed.every((p) => p.x >= 0 && p.y >= 0 && p.x <= widthOf(on) && p.y <= FH));
    on.g.make(on.g.makerId!, on.choice, fixed);
    assert.equal(on.g.stage, 'guessing');
  });
});

describe('hide names on emblems (host setting)', () => {
  it('takes the written names off emblems, renumbering pieces and parts', async () => {
    const { emblemGroups, withoutWriting } = await import('../src/fusion');
    const py = loadFlag('py');
    const named = py.leaves.filter((l) => l.t).length;
    assert.equal(named, 20, 'REPUBLICA DEL PARAGUAY');
    const bare = withoutWriting(py);
    assert.equal(bare.leaves.length, py.leaves.length - named);
    assert.ok(bare.leaves.every((l) => !l.t));
    assert.equal(emblemGroups(bare).length, emblemGroups(py).length, 'the seal is still one part');
    for (const F of [bare, withoutWriting(loadFlag('yt'))])
      for (const [gi, g] of F.groups.entries()) assert.ok(g.leaves.every((i) => F.leaves[i] && F.leaves[i].g === gi), `${F.code}: parts point at their own pieces`);
    // Mayotte: MAYOTTE is its own part, the coat of arms another; the word's part goes, the arms stay
    const yt = loadFlag('yt');
    const ytBare = withoutWriting(yt);
    assert.ok(ytBare.leaves.length < yt.leaves.length, 'MAYOTTE gone');
    assert.equal(emblemGroups(ytBare).length, emblemGroups(yt).length - 1, 'the word was a part of its own');
    assert.ok(ytBare.groups[ytBare.primary].leaves.length > 50);
    assert.equal(withoutWriting(loadFlag('fr')), loadFlag('fr'), 'a flag without names is untouched');
  });

  it('leaves the names out of the made flag only when switched on', async () => {
    const { withoutWriting } = await import('../src/fusion');
    const play = (on: boolean) => {
      const { g } = setup(['Ana', 'Ben']);
      g.updateSettings({ guessSeconds: 0, hideNames: on });
      g.start();
      g.hand!.emblem[0] = 'py';
      const base = g.hand!.base[0];
      const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
      const choice = { base, colors, emblem: 'py' };
      const em = on ? withoutWriting(loadFlag('py')) : loadFlag('py');
      g.make(g.makerId!, choice, defaultPlacements(loadFlag(base), em));
      return g.made!.svg;
    };
    const letter = loadFlag('py').leaves.find((l) => l.t)!.m.match(/ d="([^"]{20})/)![1]; // a bit of the R's outline
    assert.ok(play(false).includes(letter));
    assert.ok(!play(true).includes(letter));
  });
});

describe('continents', () => {
  it('anyone can switch continents off in the lobby, and their flags leave the game', async () => {
    const { continentOf } = await import('../src/continents');
    const { g, players } = setup(['Ana', 'Ben']);
    const before = g.pool().length;
    g.setContinent('europe', false); // a player, not the host: the server allows both
    assert.deepEqual(g.settings.continentsOff, ['europe']);
    assert.ok(g.pool().length < before);
    assert.ok(!g.pool().some((m) => continentOf(m.code) === 'europe'));
    const v = g.viewFor(players[0].id);
    assert.ok(v.continentCounts!.europe > 0, 'still shows what Europe would add');
    g.setContinent('europe', true);
    assert.deepEqual(g.settings.continentsOff, []);
    assert.throws(() => g.setContinent('atlantis', false), GameError);
  });

  it('keeps at least one continent, and refuses to start with too few flags', () => {
    const { g } = setup(['Ana', 'Ben']);
    for (const c of ['africa', 'asia', 'europe', 'northAmerica', 'southAmerica', 'oceania'] as const) g.setContinent(c, false);
    assert.throws(() => g.setContinent('antarctica', false), GameError);
    assert.throws(() => g.start(), /Not enough flags/);
    assert.equal(g.stage, 'lobby');
    g.setContinent('europe', true);
    g.setContinent('asia', true);
    g.start();
    assert.equal(g.stage, 'making');
    assert.throws(() => g.setContinent('africa', true), GameError, 'not once the game has started');
  });
});

describe('region groups', () => {
  it('regions come in country groups that can each be switched off', async () => {
    const { regionGroup } = await import('../src/sets');
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ regions: true });
    const pool = () => g.pool().filter((m) => regionGroup(m.code));
    assert.ok(pool().some((m) => regionGroup(m.code) === 'usa'));
    assert.ok(pool().some((m) => regionGroup(m.code) === 'uk'));
    g.updateSettings({ regionGroupsOff: ['usa', 'nowhere'] as never });
    assert.deepEqual(g.settings.regionGroupsOff, ['usa'], 'unknown groups are dropped');
    assert.ok(!pool().some((m) => regionGroup(m.code) === 'usa'));
    assert.ok(pool().some((m) => regionGroup(m.code) === 'uk'));
    const v = g.viewFor(players[0].id);
    assert.ok(v.regionGroupCounts!.usa > 40, 'still shows what the US states would add');
  });

  it('keeps at least one group on, and every region has a group', async () => {
    const { REGION_GROUPS, flagSet, regionGroup } = await import('../src/sets');
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ regionGroupsOff: [...REGION_GROUPS] });
    assert.deepEqual(g.settings.regionGroupsOff, []);
    for (const m of index) if (flagSet(m.code) === 'region') assert.ok(regionGroup(m.code), `${m.code} has no group`);
  });
});

describe('mirror, rotate and stretch emblems (host setting)', () => {
  const play = (on: boolean, onFlagToo = false) => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ guessSeconds: 0, emblemTransforms: on, emblemsOnFlag: onFlagToo });
    g.start();
    const base = g.hand!.base[0];
    const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
    const choice = { base, colors, emblem: g.hand!.emblem[0] };
    return { g, choice, places: defaultPlacements(loadFlag(base), loadFlag(choice.emblem)) };
  };

  it('is refused while the setting is off, and drawn when it is on', () => {
    const off = play(false);
    off.places[0] = { ...off.places[0], r: 30 };
    assert.throws(() => off.g.make(off.g.makerId!, off.choice, off.places), /switched off/);
    off.places[0] = { ...off.places[0], r: 0, f: false, a: 1 };
    off.g.make(off.g.makerId!, off.choice, off.places); // plain values are fine
    assert.equal(off.g.stage, 'guessing');

    const on = play(true);
    on.places[0] = { ...on.places[0], r: 30, f: true, a: 1.5 };
    on.g.make(on.g.makerId!, on.choice, on.places);
    assert.match(on.g.made!.svg, /rotate\(30\) scale\(-1 1\)/);
    const bad = play(true);
    bad.places[0] = { ...bad.places[0], a: 50 };
    assert.throws(() => bad.g.make(bad.g.makerId!, bad.choice, bad.places), GameError);
  });

  it('keeps a turned or stretched emblem on the flag when that is on too', async () => {
    const { keepOnFlag, onFlag, emblemGroups, placedBounds, emblemTransform, flagBox } = await import('../src/fusion');
    const { places, choice } = play(true, true);
    const em = loadFlag(choice.emblem);
    const area = flagBox(loadFlag(choice.base));
    const gi = emblemGroups(em)[0];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 200; i++) {
      const p = { x: rnd() * 900 - 200, y: rnd() * 700 - 150, s: places[0].s * (0.3 + rnd() * 6), r: rnd() * 360, f: rnd() < 0.5, a: 0.3 + rnd() * 3 };
      const q = keepOnFlag(em, gi, p, area);
      assert.ok(onFlag(em, gi, q, area), `inside after keepOnFlag: ${JSON.stringify(placedBounds(em, gi, q))}`);
    }
    // A plain placement draws exactly as before (no rotate/mirror in the transform).
    assert.doesNotMatch(emblemTransform(em, gi, places[0]), /rotate|-1 1/);
  });
});

describe('half points handicap (host)', () => {
  it('halves every guessing point a marked player earns, and only theirs', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 1, guessSeconds: 0, bestFlagVote: true });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHalf(x.id, true);
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.half, true);
    makeFirst(g);
    g.guess(x.id, picksFor(g)); // first in, all right
    clock.advance(10);
    g.guess(y.id, picksFor(g, ['base'])); // base wrong
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.equal(rows[x.id].points, (3 * G + 3 * F) / 2);
    assert.equal(rows[y.id].points, 2 * G);
    assert.equal(x.score, (3 * G + 3 * F) / 2);
    g.setHalf(x.id, false);
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.half, false);
    assert.throws(() => g.setHalf('nobody', true), GameError);
  });

  it("doesn't halve a marked maker's vote points", () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 1, guessSeconds: 0 });
    g.start();
    const [ana, ben, cy] = players.map((p) => p.id);
    g.setHalf(ana, true);
    playAll(g);
    const before = g.players.find((p) => p.id === ana)!.score;
    const anas = g.gallery.filter((s) => s.makerId === ana).map((s) => s.id);
    g.vote(ben, anas);
    g.vote(cy, anas);
    g.doneVoting(ana);
    g.doneVoting(ben);
    g.doneVoting(cy);
    assert.equal(g.stage, 'end');
    const { V, W } = votePts(g);
    assert.equal(g.players.find((p) => p.id === ana)!.score - before, 2 * V + W);
  });
});

describe('hard options (per player)', () => {
  it('shows look-alike names only to players who switched it on, and checks picks against their own list', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setLookAlike(x.id, true, x.id);
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.lookAlike, true);
    makeFirst(g);
    const name = (c: string) => index.find((m) => m.code === c)!.name;
    assert.deepEqual(g.viewFor(x.id).options, g.made!.options.hard.map(name));
    assert.deepEqual(g.viewFor(y.id).options, g.made!.options.easy.map(name));
    g.guess(x.id, picksFor(g, [], x.id));
    g.guess(y.id, picksFor(g, [], y.id));
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.deepEqual(rows[x.id].correct, { base: true, colors: true, emblem: true });
    assert.equal(rows[x.id].lookAlike, true);
    assert.equal(rows[y.id].lookAlike, false);
    assert.deepEqual(rows[x.id].pickCodes, g.made!.answer);
  });

  it('gives LOOK_ALIKE_BONUS per right part, adds up with extra hard, and a hint takes HINT_PENALTY off that part', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    g.setLookAlike(x.id, true, null); // the host
    g.setHard(x.id, true, x.id);
    makeFirst(g);
    g.setHint(x.id, 'colors', true);
    g.guess(x.id, picksFor(g, ['emblem'], x.id));
    const row = g.reveal!.rows.find((r) => r.id === x.id)!;
    // base right: 4 + 2 + 0.5; colours right with a hint: 1 less; emblem wrong: 0
    const XB = extraHardBonus(0); // the default level
    assert.equal(row.points, G + XB + LB + (G + XB + LB - HP));
  });

  it('counts a switch mid-flag from the next flag, and only for yourself', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    makeFirst(g);
    g.setLookAlike(x.id, true, x.id);
    assert.deepEqual(g.optionsFor(x.id), g.made!.options.easy, 'not for this flag');
    assert.throws(() => g.setLookAlike(players[0].id, true, players[1].id), GameError);
  });
});

describe('host: all hints on for a player', () => {
  it('switches every hint on or off at once (shown at once while guessing)', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    makeFirst(g);
    g.setAllHints(x.id, true);
    assert.deepEqual(g.viewFor(null).players.find((p) => p.id === x.id)!.hintsOn, { base: true, colors: true, emblem: true });
    const h = g.viewFor(x.id).hints!;
    assert.ok(h.base && h.colors && h.emblem);
    g.setAllHints(x.id, false);
    assert.deepEqual(x.hintsOn, { base: false, colors: false, emblem: false });
  });
});

describe('extra hard mode', () => {
  it('gives +1 per right part to a player who had it on when the flag went out', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id); // a player for themselves
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.hard, true);
    makeFirst(g);
    g.guess(x.id, picksFor(g)); // first in, all right
    clock.advance(10);
    g.guess(y.id, picksFor(g, ['base']));
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.equal(rows[x.id].points, 3 * (G + extraHardBonus(0)) + 3 * F, 'level 0 by default');
    assert.equal(rows[x.id].hard, true);
    assert.equal(rows[y.id].points, 2 * G);
    assert.equal(rows[y.id].hard, false);
    assert.equal(g.players.find((p) => p.id === g.makerId)!.score, 0, 'the maker scores nothing');
  });

  it('counts a switch made mid-flag from the next flag, with half points too', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    makeFirst(g);
    g.setHard(x.id, true, null); // the host, while the flag is being guessed
    assert.equal(g.viewFor(x.id).extraHard, undefined, 'not for this flag');
    g.setHalf(x.id, true);
    g.guess(x.id, picksFor(g));
    const row = g.reveal!.rows.find((r) => r.id === x.id)!;
    assert.equal(row.hard, false);
    assert.equal(row.points, (3 * G) / 2);
  });

  it('host sets the seconds for each level (decimals, slowest first); the bonus goes by level', () => {
    const { g } = setup(['Ana', 'Ben']);
    assert.deepEqual(g.settings.hardSeconds, [3, 1, 0.2], 'default');
    assert.deepEqual(DEFAULT_HARD_SECONDS, [3, 1, 0.2]);
    g.updateSettings({ hardSeconds: [0.25, 2.5, 1] });
    assert.deepEqual(g.settings.hardSeconds, [2.5, 1, 0.25], 'sorted, slowest first');
    g.updateSettings({ hardSeconds: [1, 2] as number[] });
    assert.deepEqual(g.settings.hardSeconds, [2.5, 1, 0.25], 'needs all three');
    g.updateSettings({ hardSeconds: [0, 50, 0.123] });
    assert.deepEqual(g.settings.hardSeconds, [10, 0.12, 0.05], 'kept between 0.05 and 10 s');
    g.updateSettings({ hardSeconds: [3, 1.5, 0.7] });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    g.setHard(x.id, true, x.id, 1);
    makeFirst(g);
    assert.equal(g.viewFor(x.id).extraHard, 1.5);
    g.guess(x.id, picksFor(g));
    assert.equal(g.reveal!.rows.find((r) => r.id === x.id)!.points, 3 * (G + EXTRA_HARD_BONUS[1]));
  });

  it('lets each player pick their level: 3 s +2, 1 s +3, 0.2 s +4', () => {
    assert.deepEqual([0, 1, 2].map(extraHardBonus), [2, 3, 4]);
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    assert.equal(x.hardLevel, 0, 'default');
    g.setHard(x.id, true, null, 1); // the host can pick a level for them
    assert.equal(x.hardLevel, 1);
    g.setHard(x.id, true, null); // or just switch it on, keeping their level
    assert.equal(x.hardLevel, 1);
    g.setHard(x.id, true, x.id, 2);
    g.setHard(x.id, true, x.id, 3); // not a level: unchanged
    g.setHard(x.id, true, x.id, 0.5);
    assert.equal(x.hardLevel, 2);
    makeFirst(g);
    assert.equal(g.viewFor(x.id).extraHard, 0.2, 'its seconds');
    assert.equal(g.viewFor(x.id).extraHardLevel, 2);
    g.guess(x.id, picksFor(g, ['emblem']));
    const row = g.reveal!.rows.find((r) => r.id === x.id)!;
    assert.equal(row.hardSeconds, 0.2);
    assert.equal(row.points, 2 * (G + 4));
  });

  it('shows the flag again on request: no extra hard bonus, right parts worth PEEK_POINT', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    assert.throws(() => g.peek(x.id), GameError, 'not guessing');
    g.setHard(x.id, true, x.id, 1);
    makeFirst(g);
    g.peek(x.id);
    assert.equal(g.viewFor(x.id).peeked, true);
    g.guess(x.id, picksFor(g));
    const row = g.reveal!.rows.find((r) => r.id === x.id)!;
    assert.equal(row.peeked, true);
    assert.equal(row.points, 3 * PK);
  });

  it('keeps first points in full after showing the flag again', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id, 2);
    makeFirst(g);
    g.peek(x.id);
    g.guess(x.id, picksFor(g)); // first in, all right
    clock.advance(10);
    g.guess(y.id, picksFor(g));
    const row = g.reveal!.rows.find((r) => r.id === x.id)!;
    assert.equal(row.points, 3 * PK + 3 * F);
  });

  it('only lets players switch it for themselves', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    assert.throws(() => g.setHard(players[0].id, true, players[1].id), GameError);
    assert.throws(() => g.setHard('nobody', true, null), GameError);
    g.setHard(players[0].id, true, null);
    g.setHard(players[0].id, false, players[0].id);
    assert.equal(players[0].hard, false);
  });

  it('stops sending the flag to that player once its few seconds are long past, until they lock in', async () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id, 1);
    makeFirst(g);
    assert.equal(g.viewFor(x.id).extraHard, 1, 'their level, in seconds');
    assert.equal(g.viewFor(x.id).svg, undefined, 'not until they tap Show the flag');
    assert.ok(!g.viewFor(x.id).flagShown);
    clock.advance(20_000);
    g.showFlag(x.id);
    assert.ok(g.viewFor(x.id).flagShown);
    assert.ok(g.viewFor(x.id).svg, 'sent once they tap');
    clock.advance(3000 + 1000 + 1000);
    assert.ok(g.viewFor(x.id).svg, 'a slow phone can still load it');
    g.showFlag(x.id); // tapping again doesn't restart it
    clock.advance(60_000);
    assert.equal(g.viewFor(x.id).svg, undefined);
    assert.ok(g.viewFor(y.id).svg, 'others keep it');
    assert.ok(g.viewFor(null).svg, 'and the host');
    g.peek(x.id);
    assert.ok(g.viewFor(x.id).svg, 'shown again on request');
    g.guess(x.id, picksFor(g));
    assert.ok(g.viewFor(x.id).svg, 'back once locked in');
  });

  it('the emblem hint after the flash does not show the flag again', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    const [x] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id, 0);
    makeFirst(g);
    g.showFlag(x.id);
    clock.advance(60_000);
    assert.equal(g.viewFor(x.id).svg, undefined, 'flash long over');
    g.setHint(x.id, 'emblem', true);
    const v = g.viewFor(x.id);
    assert.ok(v.hints?.emblem);
    assert.equal(v.svg, undefined);
  });

  it('the emblem hint during the countdown does not cut it short', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    const [x] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id, 0);
    makeFirst(g);
    g.showFlag(x.id);
    clock.advance(1000);
    g.setHint(x.id, 'emblem', true);
    // sent until 3 + 3 + 7 s grace = 13 s after the tap (a reset at 1 s would keep it until 14 s)
    clock.advance(11000);
    assert.ok(g.viewFor(x.id).svg, 'still the first flash');
    clock.advance(1500);
    assert.equal(g.viewFor(x.id).svg, undefined);
  });
});

describe('Next on the reveal', () => {
  /** Plays one flag up to its reveal. */
  const toReveal = (g: PartyGame) => {
    makeFirst(g);
    for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g));
    assert.equal(g.stage, 'reveal');
  };

  it('takes more than 20% of the players here', () => {
    assert.deepEqual([1, 2, 4, 5, 9, 10, 12].map(nextNeeded), [1, 1, 1, 2, 2, 3, 3]);
  });

  it('waits for 2 taps with 5 players, and says who makes next', () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy', 'Dee', 'Eve']);
    g.updateSettings({ rounds: 1, guessSeconds: 0 });
    g.start();
    toReveal(g);
    const maker = g.makerId;
    const v = g.viewFor(players[1].id).next!;
    assert.equal(v.needed, 2);
    assert.equal(v.pressed, 0);
    assert.equal(v.then, 'make');
    const upNext = v.makerId;
    assert.ok(upNext && upNext !== maker);
    g.next(players[1].id);
    g.next(players[1].id); // the same player twice still counts once
    assert.equal(g.stage, 'reveal');
    assert.equal(g.viewFor(players[1].id).next!.youPressed, true);
    assert.equal(g.viewFor(players[2].id).next!.youPressed, false);
    assert.equal(g.viewFor(null).next!.pressed, 1);
    g.next(players[2].id);
    assert.equal(g.stage, 'making');
    assert.equal(g.makerId, upNext);
  });

  it('moves on when someone leaves and fewer taps are needed', () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy', 'Dee', 'Eve']);
    g.updateSettings({ rounds: 1, guessSeconds: 0 });
    g.start();
    toReveal(g);
    g.next(players[0].id);
    assert.equal(g.stage, 'reveal');
    g.setConnected(players[4].id, false); // 4 here: 1 tap is enough
    assert.equal(g.stage, 'making');
  });

  it('lets the host move on at once', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy', 'Dee', 'Eve']);
    g.updateSettings({ rounds: 1, guessSeconds: 0 });
    g.start();
    toReveal(g);
    g.next(null);
    assert.equal(g.stage, 'making');
  });

  it('says when Next leads to a new round, the vote or the end', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0, bestFlagVote: true });
    g.start();
    const seen: string[] = [];
    while (g.stage !== 'vote') {
      toReveal(g);
      const n = g.viewFor(players[0].id).next!;
      seen.push(n.then === 'make' ? `${n.newRound ? 'new ' : ''}${n.makerId === players[0].id ? 'Ana' : 'Ben'}` : n.then);
      g.next(players[0].id);
    }
    assert.deepEqual(seen, ['Ben', 'new Ana', 'Ben', 'vote']);
  });
});

describe('play again after the final scores', () => {
  it("doesn't work for the first 2 seconds", () => {
    let t = 1000;
    const g = new PartyGame('ABCD', { index, loadFlag, rand: seeded(7), now: () => t, revealHoldMs: 0 });
    g.join('Ana');
    g.join('Ben');
    g.start();
    g.finish();
    assert.equal(g.stage, 'end');
    assert.equal(g.viewFor(null).millisUntilAgain, 2000);
    g.playAgain();
    assert.equal(g.stage, 'end');
    t += 2000;
    g.playAgain();
    assert.equal(g.stage, 'lobby');
  });
});

describe('chat', () => {
  it('keeps messages from players and the host, tidied up', () => {
    const { g, players, clock } = setup(['Ana', 'Ben']);
    const m = g.say(players[0].id, '  hello \n  there  ');
    assert.deepEqual(m, { id: 1, from: players[0].id, name: 'Ana', host: false, text: 'hello there', at: clock.now() });
    const h = g.say(null, 'hi all');
    assert.equal(h.host, true);
    assert.equal(h.name, 'Host');
    assert.equal(g.chat.length, 2);
    assert.equal(g.say(players[1].id, 'x'.repeat(500)).text.length, 200);
  });

  it('refuses empty messages, strangers and messages too close together', () => {
    const { g, players, clock } = setup(['Ana', 'Ben']);
    assert.throws(() => g.say(players[0].id, '   '), GameError);
    assert.throws(() => g.say('nobody', 'hi'), GameError);
    g.say(players[0].id, 'one');
    assert.throws(() => g.say(players[0].id, 'two'), GameError);
    clock.advance(CHAT_GAP_MS);
    g.say(players[0].id, 'two');
  });

  it(`keeps the last ${CHAT_KEEP} messages`, () => {
    const { g, players, clock } = setup(['Ana']);
    for (let i = 0; i < CHAT_KEEP + 5; i++) {
      g.say(players[0].id, `m${i}`);
      clock.advance(CHAT_GAP_MS);
    }
    assert.equal(g.chat.length, CHAT_KEEP);
    assert.equal(g.chat[0].text, 'm5');
  });
});

describe('flags made so far (while waiting)', () => {
  it("shows the others every flag made, with maker and parts, but not the maker's screen", () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 1, guessSeconds: 0 });
    g.start();
    assert.deepEqual(g.viewFor(players.find((p) => p.id !== g.makerId)!.id).gallery, []);
    const choice = makeFirst(g);
    const first = g.makerId!;
    for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g));
    g.next(null);
    const waiting = g.players.find((p) => p.id !== g.makerId)!.id;
    const list = g.viewFor(waiting).gallery!;
    assert.equal(list.length, 1);
    assert.equal(list[0].maker, players.find((p) => p.id === first)!.name);
    assert.equal(list[0].parts!.base.code, choice.base);
    assert.equal(g.viewFor(g.makerId).gallery, undefined);
  });
});

describe('make timer', () => {
  const ready = (makeSeconds: number) => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0, makeSeconds });
    g.start();
    return { g, clock };
  };
  const fits = (g: PartyGame) => colorCount(g.made!.answer.colors) === meta(g.made!.answer.base).fieldColors;

  it('shows the time left while making, and sends a flag from the hand when it runs out', () => {
    const { g, clock } = ready(60);
    const hand = structuredClone(g.hand!);
    assert.equal(g.viewFor(null).millisLeft, 60_000);
    clock.advance(59_000);
    g.tick();
    assert.equal(g.stage, 'making');
    clock.advance(1_000);
    g.tick();
    assert.equal(g.stage, 'guessing');
    for (const r of ROLES) assert.ok(hand[r].includes(g.made!.answer[r]));
    assert.ok(fits(g), 'colours match the base');
  });

  it("uses the maker's picks, emblem spots and name so far", () => {
    const { g, clock } = ready(30);
    const base = g.hand!.base[1];
    const colors = g.hand!.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
    const emblem = g.hand!.emblem[2];
    const places = defaultPlacements(loadFlag(base), loadFlag(emblem)).map((p) => ({ ...p, y: p.y - 300 }));
    g.setMakeDraft(g.makerId!, { base, colors, emblem, places, title: 'Up There' });
    clock.advance(30_000);
    g.tick();
    assert.deepEqual(g.made!.answer, { base, colors, emblem });
    assert.equal(g.made!.title, 'Up There');
    assert.ok(g.made!.svg.includes(`translate(${Math.round(places[0].x * 100) / 100} `), 'their emblem spot is used');
  });

  it('fills in what is missing or unusable', () => {
    const { g, clock } = ready(30);
    const base = g.hand!.base[0], emblem = g.hand!.emblem[1];
    // a colours flag that isn't in the hand, and broken emblem spots (so the usual spots are used)
    g.setMakeDraft(g.makerId!, { base, emblem, colors: 'zz', places: [{ x: NaN, y: 0, s: 1 }] });
    clock.advance(30_000);
    g.tick();
    assert.equal(g.stage, 'guessing');
    assert.equal(g.made!.answer.base, base);
    assert.equal(g.made!.answer.emblem, emblem);
    assert.ok(fits(g));
    const spot = defaultPlacements(loadFlag(base), loadFlag(emblem))[0];
    assert.ok(g.made!.svg.includes(`translate(${Math.round(spot.x * 100) / 100} `), 'the usual emblem spot');
  });

  it('only the maker can send a draft', () => {
    const { g, clock } = ready(30);
    const other = g.players.find((p) => p.id !== g.makerId)!;
    g.setMakeDraft(other.id, { title: 'Not mine' });
    clock.advance(30_000);
    g.tick();
    assert.equal(g.stage, 'guessing');
    assert.notEqual(g.made!.title, 'Not mine');
  });

  it('there is no timer when it is off', () => {
    const { g, clock } = ready(0);
    assert.equal(g.viewFor(null).millisLeft, null);
    clock.advance(3_600_000);
    g.tick();
    assert.equal(g.stage, 'making');
    assert.equal(g.deadline, null);
  });
});

describe('flags that are not rectangles (Nepal)', () => {
  it('a Nepal base is drawn centred, cut to its outline, with no box behind it', async () => {
    const { flagArea, flagShape, keepOnFlag, onFlag, emblemGroups, placedBounds } = await import('../src/fusion');
    const np = loadFlag('np'), em = loadFlag('ca');
    const shape = flagShape(np)!;
    assert.ok(shape && shape[2] < 640, 'Nepal is narrower than the flag area');
    assert.equal(flagShape(loadFlag('fr')), null, 'a rectangle has no shape');
    const svg = composeParty(np, loadFlag('jp'), em, defaultPlacements(np, em));
    assert.match(svg, / data-shaped="1"/);
    assert.match(svg, /<mask id="flag-shape"/);
    assert.match(svg, new RegExp(`viewBox="0 0 ${np.w} 480"`), 'its own frame, centred by the page');
    assert.doesNotMatch(composeParty(loadFlag('fr'), loadFlag('jp'), em, defaultPlacements(loadFlag('fr'), em)), /data-shaped/);
    // "Keep emblems on the flag" keeps it on the pennant
    const area = flagArea(np)!;
    const gi = emblemGroups(em)[0];
    const start = defaultPlacements(np, em)[0];
    assert.ok(onFlag(em, gi, start, area), 'the usual spot is on the pennant');
    const far = { ...start, x: 500 };
    assert.ok(!onFlag(em, gi, far, area));
    assert.ok(onFlag(em, gi, keepOnFlag(em, gi, far, area), area));
    // a small emblem in the notch right of the upper triangle: inside the box, off the pennant
    const [, , bw] = placedBounds(em, gi, start);
    const small = { ...start, s: (start.s * 40) / bw };
    const [, , sw, sh] = placedBounds(em, gi, small);
    const notch = { ...small, x: 300 - sw / 2, y: 90 - sh / 2 };
    assert.ok(onFlag(em, gi, notch, { box: area.box }), 'the box alone would allow it');
    assert.ok(!onFlag(em, gi, notch, area), 'the outline does not');
    const fixed = keepOnFlag(em, gi, notch, area);
    assert.ok(onFlag(em, gi, fixed, area), 'slid back onto the pennant');
    // and in the cut between the two triangles
    const cut = { ...small, x: 250 - sw / 2, y: 300 - sh / 2 };
    assert.ok(onFlag(em, gi, cut, { box: area.box }) && !onFlag(em, gi, cut, area));
    assert.ok(onFlag(em, gi, keepOnFlag(em, gi, cut, area), area));
  });
});

describe('flags at their real shape', () => {
  it('every flag knows its width, 480 high, from square to very wide', () => {
    const all = index;
    for (const m of all) {
      const d = loadFlag(m.code);
      assert.equal(d.w, m.w, m.code);
      assert.ok(Number.isInteger(m.w) && m.w % 2 === 0 && m.w >= 300 && m.w <= 1300, `${m.code}: ${m.w}`);
      for (const l of d.leaves) assert.ok(l.b[0] + l.b[2] <= m.w + 8, `${m.code}: a piece past the right edge`);
    }
    assert.equal(meta('ch').w, 480, 'Switzerland is square');
    assert.equal(meta('gb').w, 960, 'the UK is 1:2');
    assert.equal(meta('fr').w, 720, 'France is 2:3');
    assert.ok(meta('np').w < 480, 'Nepal is taller than wide');
  });

  it('a built flag takes its base flag shape, and nothing spills past its edges', () => {
    for (const [code, w] of [['ch', 480], ['gb', 960], ['fr', 720]] as const) {
      const base = loadFlag(code), em = loadFlag('ca');
      const svg = composeParty(base, loadFlag('jp'), em, defaultPlacements(base, em));
      assert.match(svg, new RegExp(`viewBox="0 0 ${w} 480"`), code);
      assert.match(svg, new RegExp(`<svg width="${w}" height="480" overflow="hidden">`), `${code}: clipped to the flag`);
      assert.match(svg, /preserveAspectRatio="xMidYMid meet"/, `${code}: centred, never stretched`);
    }
  });

  it("an emblem from a flag without one in the middle keeps its spot, scaled to the base's width", async () => {
    const { ownSpot, placedBounds, emblemGroups } = await import('../src/fusion');
    // an emblem in the right half of a 1:2 flag lands in the right half of a square one
    const spot = ownSpot([600, 100, 200, 200], 960, 480);
    assert.deepEqual(spot, [250, 100, 200, 200]);
    // too wide for the base: shrunk to fit, centred where it was
    const wide = ownSpot([0, 200, 900, 60], 960, 480);
    assert.ok(wide[2] <= 480 && wide[0] >= 0 && wide[0] + wide[2] <= 480);
    // every base: the usual spot of a big emblem is on the flag
    const em = loadFlag('ca');
    for (const code of ['ch', 'gb', 'np', 'qa', 'fr']) {
      const base = loadFlag(code);
      for (const [n, p] of defaultPlacements(base, em).entries()) {
        const [x, , w] = placedBounds(em, emblemGroups(em)[n], p);
        assert.ok(x >= -1 && x + w <= base.w + 1, `${code}: emblem at ${x}..${x + w} on a ${base.w} wide flag`);
      }
    }
  });

  it('corners keep to their own box, even where the drawing runs on under the next piece', () => {
    for (const code of ['ky', 'fj', 'nz', 'au', 'us', 'cl', 'gr', 'lr', 'my']) {
      const c = loadFlag(code).canton;
      assert.ok(c, `${code} has a corner`);
      const m = meta(code);
      assert.ok(c.b[2] <= m.w / 2 + 2 && c.b[3] <= 300, `${code}: corner ${c.b}`);
      assert.ok(c.leaves.length >= 2, `${code}: corner pieces`);
    }
    assert.deepEqual(loadFlag('ky').canton!.b, [0, 0, 480, 240], 'Union Jack: half the width, half the height');
  });

  it('crescents drawn with a cover disc lose the disc, so it never lands on another flag', () => {
    for (const code of ['pk', 'sg', 'az', 'ly', 'mv', 'uz', 'eh', 'in', 'mo', 'mw']) {
      const d = loadFlag(code);
      const masked = d.leaves.filter((l) => l.m.includes(`mask="url(#${code}-hole`));
      assert.ok(masked.length > 0, `${code}: the emblem is cut, not painted over`);
    }
    // Pakistan's star (drawn huge and scaled down tiny) survives
    assert.ok(loadFlag('pk').leaves.filter((l) => l.k === 'e').length >= 2, 'crescent and star');
  });
});

describe('Flag art mode', () => {
  /** A player's flag from their own hand: the first base, matching colours, these emblems (default spots). */
  function artMake(g: PartyGame, id: string, emblemCount = 1) {
    const hand = g.hands.get(id)!;
    const base = hand.base.find((b) => hand.colors.some((c) => colorCount(c) === meta(b).fieldColors))!;
    const colors = hand.colors.find((c) => colorCount(c) === meta(base).fieldColors)!;
    const emblem = hand.emblem.slice(0, emblemCount);
    g.make(id, { base, colors, emblem }, defaultPlacements(loadFlag(base), mergeEmblems(emblem.map(loadFlag))));
  }

  function artGame(names = ['Ana', 'Ben', 'Cy'], settings: Partial<import('../src/party/protocol').Settings> = {}) {
    const s = setup(names);
    s.g.updateSettings({ mode: 'art', ...settings });
    s.g.start();
    return s;
  }

  it('deals everyone their own hand of 3 per part, all at once', () => {
    const { g, players } = artGame(['Ana', 'Ben', 'Cy']);
    assert.equal(g.stage, 'making');
    assert.equal(g.round, 1);
    assert.equal(g.makerId, null);
    for (const p of players) {
      for (const r of ROLES) assert.equal(g.hands.get(p.id)![r].length, 3);
      assert.ok(g.viewFor(p.id).hand, 'each phone gets its hand');
    }
    assert.equal(g.viewFor(null).hand, undefined);
  });

  it('takes any number of emblems, from the hand, each once', () => {
    const { g, players } = artGame(['Ana', 'Ben', 'Cy', 'Dee']);
    const [a, b, c, d] = players;
    artMake(g, a.id, 0);
    artMake(g, b.id, 2);
    const hand = g.hands.get(c.id)!;
    const base = hand.base.find((x) => hand.colors.some((y) => colorCount(y) === meta(x).fieldColors))!;
    const colors = hand.colors.find((y) => colorCount(y) === meta(base).fieldColors)!;
    const notMine = index.find((m) => m.emblem && !hand.emblem.includes(m.code))!.code;
    assert.throws(() => g.make(c.id, { base, colors, emblem: [notMine] }, []), GameError);
    assert.throws(() => g.make(c.id, { base, colors, emblem: [hand.emblem[0], hand.emblem[0]] }, []), GameError);
    artMake(g, c.id, hand.emblem.length);
    assert.throws(() => artMake(g, a.id), /already sent/);
    assert.deepEqual(g.viewFor(a.id).artDone!.sort(), [a.id, b.id, c.id].sort());
    assert.equal(g.viewFor(a.id).hand, undefined, 'no hand once sent');
    assert.equal(g.gallery.length, 3);
    assert.deepEqual(g.gallery[0].emblems, []);
    assert.equal(g.gallery[1].emblems!.length, 2);
    assert.equal(g.round, 1, 'still waiting for Dee');
    artMake(g, d.id);
    assert.equal(g.round, 2, 'everyone done: next round');
  });

  it('the make timer sends what each phone had, then the next round', () => {
    const { g, players, clock } = artGame(['Ana', 'Ben'], { makeSeconds: 30 });
    const [a, b] = players;
    artMake(g, a.id);
    const hand = g.hands.get(b.id)!;
    g.setMakeDraft(b.id, { emblem: hand.emblem.slice(0, 3) });
    clock.advance(31_000);
    g.tick();
    assert.equal(g.round, 2);
    const bs = g.gallery.find((s) => s.makerId === b.id)!;
    assert.deepEqual(bs.emblems, hand.emblem.slice(0, 3));
  });

  it('after the last round everyone votes on every flag (even with the vote setting off)', () => {
    const { g, players } = artGame(['Ana', 'Ben', 'Cy'], { rounds: 2, bestFlagVote: false });
    for (let round = 0; round < 2; round++) for (const p of players) artMake(g, p.id);
    assert.equal(g.stage, 'vote');
    assert.equal(g.gallery.length, 6);
    const theirs = g.gallery.find((s) => s.makerId === players[1].id)!;
    g.vote(players[0].id, [theirs.id]);
    for (const p of players) g.doneVoting(p.id);
    assert.equal(g.stage, 'end');
    assert.ok(players[1].score > 0);
    const item = g.viewFor(players[0].id).gallery!.find((x) => x.id === theirs.id)!;
    assert.equal(item.emblems!.length, 1);
  });

  it('someone who joins mid-round gets a hand straight away', () => {
    const { g } = artGame(['Ana', 'Ben']);
    const late = g.join('Late');
    assert.equal(g.hands.get(late.id)!.base.length, 3);
  });

  it('guess mode still has one maker with a hand of 3', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.start();
    assert.equal(g.hands.size, 1);
    assert.equal(g.hand!.base.length, 3);
  });
});

describe('solo practice', () => {
  const sets = [
    { countries: true, territories: false, regions: false, orgs: false },
    { countries: true, territories: true, regions: true, orgs: true },
    { countries: false, territories: false, regions: true, orgs: false },
  ];
  const fine = (answer: FlagMeta, options: FlagMeta[]) => {
    assert.equal(options.length, 4);
    assert.equal(options.filter((o) => o.code === answer.code).length, 1, 'the answer is there once');
    assert.equal(new Set(options.map((o) => o.name)).size, 4, 'four different names');
    for (const o of options) if (o !== answer) assert.ok(!answer.twins.includes(o.code) && !o.twins.includes(answer.code), `${o.code} looks the same as ${answer.code}`);
  };

  it('normal flags: 4 choices, one right, no look-the-same flags', async () => {
    const { Deck } = await import('../src/solo');
    for (const s of sets) {
      const deck = new Deck(index, s);
      for (let i = 0; i < 200; i++) {
        const r = deck.plain();
        fine(r.answer, r.options);
      }
    }
  });

  it('fusion: 3 different flags that fit, 4 names per part, no wrong name that would also be right', async () => {
    const { Deck } = await import('../src/solo');
    for (const s of sets) {
      const deck = new Deck(index, s, async (c) => loadFlag(c));
      for (let i = 0; i < 40; i++) {
        const r = await deck.fusion();
        const { base, colors, emblem } = r.answer;
        assert.equal(new Set([base.code, colors.code, emblem.code]).size, 3);
        assert.equal(majorColors(colors.palette).length, base.fieldColors, 'colours fit the base');
        assert.ok(emblem.emblem, 'the emblem flag has an emblem');
        assert.ok(r.svg.startsWith('<svg'), 'a picture');
        const answers = new Set([base.code, colors.code, emblem.code]);
        for (const role of ['base', 'colors', 'emblem'] as const) {
          fine(r.answer[role], r.options[role]);
          for (const o of r.options[role]) if (o !== r.answer[role]) assert.ok(!answers.has(o.code), `${o.code} is another answer`);
        }
      }
    }
  });
});

describe('4 options (per player, easier)', () => {
  it('shows 4 names (all 3 answers) at once when switched on mid-flag, and takes 0.25 off each right part', () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    makeFirst(g);
    assert.equal(g.optionsFor(x.id).length, 8);
    g.draft(x.id, { base: 0 });
    g.setFewer(x.id, true, x.id);
    assert.equal(g.drafts.has(x.id), false, 'old picks dropped');
    const six = g.optionsFor(x.id);
    assert.equal(six.length, FO);
    for (const c of Object.values(g.made!.answer)) assert.ok(six.includes(c));
    assert.equal(g.viewFor(x.id).options!.length, FO);
    assert.equal(g.viewFor(y.id).options!.length, 8);
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.fewer, true);
    assert.throws(() => g.setFewer(x.id, false, players.find((p) => p.id !== x.id)!.id), GameError);
    g.guess(y.id, picksFor(g, [], y.id));
    g.guess(x.id, picksFor(g, [], x.id));
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.equal(rows[x.id].fewer, true);
    assert.deepEqual(rows[x.id].correct, { base: true, colors: true, emblem: true });
    assert.equal(rows[x.id].points, rows[y.id].points - 3 * FP - (rows[y.id].first.length - rows[x.id].first.length) * F);
  });

  it('switched off mid-flag, still 6 until the next flag', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ rounds: 2, guessSeconds: 0 });
    g.start();
    const x = g.players.find((p) => p.id !== g.makerId)!;
    g.setFewer(x.id, true, null); // the host
    makeFirst(g);
    assert.equal(g.optionsFor(x.id).length, FO);
    g.setFewer(x.id, false, x.id);
    assert.equal(g.optionsFor(x.id).length, FO);
  });
});


describe('scoring never needs rounding', () => {
  it('every combination: a right part is 0.5 to 11.5 in steps of 0.5, so half points is a step of 0.25', () => {
    const bools = [false, true];
    let least = Infinity;
    let most = -Infinity;
    for (const peeked of bools)
      for (const hardLevel of [null, 0, 1, 2])
        for (const lookAlike of bools)
          for (const fewer of bools)
            for (const hinted of bools)
              for (const first of bools)
                for (const streak of bools) {
                  if (peeked && hardLevel === null) continue; // only extra hard can show the flag again
                  const play = { peeked, hardLevel, lookAlike, fewer, hinted, first, streak };
                  assert.equal(partScore({ ...play, right: false }), 0, 'a wrong part is 0');
                  const n = partScore({ ...play, right: true });
                  assert.equal((n * 2) % 1, 0, `${JSON.stringify(play)}: ${n} is a whole or half number`);
                  assert.equal(((n / 2) * 4) % 1, 0, 'halved, a step of 0.25');
                  least = Math.min(least, n);
                  most = Math.max(most, n);
                }
    assert.equal(least, 0.5, 'shown again + hint + 4 options: 2 - 1 - 0.5');
    assert.equal(most, 11.5, '4 + 4 extra hard + 0.5 + 1 first + 2 streak');
  });

  it('vote points are whole or half numbers for any number of flags', () => {
    for (let flags = 2; flags <= 60; flags++)
      for (const n of [votePoint(flags), winnerPoints(flags), tiePoints(flags)]) assert.equal((n * 2) % 1, 0);
    assert.deepEqual([votePoint(8), winnerPoints(8), tiePoints(8)], [4, 12, 8]);
  });
});
