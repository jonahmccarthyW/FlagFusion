// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { composeParty, defaultPlacements, majorColors } from '../src/fusion';
import { NameMatcher } from '../src/party/names';
import { FIRST_PART_POINT as F, GUESS_POINT as G, HINT_FIRST_POINT as HF, ROLES, type Role, STREAK_POINTS as S, SWEET_SPOT_POINTS as SW, VOTE_POINT as V, WINNER_POINTS as W } from '../src/party/protocol';
import type { FlagData, FlagMeta } from '../src/types';
import { CHAT_GAP_MS, CHAT_KEEP, GameError, nextNeeded, PartyGame, scrubIds } from './game';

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
  it('near-identical shades are one colour (Ecuador has one yellow)', () => {
    const yellows = majorColors(meta('ec').palette).filter((p) => p.shades.includes('#ffe800') || p.shades.includes('#ffdd00'));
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

const picksFor = (g: PartyGame, wrong: Role[] = []) => {
  const v = g.viewFor(null);
  const ans = g.made!.answer;
  const idx = (code: string) => g.made!.options.indexOf(code);
  const picks = Object.fromEntries(ROLES.map((r) => [r, idx(ans[r])])) as Record<Role, number>;
  // swap wrong roles onto unused options
  const used = new Set(Object.values(picks));
  const spare = v.options!.map((_, i) => i).filter((i) => !used.has(i));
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
    g.updateSettings({ easyRounds: 0, hardRounds: 0 });
    assert.equal(g.totalRounds, 1);
  });
});

describe('turns and rounds', () => {
  it('gives everyone one turn per round, easy rounds first, then ends', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ easyRounds: 1, hardRounds: 1, guessSeconds: 0 });
    g.start();
    const makers: string[] = [];
    const diffs: string[] = [];
    while (g.stage !== 'vote') {
      assert.equal(g.stage, 'making');
      makers.push(g.makerId!);
      diffs.push(g.difficulty);
      makeFirst(g);
      for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g));
      assert.equal(g.stage, 'reveal');
      g.next(null);
    }
    assert.equal(makers.length, 6);
    assert.equal(g.gallery.length, 6);
    assert.deepEqual(new Set(makers.slice(0, 3)).size, 3);
    assert.deepEqual(diffs, ['easy', 'easy', 'easy', 'hard', 'hard', 'hard']);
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

  it('offers 8 different names including the 3 answers, easy and hard', () => {
    for (const hard of [false, true]) {
      const { g } = setup(['Ana', 'Ben'], { seed: hard ? 3 : 4 });
      g.updateSettings({ easyRounds: hard ? 0 : 1, hardRounds: hard ? 1 : 0 });
      g.start();
      const choice = makeFirst(g);
      const opts = g.made!.options;
      assert.equal(opts.length, 8);
      assert.equal(new Set(opts).size, 8);
      for (const c of Object.values(choice)) assert.ok(opts.includes(c));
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
    assert.equal(rows[d.id].pickCodes!.base, g.made!.options[dPicks.base!]);
    assert.notEqual(rows[d.id].pickCodes!.base, g.made!.answer.base);
    assert.equal(rows[d.id].pickCodes!.emblem, g.made!.answer.emblem);
  });

  it('maker scores 0 normally', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ guessSeconds: 0 });
    g.start();
    makeFirst(g);
    const [b, c] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, picksFor(g));
    g.guess(c.id, picksFor(g, ['colors']));
    assert.equal(g.reveal!.makerPoints, 0);
    assert.equal(g.players.find((p) => p.id === g.makerId)!.score, 0);
  });

  it('sweet-spot mode: points per part some but not all got; 0 with only one guesser', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy', 'Dee']);
    g.updateSettings({ guessSeconds: 0, sweetSpot: true });
    g.start();
    makeFirst(g);
    const [b, c, d] = g.players.filter((p) => p.id !== g.makerId);
    g.guess(b.id, picksFor(g));
    clock.advance(10);
    g.guess(c.id, picksFor(g));
    clock.advance(10);
    g.guess(d.id, picksFor(g, ['base', 'colors']));
    // base and colours: some but not all -> sweet spot each; emblem: everyone -> 0
    assert.equal(g.reveal!.makerPoints, 2 * SW);

    const two = setup(['Ana', 'Ben']).g;
    two.updateSettings({ guessSeconds: 0, sweetSpot: true });
    two.start();
    makeFirst(two);
    two.guess(two.players.find((p) => p.id !== two.makerId)!.id, picksFor(two, ['colors']));
    assert.equal(two.reveal!.makerPoints, 0);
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
    g.updateSettings({ easyRounds: 6, hardRounds: 0, guessSeconds: 0 });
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
    g.updateSettings({ easyRounds: 3, guessSeconds: 0 });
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
    assert.equal(row.points, 3 * G + 3 * F); // all right, and first on all three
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
    s.g.updateSettings({ easyRounds: rounds, hardRounds: 0, guessSeconds: 0, voteOwnFlag: false });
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
    s.g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0, bestFlagVote: false });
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

  it('splits the winner points when the tie-break ties too', () => {
    const { g, players } = game(['Ana', 'Ben', 'Cy']);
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
    assert.equal(g.voteResult!.winnerPoints, W / 3);
    assert.equal(g.voteResult!.tieBreak, true);
    for (const id of [ana, ben, cy]) assert.equal(g.players.find((p) => p.id === id)!.score - before[id], V + W / 3);
    assert.ok(Number.isInteger(W / 2) && Number.isInteger(W / 3), 'a 2- or 3-way tie splits into whole points');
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
    assert.equal(g.voteResult!.winnerPoints, W / 2);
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

describe('catch-up hints', () => {
  /** Ana and Ben take turns making; on Ben's turns Ana guesses, getting `wrong` parts wrong. */
  const twoPlayers = (typing = false) => {
    const s = setup(['Ana', 'Ben']);
    s.g.updateSettings({ easyRounds: 8, hardRounds: 0, guessSeconds: 0, typing });
    s.g.start();
    return s;
  };
  /** Plays turns until Ana is guessing again, with Ana missing `wrong` on the flags she guesses. */
  const anaGuesses = (g: PartyGame, ana: string, ben: string, wrong: Role[]) => {
    if (g.makerId === ana) {
      makeFirst(g);
      g.guess(ben, picksFor(g));
      g.next(null);
    }
    makeFirst(g);
    assert.equal(g.makerId, ben);
    g.guess(ana, picksFor(g, wrong));
    const row = g.reveal!.rows.find((r) => r.id === ana)!;
    g.next(null);
    return row;
  };
  /** Gets Ana to the point where she's about to guess a flag. */
  const toAnasGuess = (g: PartyGame, ana: string, ben: string) => {
    if (g.makerId === ana) {
      makeFirst(g);
      g.guess(ben, picksFor(g));
      g.next(null);
    }
    makeFirst(g);
  };

  it('gives a colours pie chart after 2 misses in a row, only to that player, until they get it right', () => {
    const { g, players } = twoPlayers();
    const [ana, ben] = players.map((p) => p.id);
    anaGuesses(g, ana, ben, ['colors']);
    assert.equal(g.viewFor(ana).hintsComing, undefined, 'one miss is not enough');
    anaGuesses(g, ana, ben, ['colors']);
    assert.deepEqual(g.viewFor(ana).hintsComing, [{ role: 'colors', fifty: false }]);
    toAnasGuess(g, ana, ben);
    const h = g.viewFor(ana).hints!;
    assert.ok(h.colors && h.colors.length >= 2);
    assert.ok(Math.abs(h.colors.reduce((s, c) => s + c.a, 0) - 1) < 0.01);
    assert.equal(h.base, undefined);
    assert.equal(h.emblem, undefined);
    assert.equal(g.viewFor(ben).hints, undefined);
    assert.equal(g.viewFor(null).hints, undefined);
    g.guess(ana, picksFor(g)); // right this time
    const row = g.reveal!.rows.find((r) => r.id === ana)!;
    assert.deepEqual(row.hinted, ['colors']);
    assert.deepEqual(row.first, [], 'no "first" with a single guesser');
    assert.equal(row.points, 3 * G + row.streakBonus.length * S);
    g.next(null);
    assert.equal(g.viewFor(ana).hintsComing, undefined, 'got it right: hint gone');
  });

  it('first on a hinted part is worth half', () => {
    const { g, players, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ easyRounds: 8, hardRounds: 0, guessSeconds: 0 });
    g.start();
    const ana = players[0].id;
    let anaTurns = 0;
    for (;;) {
      makeFirst(g);
      const anaGuesses = g.makerId !== ana;
      // Ana locks in first: colours wrong on her first 2 flags, all right on the 3rd
      if (anaGuesses) g.guess(ana, picksFor(g, anaTurns < 2 ? ['colors'] : []));
      for (const p of g.players)
        if (p.id !== ana && p.id !== g.makerId) {
          clock.advance(10);
          g.guess(p.id, picksFor(g));
        }
      const row = g.reveal!.rows.find((r) => r.id === ana);
      g.next(null);
      if (!anaGuesses) continue;
      if (++anaTurns < 3) continue;
      assert.deepEqual(row!.hinted, ['colors']);
      assert.deepEqual([...row!.first].sort(), ['base', 'colors', 'emblem']);
      // 3 right, first on base and emblem, first on the hinted colours (worth less)
      assert.equal(row!.points, 3 * G + 2 * F + HF + row!.streakBonus.length * S);
      assert.ok(HF < F && Number.isInteger(HF));
      break;
    }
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

  it('gives the base and emblem hints too', () => {
    const { g, players } = twoPlayers();
    const [ana, ben] = players.map((p) => p.id);
    anaGuesses(g, ana, ben, ['base', 'emblem']);
    anaGuesses(g, ana, ben, ['base', 'emblem']);
    toAnasGuess(g, ana, ben);
    const h = g.viewFor(ana).hints!;
    assert.equal(Buffer.from(h.base!, 'base64').length, 16 * 12 * 3);
    assert.equal(h.base, meta(g.made!.answer.base).thumb);
    assert.deepEqual(h.emblem, meta(g.made!.answer.emblem).emblem);
    assert.equal(h.colors, undefined);
  });

  it('adds a 50/50 after 4 misses: wrong names crossed out, the same every time', () => {
    const { g, players } = twoPlayers();
    const [ana, ben] = players.map((p) => p.id);
    for (let i = 0; i < 4; i++) anaGuesses(g, ana, ben, ['colors']);
    assert.deepEqual(g.viewFor(ana).hintsComing, [{ role: 'colors', fifty: true }]);
    toAnasGuess(g, ana, ben);
    const crossed = g.viewFor(ana).hints!.crossed!.colors!;
    assert.deepEqual(g.viewFor(ana).hints!.crossed!.colors, crossed);
    const answers = ROLES.map((r) => g.made!.answer[r]);
    assert.ok(crossed.length >= 2);
    assert.ok(crossed.every((i) => !answers.includes(g.made!.options[i])));
  });

  it('typing mode: the 50/50 shows the first letter and the length', async () => {
    const { letterPattern } = await import('./game');
    assert.equal(letterPattern('France'), 'F _ _ _ _ _');
    assert.equal(letterPattern('Sri Lanka'), 'S _ _   _ _ _ _ _');
  });
});

describe('voting for your own flag', () => {
  it('is allowed when the host switches it on, and counts', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0, voteOwnFlag: true });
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
    const { onFlag, keepOnFlag, W: FW, H: FH } = await import('../src/fusion');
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
    off.places[0].x = FW - 10; // hanging off the right edge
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
    on.places[0].x = FW - 10;
    assert.throws(() => on.g.make(on.g.makerId!, on.choice, on.places), GameError);
    // the phone's clamp always gives a position the server accepts
    const em = loadFlag(on.choice.emblem);
    const gis = (await import('../src/fusion')).emblemGroups(em);
    const fixed = on.places.map((p, k) => keepOnFlag(em, gis[k], { ...p, s: p.s * 50 }));
    assert.ok(fixed.every((p, k) => onFlag(em, gis[k], p)));
    assert.ok(fixed.every((p) => p.x >= 0 && p.y >= 0 && p.x <= FW && p.y <= FH));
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
    // Mayotte's MAYOTTE letters were parts of their own: they're gone, the coat of arms stays the main emblem
    const yt = loadFlag('yt');
    const ytBare = withoutWriting(yt);
    assert.ok(emblemGroups(ytBare).length < emblemGroups(yt).length);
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
    const { keepOnFlag, onFlag, emblemGroups, placedBounds, emblemTransform } = await import('../src/fusion');
    const { places, choice } = play(true, true);
    const em = loadFlag(choice.emblem);
    const gi = emblemGroups(em)[0];
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 200; i++) {
      const p = { x: rnd() * 900 - 200, y: rnd() * 700 - 150, s: places[0].s * (0.3 + rnd() * 6), r: rnd() * 360, f: rnd() < 0.5, a: 0.3 + rnd() * 3 };
      const q = keepOnFlag(em, gi, p);
      assert.ok(onFlag(em, gi, q), `inside after keepOnFlag: ${JSON.stringify(placedBounds(em, gi, q))}`);
    }
    // A plain placement draws exactly as before (no rotate/mirror in the transform).
    assert.doesNotMatch(emblemTransform(em, gi, places[0]), /rotate|-1 1/);
  });
});

describe('half points handicap (host)', () => {
  it('halves every point a marked player earns, and only theirs', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0, sweetSpot: true, bestFlagVote: true });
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
    // the maker isn't halved: sweet spot on the base only
    assert.equal(g.reveal!.makerPoints, SW);
    g.setHalf(x.id, false);
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.half, false);
    assert.throws(() => g.setHalf('nobody', true), GameError);
  });

  it('halves a marked maker and their vote points', () => {
    const { g, players } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0 });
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
    assert.equal(g.players.find((p) => p.id === ana)!.score - before, (2 * V + W) / 2);
  });
});

describe('extra hard mode', () => {
  it('doubles the guessing points of a player who had it on when the flag went out', () => {
    const { g, clock } = setup(['Ana', 'Ben', 'Cy']);
    g.updateSettings({ easyRounds: 2, hardRounds: 0, guessSeconds: 0, sweetSpot: true });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id); // a player for themselves
    assert.equal(g.viewFor(null).players.find((p) => p.id === x.id)!.hard, true);
    makeFirst(g);
    g.guess(x.id, picksFor(g)); // first in, all right
    clock.advance(10);
    g.guess(y.id, picksFor(g, ['base']));
    const rows = Object.fromEntries(g.reveal!.rows.map((r) => [r.id, r]));
    assert.equal(rows[x.id].points, (3 * G + 3 * F) * 2);
    assert.equal(rows[x.id].hard, true);
    assert.equal(rows[y.id].points, 2 * G);
    assert.equal(rows[y.id].hard, false);
    assert.equal(g.reveal!.makerPoints, SW, 'the maker is not doubled');
  });

  it('counts a switch made mid-flag from the next flag, with half points too', () => {
    const { g } = setup(['Ana', 'Ben']);
    g.updateSettings({ easyRounds: 2, hardRounds: 0, guessSeconds: 0 });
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
    g.updateSettings({ guessSeconds: 0, extraHardSeconds: 5 });
    g.start();
    const [x, y] = g.players.filter((p) => p.id !== g.makerId);
    g.setHard(x.id, true, x.id);
    makeFirst(g);
    assert.equal(g.viewFor(x.id).extraHard, 5, 'the host setting, in seconds');
    assert.ok(g.viewFor(x.id).svg, 'shown at first');
    clock.advance(5 * 1000 + 1000);
    assert.ok(g.viewFor(x.id).svg, 'a slow phone can still load it');
    clock.advance(60_000);
    assert.equal(g.viewFor(x.id).svg, undefined);
    assert.ok(g.viewFor(y.id).svg, 'others keep it');
    assert.ok(g.viewFor(null).svg, 'and the host');
    g.guess(x.id, picksFor(g));
    assert.ok(g.viewFor(x.id).svg, 'back once locked in');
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
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0 });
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
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0 });
    g.start();
    toReveal(g);
    g.next(players[0].id);
    assert.equal(g.stage, 'reveal');
    g.setConnected(players[4].id, false); // 4 here: 1 tap is enough
    assert.equal(g.stage, 'making');
  });

  it('lets the host move on at once', () => {
    const { g } = setup(['Ana', 'Ben', 'Cy', 'Dee', 'Eve']);
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0 });
    g.start();
    toReveal(g);
    g.next(null);
    assert.equal(g.stage, 'making');
  });

  it('says when Next leads to a new round, the vote or the end', () => {
    const { g, players } = setup(['Ana', 'Ben']);
    g.updateSettings({ easyRounds: 2, hardRounds: 0, guessSeconds: 0, bestFlagVote: true });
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
    g.updateSettings({ easyRounds: 1, hardRounds: 0, guessSeconds: 0 });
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
    assert.match(svg, /viewBox="-\d+(\.\d+)? 0 640 480"/, 'moved to the middle');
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
