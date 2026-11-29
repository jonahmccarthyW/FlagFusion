// Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { composeParty, defaultPlacements, majorColors } from '../src/fusion';
import { NameMatcher } from '../src/party/names';
import { ROLES, type Role } from '../src/party/protocol';
import type { FlagData, FlagMeta } from '../src/types';
import { GameError, PartyGame, scrubIds } from './game';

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
  const g = new PartyGame('ABCD', { index, loadFlag, rand: seeded(opts.seed ?? 7), now: clock.now, revealHoldMs: 0, makeId: () => `id${n++}` });
  const players = names.map((nm) => g.join(nm));
  return { g, players, clock };
}

const meta = (c: string) => index.find((m) => m.code === c)!;
const colorCount = (c: string) => majorColors(meta(c).palette).length;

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
    while (g.stage !== 'end') {
      assert.equal(g.stage, 'making');
      makers.push(g.makerId!);
      diffs.push(g.difficulty);
      makeFirst(g);
      for (const p of g.players) if (p.id !== g.makerId) g.guess(p.id, picksFor(g));
      assert.equal(g.stage, 'reveal');
      g.next(null);
    }
    assert.equal(makers.length, 6);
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
  it('guessers: 1 per part, +1 for the first right on each part, nothing extra for all three', () => {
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
    assert.equal(rows[d.id].points, 1 + 1);
    assert.equal(rows[b.id].points, 2 + 1);
    assert.equal(rows[c.id].points, 3 + 1); // no bonus for getting all three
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

  it('sweet-spot mode: 2 per part some but not all got; 0 with only one guesser', () => {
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
    // base and colours: some but not all -> 2 each; emblem: everyone -> 0
    assert.equal(g.reveal!.makerPoints, 4);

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
    // 3rd turn: only the emblem right (1) + first on it, as the only guesser (1) + emblem streak (1)
    assert.equal(rows[2].points, 1 + 1 + 1);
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
    assert.equal(row!.points, 3 + 3 + row!.first.length);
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
    assert.equal(rows[b.id].points, 2);
    assert.ok(rows[b.id].auto);
    assert.equal(rows[b.id].picks!.emblem, '');
    assert.equal(rows[c.id].points, 3); // no "first" for a guess that wasn't locked in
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
    assert.equal(row.points, 3 + 3); // all right, and first on all three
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
