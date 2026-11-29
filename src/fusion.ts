// Builds a fused flag from two flags' parts. Pure functions: works in the browser and in Node.

import type { Box, FlagData, FlagMeta, Group, Leaf, PaletteEntry } from './types';

export const W = 640;
export const H = 480;

export type FusionKind = 'colors' | 'emblem' | 'canton';

export const KIND_TEXT: Record<FusionKind, { a: string; b: string; hint: string }> = {
  colors: { a: 'Which flag gives the pattern?', b: 'Which flag gives the colors?', hint: "One flag's pattern, painted in another flag's colors" },
  emblem: { a: 'Which flag is the base?', b: 'Which flag is the emblem from?', hint: "One flag's emblem on another flag" },
  canton: { a: 'Which flag is the base?', b: 'Which flag is the corner from?', hint: "One flag's corner (canton) on another flag" },
};

const boxArea = (b: Box) => (b[2] * b[3]) / (W * H);
const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

function rgb(c: string): [number, number, number] {
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}
export function colorDist(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/**
 * Text replacer that swaps colours. Shades within a hair of a mapped colour count as that colour
 * (flags sometimes use #000001 next to #000000, or #fefefe next to #ffffff).
 */
export function recolorer(map: Map<string, string>): (s: string) => string {
  const sources = [...map.keys()];
  const cache = new Map<string, string>();
  return (s) =>
    s.replace(/#[0-9a-f]{6}/g, (c) => {
      let out = cache.get(c);
      if (out === undefined) {
        let best = '', bestD = 13;
        for (const k of sources) {
          const d = colorDist(c, k);
          if (d < bestD) { bestD = d; best = k; }
        }
        out = best ? map.get(best)! : c;
        cache.set(c, out);
      }
      return out;
    });
}

/** Same set of main colours (Poland / Indonesia / Monaco)? */
export function samePalette(a: FlagMeta, b: FlagMeta): boolean {
  const ma = majorColors(a.palette), mb = majorColors(b.palette);
  const covered = (x: PaletteEntry[], y: PaletteEntry[]) => x.every((p) => y.some((q) => colorDist(p.c, q.c) < 70));
  return covered(ma, mb) && covered(mb, ma);
}

/** Flags that would also be a correct answer for this question, so they can't be wrong choices. */
export function confusable(kind: FusionKind, role: 'a' | 'b', answer: FlagMeta, index: FlagMeta[]): Set<string> {
  const out = new Set(answer.twins);
  const list =
    kind === 'colors' ? (role === 'a' ? answer.layoutTwins : index.filter((m) => samePalette(answer, m)).map((m) => m.code))
    : kind === 'emblem' ? (role === 'a' ? answer.baseTwins : answer.emblemTwins)
    : role === 'a' ? answer.baseTwins : answer.cantonTwins;
  list.forEach((c) => out.add(c));
  // and anything that lists the answer the other way round
  for (const m of index) {
    const back =
      kind === 'colors' ? (role === 'a' ? m.layoutTwins : []) : kind === 'emblem' ? (role === 'a' ? m.baseTwins : m.emblemTwins) : role === 'a' ? m.baseTwins : m.cantonTwins;
    if (back.includes(answer.code)) out.add(m.code);
  }
  return out;
}

/** Colours that cover a real part of the flag, biggest first. */
export function majorColors(palette: PaletteEntry[]): PaletteEntry[] {
  return palette.filter((p) => p.a >= 0.03);
}

/** Can flag A (base) be fused with flag B (donor) this way? Uses only the summary data. */
export function canFuse(kind: FusionKind, A: FlagMeta, B: FlagMeta): boolean {
  if (A.code === B.code || A.twins.includes(B.code)) return false;
  switch (kind) {
    case 'colors': {
      const ma = majorColors(A.palette), mb = majorColors(B.palette);
      if (ma.length < 2 || mb.length < ma.length) return false;
      // Most colours must actually change, otherwise B is invisible.
      const changed = ma.filter((p, i) => colorDist(p.c, mb[i].c) > 90).length;
      if (changed < Math.ceil(ma.length / 2) + (ma.length === 2 ? 1 : 0)) return false;
      // B's colours must not simply be A's colours in another order.
      const same = mb.slice(0, ma.length).every((q) => ma.some((p) => colorDist(p.c, q.c) < 60));
      return !same;
    }
    case 'emblem':
      // A must still be recognisable without its emblem (not Japan / Bangladesh / Saint Lucia).
      if (!B.emblem || boxArea(B.emblem) < 0.01 || A.fieldColors < 2) return false;
      if (A.emblem) return boxArea(A.emblem) >= 0.004;
      // No emblem on A: B's emblem goes where it was on B, and must not land on A's corner.
      return !(A.canton && overlaps(A.canton, B.emblem));
    case 'canton':
      if (!B.canton) return false;
      if (A.canton) return true;
      return A.striped && !A.emblems.some((e) => overlaps(e, B.canton!));
  }
}

function place(markup: string, from: Box, to: Box, keepAspect: boolean): string {
  let sx = to[2] / from[2], sy = to[3] / from[3];
  let tx = to[0], ty = to[1];
  if (keepAspect) {
    const s = Math.min(sx, sy);
    tx += (to[2] - from[2] * s) / 2;
    ty += (to[3] - from[3] * s) / 2;
    sx = sy = s;
  }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return `<g transform="translate(${r(tx)} ${r(ty)}) scale(${r(sx)} ${r(sy)}) translate(${r(-from[0])} ${r(-from[1])})">${markup}</g>`;
}

export function svgDoc(defs: string, body: string, width = W, height = H): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${width}" height="${height}" preserveAspectRatio="none"><defs>${defs}</defs>${body}</svg>`;
}

/** The plain flag rebuilt from its parts. */
export function flagSvg(F: FlagData, width = W, height = H): string {
  return svgDoc(F.defs, F.leaves.map((l) => l.m).join(''), width, height);
}

export interface FuseResult {
  svg: string; // the fused flag
  base: string; // flag A with the replaced part taken out (to check the new part is visible)
  box: Box; // where the new part went
}

/** Returns the fused flag as a complete SVG document. */
export function fuse(kind: FusionKind, A: FlagData, B: FlagData, width = W, height = H): string {
  return fuseDetail(kind, A, B, width, height).svg;
}

export function fuseDetail(kind: FusionKind, A: FlagData, B: FlagData, width = W, height = H): FuseResult {
  switch (kind) {
    case 'colors': {
      const ma = majorColors(A.palette), mb = majorColors(B.palette);
      const recolor = recolorer(new Map(ma.map((p, i) => [p.c, mb[i].c])));
      const svg = svgDoc(recolor(A.defs), A.leaves.map((l) => recolor(l.m)).join(''), width, height);
      return { svg, base: flagSvg(A, width, height), box: [0, 0, W, H] };
    }
    case 'emblem': {
      const bg = B.groups[B.primary];
      const emblem = bg.leaves.map((i) => B.leaves[i].m).join('');
      const target = A.primary >= 0 ? A.groups[A.primary].b : bg.b;
      const base = A.leaves.filter((l) => A.primary < 0 || l.g !== A.primary).map((l) => l.m).join('');
      return {
        svg: svgDoc(A.defs + B.defs, base + place(emblem, bg.b, target, true), width, height),
        base: svgDoc(A.defs, base, width, height),
        box: target,
      };
    }
    case 'canton': {
      const bc = B.canton!;
      const pieces =
        (bc.bg ? `<rect x="${bc.b[0]}" y="${bc.b[1]}" width="${bc.b[2]}" height="${bc.b[3]}" fill="${bc.bg}"/>` : '') +
        bc.leaves.map((i) => B.leaves[i].m).join('');
      const target = A.canton ? A.canton.b : bc.b;
      const base = A.leaves.filter((l) => !l.c).map((l) => l.m).join('');
      const clip = `<svg x="${bc.b[0]}" y="${bc.b[1]}" width="${bc.b[2]}" height="${bc.b[3]}" viewBox="${bc.b.join(' ')}" overflow="hidden">${pieces}</svg>`;
      return {
        svg: svgDoc(A.defs + B.defs, base + place(clip, bc.b, target, false), width, height),
        base: flagSvg(A, width, height),
        box: target,
      };
    }
  }
}

// ---------------------------------------------------------------- emblems (a flag can have several: Kiribati's bird and sun)

/**
 * The emblem groups that count as "the flag's emblems", main one first: every group big enough to
 * see, on the same side of the canton as the main one (so Union Jack bits never come along, but the
 * US stars do, being the US flag's only emblem).
 */
export function emblemGroupsOf(groups: Group[], leaves: Leaf[], primary: number): number[] {
  if (primary < 0) return [];
  const inCanton = (gi: number) => groups[gi].leaves.every((i) => leaves[i].c);
  const side = inCanton(primary);
  const rest = groups.map((_, gi) => gi).filter((gi) => gi !== primary && boxArea(groups[gi].b) >= 0.001 && inCanton(gi) === side);
  return [primary, ...rest];
}

export function emblemGroups(F: FlagData): number[] {
  return emblemGroupsOf(F.groups, F.leaves, F.primary);
}

/** Box around all of a flag's emblems. */
export function emblemsBox(F: FlagData): Box {
  const boxes = emblemGroups(F).map((gi) => F.groups[gi].b);
  const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2])), y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Base colours a new colour scheme repaints (falls back to the whole palette for old data). */
export function baseColors(F: FlagData): PaletteEntry[] {
  return majorColors(F.fieldPalette ?? F.palette);
}

// ---------------------------------------------------------------- party: three flags, one role each

/** Where the emblem sits: top-left corner and scale, like Build mode. */
export interface Placement {
  x: number;
  y: number;
  s: number;
}

/**
 * Where each of the emblem flag's emblems starts (one Placement per emblemGroups entry).
 * All of them together are fitted into the base's emblem spot, keeping how they sit next to each
 * other; if the base has no emblem they keep their own spots.
 */
export function defaultPlacements(base: FlagData, emblem: FlagData): Placement[] {
  const all = emblemsBox(emblem);
  const target = base.primary >= 0 ? emblemsBox(base) : all;
  const s = Math.min(target[2] / all[2], target[3] / all[3]);
  const ox = target[0] + (target[2] - all[2] * s) / 2, oy = target[1] + (target[3] - all[3] * s) / 2;
  return emblemGroups(emblem).map((gi) => {
    const b = emblem.groups[gi].b;
    return { x: ox + (b[0] - all[0]) * s, y: oy + (b[1] - all[1]) * s, s };
  });
}

/** Is emblem group `gi` of flag F, placed at p, inside the flag (within `slack` units)? */
export function onFlag(F: FlagData, gi: number, p: Placement, slack = 2): boolean {
  const b = F.groups[gi].b;
  return p.x >= -slack && p.y >= -slack && p.x + b[2] * p.s <= W + slack && p.y + b[3] * p.s <= H + slack;
}

/** Moves (and if needed shrinks) a placement so emblem group `gi` of flag F stays inside the flag. */
export function keepOnFlag(F: FlagData, gi: number, p: Placement): Placement {
  const b = F.groups[gi].b;
  const s = Math.min(p.s, W / b[2], H / b[3]);
  const clamp = (v: number, hi: number) => Math.min(Math.max(v, 0), Math.max(0, hi));
  return { x: clamp(p.x, W - b[2] * s), y: clamp(p.y, H - b[3] * s), s };
}

/** SVG transform that puts emblem group `gi` of flag F at placement p. */
export function emblemTransform(F: FlagData, gi: number, p: Placement): string {
  const b = F.groups[gi].b;
  const r = (n: number) => Math.round(n * 100) / 100;
  return `translate(${r(p.x)} ${r(p.y)}) scale(${r(p.s)}) translate(${r(-b[0])} ${r(-b[1])})`;
}

/**
 * Base flag's pattern, painted in the colours flag's colours, with all of the emblem flag's emblems
 * replacing the base's own. `places` has one entry per emblemGroups(emblem). Returns an SVG document.
 */
export function composeParty(base: FlagData, colors: FlagData, emblem: FlagData, places: Placement[], width = W, height = H): string {
  const ma = baseColors(base), mb = majorColors(colors.palette);
  const recolor = mb.length ? recolorer(new Map(ma.map((c, i) => [c.c, mb[i % mb.length].c]))) : (s: string) => s;
  const gone = new Set(emblemGroups(base));
  const field = base.leaves.filter((l) => !gone.has(l.g)).map((l) => recolor(l.m)).join('');
  const em = emblemGroups(emblem)
    .map((gi, k) => {
      const p = places[k] ?? places[0];
      return `<g data-emblem="${k}" transform="${emblemTransform(emblem, gi, p)}">${emblem.groups[gi].leaves.map((i) => emblem.leaves[i].m).join('')}</g>`;
    })
    .join('');
  return svgDoc(recolor(base.defs) + emblem.defs, field + em, width, height);
}
