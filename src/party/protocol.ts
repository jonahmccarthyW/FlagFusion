// Messages between the party server and the browsers (host laptop + phones).

import type { Placement } from '../fusion';

export type Stage = 'lobby' | 'making' | 'guessing' | 'reveal' | 'end';
export type Difficulty = 'easy' | 'hard';
export type Role = 'base' | 'colors' | 'emblem';
export const ROLES: Role[] = ['base', 'colors', 'emblem'];
export const ROLE_NAME: Record<Role, string> = { base: 'Base', colors: 'Colours', emblem: 'Emblem' };

/**
 * Streaks, like the trivia game but per part: once you've got the same part (say, the emblem)
 * right STREAK_LENGTH times in a row, each further right answer for that part earns STREAK_POINTS
 * extra. Getting that part wrong (or not guessing) resets it; other parts don't matter.
 */
export const STREAK_LENGTH = 3;
export const STREAK_POINTS = 1;

export interface Settings {
  // Each round = one turn as maker for every player. Easy rounds are played first, then hard.
  // Hard rounds give multiple-choice options that look like the real answers.
  easyRounds: number;
  hardRounds: number;
  typing: boolean; // no multiple choice: guessers type the country names
  territories: boolean;
  regions: boolean;
  orgs: boolean;
  sweetSpot: boolean; // optional mode: maker scores 2 per part some-but-not-all guessers got right (else 0)
  guessSeconds: number; // 0 = no timer
}

export const DEFAULT_SETTINGS: Settings = {
  easyRounds: 1,
  hardRounds: 1,
  typing: false,
  territories: false,
  regions: false,
  orgs: false,
  sweetSpot: false,
  guessSeconds: 60,
};

export interface FlagRef {
  code: string;
  name: string;
  colors?: number; // in the maker's hand: how many main colours it has (base and colours must match)
}

export interface PlayerView {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  locked: boolean; // has locked in a guess this turn
  streaks: Record<Role, number>; // right in a row, per part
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
  first: Role[]; // parts they were the first to get right (+1 each)
  auto: boolean; // didn't lock in: what they had picked when time ran out
  streaks: Record<Role, number>; // after this turn
  streakBonus: Role[]; // parts whose streak earned extra points this turn
}

export interface RevealView {
  answers: Record<Role, FlagRef>;
  rows: RevealRow[];
  makerPoints: number;
}

export interface View {
  code: string;
  stage: Stage;
  version: number;
  turn: number; // counts up every turn, for spotting a new screen
  round: number;
  rounds: number; // total
  difficulty: Difficulty;
  settings: Settings;
  players: PlayerView[];
  you: string | null; // player id, null for the host
  makerId: string | null;
  hand?: Record<Role, FlagRef[]>; // maker only, while making
  svg?: string; // the fused flag (guessing and reveal)
  options?: string[]; // country names to pick from (not in typing mode)
  yourPicks?: Picks | null;
  yourTyped?: Typed | null;
  millisLeft?: number | null; // guess timer
  reveal?: RevealView;
  millisUntilNext?: number;
  flagCount: number; // flags in play with these settings
}

// ---------------------------------------------------------------- browser -> server

export type ClientMsg =
  | { t: 'host-create' }
  | { t: 'host-resume'; code: string; token: string }
  | { t: 'settings'; settings: Partial<Settings> }
  | { t: 'start' }
  | { t: 'kick'; id: string }
  | { t: 'skip' }
  | { t: 'end' }
  | { t: 'again' }
  | { t: 'join'; code: string; name: string; token?: string; device?: string }
  | { t: 'make'; base: string; colors: string; emblem: string; places: Placement[] } // one per emblem
  | { t: 'guess'; picks?: Picks; typed?: Typed }
  | { t: 'draft'; picks?: Partial<Picks>; typed?: Partial<Typed> } // picks so far, used if time runs out
  | { t: 'next' }
  | { t: 'leave' };

// ---------------------------------------------------------------- server -> browser

export type ServerMsg =
  | { t: 'hosting'; code: string; token: string; joinUrl: string; qrSvg: string }
  | { t: 'joined'; code: string; id: string; token: string }
  | { t: 'state'; view: View }
  | { t: 'error'; message: string; fatal?: boolean };
