// Messages between the party server and the browsers (host laptop + phones).

import type { Continent } from '../continents';
import type { RegionGroup } from '../extraflags';
import type { Placement } from '../fusion';

export type Stage = 'lobby' | 'making' | 'guessing' | 'reveal' | 'vote' | 'end';
export type Difficulty = 'easy' | 'hard';
export type Role = 'base' | 'colors' | 'emblem';
export const ROLES: Role[] = ['base', 'colors', 'emblem'];
export const ROLE_NAME: Record<Role, string> = { base: 'Base', colors: 'Colours', emblem: 'Emblem' };

// Points. Every amount is a whole number or a half, so a total always ends in .0 or .5 and the host's
// half points (halves a player's guessing points) always gives a step of 0.25. Nothing is ever rounded.
export const GUESS_POINT = 4; // per part right
export const FIRST_PART_POINT = 1; // first to lock in a right answer for that part (when 2+ people guessed)

/**
 * Streaks, like the trivia game but per part: once you've got the same part (say, the emblem)
 * right STREAK_LENGTH times in a row, each further right answer for that part earns STREAK_POINTS
 * extra. Getting that part wrong (or not guessing) resets it; other parts don't matter.
 */
export const STREAK_LENGTH = 3;
export const STREAK_POINTS = 2;

/**
 * Hints, per part, whenever a player wants them: switched on in the lobby, while waiting, or while
 * guessing (then it shows at once). They're for one flag: all off again after it. A right part you had a
 * hint for scores HINT_PENALTY less (first and streak points aren't touched). Colours: a pie chart of the
 * colours flag's colours. Base: the base flag, tiny and blurry. Emblem: the emblem's own flag, tiny
 * and blurry.
 */
export const HINT_PENALTY = 1;

/**
 * Best-flag vote (after the last round): everyone votes for the coolest-looking flags. The points grow
 * with the number of flags made this game: a flag's maker gets votePoint(flags) per vote, the winner
 * winnerPoints(flags), and flags still tied after the tie-break tiePoints(flags) each (nothing is split).
 */
export const VOTE_PER_FLAG = 0.5;
export const WINNER_PER_FLAG = 1.5;
export const TIE_PER_FLAG = 1;
export const votePoint = (flags: number) => VOTE_PER_FLAG * flags;
export const winnerPoints = (flags: number) => WINNER_PER_FLAG * flags;
export const tiePoints = (flags: number) => TIE_PER_FLAG * flags;
// Extra hard mode and hard options: each player switches them for themselves while waiting, or the
// host does, and they count from the next flag. Extra hard: the flag shows for a few seconds (each
// player picks a level, EXTRA_HARD_BONUS; the host sets each level's seconds), then hides; the shorter, the bigger the bonus. They can
// show it again: then no extra hard bonus, and a right part scores PEEK_POINT (first and streak stay). Hard options: the multiple-choice
// names are look-alikes of the answers instead of random. Bonuses are per right part and add up.
// Three levels, slowest first. Each level's seconds are a host setting (hardSeconds); its bonus is fixed.
export const EXTRA_HARD_BONUS = [2, 3, 4];
export const DEFAULT_HARD_SECONDS = [3, 1, 0.2];
export const EXTRA_HARD_DEFAULT_LEVEL = 0;
/** Extra hard: the flag isn't shown straight away. The player taps Show the flag, a 3, 2, 1 counts down, then it shows. */
export const EXTRA_HARD_COUNTDOWN = 3;
export const PEEK_POINT = 2; // a right part after showing the flag again (instead of GUESS_POINT)
/** Extra hard bonus per right part for showing the flag this many seconds. */
export const extraHardBonus = (level: number) => EXTRA_HARD_BONUS[level] ?? EXTRA_HARD_BONUS[0];
export const LOOK_ALIKE_BONUS = 0.5;
/** Easier: pick from 4 names instead of 8, and each right part scores this much less. */
export const FEWER_OPTIONS = 4;
export const FEWER_PENALTY = 0.5;

export const MAX_TITLE = 40; // a flag's funny name
export const MAX_CHAT = 200; // a chat message

/** Emoji anyone can send during reveals, the vote and the final scores (same as the trivia quiz). */
export const REACTIONS = ['👍', '😂', '😮', '🔥', '👏', '😢', '❤️', '🤯'];

/** Guess the flag (the normal game: one maker, everyone guesses) or Flag art (everyone makes at once, then a vote). */
export type GameMode = 'guess' | 'art';

export interface Settings {
  mode: GameMode;
  hardSeconds: number[]; // extra hard: how long the flag shows at each level (slowest first), host only
  // Each round = one turn as maker for every player. Easy rounds are played first, then hard.
  // Hard rounds give multiple-choice options that look like the real answers.
  rounds: number; // each player makes one flag per round
  typing: boolean; // no multiple choice: guessers type the country names
  // Which kinds of flag are in play (see src/sets.ts); at least one stays on.
  countries: boolean;
  territories: boolean;
  regions: boolean;
  orgs: boolean;
  war: boolean; // navy flags (naval ensigns)
  guessSeconds: number; // 0 = no timer
  makeSeconds: number; // time to make a flag, 0 = no timer (when it runs out the flag is sent as it is)
  bestFlagVote: boolean; // vote for the coolest flag at the end (the gallery is shown either way)
  voteOwnFlag: boolean; // players may vote for their own flags too
  emblemsOnFlag: boolean; // makers can't move or resize an emblem off the edge of the flag
  emblemTransforms: boolean; // makers can mirror, rotate and stretch emblems
  hideNames: boolean; // country names written on emblems (REPUBLICA DEL PARAGUAY, MAYOTTE...) are left out
  continentsOff: Continent[]; // flags from these continents are left out (anyone in the lobby can change it)
  regionGroupsOff: RegionGroup[]; // regions from these countries are left out while Regions is on (anyone in the lobby)
}

/** Settings anyone in the lobby can change, not only the host (continents too, with their own message). */
export const PLAYER_SETTINGS = ['rounds', 'emblemTransforms', 'countries', 'territories', 'regions', 'orgs', 'war', 'regionGroupsOff', 'bestFlagVote', 'voteOwnFlag'] as const satisfies readonly (keyof Settings)[];

export const DEFAULT_SETTINGS: Settings = {
  mode: 'guess',
  hardSeconds: [...DEFAULT_HARD_SECONDS],
  rounds: 2,
  typing: false,
  countries: true,
  territories: false,
  regions: false,
  orgs: false,
  war: false,
  guessSeconds: 60,
  makeSeconds: 60,
  bestFlagVote: true,
  voteOwnFlag: true,
  emblemsOnFlag: false,
  emblemTransforms: false,
  hideNames: false,
  continentsOff: [],
  regionGroupsOff: [],
};

export interface FlagRef {
  code: string;
  name: string;
  colors?: number; // in the maker's hand: how many main colours it has (base and colours must match)
}

/** Your hints for this flag (only ever sent to you). */
export interface Hints {
  colors?: { c: string; a: number }[]; // the colours flag's main colours and how much of it each covers (adds up to 1)
  base?: string; // the base flag as a 16x12 RGB picture, base64
  emblem?: string; // the emblem's own flag as a 16x12 RGB picture, base64 (like base)
}

export interface PlayerView {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  locked: boolean; // has locked in a guess this turn
  streaks: Record<Role, number>; // right in a row, per part
  half: boolean; // handicap from the host: earns half points
  hard: boolean; // extra hard mode: flag shows for hardSeconds, then a bonus per right part (from the next flag on)
  hardLevel: number; // their extra hard level (0 = slowest, EXTRA_HARD_BONUS)
  hardSeconds: number; // ...and its seconds (settings.hardSeconds)
  lookAlike: boolean; // hard options: look-alike multiple-choice names, +LOOK_ALIKE_BONUS per right part (from the next flag on)
  fewer: boolean; // easier: FEWER_OPTIONS names to pick from, -FEWER_PENALTY per right part (switched on mid-flag: at once)
  hintsOn: Record<Role, boolean>; // hints switched on (the host sees these for its Hints button)
}

export type Picks = Record<Role, number>; // option indexes (multiple choice)
export type Typed = Record<Role, string>; // what was typed (typing mode)

export interface RevealRow {
  id: string;
  name: string;
  picks: Record<Role, string> | null; // names they picked or typed, null = no guess
  pickCodes: Record<Role, string | null> | null; // the flag each pick means (null: blank, or typed name not recognised)
  correct: Record<Role, boolean>;
  points: number;
  first: Role[]; // parts they were the first to get right (FIRST_PART_POINT each)
  auto: boolean; // didn't lock in: what they had picked when time ran out
  streaks: Record<Role, number>; // after this turn
  streakBonus: Role[]; // parts whose streak earned extra points this turn
  hinted: Role[]; // parts they had a hint for (a right one scored HINT_PENALTY less)
  hard: boolean; // guessed this flag in extra hard mode (bonus already in points)
  hardLevel: number; // at this level
  hardSeconds: number; // ...showing the flag this long
  peeked: boolean; // showed the flag again (no extra hard bonus, right parts worth PEEK_POINT)
  lookAlike: boolean; // guessed this flag with hard (look-alike) options (bonus already in points)
  fewer: boolean; // guessed this flag from FEWER_OPTIONS names (penalty already in points)
  half: boolean; // had the half-points handicap when this flag was scored (already in points)
}

export interface RevealView {
  title: string; // the flag's funny name
  answers: Record<Role, FlagRef>;
  rows: RevealRow[];
}

/** A flag made this game, for the gallery at the end. */
export interface GalleryItem {
  id: string;
  title: string;
  round: number;
  img: string; // URL of its SVG on the party server
  yours: boolean; // made by the player viewing it
  maker?: string; // name; hidden during the vote
  parts?: Record<Role, FlagRef>; // hidden during the vote
  emblems?: FlagRef[]; // Flag art: every emblem flag used (any number), instead of parts.emblem
  votes?: number; // after the vote
  winner?: boolean;
}

export interface VoteView {
  votesEach: number; // how many flags you can vote for
  yourVotes: string[]; // gallery ids
  done: boolean; // you pressed Done
  doneCount: number;
  voters: number; // connected players who have votes to give
  millisLeft: number;
  tieBreak: boolean; // second round: only the flags that tied, one vote each
  flags: number; // flags made this game (vote points grow with it)
}

export interface VoteResult {
  winners: string[]; // gallery ids with the most votes (several if tied, none if nobody voted)
  winnerPoints: number; // what each winner got: winnerPoints(flags), or tiePoints(flags) each if still tied
  tieBreak?: boolean; // decided by a tie-break round
}

/** The reveal's Next button: it takes more than 20% of the players tapping it to move on. */
export interface NextView {
  pressed: number; // players who have tapped Next
  needed: number; // taps it takes
  youPressed: boolean;
  makerId: string | null; // who makes the next flag (null: no more flags)
  maker: string | null; // their name
  newRound: boolean; // the next flag starts a new round
  then: 'make' | 'vote' | 'end'; // what Next leads to
}

/** A line in the room chat (like the trivia quiz). */
export interface ChatMessage {
  id: number; // counts up
  from: string | null; // player id, null for the host
  name: string;
  host: boolean;
  text: string;
  at: number; // when it was sent (ms)
}

export interface View {
  code: string;
  stage: Stage;
  version: number;
  turn: number; // counts up every turn, for spotting a new screen
  round: number;
  rounds: number; // total
  settings: Settings;
  players: PlayerView[];
  you: string | null; // player id, null for the host
  makerId: string | null;
  hand?: Record<Role, FlagRef[]>; // maker only, while making (Flag art: every player who hasn't sent their flag yet)
  artDone?: string[]; // Flag art, while making: players who have sent this round's flag
  svg?: string; // the fused flag (guessing and reveal)
  options?: string[]; // country names to pick from (not in typing mode)
  yourPicks?: Picks | null;
  yourTyped?: Typed | null;
  millisLeft?: number | null; // make timer while making, guess timer while guessing
  hints?: Hints; // yours, while guessing
  extraHard?: number; // you guess this flag in extra hard mode: it hides after this many seconds (and svg is left out once that's long past, unless you showed it again)
  peeked?: boolean; // you showed the flag again (extra hard)
  extraHardLevel?: number; // ...at this level (its bonus: EXTRA_HARD_BONUS)
  flagShown?: boolean; // extra hard: you've tapped Show the flag (svg is only sent from then, for a short while)
  yourHintsOn?: Record<Role, boolean>; // your hint switches (for one flag)
  reveal?: RevealView;
  millisUntilNext?: number;
  next?: NextView; // reveal
  millisUntilAgain?: number; // end: Play again works after this (so a tap meant for the vote doesn't hit it)
  flagCount: number; // flags in play with these settings
  regionGroupCounts?: Record<RegionGroup, number>; // lobby: flags each region group adds
  continentCounts?: Record<Continent, number>; // lobby: flags each continent adds (with the other settings)
  gallery?: GalleryItem[]; // vote and end; also while someone makes a flag (the flags made so far, for the others)
  vote?: VoteView; // vote
  voteResult?: VoteResult | null; // end (null: there was no vote)
}

// ---------------------------------------------------------------- browser -> server

export type ClientMsg =
  | { t: 'host-create' }
  | { t: 'host-resume'; code: string; token: string }
  | { t: 'host-code'; code: string } // host, in the lobby: the room's new code (5 letters)
  | { t: 'settings'; settings: Partial<Settings> }
  | { t: 'start' }
  | { t: 'continent'; continent: Continent; on: boolean } // host or any player, in the lobby
  | { t: 'kick'; id: string }
  | { t: 'half'; id: string; on: boolean } // host: this player earns half points
  | { t: 'hints-all'; id: string; on: boolean } // host: all of that player's hints on or off
  | { t: 'hint'; role: Role; on: boolean } // a player: their hint for that part on or off (on while guessing: shows at once)
  | { t: 'look-alike'; id: string; on: boolean } // host for anyone, a player for themselves: hard options from the next flag
  | { t: 'fewer'; id: string; on: boolean } // host for anyone, a player for themselves: 4 options (on: at once, even mid-flag; off: from the next flag)
  | { t: 'hard'; id: string; on: boolean; level?: number } // host for anyone, a player for themselves: extra hard mode from the next flag; level: 0-2 (EXTRA_HARD_BONUS), set by the player or the host
  | { t: 'show-flag' } // extra hard, while guessing: start the 3, 2, 1 and show the flag for their seconds
  | { t: 'peek' } // extra hard, while guessing: show the flag again (no extra hard bonus, right parts worth PEEK_POINT)
  | { t: 'skip' }
  | { t: 'end' }
  | { t: 'again' }
  | { t: 'join'; code: string; name: string; token?: string; device?: string }
  | { t: 'make'; base: string; colors: string; emblem: string | string[]; places: Placement[]; title?: string } // one place per emblem (Flag art: a list of emblem flags, any number)
  | { t: 'guess'; picks?: Picks; typed?: Typed }
  | { t: 'draft'; picks?: Partial<Picks>; typed?: Partial<Typed> } // picks so far, used if time runs out
  | { t: 'make-draft'; base?: string; colors?: string; emblem?: string | string[]; places?: Placement[]; title?: string } // the maker's flag so far, sent if time runs out
  | { t: 'next' }
  | { t: 'vote'; ids: string[] } // the flags you're voting for so far
  | { t: 'vote-done' }
  | { t: 'end-vote' } // host
  | { t: 'react'; emoji: string }
  | { t: 'chat'; text: string } // host or any player, any time
  | { t: 'leave' };

// ---------------------------------------------------------------- server -> browser

export type ServerMsg =
  | { t: 'hosting'; code: string; token: string; joinUrl: string; qrSvg: string; lanUrl?: string } // lanUrl: also shown when joinUrl is the online one
  | { t: 'joined'; code: string; id: string; token: string }
  | { t: 'state'; view: View }
  | { t: 'reaction'; emoji: string; name: string; id: string | null } // id: who sent it (null: the host)
  | { t: 'chat'; messages: ChatMessage[]; history?: boolean } // history: the log so far, sent on joining (not new)
  | { t: 'error'; message: string; fatal?: boolean };
