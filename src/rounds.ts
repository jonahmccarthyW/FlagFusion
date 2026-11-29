// Picking the multiple-choice options for a round.

import { colorDist, confusable, type FusionKind, majorColors } from './fusion';
import type { FlagMeta } from './types';

function similarity(a: FlagMeta, b: FlagMeta): number {
  // lower = more similar colours
  const ma = majorColors(a.palette), mb = majorColors(b.palette);
  if (!ma.length || !mb.length) return 999;
  const d = ma.reduce((s, p) => s + Math.min(...mb.map((q) => colorDist(p.c, q.c))), 0) / ma.length;
  return d + Math.abs(ma.length - mb.length) * 30;
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The answer plus 3 wrong choices. Two wrong choices have similar colours (so it isn't too easy),
 * one is random. Flags that would also be a correct answer are never offered.
 */
export function makeOptions(
  answer: FlagMeta,
  exclude: Set<string>,
  kind: FusionKind,
  role: 'a' | 'b',
  index: FlagMeta[],
  rand: () => number = Math.random,
): FlagMeta[] {
  const avoid = confusable(kind, role, answer, index);
  const byCode = new Map(index.map((m) => [m.code, m]));
  const pool = index.filter((m) => m.code !== answer.code && !exclude.has(m.code) && !avoid.has(m.code) && isCanonical(m, byCode));
  const close = [...pool].sort((x, y) => similarity(answer, x) - similarity(answer, y)).slice(0, 20);
  const chosen: FlagMeta[] = [];
  const clash = (m: FlagMeta) => chosen.some((c) => c.code === m.code || c.twins.includes(m.code) || c.name === m.name);
  for (const m of shuffle(close, rand)) {
    if (chosen.length >= 2) break;
    if (!clash(m)) chosen.push(m);
  }
  for (let guard = 0; chosen.length < 3 && guard < 500; guard++) {
    const m = pool[Math.floor(rand() * pool.length)];
    if (!clash(m)) chosen.push(m);
  }
  return shuffle([answer, ...chosen], rand);
}

/** Of a group of look-alike flags (France, Réunion, Mayotte...), only the best-known one starts rounds. */
export function isCanonical(m: FlagMeta, byCode: Map<string, FlagMeta>): boolean {
  const group = [m, ...m.twins.map((c) => byCode.get(c)).filter((x): x is FlagMeta => !!x)];
  const best = group.reduce((x, y) => (y.name.length < x.name.length || (y.name.length === x.name.length && y.code < x.code) ? y : x));
  return best === m;
}
