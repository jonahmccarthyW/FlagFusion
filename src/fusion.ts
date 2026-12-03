// Builds a fused flag from two flags' parts. Pure functions: works in the browser and in Node.

import type { Box, FlagData, FlagMeta, Group, Leaf, PaletteEntry } from './types';

/** Every flag is H flag units high and as wide as its real shape (FlagData.w); W is a 4:3 flag's width. */
export const W = 640;
export const H = 480;
/** A flag's width in flag units (data from before real shapes: 640). */
export const flagW = (F: { w?: number }) => F.w ?? W;

export type FusionKind = 'colors' | 'emblem' | 'canton';

export const KIND_TEXT: Record<FusionKind, { a: string; b: string; hint: string }> = {
  colors: { a: 'Which flag gives the pattern?', b: 'Which flag gives the colors?', hint: "One flag's pattern, painted in another flag's colors" },
  emblem: { a: 'Which flag is the base?', b: 'Which flag is the emblem from?', hint: "One flag's emblem on another flag" },
  canton: { a: 'Which flag is the base?', b: 'Which flag is the corner from?', hint: "One flag's corner (canton) on another flag" },
};

/** The share of a flag `w` wide that box b covers. */
const boxArea = (b: Box, w = W) => (b[2] * b[3]) / (w * H);
const overlaps = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

// Parsed once per colour: the server compares flag colours many thousands of times per deal.
const rgbCache = new Map<string, [number, number, number]>();
function rgb(c: string): [number, number, number] {
  let v = rgbCache.get(c);
  if (!v) rgbCache.set(c, (v = [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]));
  return v;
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
  const ma = majorCached(a.palette), mb = majorCached(b.palette);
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

/** Shades closer than this are one colour (Ecuador's two yellows, a Union Jack red next to another red). */
const SAME_SHADE = 60;
/** A colour counts once it covers this much of the flag, in the field or in an emblem (China's stars do, Dominica's parrot doesn't). */
const MAIN_SHARE = 0.02;

/** A flag's colours: near-identical shades merged (areas added up), those covering a real part of the flag, biggest first. */
export function majorColors(palette: PaletteEntry[]): (PaletteEntry & { shades: string[] })[] {
  const merged: (PaletteEntry & { shades: string[] })[] = [];
  for (const p of [...palette].sort((x, y) => y.a - x.a)) {
    const same = merged.find((m) => colorDist(m.c, p.c) < SAME_SHADE);
    if (same) {
      same.a = Math.round((same.a + p.a) * 1000) / 1000;
      same.shades.push(p.c);
    } else merged.push({ c: p.c, a: p.a, shades: [p.c] });
  }
  return merged.filter((p) => p.a >= MAIN_SHARE).sort((x, y) => y.a - x.a);
}

// majorColors per palette, worked out once. Callers get the same arrays, so they must not change them.
const majorCache = new WeakMap<PaletteEntry[], ReturnType<typeof majorColors>>();
function majorCached(palette: PaletteEntry[]): ReturnType<typeof majorColors> {
  let m = majorCache.get(palette);
  if (!m) majorCache.set(palette, (m = majorColors(palette)));
  return m;
}
/** How many main colours a flag has (majorColors(palette).length, worked out once per palette). */
export const majorColorCount = (palette: PaletteEntry[]): number => majorCached(palette).length;

/** Repaint map: every shade of each of `from`'s colours becomes the matching colour of `to` (cycling if `to` is shorter). */
export function colorMap(from: ReturnType<typeof majorColors>, to: PaletteEntry[]): Map<string, string> {
  return new Map(from.flatMap((p, i) => p.shades.map((sh): [string, string] => [sh, to[i % to.length].c])));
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
      if (!B.emblem || boxArea(B.emblem, flagW(B)) < 0.01 || A.fieldColors < 2) return false;
      if (A.emblem) return boxArea(A.emblem, flagW(A)) >= 0.004;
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

/**
 * Cuts off anything drawn past the flag's edges. Some drawings paint a stripe too long and cover the
 * rest with a later piece; with flags centred in a box of another shape, that would show beside them.
 */
export function clipToFlag(body: string, w: number, h = H): string {
  return `<svg width="${w}" height="${h}" overflow="hidden">${body}</svg>`;
}

export function svgDoc(defs: string, body: string, width = W, height = H, opts: { viewBox?: string; shaped?: boolean } = {}): string {
  const viewBox = opts.viewBox ?? `0 0 ${W} ${H}`;
  const [vx, vy, vw, vh] = viewBox.split(' ').map(Number);
  if (vx === 0 && vy === 0) body = clipToFlag(body, vw, vh);
  const shaped = opts.shaped ? ' data-shaped="1"' : ''; // not a rectangle: screens draw no white box behind it
  // centred in its box, never stretched (a square flag in a 4:3 box has room either side)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"${shaped} width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"><defs>${defs}</defs>${body}</svg>`;
}

/**
 * The box a flag that isn't a rectangle (Nepal's pennant) covers, else null. Such a flag is cut to
 * its own outline, with nothing behind it.
 */
export function flagShape(F: FlagData): Box | null {
  if (!OUTLINES[F.code]) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { b } of F.leaves) {
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[0] + b[2]);
    y1 = Math.max(y1, b[1] + b[3]);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

/**
 * Where emblems may go with "Keep emblems on the flag": a box, and for a flag that isn't a
 * rectangle also its outline, with a point well inside it.
 */
export interface FlagArea {
  box: Box;
  outline?: [number, number][];
  inside?: [number, number];
}

/** Where emblems may go on a flag: its outline if it isn't a rectangle, else the whole flag. */
export function flagBox(F: FlagData): FlagArea {
  return flagArea(F) ?? { box: [0, 0, flagW(F), H] };
}

/** Outlines of the flags that aren't rectangles, in flag units (Nepal's from the path of its field). */
const OUTLINES: Record<string, Required<Omit<FlagArea, 'box'>>> = {
  // Wikimedia's construction (outer edge of the blue border), in its 394 x 480 frame
  np: { outline: [[0, 0], [394, 246.6], [145.2, 246.6], [378.8, 480], [0, 480]], inside: [100, 360] },
};

/** The area of a flag that isn't a rectangle (Nepal), or null for a normal flag. */
export function flagArea(F: FlagData): FlagArea | null {
  const box = flagShape(F);
  return box ? { box, ...OUTLINES[F.code] } : null;
}

/** Is (x, y) inside the polygon, or within `tol` of its edge? */
function nearPolygon(poly: [number, number][], x: number, y: number, tol: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  if (inside) return true;
  return poly.some(([x1, y1], i) => {
    const [x2, y2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) <= tol;
  });
}

/** The plain flag rebuilt from its parts. */
export function flagSvg(F: FlagData, width = W, height = H): string {
  return svgDoc(F.defs, F.leaves.map((l) => l.m).join(''), width, height, { viewBox: `0 0 ${flagW(F)} ${H}` });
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
  const frame = { viewBox: `0 0 ${flagW(A)} ${H}` }; // base A's own shape
  switch (kind) {
    case 'colors': {
      const ma = majorColors(A.palette), mb = majorColors(B.palette);
      const recolor = recolorer(colorMap(ma, mb));
      const svg = svgDoc(recolor(A.defs), A.leaves.map((l) => recolor(l.m)).join(''), width, height, frame);
      return { svg, base: flagSvg(A, width, height), box: [0, 0, flagW(A), H] };
    }
    case 'emblem': {
      const bg = B.groups[B.primary];
      const emblem = bg.leaves.map((i) => B.leaves[i].m).join('');
      const target = A.primary >= 0 ? A.groups[A.primary].b : ownSpot(bg.b, flagW(B), flagW(A));
      const base = A.leaves.filter((l) => A.primary < 0 || l.g !== A.primary).map((l) => l.m).join('');
      return {
        svg: svgDoc(A.defs + B.defs, base + place(emblem, bg.b, target, true), width, height, frame),
        base: svgDoc(A.defs, base, width, height, frame),
        box: target,
      };
    }
    case 'canton': {
      const bc = B.canton!;
      const pieces =
        (bc.bg ? `<rect x="${bc.b[0]}" y="${bc.b[1]}" width="${bc.b[2]}" height="${bc.b[3]}" fill="${bc.bg}"/>` : '') +
        bc.leaves.map((i) => B.leaves[i].m).join('');
      // no corner on A: B's corner, at most half A's width (a Union Jack corner on a square flag)
      const k = Math.min(1, flagW(A) / 2 / bc.b[2]);
      const target: Box = A.canton ? A.canton.b : [0, 0, bc.b[2] * k, bc.b[3] * k];
      const base = A.leaves.filter((l) => !l.c).map((l) => l.m).join('');
      const clip = `<svg x="${bc.b[0]}" y="${bc.b[1]}" width="${bc.b[2]}" height="${bc.b[3]}" viewBox="${bc.b.join(' ')}" overflow="hidden">${pieces}</svg>`;
      return {
        svg: svgDoc(A.defs + B.defs, base + place(clip, bc.b, target, false), width, height, frame),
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
export function emblemGroupsOf(groups: Group[], leaves: Leaf[], primary: number, w = W): number[] {
  if (primary < 0) return [];
  const inCanton = (gi: number) => groups[gi].leaves.every((i) => leaves[i].c);
  const side = inCanton(primary);
  const rest = groups.map((_, gi) => gi).filter((gi) => gi !== primary && boxArea(groups[gi].b, w) >= 0.001 && inCanton(gi) === side);
  return [primary, ...rest];
}

/**
 * The flag without the country names written on its emblems (pieces marked t, see overrides.json
 * "writing"), for the host setting "Hide names on emblems". Pieces and parts are renumbered, and a
 * part that was only writing (Mayotte's MAYOTTE) is gone, so server and phones must both use this.
 */
export function withoutWriting(F: FlagData): FlagData {
  if (!F.leaves.some((l) => l.t)) return F;
  const newLeaf = new Map<number, number>();
  F.leaves.forEach((l, i) => { if (!l.t) newLeaf.set(i, newLeaf.size); });
  const keptGroups = F.groups.map((g, gi) => (g.leaves.some((i) => newLeaf.has(i)) ? gi : -1)).filter((gi) => gi >= 0);
  const newGroup = new Map(keptGroups.map((gi, n) => [gi, n]));
  const leaves = F.leaves.filter((l) => !l.t).map((l) => ({ ...l, g: l.g >= 0 ? (newGroup.get(l.g) ?? -1) : -1 }));
  const groups = keptGroups.map((gi) => ({ ...F.groups[gi], leaves: F.groups[gi].leaves.filter((i) => newLeaf.has(i)).map((i) => newLeaf.get(i)!) }));
  let primary = newGroup.get(F.primary) ?? -1;
  if (primary < 0 && groups.length) primary = groups.reduce((best, g, gi) => (g.a > groups[best].a ? gi : best), 0);
  const canton = F.canton && { ...F.canton, leaves: F.canton.leaves.filter((i) => newLeaf.has(i)).map((i) => newLeaf.get(i)!) };
  return { ...F, leaves, groups, primary, canton };
}

export function emblemGroups(F: FlagData): number[] {
  return F.emblemList ?? emblemGroupsOf(F.groups, F.leaves, F.primary, flagW(F));
}

/**
 * Several emblem flags as one stand-in emblem flag (Flag art mode: as many emblems as you like):
 * the emblems of each, in order, and nothing else. Everything that places, draws or checks one
 * emblem flag's emblems works on it unchanged. Defs ids are already unique per flag (us-a, mx-b...).
 */
export function mergeEmblems(flags: FlagData[]): FlagData {
  const leaves: Leaf[] = [];
  const groups: Group[] = [];
  const sets: number[] = [];
  for (const F of flags) {
    const gis = emblemGroups(F);
    sets.push(gis.length);
    for (const gi of gis) {
      const g = F.groups[gi];
      const ids = g.leaves.map((i) => {
        leaves.push({ ...F.leaves[i], g: groups.length, c: false });
        return leaves.length - 1;
      });
      groups.push({ ...g, leaves: ids });
    }
  }
  return {
    code: flags.map((F) => F.code).join('+'),
    name: flags.map((F) => F.name).join(' + '),
    w: flags.length ? flagW(flags[0]) : W, // not a flag to draw: its emblems keep their own boxes
    defs: flags.map((F) => F.defs).join(''),
    leaves,
    groups,
    primary: groups.length ? 0 : -1,
    canton: null,
    palette: flags.flatMap((F) => F.palette),
    fieldPalette: [],
    emblemList: groups.map((_, gi) => gi),
    emblemSets: sets,
  };
}

/** Box around all of a flag's emblems. */
export function emblemsBox(F: FlagData): Box {
  const boxes = emblemGroups(F).map((gi) => F.groups[gi].b);
  const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2])), y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Base colours a new colour scheme repaints (falls back to the whole palette for old data). */
export function baseColors(F: FlagData): ReturnType<typeof majorColors> {
  return majorColors(F.fieldPalette ?? F.palette);
}

// ---------------------------------------------------------------- party: three flags, one role each

/**
 * Where the emblem sits: top-left corner and scale, like Build mode. Optional (party setting
 * "mirror, rotate and stretch"): r = degrees clockwise about its centre, f = mirrored left-right,
 * a = stretch (width multiplied by a; 1 = its own shape). x, y is the corner before rotating.
 */
/**
 * Top-left corner that puts a w x h emblem flush into the flag corner it is near (both of its edges
 * within `dist` flag units of that corner's edges), or null when it isn't near one.
 */
export function snapToCorner(x: number, y: number, w: number, h: number, dist: number, flagWidth = W): [number, number] | null {
  for (const cx of [0, flagWidth - w]) for (const cy of [0, H - h]) if (Math.abs(x - cx) < dist && Math.abs(y - cy) < dist) return [cx, cy];
  return null;
}

export interface Placement {
  x: number;
  y: number;
  s: number;
  r?: number;
  f?: boolean;
  a?: number;
}

/** Size of emblem group `gi` of F at placement p, before rotating: [width, height]. */
function placedSize(F: FlagData, gi: number, p: Placement): [number, number] {
  const b = F.groups[gi].b;
  return [b[2] * p.s * (p.a ?? 1), b[3] * p.s];
}

/** The box the placed (and possibly rotated) emblem covers: [x, y, w, h]. */
export function placedBounds(F: FlagData, gi: number, p: Placement): [number, number, number, number] {
  const [w, h] = placedSize(F, gi, p);
  const t = ((p.r ?? 0) * Math.PI) / 180;
  const ex = (Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t))) / 2;
  const ey = (Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t))) / 2;
  const cx = p.x + w / 2, cy = p.y + h / 2;
  return [cx - ex, cy - ey, 2 * ex, 2 * ey];
}

/**
 * Where each of the emblem flag's emblems starts (one Placement per emblemGroups entry).
 * All of them together are fitted into the base's emblem spot, keeping how they sit next to each
 * other; if the base has no emblem they keep their own spots.
 */
export function defaultPlacements(base: FlagData, emblem: FlagData): Placement[] {
  if (emblem.emblemSets && emblem.emblemSets.filter((n) => n > 0).length > 1) return spreadPlacements(base, emblem);
  const all = emblemsBox(emblem);
  const target = base.primary >= 0 ? emblemsBox(base) : ownSpot(all, flagW(emblem), flagW(base));
  const s = Math.min(target[2] / all[2], target[3] / all[3]);
  const ox = target[0] + (target[2] - all[2] * s) / 2, oy = target[1] + (target[3] - all[3] * s) / 2;
  return emblemGroups(emblem).map((gi) => {
    const b = emblem.groups[gi].b;
    return { x: ox + (b[0] - all[0]) * s, y: oy + (b[1] - all[1]) * s, s };
  });
}

/**
 * An emblem's own spot on its flag (`from` wide), moved onto a flag `to` wide: the same place relative
 * to the flag, the same size (sizes go by height, which every flag shares), shrunk only if too wide.
 */
export function ownSpot(b: Box, from: number, to: number): Box {
  const k = Math.min(1, (to * 0.98) / b[2]);
  const w = b[2] * k, h = b[3] * k;
  const cx = ((b[0] + b[2] / 2) / from) * to;
  return [Math.min(Math.max(cx - w / 2, 0), to - w), b[1] + (b[3] - h) / 2, w, h];
}

/**
 * Several emblem flags merged (mergeEmblems): each flag's emblems side by side across the base's
 * emblem spot (or the middle of the flag), so they don't all land on top of each other.
 */
function spreadPlacements(base: FlagData, emblem: FlagData): Placement[] {
  const sets = emblem.emblemSets!;
  const used = sets.filter((n) => n > 0).length;
  const own = base.primary >= 0 ? emblemsBox(base) : null;
  // The base's spot if it's big enough to share, else the middle of the flag.
  const bw = flagW(base);
  const target: Box = own && own[2] * own[3] >= bw * H * 0.15 ? own : [bw * 0.1, H * 0.2, bw * 0.8, H * 0.6];
  const cols = Math.min(used, 3), rows = Math.ceil(used / cols);
  const cw = target[2] / cols, ch = target[3] / rows;
  const out: Placement[] = [];
  let start = 0, slot = 0;
  for (const n of sets) {
    const gis = emblem.emblemList!.slice(start, start + n);
    start += n;
    if (!n) continue;
    const boxes = gis.map((gi) => emblem.groups[gi].b);
    const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1]));
    const w = Math.max(...boxes.map((b) => b[0] + b[2])) - x0, h = Math.max(...boxes.map((b) => b[1] + b[3])) - y0;
    const row = Math.floor(slot / cols), inRow = Math.min(cols, used - row * cols); // a short last row is centred
    const sx = target[0] + (slot % cols) * cw + ((cols - inRow) * cw) / 2, sy = target[1] + row * ch;
    const s = Math.min((cw * 0.9) / w, (ch * 0.9) / h);
    const ox = sx + (cw - w * s) / 2, oy = sy + (ch - h * s) / 2;
    for (const b of boxes) out.push({ x: ox + (b[0] - x0) * s, y: oy + (b[1] - y0) * s, s });
    slot++;
  }
  return out;
}

/** Is emblem group `gi` of flag F, placed at p, inside a flag's area (flagBox(base), within `slack` units)? */
export function onFlag(F: FlagData, gi: number, p: Placement, area: FlagArea, slack = 2): boolean {
  const [x, y, w, h] = placedBounds(F, gi, p);
  const [ax, ay, aw, ah] = area.box;
  if (!(x >= ax - slack && y >= ay - slack && x + w <= ax + aw + slack && y + h <= ay + ah + slack)) return false;
  // Not a rectangle (Nepal): the emblem's centre must be on it too, so it can't hide in the notch.
  // (Not all of it: Nepal's own emblem spot, sun and moon together, straddles the notch.) Its drawn
  // border sticks out a few units.
  return !area.outline || nearPolygon(area.outline, x + w / 2, y + h / 2, slack + 6);
}

/** Moves (and if needed shrinks) a placement so emblem group `gi` of flag F stays inside a flag's area (flagBox(base)). */
export function keepOnFlag(F: FlagData, gi: number, p: Placement, area: FlagArea): Placement {
  const [ax, ay, aw, ah] = area.box;
  const [, , bw, bh] = placedBounds(F, gi, p);
  const k = Math.min(1, aw / bw, ah / bh); // the covered box grows in step with the scale
  const q = { ...p, s: p.s * k };
  const [w, h] = placedSize(F, gi, q);
  const [, , ew, eh] = placedBounds(F, gi, q);
  // Keep the centre where the covered box fits, then work back to the corner.
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const cx = clamp(q.x + w / 2, ax + ew / 2, ax + aw - ew / 2), cy = clamp(q.y + h / 2, ay + eh / 2, ay + ah - eh / 2);
  const boxed = { ...q, x: cx - w / 2, y: cy - h / 2 };
  if (!area.outline || !area.inside || onFlag(F, gi, boxed, area)) return boxed;
  // Off a flag that isn't a rectangle (in Nepal's notch): slide it towards a point well inside,
  // and shrink it if it doesn't fit even there.
  const [ix, iy] = area.inside;
  const at = (s: number, t: number): Placement => {
    const [w2, h2] = placedSize(F, gi, { ...q, s });
    return { ...q, s, x: cx + (ix - cx) * t - w2 / 2, y: cy + (iy - cy) * t - h2 / 2 };
  };
  let s = q.s;
  for (; s >= 0.02; s *= 0.9)
    for (let t = 0.05; t < 1.001; t += 0.05) {
      const r = at(s, t);
      if (onFlag(F, gi, r, area)) return r;
    }
  return at(Math.max(s, 0.02), 1);
}

/** SVG transform that puts emblem group `gi` of flag F at placement p (mirrored/rotated/stretched if set). */
export function emblemTransform(F: FlagData, gi: number, p: Placement): string {
  const b = F.groups[gi].b;
  const r = (n: number) => Math.round(n * 100) / 100;
  const a = p.a ?? 1;
  const base = `scale(${r(p.s * a)} ${r(p.s)}) translate(${r(-b[0])} ${r(-b[1])})`;
  if (!p.r && !p.f) return `translate(${r(p.x)} ${r(p.y)}) ${a === 1 ? `scale(${r(p.s)}) translate(${r(-b[0])} ${r(-b[1])})` : base}`;
  const [w, h] = placedSize(F, gi, p);
  const turn = `translate(${r(w / 2)} ${r(h / 2)}) rotate(${r(p.r ?? 0)}) scale(${p.f ? -1 : 1} 1) translate(${r(-w / 2)} ${r(-h / 2)})`;
  return `translate(${r(p.x)} ${r(p.y)}) ${turn} ${base}`;
}

/**
 * Base flag's pattern, painted in the colours flag's colours, with all of the emblem flag's emblems
 * replacing the base's own. `places` has one entry per emblemGroups(emblem). Returns an SVG document
 * at the base's own shape (centred, unstretched, if it's shown in a box of another shape).
 */
export function composeParty(base: FlagData, colors: FlagData, emblem: FlagData, places: Placement[], width?: number, height = H): string {
  const ma = baseColors(base), mb = majorColors(colors.palette);
  const recolor = mb.length ? recolorer(colorMap(ma, mb)) : (s: string) => s;
  const gone = new Set(emblemGroups(base));
  const field = base.leaves.filter((l) => !gone.has(l.g)).map((l) => recolor(l.m)).join('');
  const em = emblemGroups(emblem)
    .map((gi, k) => {
      const p = places[k] ?? places[0];
      return `<g data-emblem="${k}" transform="${emblemTransform(emblem, gi, p)}">${emblem.groups[gi].leaves.map((i) => emblem.leaves[i].m).join('')}</g>`;
    })
    .join('');
  const defs = recolor(base.defs) + emblem.defs;
  const bw = flagW(base);
  const under = `<rect width="${bw}" height="${H}" fill="#fff"/>`; // white behind see-through bits (no white box around the flag)
  const frame = shapeFrame(base);
  if (!frame) return svgDoc(defs, under + field + em, width ?? bw, height, { viewBox: `0 0 ${bw} ${H}` });
  return svgDoc(defs + frame.mask, frame.wrap(under + field + em), width ?? bw, height, { viewBox: frame.viewBox, shaped: true });
}

/**
 * For a base that isn't a rectangle (Nepal): its viewBox, and a mask that cuts
 * everything (emblems too) to its outline, which is the base's field painted white. Null for a
 * normal flag. Used by the party game and build mode.
 */
export function shapeFrame(base: FlagData): { viewBox: string; mask: string; wrap: (body: string) => string; middle: [number, number] } | null {
  const shape = flagShape(base);
  if (!shape) return null;
  const [sx, sy, sw, sh] = shape;
  const outline = base.leaves.filter((l) => l.k === 'f').map((l) => l.m.replace(/(fill|stroke)="(?!none")[^"]*"/g, '$1="#fff"')).join('');
  return {
    viewBox: `0 0 ${flagW(base)} ${H}`,
    mask: `<mask id="flag-shape" maskUnits="userSpaceOnUse" x="${-10 * W}" y="${-10 * H}" width="${21 * W}" height="${21 * H}">${outline}</mask>`,
    wrap: (body) => `<g mask="url(#flag-shape)">${body}</g>`,
    middle: [sx + sw / 2, sy + sh / 2],
  };
}
