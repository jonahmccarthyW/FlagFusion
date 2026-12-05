// Flag Fusion Party rules. No network here: the server calls these methods and sends views out.
//
// A game is a number of rounds. In each round every player is the maker once. The maker is dealt
// 3 flags for each role (base, colours, emblem), picks one of each, places the emblem, and sends it.
// Everyone else guesses which country played each role: from a list of 8 names (easy rounds: random
// wrong answers, hard rounds: wrong answers that look like the real ones), or by typing the names.

import { randomBytes } from 'node:crypto';
import { composeParty, defaultPlacements, emblemGroups, mergeEmblems, flagBox, flagW, confusable, majorColorCount, majorColors, onFlag, type Placement, samePalette, W, H, withoutWriting } from '../src/fusion';
import { NameMatcher } from '../src/party/names';
import { type ChatMessage, DEFAULT_SETTINGS, type Difficulty, EXTRA_HARD_BONUS, EXTRA_HARD_COUNTDOWN, EXTRA_HARD_DEFAULT_LEVEL, extraHardBonus, FEWER_OPTIONS, FEWER_PENALTY, LOOK_ALIKE_BONUS, PEEK_POINT, FIRST_PART_POINT, HINT_PENALTY, GUESS_POINT, type FlagRef, type GalleryItem, type Hints, type NextView, type Picks, type PlayerView, REACTIONS, type RevealRow, ROLES, type Role, type Settings, type Stage, STREAK_LENGTH, STREAK_POINTS, type Typed, type View, votePoint, MAX_CHAT, type VoteResult, winnerPoints, tiePoints } from '../src/party/protocol';
import { cleanTitle, funnyTitle } from '../src/party/titles';
import { isCanonical } from '../src/rounds';
import { type Continent, CONTINENTS, continentOf } from '../src/continents';
import { REGION_GROUPS, type RegionGroup, regionGroup, setAllowed } from '../src/sets';
import type { FlagData, FlagMeta } from '../src/types';

export const HAND_SIZE = 3; // flags the maker is dealt for each part
export const OPTION_COUNT = 8;
export const MAX_NAME = 20;
export const REACT_GAP_MS = 300; // one emoji per player this often, so taps can't flood everyone
export const CHAT_GAP_MS = 500; // one chat message per person this often
export const CHAT_KEEP = 100; // chat messages kept for people who join or come back later
const REACT_STAGES: Stage[] = ['reveal', 'vote', 'end'];

/** Best-flag vote: how many flags each player can vote for (more flags, more votes). */
export function votesFor(flagCount: number): number {
  return Math.min(3, Math.max(1, Math.ceil(flagCount / 4)));
}

/** Taps on Next it takes to leave a reveal: more than 20% of the players here (5 players: 2). */
export function nextNeeded(players: number): number {
  return Math.floor(players / 5) + 1;
}

/** Seconds to vote: longer with more flags to look at. */
export function voteSeconds(flagCount: number): number {
  return Math.min(120, 30 + 3 * flagCount);
}

export interface Player {
  id: string;
  token: string;
  name: string;
  score: number;
  connected: boolean;
  joinedAt: number;
  device: string | null; // the phone it joined from
  streaks: Record<Role, number>; // right in a row, per part (see STREAK_LENGTH)
  hintsOn: Record<Role, boolean>; // hints they've switched on for their next (or this) flag; all off after each flag they guess
  half: boolean; // the host gave this player a handicap: their guessing points are halved (not votes)
  hard: boolean; // extra hard mode: the flag shows for a moment, then a bonus per right part (from the next flag on)
  hardLevel: number; // 0-2 (EXTRA_HARD_BONUS), their choice or the host's; its seconds are settings.hardSeconds
  lookAlike: boolean; // hard options: look-alike multiple-choice names, +1 per right part (from the next flag on)
  fewer: boolean; // easier: 4 names to pick from, -0.25 per right part
}

/** A guesser's hints for the current flag. */

interface Made {
  answer: Record<Role, string>; // codes
  svg: string;
  title: string; // funny name, only shown from the reveal on
  options: { easy: string[]; hard: string[] }; // codes, shuffled (random and look-alike); guessers only ever see names. Empty in typing mode.
  accept: Record<Role, Set<string>>; // codes counted as right (typing mode: look-alikes too)
  hard: Map<string, { level: number; secs: number }>; // guessers in extra hard mode when this flag went out -> their level and its seconds (switching mid-flag counts from the next one)
  peeked: Set<string>; // extra hard guessers who showed the flag again
  shown: Map<string, number>; // extra hard guessers who tapped Show the flag -> when
  lookAlike: Set<string>; // guessers with hard (look-alike) options when it went out
  fewer: Set<string>; // guessers picking from 4 names (when it went out, or switched on before locking in)
  at: number; // when it went out
}

/** A flag that was played (made and revealed), kept for the gallery at the end of the game. */
interface Shot {
  id: string;
  makerId: string;
  maker: string; // name, kept if they leave
  round: number;
  svg: string;
  title: string;
  answer: Record<Role, string>; // Flag art: emblem is the first emblem flag ('' for none)
  emblems?: string[]; // Flag art: every emblem flag used
  votes: number;
}

/** What a maker has on their phone so far (sent if the make timer runs out). */
interface MakeDraft {
  base?: string;
  colors?: string;
  emblem?: string | string[];
  places?: Placement[];
  title?: string;
}

/** A flag to make: Flag art takes any number of emblem flags. */
export interface MakeChoice {
  base: string;
  colors: string;
  emblem: string | string[];
}

interface Guess {
  picks?: Partial<Picks>;
  typed?: Typed;
  at: number;
  auto?: boolean; // a draft used because time ran out
}

export interface GameDeps {
  index: FlagMeta[];
  loadFlag: (code: string) => FlagData;
  rand?: () => number;
  now?: () => number;
  revealHoldMs?: number;
  endHoldMs?: number;
  makeId?: () => string;
}

export class GameError extends Error {}

export class PartyGame {
  code: string; // the host can change it in the lobby (server.ts renames the room)
  stage: Stage = 'lobby';
  settings: Settings = { ...DEFAULT_SETTINGS };
  players: Player[] = [];
  version = 0;
  turn = 0;
  round = 0;
  makerId: string | null = null;
  hands = new Map<string, Record<Role, string[]>>(); // the maker's hand (Flag art: everyone's)
  artDone = new Set<string>(); // Flag art: players who have sent this round's flag
  made: Made | null = null;
  guesses = new Map<string, Guess>();
  drafts = new Map<string, Guess>(); // picks so far, for players who haven't locked in
  guessDeadline: number | null = null;
  makeDeadline: number | null = null;
  private makeDrafts = new Map<string, MakeDraft>(); // each maker's flag so far
  revealedAt = 0;
  nextPresses = new Set<string>(); // players who tapped Next on this reveal
  endedAt = 0;
  chat: ChatMessage[] = [];
  private chatId = 0;
  private lastChat = new Map<string, number>();
  reveal: { rows: RevealRow[] } | null = null;
  gallery: Shot[] = [];
  votes = new Map<string, string[]>(); // player id -> gallery ids
  voteDone = new Set<string>();
  voteDeadline: number | null = null;
  voteResult: VoteResult | null = null;
  tieBreak: string[] | null = null; // during a tie-break round: the tied flags' ids
  private lastReact = new Map<string, number>();
  private turnHints = new Map<string, Set<Role>>(); // player id -> parts they've had a hint for on this flag (once seen, it counts)
  private madeThisRound = new Set<string>();
  private matcher: NameMatcher;
  private thumbs = new Map<string, Buffer>();
  private recent: string[] = [];
  private byCode: Map<string, FlagMeta>;
  private rand: () => number;
  private now: () => number;
  private revealHold: number;
  private endHold: number;
  private makeId: () => string;

  constructor(code: string, private deps: GameDeps) {
    this.code = code;
    this.byCode = new Map(deps.index.map((m) => [m.code, m]));
    this.matcher = new NameMatcher(deps.index);
    this.rand = deps.rand ?? Math.random;
    this.now = deps.now ?? Date.now;
    this.revealHold = deps.revealHoldMs ?? 1500;
    this.endHold = deps.endHoldMs ?? 2000;
    // Unguessable: a player's token is two of these, and ids are seen by everyone in the room.
    this.makeId = deps.makeId ?? (() => randomBytes(8).toString('hex'));
  }

  private bump() {
    this.version++;
  }

  /** The maker's hand (guess mode), or null. */
  get hand(): Record<Role, string[]> | null {
    return (this.makerId && this.hands.get(this.makerId)) || null;
  }

  private get art(): boolean {
    return this.settings.mode === 'art';
  }

  /** Flag art: someone here during a round without a hand (joined or came back) gets one. */
  private dealArtHand(p: Player) {
    if (!this.art || this.stage !== 'making' || this.hands.has(p.id) || this.artDone.has(p.id)) return;
    try {
      this.hands.set(p.id, this.deal());
    } catch {
      // not enough flags (shouldn't happen: start() checked); they sit this round out
    }
  }

  // ------------------------------------------------------------ players

  join(name: string, token?: string, device?: string): Player {
    const back = (p: Player) => {
      p.connected = true;
      this.dealArtHand(p);
      this.bump();
      return p;
    };
    if (token) {
      const p = this.players.find((x) => x.token === token);
      if (p) return back(p);
    }
    const clean = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!clean) throw new GameError('Type a name first.');
    const same = this.players.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (same) {
      // The same phone trying again (its first join went through but the reply got lost),
      // or a player whose phone dropped out taking their seat back.
      if ((device && same.device === device) || !same.connected) return back(same);
      throw new GameError('Someone already has that name.');
    }
    if (this.players.length >= 12) throw new GameError('This game is full (12 players).');
    const p: Player = { id: this.makeId(), token: this.makeId() + this.makeId(), name: clean, score: 0, connected: true, joinedAt: this.now(), device: device ?? null, streaks: noStreaks(), hintsOn: { base: false, colors: false, emblem: false }, half: false, hard: false, hardLevel: EXTRA_HARD_DEFAULT_LEVEL, lookAlike: false, fewer: false };
    this.players.push(p);
    this.dealArtHand(p);
    this.bump();
    return p;
  }

  setConnected(id: string, connected: boolean) {
    const p = this.player(id);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    this.bump();
    if (!connected) {
      this.checkArtRound();
      this.checkAllGuessed();
      this.checkAllVoted();
      this.checkNext();
    }
  }

  /** Host removes a player, or a player leaves. */
  remove(id: string) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.guesses.delete(id);
    this.madeThisRound.delete(id);
    this.nextPresses.delete(id);
    this.hands.delete(id);
    this.makeDrafts.delete(id);
    this.artDone.delete(id);
    this.bump();
    if (this.stage === 'lobby' || this.stage === 'end') return;
    this.votes.delete(id);
    this.voteDone.delete(id);
    if (this.players.length < 2) {
      if (this.stage === 'vote') this.closeVote(true);
      else this.endGame(false);
      return;
    }
    if (this.stage === 'vote') {
      this.checkAllVoted();
      return;
    }
    if (this.makerId === id && (this.stage === 'making' || this.stage === 'guessing')) {
      this.nextTurn(); // the maker's flag can't be scored without them
      return;
    }
    this.checkArtRound();
    this.checkAllGuessed();
    this.checkNext();
  }

  private player(id: string | null) {
    return this.players.find((p) => p.id === id);
  }

  // ------------------------------------------------------------ lobby

  updateSettings(s: Partial<Settings>) {
    if (this.stage !== 'lobby' && this.stage !== 'end') throw new GameError('Settings can only change before the game starts.');
    const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
    const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
    const c = this.settings;
    const next: Settings = {
      mode: s.mode === 'art' || s.mode === 'guess' ? s.mode : c.mode,
      // three times, each 0.05 to 10 s (2 decimals), kept slowest first so shorter always pays more
      hardSeconds:
        Array.isArray(s.hardSeconds) && s.hardSeconds.length === EXTRA_HARD_BONUS.length && s.hardSeconds.every((x) => typeof x === 'number' && Number.isFinite(x))
          ? s.hardSeconds.map((x) => Math.min(10, Math.max(0.05, Math.round(x * 100) / 100))).sort((a, b) => b - a)
          : c.hardSeconds,
      rounds: n(s.rounds, 1, 10, c.rounds),
      typing: b(s.typing, c.typing),
      countries: b(s.countries, c.countries),
      territories: b(s.territories, c.territories),
      regions: b(s.regions, c.regions),
      orgs: b(s.orgs, c.orgs),
      war: b(s.war, c.war),
      guessSeconds: n(s.guessSeconds, 0, 300, c.guessSeconds),
      makeSeconds: n(s.makeSeconds, 0, 600, c.makeSeconds),
      bestFlagVote: b(s.bestFlagVote, c.bestFlagVote),
      voteOwnFlag: b(s.voteOwnFlag, c.voteOwnFlag),
      emblemsOnFlag: b(s.emblemsOnFlag, c.emblemsOnFlag),
      emblemTransforms: b(s.emblemTransforms, c.emblemTransforms),
      hideNames: b(s.hideNames, c.hideNames),
      continentsOff: Array.isArray(s.continentsOff) ? CONTINENTS.filter((k) => s.continentsOff!.includes(k)) : c.continentsOff,
      regionGroupsOff: Array.isArray(s.regionGroupsOff) ? REGION_GROUPS.filter((k) => s.regionGroupsOff!.includes(k)) : c.regionGroupsOff,
    };
    if (next.continentsOff.length === CONTINENTS.length) next.continentsOff = c.continentsOff;
    if (next.regionGroupsOff.length === REGION_GROUPS.length) next.regionGroupsOff = c.regionGroupsOff; // keep at least one group
    // at least one kind of flag stays on
    if (!FLAG_SETS.some((k) => next[k])) for (const k of FLAG_SETS) next[k] = c[k];
    this.settings = next;
    this.bump();
  }

  /** Host: this player earns half guessing points from now on (a handicap for a strong player; votes stay full), or not. */
  setHalf(id: string, on: boolean) {
    const p = this.player(id);
    if (!p) throw new GameError("That player isn't in this game.");
    p.half = on;
    this.bump();
  }

  /**
   * Hard options (above) and extra hard mode (below) for a player: the host can switch them for anyone, a player only for themselves
   * (`by` is their id, null for the host). It counts from the next flag that goes out.
   */
  setLookAlike(id: string, on: boolean, by: string | null) {
    const p = this.player(id);
    if (!p) throw new GameError("That player isn't in this game.");
    if (by !== null && by !== id) throw new GameError('You can only switch hard options for yourself.');
    p.lookAlike = on;
    this.bump();
  }

  /**
   * Easier (4 options) for a player. Switched on while they're guessing (not locked in yet), it counts on
   * this flag at once: their list shrinks, so their picks so far are dropped (the phone sends them again).
   * Switched off, it counts from the next flag.
   */
  setFewer(id: string, on: boolean, by: string | null) {
    const p = this.player(id);
    if (!p) throw new GameError("That player isn't in this game.");
    if (by !== null && by !== id) throw new GameError('You can only switch 4 options for yourself.');
    p.fewer = on;
    const made = this.made;
    if (on && made && this.stage === 'guessing' && !this.settings.typing && id !== this.makerId && !this.guesses.has(id) && !made.fewer.has(id)) {
      made.fewer.add(id);
      this.drafts.delete(id);
    }
    this.bump();
  }

  /**
   * The multiple-choice names a guesser sees on this flag: look-alikes with hard options, else random;
   * with 4 options, the 3 answers and the first wrong name of that list (more if answers share a country) (same order).
   */
  optionsFor(id: string): string[] {
    const made = this.made!;
    const all = made.lookAlike.has(id) ? made.options.hard : made.options.easy;
    if (!made.fewer.has(id)) return all;
    const answers = new Set(Object.values(made.answer));
    let wrong = FEWER_OPTIONS - all.filter((c) => answers.has(c)).length;
    return all.filter((c) => answers.has(c) || wrong-- > 0);
  }

  setHard(id: string, on: boolean, by: string | null, level?: unknown) {
    const p = this.player(id);
    if (!p) throw new GameError("That player isn't in this game.");
    if (by !== null && by !== id) throw new GameError('You can only switch extra hard mode for yourself.');
    p.hard = on;
    // the level: the player's own choice, or the host's for them
    if (typeof level === 'number' && Number.isInteger(level) && level >= 0 && level < EXTRA_HARD_BONUS.length) p.hardLevel = level;
    this.bump();
  }
  /** Extra hard, while guessing: the player tapped Show the flag (the 3, 2, 1 starts). Only the first tap counts. */
  showFlag(id: string) {
    if (this.stage !== 'guessing' || !this.made || !this.made.hard.has(id) || this.made.shown.has(id)) return;
    this.made.shown.set(id, this.now());
    this.bump();
  }

  /** Extra hard, while guessing: show the flag again. No extra hard bonus on this flag, and right parts are worth PEEK_POINT. */
  peek(id: string) {
    if (this.stage !== 'guessing' || !this.made || !this.made.hard.has(id) || this.guesses.has(id)) throw new GameError('Nothing to show again.');
    this.made.peeked.add(id);
    this.bump();
  }


  /** Switches a continent's flags on or off. Anyone in the lobby can, not only the host. */
  setContinent(continent: unknown, on: unknown) {
    if (this.stage !== 'lobby' && this.stage !== 'end') throw new GameError('Continents can only change before the game starts.');
    if (!CONTINENTS.includes(continent as Continent) || typeof on !== 'boolean') throw new GameError('Unknown continent.');
    const off = new Set(this.settings.continentsOff);
    if (on) off.delete(continent as Continent);
    else off.add(continent as Continent);
    if (off.size === CONTINENTS.length) throw new GameError('Keep at least one continent.');
    this.settings = { ...this.settings, continentsOff: CONTINENTS.filter((k) => off.has(k)) };
    this.bump();
  }

  get totalRounds() {
    return this.settings.rounds;
  }

  start() {
    if (this.stage !== 'lobby') throw new GameError('The game has already started.');
    if (this.players.filter((p) => p.connected).length < 2) throw new GameError('You need at least 2 players.');
    // Too few flags (e.g. only South America)? Say so now, before the game starts. Dealing is
    // random, so try several hands: a pool that only sometimes works would run out mid-game.
    try {
      for (let i = 0; i < 10; i++) this.deal();
    } catch {
      throw new GameError('Not enough flags to deal with these settings. Switch on more continents or flag sets.');
    } finally {
      this.recent = [];
    }
    this.players.forEach((p) => ((p.score = 0), (p.streaks = noStreaks())));
    this.clearGallery();
    this.round = this.art ? 0 : 1; // Flag art: nextTurn starts round 1
    this.turn = 0;
    this.madeThisRound.clear();
    this.recent = [];
    this.nextTurn();
  }

  /** Back to the lobby with the same players. */
  playAgain() {
    if (this.stage === 'lobby') return; // someone else already pressed it
    if (this.stage !== 'end') throw new GameError('The game is still going.');
    if (this.now() - this.endedAt < this.endHold) return; // the final scores have only just come up
    this.stage = 'lobby';
    this.players.forEach((p) => ((p.score = 0), (p.streaks = noStreaks())));
    this.clearTurn();
    this.clearGallery();
    this.makerId = null;
    this.round = 0;
    this.bump();
  }

  /** Host ends the game early (or ends the vote early). */
  finish() {
    if (this.stage === 'vote') this.closeVote();
    else if (this.stage !== 'end' && this.stage !== 'lobby') this.endGame(this.players.length >= 2);
  }

  /** After the last turn: the best-flag vote if it's on and there's something to vote on, else the end. */
  private endGame(allowVote = true) {
    this.clearTurn();
    this.makerId = null;
    if (allowVote && this.voteComing()) {
      this.stage = 'vote';
      this.tieBreak = null;
      this.votes.clear();
      this.voteDone.clear();
      this.voteDeadline = this.now() + voteSeconds(this.gallery.length) * 1000;
    } else {
      this.stage = 'end';
      this.endedAt = this.now();
      this.voteResult = null;
    }
    this.bump();
  }

  /** The best-flag vote would be played now: it's on, there are 2+ flags, and someone can vote. */
  private voteComing(): boolean {
    return (this.settings.bestFlagVote || this.art) && this.gallery.length >= 2 && this.players.some((p) => p.connected && this.votesEach(p.id) > 0);
  }

  private clearGallery() {
    this.gallery = [];
    this.votes.clear();
    this.voteDone.clear();
    this.voteDeadline = null;
    this.voteResult = null;
    this.tieBreak = null;
  }

  private clearTurn() {
    this.hands.clear();
    this.artDone.clear();
    this.made = null;
    this.guesses.clear();
    this.drafts.clear();
    this.guessDeadline = null;
    this.makeDeadline = null;
    this.makeDrafts.clear();
    this.reveal = null;
    this.turnHints.clear();
    this.nextPresses.clear();
  }

  // ------------------------------------------------------------ turns

  /** Host skips the current turn (maker gone quiet, etc). */
  skip() {
    if (this.stage !== 'making' && this.stage !== 'guessing') throw new GameError('Nothing to skip right now.');
    this.nextTurn(); // Flag art: ends the round (flags not sent yet are left out)
  }

  /**
   * Who makes the next flag: the first player here who hasn't made one this round, else (a new
   * round) the first player here. No maker when the game is over.
   */
  private upNext(): { maker: Player | undefined; newRound: boolean } {
    const made = new Set(this.madeThisRound);
    if (this.makerId) made.add(this.makerId);
    const fresh = this.players.find((p) => p.connected && !made.has(p.id));
    if (fresh) return { maker: fresh, newRound: false };
    if (this.round + 1 > this.totalRounds) return { maker: undefined, newRound: true };
    return { maker: this.players.find((p) => p.connected), newRound: true };
  }

  private nextTurn() {
    if (this.art) {
      this.nextArtRound();
      return;
    }
    const { maker, newRound } = this.upNext();
    if (this.makerId) this.madeThisRound.add(this.makerId);
    this.clearTurn();
    if (newRound) {
      this.round++;
      this.madeThisRound.clear();
      if (this.round > this.totalRounds) {
        this.endGame();
        return;
      }
    }
    if (!maker) {
      this.endGame(false);
      return;
    }
    this.turn++;
    this.makerId = maker.id;
    this.hands.set(maker.id, this.deal());
    this.stage = 'making';
    this.makeDeadline = this.settings.makeSeconds > 0 ? this.now() + this.settings.makeSeconds * 1000 : null;
    this.bump();
  }

  /** Flag art: everyone here gets a hand and makes a flag at the same time; after the last round, the vote. */
  private nextArtRound() {
    this.clearTurn();
    this.makerId = null;
    this.round++;
    if (this.round > this.totalRounds) {
      this.endGame();
      return;
    }
    this.turn++;
    this.stage = 'making';
    for (const p of this.players) if (p.connected) this.dealArtHand(p);
    this.makeDeadline = this.settings.makeSeconds > 0 ? this.now() + this.settings.makeSeconds * 1000 : null;
    this.bump();
  }

  /** Flag art: the round is over once everyone here has sent their flag. */
  private checkArtRound() {
    if (!this.art || this.stage !== 'making') return;
    const waiting = this.players.filter((p) => p.connected && this.hands.has(p.id) && !this.artDone.has(p.id));
    if (waiting.length === 0 && this.artDone.size > 0) this.nextTurn();
  }

  /** A flag's drawing, without the country names on its emblems when the host hides them. */
  private flag(code: string): FlagData {
    const F = this.deps.loadFlag(code);
    return this.settings.hideNames ? withoutWriting(F) : F;
  }

  /** Flags allowed by the chosen sets, one of each look-alike group. */
  pool(): FlagMeta[] {
    const key = `${FLAG_SETS.map((k) => this.settings[k]).join()}${this.settings.continentsOff.join()}|${this.settings.regionGroupsOff.join()}`;
    if (this.poolCache?.key !== key)
      this.poolCache = { key, list: this.deps.index.filter((m) => setAllowed(m.code, this.settings) && isCanonical(m, this.byCode)) };
    return this.poolCache.list;
  }
  private poolCache: { key: string; list: FlagMeta[] } | null = null;

  private shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** HAND_SIZE flags for each role. Prefers flags whose part is easy to tell apart from other flags. */
  private deal(size = HAND_SIZE): Record<Role, string[]> {
    // Flag art: nobody guesses, so look-alikes don't matter (and big hands need more flags).
    const art = this.art;
    const pool = this.pool();
    const inPool = new Set(pool.map((m) => m.code));
    const fresh = pool.filter((m) => !this.recent.includes(m.code));
    const src = fresh.length >= 30 ? fresh : pool;
    const count = (list: string[]) => list.filter((c) => inPool.has(c)).length;
    const boxArea = (b: number[], w: number) => (b[2] * b[3]) / (w * H); // share of a flag w wide
    const colorCount = (m: FlagMeta) => majorColorCount(m.palette);
    const samePattern = (m: FlagMeta) => this.patternTwins(m).filter((c) => inPool.has(c));
    const hand = { base: [], colors: [], emblem: [] } as Record<Role, string[]>;

    // The colours flag must have as many main colours as the base, so only deal bases whose
    // colour count is common enough to give a choice.
    const colorFlags = new Map<number, number>();
    for (const m of pool) if (colorCount(m) >= 2) colorFlags.set(colorCount(m), (colorFlags.get(colorCount(m)) ?? 0) + 1);
    const fits: Record<Role, (m: FlagMeta) => boolean> = {
      // A base's pattern (emblems off, any colours) must belong to no other flag in play,
      // or guessers couldn't tell France from Italy, Belgium...
      base: (m) => m.fieldColors >= 2 && (colorFlags.get(m.fieldColors) ?? 0) >= 4 && (art || samePattern(m).length === 0),
      colors: (m) => colorCount(m) >= 2 && hand.base.some((b) => this.byCode.get(b)!.fieldColors === colorCount(m)),
      emblem: (m) => !!m.emblem && boxArea(m.emblem, flagW(m)) >= 0.01,
    };
    const distinct: Record<Role, (m: FlagMeta) => boolean> = {
      base: () => true,
      colors: (m) => pool.filter((o) => o !== m && samePalette(m, o)).length <= 3,
      emblem: (m) => count(m.emblemTwins) === 0,
    };

    const taken: FlagMeta[] = [];
    const clash = (m: FlagMeta) => taken.some((t) => t.code === m.code || (!art && (t.twins.includes(m.code) || m.twins.includes(t.code))));
    // Emblems first (the scarcest), then bases, then colours to match the bases.
    for (const role of ['emblem', 'base', 'colors'] as Role[]) {
      const good = this.shuffle(src.filter((m) => fits[role](m) && (art || distinct[role](m))));
      const ok = this.shuffle(pool.filter((m) => fits[role](m)));
      const order = [...good, ...ok];
      const take = (m: FlagMeta) => {
        hand[role].push(m.code);
        taken.push(m);
      };
      if (role === 'colors') {
        // First one colours flag for every base's colour count (skipping look-alikes), then the rest.
        for (const n of new Set(hand.base.map((b) => this.byCode.get(b)!.fieldColors))) {
          const m = order.find((x) => colorCount(x) === n && !clash(x));
          if (m) take(m);
        }
      }
      for (const m of order) {
        if (hand[role].length >= size) break;
        if (!clash(m)) take(m);
      }
      if (hand[role].length < size) throw new GameError('Not enough flags to deal. Switch on more flag sets.');
    }
    this.recent.push(...taken.map((m) => m.code));
    while (this.recent.length > 60) this.recent.shift();
    return hand;
  }

  /** The maker sends their flag. */
  make(id: string, choice: MakeChoice, places: Placement[], title?: string) {
    const art = this.art;
    const hand = this.hands.get(id);
    if (this.stage === 'making' && art && this.artDone.has(id)) throw new GameError("You've already sent your flag this round.");
    if (this.stage !== 'making' || !hand || (!art && id !== this.makerId)) throw new GameError("It isn't your turn to make a flag.");
    const emblems = typeof choice.emblem === 'string' ? [choice.emblem] : Array.isArray(choice.emblem) ? choice.emblem : [];
    if (!art && emblems.length !== 1) throw new GameError('Pick one flag for each role from your hand.');
    if (new Set(emblems).size !== emblems.length) throw new GameError('Pick each emblem only once.');
    if (!hand.base.includes(choice.base) || !hand.colors.includes(choice.colors) || !emblems.every((c) => hand.emblem.includes(c)))
      throw new GameError('Pick one flag for each role from your hand.');
    const baseMeta = this.byCode.get(choice.base)!, colorsMeta = this.byCode.get(choice.colors)!;
    if (majorColors(colorsMeta.palette).length !== baseMeta.fieldColors)
      throw new GameError(`${baseMeta.name} has ${baseMeta.fieldColors} colours, so pick colours from a flag with ${baseMeta.fieldColors} colours.`);

    const base = this.flag(choice.base), colors = this.flag(choice.colors);
    // Flag art: any number of emblem flags, as one stand-in emblem flag (the phone does the same).
    const emblem = art ? mergeEmblems(emblems.map((c) => this.flag(c))) : this.flag(emblems[0]);
    const n = emblemGroups(emblem).length;
    const ok = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    if (!Array.isArray(places) || places.length !== n) throw new GameError('Place every emblem.');
    // Anywhere and any size the phone allows is fine, partly or all off the flag too (unless "Keep
    // emblems on the flag" is on, below). Only broken or absurd numbers are refused.
    for (const p of places)
      if (!ok(p?.x, -100 * W, 100 * W) || !ok(p?.y, -100 * H, 100 * H) || !ok(p?.s, 0.02, 1000)) throw new GameError("That emblem position isn't valid.");
    // Mirror / rotate / stretch: only with the lobby setting on.
    const turned = places.map((p): Placement => {
      const r = p.r ?? 0, f = p.f ?? false, a = p.a ?? 1;
      if (!ok(r, -720, 720) || typeof f !== 'boolean' || !ok(a, 0.2, 5)) throw new GameError("That emblem position isn't valid.");
      if (!this.settings.emblemTransforms && (r !== 0 || f || a !== 1)) throw new GameError('Mirroring, rotating and stretching emblems is switched off.');
      return r || f || a !== 1 ? { x: p.x, y: p.y, s: p.s, r, f, a } : { x: p.x, y: p.y, s: p.s };
    });
    const area = flagBox(base); // the base's own size (and outline, if it isn't a rectangle: Nepal)
    if (this.settings.emblemsOnFlag && emblemGroups(emblem).some((gi, k) => !onFlag(emblem, gi, turned[k], area)))
      throw new GameError('Keep every emblem on the flag (the host has switched that on).');
    const svg = scrubIds(composeParty(base, colors, emblem, turned));
    const names = (codes: string[]) => codes.map((c) => this.byCode.get(c)!.name);
    if (art) {
      const p = this.player(id)!;
      const t = cleanTitle(title) || funnyTitle(names([choice.base, choice.colors, emblems[0] ?? choice.colors]), this.rand);
      this.gallery.push({
        id: this.makeId(), makerId: id, maker: p.name, round: this.round, svg, title: t,
        answer: { base: choice.base, colors: choice.colors, emblem: emblems[0] ?? '' }, emblems: [...emblems], votes: 0,
      });
      this.artDone.add(id);
      this.makeDrafts.delete(id);
      this.bump();
      this.checkArtRound();
      return;
    }
    const answer: Record<Role, string> = { base: choice.base, colors: choice.colors, emblem: emblems[0] };
    const accept = Object.fromEntries(ROLES.map((r) => [r, this.accepted(r, answer[r])])) as Record<Role, Set<string>>;
    const t = cleanTitle(title) || funnyTitle(names(ROLES.map((r) => answer[r])), this.rand);
    const hard = new Map(this.guessers().filter((p) => p.hard).map((p) => [p.id, { level: p.hardLevel, secs: this.settings.hardSeconds[p.hardLevel] }]));
    const lookAlike = new Set(this.guessers().filter((p) => p.lookAlike).map((p) => p.id));
    const fewer = new Set(this.settings.typing ? [] : this.guessers().filter((p) => p.fewer).map((p) => p.id));
    const options = this.settings.typing ? { easy: [], hard: [] } : { easy: this.options(answer, 'easy'), hard: this.options(answer, 'hard') };
    this.made = { answer, svg, title: t, options, lookAlike, fewer, accept, hard, peeked: new Set(), shown: new Map(), at: this.now() };
    this.guesses.clear();
    this.turnHints.clear();
    for (const p of this.guessers()) {
      const on = ROLES.filter((r) => p.hintsOn[r]);
      if (on.length) this.turnHints.set(p.id, new Set(on));
    }
    this.stage = 'guessing';
    this.guessDeadline = this.settings.guessSeconds > 0 ? this.now() + this.settings.guessSeconds * 1000 : null;
    this.bump();
  }

  /** Flags that look the same as the answer in this role, so they'd also be right. */
  private accepted(role: Role, code: string): Set<string> {
    const m = this.byCode.get(code)!;
    if (role === 'base') return new Set([code, ...m.twins, ...this.patternTwins(m)]);
    return new Set([code, ...confusable(role === 'emblem' ? 'emblem' : 'colors', 'b', m, this.deps.index)]);
  }

  /** Flags with the same pattern as m once emblems are off (either way round), not counting m's twins. */
  private patternTwins(m: FlagMeta): string[] {
    const back = this.deps.index.filter((x) => x.patternTwins?.includes(m.code)).map((x) => x.code);
    return [...new Set([...(m.patternTwins ?? []), ...back])].filter((c) => c !== m.code && !m.twins.includes(c));
  }

  private thumb(m: FlagMeta): Buffer {
    let t = this.thumbs.get(m.code);
    if (!t) this.thumbs.set(m.code, (t = Buffer.from(m.thumb, 'base64')));
    return t;
  }

  /** How different two flags look (small = alike). */
  private lookDistance(a: FlagMeta, b: FlagMeta): number {
    const x = this.thumb(a), y = this.thumb(b);
    let d = 0;
    for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]);
    return d / x.length;
  }

  /**
   * 8 names, none of which would also be right.
   * Easy: the 3 answers and the maker's unused flags (random fill if some can't be used).
   * Hard: the 3 answers and flags that look like them.
   */
  private options(answer: Record<Role, string>, difficulty: Difficulty): string[] {
    const index = this.deps.index;
    const meta = (c: string) => this.byCode.get(c)!;
    const avoid = new Set<string>();
    const add = (s: Set<string>) => s.forEach((c) => avoid.add(c));
    this.accepted('base', answer.base).forEach((c) => avoid.add(c)); // same pattern as the base
    add(confusable('colors', 'b', meta(answer.colors), index)); // same colours
    add(confusable('emblem', 'b', meta(answer.emblem), index)); // same emblem
    const chosen: FlagMeta[] = ROLES.map((r) => meta(answer[r]));
    const fine = (m: FlagMeta) =>
      !avoid.has(m.code) && !chosen.some((c) => c.code === m.code || c.twins.includes(m.code) || c.name === m.name);
    const pool = this.shuffle(this.pool());
    if (difficulty === 'hard') {
      const plan: [Role, number][] = [['base', 2], ['colors', 2], ['emblem', 1]];
      for (const [role, n] of plan) {
        const a = meta(answer[role]);
        const near = pool
          .filter((m) => fine(m) && (role !== 'emblem' || !!m.emblem))
          .sort((x, y) => this.lookDistance(a, x) - this.lookDistance(a, y))
          .slice(0, 6);
        for (const m of this.shuffle(near).slice(0, n)) if (chosen.length < OPTION_COUNT && fine(m)) chosen.push(m);
      }
    } else {
      const unused = ROLES.flatMap((r) => this.hand![r].filter((c) => c !== answer[r])).map(meta);
      for (const m of unused) if (chosen.length < OPTION_COUNT && fine(m)) chosen.push(m);
    }
    for (const m of pool) {
      if (chosen.length >= OPTION_COUNT) break;
      if (fine(m)) chosen.push(m);
    }
    return this.shuffle(chosen.map((m) => m.code));
  }

  guess(id: string, picks?: Picks, typed?: Typed) {
    if (this.stage !== 'guessing' || !this.made) throw new GameError('Guessing is closed.');
    if (id === this.makerId) throw new GameError("You made this one, you can't guess it.");
    if (!this.player(id)) throw new GameError("You're not in this game.");
    if (this.guesses.has(id)) throw new GameError("You've already locked in.");
    if (this.settings.typing) {
      const t = ROLES.map((r) => (typeof typed?.[r] === 'string' ? typed[r].trim().slice(0, 60) : ''));
      if (t.every((x) => !x)) throw new GameError('Type at least one country.');
      this.guesses.set(id, { typed: { base: t[0], colors: t[1], emblem: t[2] }, at: this.now() });
      this.bump();
      this.checkAllGuessed();
      return;
    }
    const n = this.optionsFor(id).length;
    const vals = ROLES.map((r) => picks?.[r]);
    if (!vals.every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < n)) throw new GameError('Pick a country for each role.');
    if (new Set(vals).size !== 3) throw new GameError('Pick a different country for each role.');
    this.guesses.set(id, { picks: { base: vals[0]!, colors: vals[1]!, emblem: vals[2]! }, at: this.now() });
    this.bump();
    this.checkAllGuessed();
  }

  /**
   * What a guesser has picked so far (sent as they go, not locked in). If the timer runs out
   * before they lock in, this is scored instead of nothing.
   */
  draft(id: string, picks?: Partial<Picks>, typed?: Partial<Typed>) {
    if (this.stage !== 'guessing' || !this.made || id === this.makerId || !this.player(id) || this.guesses.has(id)) return;
    if (this.settings.typing) {
      const t = ROLES.map((r) => (typeof typed?.[r] === 'string' ? typed[r]!.trim().slice(0, 60) : ''));
      this.drafts.set(id, { typed: { base: t[0], colors: t[1], emblem: t[2] }, at: Infinity, auto: true });
      return;
    }
    const n = this.optionsFor(id).length;
    const clean: Partial<Picks> = {};
    for (const r of ROLES) {
      const v = picks?.[r];
      if (Number.isInteger(v) && (v as number) >= 0 && (v as number) < n && !Object.values(clean).includes(v as number)) clean[r] = v as number;
    }
    this.drafts.set(id, { picks: clean, at: Infinity, auto: true });
  }

  // ------------------------------------------------------------ hints

  /**
   * A player switches a hint on or off for a part, for one flag: they all go off once that flag is
   * revealed. Switched on while guessing (before locking in), it shows on this flag at once. A hint
   * seen on a flag counts for that flag even if it's switched off again (HINT_PENALTY off that part if right).
   */
  setHint(id: string, role: unknown, on: boolean) {
    const p = this.player(id);
    if (!p) throw new GameError("That player isn't in this game.");
    if (!ROLES.includes(role as Role)) throw new GameError('Unknown part.');
    const r = role as Role;
    p.hintsOn[r] = on;
    if (on && this.stage === 'guessing' && id !== this.makerId && !this.guesses.has(id)) {
      const used = this.turnHints.get(id) ?? new Set<Role>();
      used.add(r);
      this.turnHints.set(id, used);
    }
    this.bump();
  }

  /**
   * Host: every hint on (or off) for a player at once, as if they'd switched each one themselves
   * (so on while guessing shows them at once). The player can still change them after.
   */
  setAllHints(id: string, on: boolean) {
    for (const r of ROLES) this.setHint(id, r, on);
  }

  /** Parts a guesser has a hint for on this flag, in ROLES order. */
  hintedParts(id: string): Role[] {
    const used = this.turnHints.get(id);
    return used ? ROLES.filter((r) => used.has(r)) : [];
  }

  /** What a guesser's hints show on this flag. */
  hintsFor(id: string): Hints {
    const made = this.made!;
    const meta = (r: Role) => this.byCode.get(made.answer[r])!;
    const hints: Hints = {};
    for (const role of this.hintedParts(id)) {
      if (role === 'colors') {
        const major = majorColors(meta('colors').palette);
        const total = major.reduce((sum, c) => sum + c.a, 0) || 1;
        hints.colors = major.map((c) => ({ c: c.c, a: Math.round((c.a / total) * 1000) / 1000 })).sort((a, b) => b.a - a.a);
      } else if (role === 'base') hints.base = meta('base').thumb;
      else hints.emblem = meta('emblem').thumb;
    }
    return hints;
  }

  private guessers() {
    return this.players.filter((p) => p.id !== this.makerId);
  }

  private checkAllGuessed() {
    if (this.stage !== 'guessing') return;
    const waiting = this.guessers().filter((p) => p.connected && !this.guesses.has(p.id));
    if (waiting.length === 0 && this.guesses.size > 0) this.doReveal();
  }

  /**
   * What the maker has so far (sent as they go). If the make timer runs out, this flag is sent,
   * with anything missing or unusable filled in (see autoMake). Checked properly only then.
   */
  setMakeDraft(id: string, d: { base?: unknown; colors?: unknown; emblem?: unknown; places?: unknown; title?: unknown }) {
    if (this.stage !== 'making' || !this.hands.has(id) || (this.art ? this.artDone.has(id) : id !== this.makerId)) return;
    const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : undefined);
    this.makeDrafts.set(id, {
      base: str(d.base),
      colors: str(d.colors),
      emblem: Array.isArray(d.emblem) ? d.emblem.slice(0, 20).map(str).filter((c): c is string => !!c) : str(d.emblem),
      places: Array.isArray(d.places) ? (d.places.slice(0, 50) as Placement[]) : undefined,
      title: str(d.title),
    });
  }

  /**
   * The make timer ran out: the maker's flag is sent as it is. Parts not picked yet are picked at
   * random (colours to match the base), and emblems that can't be used go to their usual spots.
   */
  private autoMake(id: string) {
    const hand = this.hands.get(id)!, d = this.makeDrafts.get(id) ?? {};
    const mine = (r: 'base' | 'colors') => (d[r] && hand[r].includes(d[r]!) ? d[r]! : undefined);
    const fits = (base: string) => (c: string) => majorColorCount(this.byCode.get(c)!.palette) === this.byCode.get(base)!.fieldColors;
    // The maker's base if it has matching colours in the hand, else any base that does.
    const bases = [...new Set([mine('base'), ...this.shuffle(hand.base)].filter((b): b is string => !!b))];
    const base = bases.find((b) => hand.colors.some(fits(b)));
    if (!base) {
      // no flag can be made from this hand (shouldn't happen): skip the turn (Flag art: just this player)
      if (this.art) this.artDone.add(id);
      else this.nextTurn();
      return;
    }
    const colors = mine('colors') && fits(base)(mine('colors')!) ? mine('colors')! : this.shuffle(hand.colors.filter(fits(base)))[0];
    // Emblems: the ones they picked (Flag art: any number, even none), else one at random.
    const picked = (Array.isArray(d.emblem) ? d.emblem : d.emblem ? [d.emblem] : null)?.filter((c, i, a) => hand.emblem.includes(c) && a.indexOf(c) === i);
    const emblems = picked && (this.art || picked.length === 1) ? picked : [this.shuffle(hand.emblem)[0]];
    const choice: MakeChoice = { base, colors, emblem: this.art ? emblems : emblems[0] };
    const emblemFlag = this.art ? mergeEmblems(emblems.map((c) => this.flag(c))) : this.flag(emblems[0]);
    const spots = defaultPlacements(this.flag(base), emblemFlag);
    const same = d.base === base && JSON.stringify(picked) === JSON.stringify(emblems) && Array.isArray(d.places);
    try {
      this.make(id, choice, same ? d.places! : spots, d.title);
    } catch {
      this.make(id, choice, spots, d.title); // their emblem spots didn't work out
    }
  }

  /** Call regularly; sends the flag when the make timer runs out, reveals when the guess timer does, and ends the vote when its timer does. */
  tick() {
    if (this.stage === 'making' && this.makeDeadline !== null && this.now() >= this.makeDeadline && this.art) {
      // Flag art: everyone still making has their flag sent as it is, then the next round.
      const turn = this.turn;
      this.makeDeadline = null;
      for (const id of [...this.hands.keys()]) {
        if (this.turn !== turn) break;
        if (this.artDone.has(id) || !this.player(id)) continue;
        try {
          this.autoMake(id);
        } catch {
          this.artDone.add(id); // couldn't be made: they sit this round out
        }
      }
      if (this.turn === turn && this.stage === 'making') this.nextTurn();
    }
    if (this.stage === 'making' && this.makeDeadline !== null && this.now() >= this.makeDeadline) {
      try {
        this.autoMake(this.makerId!);
      } catch (e) {
        this.makeDeadline = null; // stop trying (the host can still skip the turn)
        this.bump();
        throw e;
      }
    }
    if (this.stage === 'guessing' && this.guessDeadline !== null && this.now() >= this.guessDeadline) this.doReveal();
    if (this.stage === 'vote' && this.voteDeadline !== null && this.now() >= this.voteDeadline) this.closeVote();
  }

  /** The next time something happens by itself (make, guess or vote timer), or null. */
  get deadline(): number | null {
    return this.stage === 'making' ? this.makeDeadline : this.stage === 'guessing' ? this.guessDeadline : this.stage === 'vote' ? this.voteDeadline : null;
  }

  private doReveal() {
    const made = this.made!;
    const name = (code: string) => this.byCode.get(code)!.name;
    const isRight = (id: string, g: Guess, r: Role): boolean => {
      if (g.typed) {
        const code = this.matcher.match(g.typed[r]);
        return !!code && made.accept[r].has(code);
      }
      const i = g.picks?.[r];
      return i !== undefined && this.optionsFor(id)[i] === made.answer[r];
    };
    // Didn't lock in? Whatever they had picked so far counts (but can't be first on a part).
    for (const [id, d] of this.drafts) {
      const empty = d.typed ? ROLES.every((r) => !d.typed![r]) : ROLES.every((r) => d.picks?.[r] === undefined);
      if (!this.guesses.has(id) && !empty) this.guesses.set(id, d);
    }
    const locked = [...this.guesses.entries()].filter(([id, g]) => this.player(id) && !g.auto).sort((a, b) => a[1].at - b[1].at);
    // Each part has its own "first": whoever locked in earliest with that part right.
    // Only when at least two people guessed (locked in or not): a lone guesser would always be first.
    const race = [...this.guesses.keys()].filter((id) => this.player(id)).length >= 2;
    const firstOn = Object.fromEntries(ROLES.map((r) => [r, race ? locked.find(([id, g]) => isRight(id, g, r))?.[0] : undefined])) as Record<Role, string | undefined>;

    // Which flag each pick means, so a wrong guess can be shown as a flag too.
    const pickCodesOf = (id: string, g: Guess) =>
      Object.fromEntries(
        ROLES.map((r) => [r, g.typed ? this.matcher.match(g.typed[r]) : g.picks?.[r] === undefined ? null : this.optionsFor(id)[g.picks[r]!]]),
      ) as Record<Role, string | null>;
    const rows: RevealRow[] = this.guessers().map((p) => {
      const g = this.guesses.get(p.id);
      const correct = Object.fromEntries(ROLES.map((r) => [r, !!g && isRight(p.id, g, r)])) as Record<Role, boolean>;
      const first = ROLES.filter((r) => firstOn[r] === p.id);
      const hinted = this.hintedParts(p.id);
      const picks = !g
        ? null
        : g.typed
          ? g.typed
          : (Object.fromEntries(ROLES.map((r) => [r, g.picks?.[r] === undefined ? '' : name(this.optionsFor(p.id)[g.picks[r]!])])) as Record<Role, string>);
      // Streaks per part: carry on while that part is right, whatever happens to the others.
      const streaks = Object.fromEntries(ROLES.map((r) => [r, correct[r] ? p.streaks[r] + 1 : 0])) as Record<Role, number>;
      const streakBonus = ROLES.filter((r) => streaks[r] >= STREAK_LENGTH);
      p.streaks = streaks;
      // Per right part: GUESS_POINT (PEEK_POINT if they showed the flag again in extra hard, and then no
      // extra hard bonus), plus extra hard and hard options bonuses, less 4 options and a hint on that
      // part, plus first and streak points. A wrong part is 0. Every amount is a whole or a half number;
      // the host's half points then halves the flag's total (a step of 0.25 at worst). Never rounded.
      const hardSecs = made.hard.get(p.id);
      const peeked = made.peeked.has(p.id);
      const points = ROLES.reduce(
        (sum, r) =>
          sum +
          partScore({
            right: correct[r], peeked, hardLevel: hardSecs?.level ?? null, lookAlike: made.lookAlike.has(p.id), fewer: made.fewer.has(p.id),
            hinted: hinted.includes(r), first: first.includes(r), streak: streakBonus.includes(r),
          }),
        0,
      );
      return {
        id: p.id, name: p.name, picks, pickCodes: g ? pickCodesOf(p.id, g) : null, correct, first, auto: !!g?.auto, streaks, streakBonus, hinted,
        points: points * pointShare(p),
        hard: hardSecs !== undefined,
        hardLevel: hardSecs?.level ?? p.hardLevel,
        hardSeconds: hardSecs?.secs ?? this.settings.hardSeconds[p.hardLevel],
        peeked,
        lookAlike: made.lookAlike.has(p.id),
        fewer: made.fewer.has(p.id),
        half: p.half,
      };
    });

    // The maker scores nothing for the flag itself (only votes at the end).
    for (const row of rows) {
      const p = this.player(row.id);
      if (p) p.score += row.points;
    }
    const maker = this.player(this.makerId);
    if (maker)
      this.gallery.push({ id: this.makeId(), makerId: maker.id, maker: maker.name, round: this.round, svg: made.svg, title: made.title, answer: { ...made.answer }, votes: 0 });
    // Hints are for one flag: whoever guessed this one starts the next with them all off.
    for (const row of rows) {
      const p = this.player(row.id);
      if (p) p.hintsOn = { base: false, colors: false, emblem: false };
    }
    this.reveal = { rows };
    this.stage = 'reveal';
    this.guessDeadline = null;
    this.revealedAt = this.now();
    this.bump();
  }

  /**
   * A player taps Next on the reveal (after a short hold so nobody skips it by accident). It moves
   * on once more than 20% of the players here have tapped it (see nextNeeded). The host moves on at once.
   */
  next(id: string | null) {
    if (this.stage !== 'reveal') return;
    if (id !== null && !this.player(id)) throw new GameError("You're not in this game.");
    if (this.now() - this.revealedAt < this.revealHold) return;
    if (id === null) {
      this.nextTurn();
      return;
    }
    this.nextPresses.add(id);
    this.bump();
    this.checkNext();
  }

  private get nextNeeded(): number {
    return nextNeeded(this.players.filter((p) => p.connected).length);
  }

  /** Enough taps on Next (also after someone leaves, which can lower the number needed). */
  private checkNext() {
    if (this.stage === 'reveal' && this.nextPresses.size > 0 && this.nextPresses.size >= this.nextNeeded) this.nextTurn();
  }

  // ------------------------------------------------------------ best-flag vote

  /** Can this player vote for this flag? (Their own only if the lobby setting allows it.) */
  private canVoteFor(id: string, s: Shot): boolean {
    return this.settings.voteOwnFlag || s.makerId !== id;
  }

  /** The flags being voted on: all of them, or only the tied ones in a tie-break. */
  private ballot(): Shot[] {
    return this.tieBreak ? this.gallery.filter((s) => this.tieBreak!.includes(s.id)) : this.gallery;
  }

  /** How many flags this player can vote for (1 in a tie-break). */
  votesEach(id: string): number {
    const allowed = this.ballot().filter((s) => this.canVoteFor(id, s)).length;
    return Math.min(this.tieBreak ? 1 : votesFor(this.gallery.length), allowed);
  }

  /** The flags a player is voting for so far (they can change them until they press Done). */
  vote(id: string, ids: unknown) {
    if (this.stage !== 'vote') throw new GameError('Voting is closed.');
    if (!this.player(id)) throw new GameError("You're not in this game.");
    if (this.voteDone.has(id)) throw new GameError("You've already finished voting.");
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) throw new GameError('Pick some flags.');
    const list = [...new Set(ids as string[])];
    for (const g of list) {
      const shot = this.ballot().find((s) => s.id === g);
      if (!shot) throw new GameError(this.tieBreak ? "That flag isn't in the tie-break." : "That flag isn't in this game.");
      if (!this.canVoteFor(id, shot)) throw new GameError("You can't vote for your own flag.");
    }
    const max = this.votesEach(id);
    if (list.length > max) throw new GameError(`You only have ${max} vote${max === 1 ? '' : 's'}.`);
    this.votes.set(id, list);
    this.bump();
  }

  /** A player has finished voting. */
  doneVoting(id: string) {
    if (this.stage !== 'vote' || !this.player(id)) return;
    this.voteDone.add(id);
    this.bump();
    this.checkAllVoted();
  }

  /**
   * Players the vote waits for. The first round only waits for connected players; the tie-break
   * waits for everyone (until its timer), because phones that went to sleep after the first round
   * drop their connection, and the tie-break would otherwise end after just the first voter.
   */
  private voters() {
    return this.players.filter((p) => (this.tieBreak || p.connected) && this.votesEach(p.id) > 0);
  }

  private checkAllVoted() {
    if (this.stage !== 'vote') return;
    if (this.voters().every((p) => this.voteDone.has(p.id))) this.closeVote();
  }

  /** Votes for each flag on the ballot (including from players who never pressed Done). */
  private tally(): Map<Shot, number> {
    const count = new Map(this.ballot().map((s) => [s, 0]));
    for (const [voter, ids] of this.votes) {
      if (!this.player(voter)) continue;
      for (const g of ids) {
        const s = this.ballot().find((x) => x.id === g);
        if (s && this.canVoteFor(voter, s)) count.set(s, count.get(s)! + 1);
      }
    }
    return count;
  }

  /**
   * First round: each maker gets votePoint(flags) per vote. If flags tie for the most votes, a tie-break
   * round follows (only those flags, one vote each, no points per vote) unless `final` or nobody
   * could vote in it. The winner gets winnerPoints(flags); flags still tied after the tie-break get
   * tiePoints(flags) each. Vote points are never halved by the host's half points.
   */
  private closeVote(final = false) {
    if (this.stage !== 'vote') return;
    const count = this.tally();
    const most = Math.max(0, ...count.values());
    const top = most > 0 ? [...count.keys()].filter((s) => count.get(s) === most) : [];
    if (!this.tieBreak) {
      for (const s of this.gallery) {
        s.votes = count.get(s) ?? 0;
        const p = this.player(s.makerId);
        if (p) p.score += s.votes * votePoint(this.gallery.length);
      }
      if (top.length > 1 && !final) {
        this.tieBreak = top.map((s) => s.id);
        this.votes.clear();
        this.voteDone.clear();
        if (this.players.some((p) => p.connected && this.votesEach(p.id) > 0)) {
          // At least a minute: people may have put their phones down after the first round.
          this.voteDeadline = this.now() + Math.max(60, voteSeconds(top.length)) * 1000;
          this.bump();
          return;
        }
        this.tieBreak = null; // nobody could vote in it: the tie stands
      }
    }
    // A tie-break nobody voted in leaves every tied flag a winner.
    const winners = this.tieBreak && !top.length ? this.ballot() : top;
    const share = !winners.length ? 0 : winners.length === 1 ? winnerPoints(this.gallery.length) : tiePoints(this.gallery.length);
    for (const s of winners) {
      const p = this.player(s.makerId);
      if (p) p.score += share;
    }
    this.voteResult = { winners: winners.map((s) => s.id), winnerPoints: share, tieBreak: !!this.tieBreak };
    this.tieBreak = null;
    this.voteDeadline = null;
    this.stage = 'end';
    this.endedAt = this.now();
    this.bump();
  }

  /** The SVG of a gallery flag (served to the browsers as an image). */
  gallerySvg(id: string): string | null {
    return this.gallery.find((s) => s.id === id)?.svg ?? null;
  }

  // ------------------------------------------------------------ reactions

  /**
   * An emoji reaction from a player (or the host, id null). Returns the sender's name to show,
   * or null if it's dropped (not a reaction emoji, wrong time, or too soon after their last one).
   */
  react(id: string | null, emoji: unknown): string | null {
    if (typeof emoji !== 'string' || !REACTIONS.includes(emoji) || !REACT_STAGES.includes(this.stage)) return null;
    const p = id === null ? null : this.player(id);
    if (id !== null && !p) return null;
    const key = id ?? '#host';
    const last = this.lastReact.get(key) ?? -Infinity;
    if (this.now() - last < REACT_GAP_MS) return null;
    this.lastReact.set(key, this.now());
    return p ? p.name : 'Host';
  }

  // ------------------------------------------------------------ chat

  /** A chat message from a player (or the host, id null), any time. Returns it to send to everyone. */
  say(id: string | null, text: unknown): ChatMessage {
    const p = id === null ? null : this.player(id);
    if (id !== null && !p) throw new GameError("You're not in this game.");
    const clean = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT) : '';
    if (!clean) throw new GameError('Type a message first.');
    const key = id ?? '#host';
    if (this.now() - (this.lastChat.get(key) ?? -Infinity) < CHAT_GAP_MS) throw new GameError('Slow down a little.');
    this.lastChat.set(key, this.now());
    const m: ChatMessage = { id: ++this.chatId, from: id, name: p ? p.name : 'Host', host: id === null, text: clean, at: this.now() };
    this.chat.push(m);
    if (this.chat.length > CHAT_KEEP) this.chat.shift();
    return m;
  }

  // ------------------------------------------------------------ views

  viewFor(you: string | null): View {
    const isMaker = you !== null && you === this.makerId;
    const name = (code: string) => this.byCode.get(code)!.name;
    const ref = (code: string): FlagRef => ({ code, name: name(code) });
    // A gallery flag's parts (Flag art: every emblem flag, any number).
    const partsOf = (s: Shot): Pick<GalleryItem, 'parts' | 'emblems'> => ({
      parts: Object.fromEntries(ROLES.map((r) => [r, r === 'emblem' && !s.answer.emblem ? { code: '', name: 'No emblem' } : ref(s.answer[r])])) as Record<Role, FlagRef>,
      ...(s.emblems ? { emblems: s.emblems.map(ref) } : {}),
    });
    const players: PlayerView[] = this.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      half: p.half,
      hard: p.hard,
      hardLevel: p.hardLevel,
      hardSeconds: this.settings.hardSeconds[p.hardLevel],
      lookAlike: p.lookAlike,
      fewer: p.fewer,
      hintsOn: { ...p.hintsOn },
      connected: p.connected,
      locked: this.guesses.has(p.id),
      streaks: { ...p.streaks },
    }));
    const v: View = {
      code: this.code,
      stage: this.stage,
      version: this.version,
      turn: this.turn,
      round: this.round,
      rounds: this.totalRounds,
      settings: this.settings,
      players,
      you,
      makerId: this.makerId,
      flagCount: this.pool().length,
    };
    if (this.stage === 'lobby') {
      // How many flags each continent brings with the other settings as they are.
      const all = { ...this.settings, continentsOff: [] };
      const counts = Object.fromEntries(CONTINENTS.map((k) => [k, 0])) as Record<Continent, number>;
      for (const m of this.deps.index) {
        const k = continentOf(m.code);
        if (k && setAllowed(m.code, all) && isCanonical(m, this.byCode)) counts[k]++;
      }
      v.continentCounts = counts;
      // How many flags each region group brings (the other settings as they are).
      const allGroups = { ...this.settings, regions: true, regionGroupsOff: [] };
      const groupCounts = Object.fromEntries(REGION_GROUPS.map((k) => [k, 0])) as Record<RegionGroup, number>;
      for (const m of this.deps.index) {
        const k = regionGroup(m.code);
        if (k && setAllowed(m.code, allGroups) && isCanonical(m, this.byCode)) groupCounts[k]++;
      }
      v.regionGroupCounts = groupCounts;
    }
    const myHand = you ? this.hands.get(you) : undefined;
    if (this.stage === 'making' && myHand && (this.art ? !this.artDone.has(you!) : isMaker)) {
      const count = (r: Role, c: string) => (r === 'base' ? this.byCode.get(c)!.fieldColors : r === 'colors' ? majorColors(this.byCode.get(c)!.palette).length : undefined);
      v.hand = Object.fromEntries(ROLES.map((r) => [r, myHand[r].map((c) => ({ ...ref(c), colors: count(r, c) }))])) as Record<Role, FlagRef[]>;
    }
    if (this.stage === 'making' && this.art) v.artDone = [...this.artDone];
    if ((this.stage === 'guessing' || this.stage === 'reveal') && this.made) {
      v.svg = this.made.svg;
      // Extra hard: the phone hides the flag after a few seconds. Once that's long past (allowing for
      // the phone loading it), it isn't sent at all, so reloading the page doesn't show it again.
      if (this.stage === 'guessing' && you && this.made.hard.has(you) && !this.guesses.has(you)) {
        const { secs, level } = this.made.hard.get(you)!;
        v.extraHard = secs;
        v.extraHardLevel = level;
        const shownAt = this.made.shown.get(you);
        if (shownAt !== undefined) v.flagShown = true;
        if (this.made.peeked.has(you)) v.peeked = true;
        // Not until they tap Show the flag, and not once the 3, 2, 1 and their seconds are long past.
        else if (shownAt === undefined || this.now() - shownAt > (EXTRA_HARD_COUNTDOWN + secs + HARD_GRACE_SECONDS) * 1000) delete v.svg;
      }
      if (!this.settings.typing) v.options = (you && this.player(you) && you !== this.makerId ? this.optionsFor(you) : this.made.options.easy).map(name);
      const g = you ? this.guesses.get(you) : undefined;
      v.yourPicks = (g?.picks as Picks | undefined) ?? null; // locked-in guesses always have all three
      v.yourTyped = g?.typed ?? null;
      v.millisLeft = this.guessDeadline !== null ? Math.max(0, this.guessDeadline - this.now()) : null;
      if (this.stage === 'guessing' && you && !isMaker && this.player(you)) {
        const h = this.hintsFor(you);
        if (Object.keys(h).length) v.hints = h;
      }
    }
    if (this.stage === 'making') v.millisLeft = this.makeDeadline !== null ? Math.max(0, this.makeDeadline - this.now()) : null;
    const youP = you ? this.player(you) : undefined;
    if (youP) v.yourHintsOn = { ...youP.hintsOn };
    if (this.stage === 'reveal' && this.made && this.reveal) {
      v.reveal = {
        title: this.made.title,
        answers: Object.fromEntries(ROLES.map((r) => [r, ref(this.made!.answer[r])])) as Record<Role, FlagRef>,
        rows: this.reveal.rows,
      };
      v.millisUntilNext = Math.max(0, this.revealHold - (this.now() - this.revealedAt));
      const { maker, newRound } = this.upNext();
      const next: NextView = {
        pressed: [...this.nextPresses].filter((id) => this.player(id)).length,
        needed: this.nextNeeded,
        youPressed: !!you && this.nextPresses.has(you),
        makerId: maker?.id ?? null,
        maker: maker?.name ?? null,
        newRound,
        then: maker ? 'make' : this.voteComing() ? 'vote' : 'end',
      };
      v.next = next;
    }
    // Waiting while someone makes a flag: the flags made so far, to look through.
    if (this.stage === 'making' && you && !isMaker && !this.art)
      v.gallery = this.gallery.map((s): GalleryItem => ({
        id: s.id, title: s.title, round: s.round, img: `/g/${this.code}/${s.id}.svg`, yours: s.makerId === you, maker: s.maker,
        ...partsOf(s),
      }));
    if (this.stage === 'vote' || this.stage === 'end') {
      const voting = this.stage === 'vote';
      const winners = new Set(this.voteResult?.winners ?? []);
      v.gallery = (voting ? this.ballot() : this.gallery).map((s): GalleryItem => {
        const item: GalleryItem = { id: s.id, title: s.title, round: s.round, img: `/g/${this.code}/${s.id}.svg`, yours: s.makerId === you };
        if (!voting) {
          item.maker = s.maker;
          Object.assign(item, partsOf(s));
          if (this.voteResult) {
            item.votes = s.votes;
            item.winner = winners.has(s.id);
          }
        }
        return item;
      });
      if (voting) {
        const voters = this.voters();
        v.vote = {
          votesEach: you ? this.votesEach(you) : 0,
          yourVotes: (you && this.votes.get(you)) || [],
          done: !!you && this.voteDone.has(you),
          doneCount: voters.filter((p) => this.voteDone.has(p.id)).length,
          voters: voters.length,
          millisLeft: Math.max(0, (this.voteDeadline ?? this.now()) - this.now()),
          tieBreak: !!this.tieBreak,
          flags: this.gallery.length,
        };
      } else {
        v.voteResult = this.voteResult;
        v.millisUntilAgain = Math.max(0, this.endHold - (this.now() - this.endedAt));
      }
    }
    return v;
  }
}

/** Extra hard: how long after the flag goes out it may still be sent to a phone that (re)loads (slow phones, a dropped connection). */
const HARD_GRACE_SECONDS = 7;

/** The lobby's flag set switches. */
const FLAG_SETS = ['countries', 'territories', 'regions', 'orgs', 'war'] as const;

export interface PartPlay {
  right: boolean;
  peeked: boolean; // showed the flag again (extra hard)
  hardLevel: number | null; // extra hard level, or null
  lookAlike: boolean; // harder multiple choice
  fewer: boolean; // 4 options
  hinted: boolean;
  first: boolean;
  streak: boolean; // on a paying streak
}

/**
 * One part's points (before the host's half points). Right: GUESS_POINT, or PEEK_POINT after showing the
 * flag again (and then no extra hard bonus), plus extra hard and hard options bonuses, first and streak
 * points, less 4 options and a hint. Wrong: 0. Every amount is a whole or half number: never rounded.
 */
export function partScore(x: PartPlay): number {
  if (!x.right) return 0;
  return (
    (x.peeked ? PEEK_POINT : GUESS_POINT) +
    (x.hardLevel !== null && !x.peeked ? extraHardBonus(x.hardLevel) : 0) +
    (x.lookAlike ? LOOK_ALIKE_BONUS : 0) -
    (x.fewer ? FEWER_PENALTY : 0) -
    (x.hinted ? HINT_PENALTY : 0) +
    (x.first ? FIRST_PART_POINT : 0) +
    (x.streak ? STREAK_POINTS : 0)
  );
}

/** The share of guessing points a player keeps: half with the host's handicap, else all. Votes aren't halved. */
function pointShare(p: Player): number {
  return p.half ? 0.5 : 1;
}

function noStreaks(): Record<Role, number> {
  return { base: 0, colors: 0, emblem: 0 };
}

/** A flag that isn't a rectangle (Nepal base): screens show it without a white box behind. */

/** Renames every id in the SVG so the flag codes inside them ("us-a") don't give the answer away. */
export function scrubIds(svg: string): string {
  const map = new Map<string, string>();
  const rename = (id: string) => {
    if (!map.has(id)) map.set(id, `i${map.size}`);
    return map.get(id)!;
  };
  for (const m of svg.matchAll(/\sid="([^"]+)"/g)) rename(m[1]);
  return svg
    .replace(/(\sid=")([^"]+)(")/g, (_, a, id, b) => a + rename(id) + b)
    .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${map.get(id) ?? id})`)
    .replace(/(href=")#([^"]+)(")/g, (_, a, id, b) => `${a}#${map.get(id) ?? id}${b}`);
}

