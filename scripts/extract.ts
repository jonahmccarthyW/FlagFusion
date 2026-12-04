// Splits every flag-icons 4x3 SVG into parts (field pieces + emblem groups)
// and writes JSON the game can use.
//
//   npx tsx scripts/extract.ts            -> all flags
//   npx tsx scripts/extract.ts us jp ca   -> only these flags
//
// Output:
//   public/data/index.json        summary of every flag (names, what fusions it supports)
//   public/data/flags/<code>.json the parts of one flag
//   public/flags/<code>.svg       the original flag at its real shape (pictures of single flags)

import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { Resvg } from '@resvg/resvg-js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { normalizeColor } from './colors';
import { roughBox, splitPath } from './pathdata';
import type { Box, FlagData, FlagMeta, Group, Leaf } from '../src/types';
import { emblemGroupsOf, majorColors } from '../src/fusion';
import { EXTRA_BY_CODE, EXTRA_FLAGS } from '../src/extraflags';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'node_modules/flag-icons/flags/4x3');
const COUNTRIES = path.join(ROOT, 'node_modules/flag-icons/country.json');
const OVERRIDES = path.join(ROOT, 'scripts/overrides.json');
const OUT_DATA = path.join(ROOT, 'public/data');
const OUT_FLAGS = path.join(ROOT, 'public/flags');

// Every flag is H flag units high and as wide as its real shape (W, set per flag by setWidth:
// 640 for a 4:3 flag, 480 for Switzerland, 960 for the UK). Extraction runs one flag at a time.
let W = 640;
const H = 480;
const S = 0.5; // measuring pixels per flag unit
let RW = W * S; // measuring resolution
const RH = H * S;
function setWidth(w: number) {
  W = w;
  RW = Math.round(w * S);
}
const EDGE = 3; // flag units: "touches the edge" tolerance

// Elements that never draw by themselves; they go into the defs pool.
const NON_RENDER = new Set([
  'defs', 'clipPath', 'mask', 'marker', 'symbol', 'linearGradient', 'radialGradient',
  'pattern', 'filter', 'style', 'title', 'desc', 'metadata',
]);
const CONTAINERS = new Set(['g', 'a', 'switch']);
const COLOR_ATTRS = ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color'];
// Root <svg> attributes that are not presentation attributes.
const ROOT_SKIP = new Set(['xmlns', 'xmlns:xlink', 'id', 'viewBox', 'width', 'height', 'version', 'x', 'y']);

interface Overrides {
  [code: string]: {
    exclude?: boolean; // drop the flag from the game entirely
    field?: number[]; // leaf indexes forced to field
    emblem?: number[]; // leaf indexes forced to emblem
    mergeEmblems?: boolean; // treat all emblem leaves as one group
    mergeBoxes?: number[][]; // parts whose centre is inside one of these boxes become one part
    groups?: number[][]; // exact parts: each list of piece indexes becomes one part (applied last)
    emblemBox?: number[]; // only pieces inside this box are emblem, everything else is field
    allField?: boolean; // no emblems at all
    recolor?: Record<string, string>; // fix wrong colours in the source SVG: { "#3b5aa3": "#003893" }
    replace?: [string, string][]; // exact text swaps in the source SVG, e.g. a cut-out circle -> a real crescent path
    name?: string; // the name players see, when flag-icons' name isn't the usual one
    covers?: number[]; // pieces painted in the background colour over an emblem: they become holes in the emblem pieces drawn before them (indexes as for holes)
    holes?: { cut: number[]; from: number[] }[]; // pieces "cut" become see-through holes in pieces "from" (indexes as before; every other override counts pieces after the holes are taken out)
    writing?: number[][]; // [from, to] piece ranges (final indexes, as in public/data) that are a country's name written on an emblem: hidden by the host setting "Hide names on emblems"
    noCanton?: boolean;
    cantonBox?: number[]; // exact canton box when the drawing spills past it
    noStriped?: boolean;
    note?: string;
  };
}

const serializer = new XMLSerializer();
const serialize = (n: unknown) => serializer.serializeToString(n as never);

function cleanMarkup(s: string): string {
  return s
    .replace(/ xmlns(:xlink)?="[^"]*"/g, '')
    .replace(/xlink:href=/g, 'href=')
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><');
}

function normalizeColors(el: Element) {
  for (const a of COLOR_ATTRS) {
    const v = el.getAttribute(a);
    if (v) el.setAttribute(a, normalizeColor(v));
  }
  const style = el.getAttribute('style');
  if (style) {
    el.setAttribute(
      'style',
      style
        .split(';')
        .map((decl) => {
          const i = decl.indexOf(':');
          if (i < 0) return decl;
          const prop = decl.slice(0, i).trim();
          const val = decl.slice(i + 1).trim();
          return COLOR_ATTRS.includes(prop) ? `${prop}:${normalizeColor(val)}` : `${prop}:${val}`;
        })
        .join(';'),
    );
  }
  for (const c of children(el)) normalizeColors(c);
}

function children(el: Element): Element[] {
  const out: Element[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n as Element);
  return out;
}

function stripIds(el: Element) {
  el.removeAttribute('id');
  for (const c of children(el)) stripIds(c);
}

function attrString(el: Element, skip: Set<string>, extra: Record<string, string> = {}): string {
  const map: Record<string, string> = { ...extra };
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (skip.has(a.name) || a.name.startsWith('xmlns')) continue;
    map[a.name] = a.value;
  }
  return Object.entries(map)
    .map(([k, v]) => ` ${k}="${v.replace(/"/g, '&quot;')}"`)
    .join('');
}

interface Measure {
  area: number; // fraction of the flag covered
  box: Box | null; // in flag units
  color: string; // most common solid colour
  mask: Mask | null; // which pixels it covers (cropped to its box), for "do these shapes touch?"
}

/** Pixels a shape covers at the measuring resolution, cropped to its pixel box. */
interface Mask {
  x0: number;
  y0: number;
  w: number;
  h: number;
  bits: Uint8Array;
}

// Each render leaks native memory (resvg-js) that garbage collection never gives back, so main()
// runs the extraction in child processes that exit before they grow too big (see WORKER_MB).
// A render with text loads every system font (tens of MB each time), so collect after those, and
// every so often otherwise, to keep the JavaScript side small too.
v8.setFlagsFromString('--expose-gc');
const collect = vm.runInNewContext('gc') as () => void;
let renders = 0;

function renderRGBA(svg: string, width = RW, bg = 'rgba(0,0,0,0)', fonts = false): { px: Buffer; w: number; h: number } {
  let out: { px: Buffer; w: number; h: number };
  {
    const r = new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: bg, font: { loadSystemFonts: fonts } });
    const img = r.render();
    out = { px: Buffer.from(img.pixels), w: img.width, h: img.height };
  }
  if (fonts || ++renders % 50 === 0) collect();
  return out;
}

function measure(svg: string): Measure {
  const { px, w, h } = renderRGBA(svg, RW, 'rgba(0,0,0,0)', svg.includes('<text'));
  let count = 0;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  let fx0 = w, fy0 = h, fx1 = -1, fy1 = -1; // faint pixels too
  const hist = new Map<number, number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const a = px[o + 3];
      if (a >= 128) count++;
      if (a === 255) {
        const key = ((px[o] >> 3) << 10) | ((px[o + 1] >> 3) << 5) | (px[o + 2] >> 3);
        hist.set(key, (hist.get(key) ?? 0) + 1);
      }
      if (a >= 40) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      if (a > 0) {
        if (x < fx0) fx0 = x;
        if (x > fx1) fx1 = x;
        if (y < fy0) fy0 = y;
        if (y > fy1) fy1 = y;
      }
    }
  }
  // Hairlines (Moldova's neck feathers) never reach 40 alpha: use any pixel at all for their box.
  if (x1 < 0 && fx1 >= 0) [x0, y0, x1, y1] = [fx0, fy0, fx1, fy1];
  if (x1 < 0) return { area: 0, box: null, color: '', mask: null };
  const box: Box = [x0 / S, y0 / S, (x1 + 1 - x0) / S, (y1 + 1 - y0) / S];
  let best = -1, bestN = 0;
  for (const [k, n] of hist) if (n > bestN) { best = k; bestN = n; }
  const mw = x1 - x0 + 1, mh = y1 - y0 + 1;
  const bits = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) bits[y * mw + x] = px[((y + y0) * w + x + x0) * 4 + 3] >= 96 ? 1 : 0;
  return { area: count / (w * h), box, color: String(best), mask: { x0, y0, w: mw, h: mh, bits } };
}

function wrap(defs: string, body: string, width = RW): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${width}" height="${(width * H) / W}"><defs>${defs}</defs>${body}</svg>`;
}

/** The flag squashed into a 4:3 picture `width` wide (thumbnails and look-alike signatures are always 16 x 12). */
function wrap43(defs: string, body: string, width: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${width}" height="${(width * 3) / 4}" preserveAspectRatio="none"><defs>${defs}</defs>${body}</svg>`;
}

const touches = (b: Box) => ({
  l: b[0] <= EDGE,
  t: b[1] <= EDGE,
  r: b[0] + b[2] >= W - EDGE,
  b: b[1] + b[3] >= H - EDGE,
});

function overlaps(a: Box, b: Box, pad = 2): boolean {
  return a[0] - pad < b[0] + b[2] && b[0] - pad < a[0] + a[2] && a[1] - pad < b[1] + b[3] && b[1] - pad < a[1] + a[3];
}
function inside(inner: Box, outer: Box, tol = 4): boolean {
  return (
    inner[0] >= outer[0] - tol &&
    inner[1] >= outer[1] - tol &&
    inner[0] + inner[2] <= outer[0] + outer[2] + tol &&
    inner[1] + inner[3] <= outer[1] + outer[3] + tol
  );
}
function union(a: Box, b: Box): Box {
  const x0 = Math.min(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const x1 = Math.max(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.max(a[1] + a[3], b[1] + b[3]);
  return [x0, y0, x1 - x0, y1 - y0];
}
const boxArea = (b: Box) => (b[2] * b[3]) / (W * H);
const r1 = (n: number) => Math.round(n * 10) / 10;
const roundBox = (b: Box): Box => [r1(b[0]), r1(b[1]), r1(b[2]), r1(b[3])];

// ---------------------------------------------------------------------------
// Pre-processing: make every separate shape its own element.

// <path marker-mid="url(#x)"> (used for the US stars) -> one copy of the marker per vertex.
function expandMarkers(root: Element) {
  const doc = root.ownerDocument!;
  const markers = new Map<string, Element>();
  const all = root.getElementsByTagName('marker');
  for (let i = 0; i < all.length; i++) markers.set(all[i].getAttribute('id')!, all[i]);
  if (!markers.size) return;
  const paths = Array.from(root.getElementsByTagName('path') as unknown as ArrayLike<Element>);
  for (const p of paths) {
    const ref = p.getAttribute('marker-mid')?.match(/url\(#([^)]+)\)/)?.[1];
    const mk = ref && markers.get(ref);
    if (!mk) continue;
    const verts = splitPath(p.getAttribute('d') ?? '').flatMap((s) => s.vertices);
    const g = doc.createElement('g');
    for (const [vx, vy] of verts.slice(1, -1)) {
      const t = doc.createElement('g');
      t.setAttribute('transform', `translate(${vx} ${vy})`);
      for (const c of children(mk)) {
        const cl = c.cloneNode(true) as Element;
        stripIds(cl);
        t.appendChild(cl);
      }
      g.appendChild(t);
    }
    p.parentNode!.replaceChild(g, p);
  }
}

// <use href="#group"> draws a whole group as one element (half the EU stars at once).
// Inline those groups one level deep so each thing inside becomes its own piece.
function expandUses(root: Element) {
  const doc = root.ownerDocument!;
  const byId = new Map<string, Element>();
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const id = all[i].getAttribute('id');
    if (id) byId.set(id, all[i]);
  }
  const uses: Element[] = [];
  const find = (el: Element) => {
    for (const c of children(el)) {
      if (NON_RENDER.has(c.tagName)) continue;
      if (c.tagName === 'use') uses.push(c);
      else find(c);
    }
  };
  find(root);
  for (const u of uses) {
    const href = (u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? '').replace(/^#/, '');
    const target = byId.get(href);
    if (!target || target.tagName !== 'g') continue;
    const g = doc.createElement('g');
    for (let i = 0; i < u.attributes.length; i++) {
      const a = u.attributes[i];
      if (['href', 'xlink:href', 'x', 'y', 'width', 'height', 'id', 'transform'].includes(a.name)) continue;
      g.setAttribute(a.name, a.value);
    }
    const x = +(u.getAttribute('x') ?? 0), y = +(u.getAttribute('y') ?? 0);
    const tf = `${u.getAttribute('transform') ?? ''}${x || y ? ` translate(${x} ${y})` : ''}`.trim();
    if (tf) g.setAttribute('transform', tf);
    const inner = target.cloneNode(true) as Element;
    stripIds(inner);
    g.appendChild(inner);
    u.parentNode!.replaceChild(g, u);
  }
}

// A <path> holding several separate shapes (all the stars of Australia in one path) -> one path each.
// Sub-shapes that overlap stay together so holes (even-odd cut-outs) keep working.
function splitCompoundPaths(root: Element, inNonRender = false) {
  for (const c of children(root)) {
    if (NON_RENDER.has(c.tagName)) continue;
    if (c.tagName !== 'path') {
      splitCompoundPaths(c, inNonRender);
      continue;
    }
    if (c.getAttribute('id') || /marker/.test(c.getAttribute('style') ?? '')) continue;
    const subs = splitPath(c.getAttribute('d') ?? '');
    if (subs.length < 2) continue;
    const boxes = subs.map((s) => roughBox(s.pts) as Box);
    // Pixel masks of each sub-shape (in the path's own coordinates) to test real overlap,
    // since boxes of diagonal shapes overlap far too easily.
    const all = boxes.reduce(union);
    const MW = 200;
    const mh = Math.max(1, Math.round((MW * all[3]) / Math.max(all[2], 1e-6)));
    const MH = Math.min(mh, 800);
    const masks: (Uint8Array | null)[] = subs.map(() => null);
    const mask = (i: number) => {
      if (!masks[i]) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${all[0] - 1} ${all[1] - 1} ${all[2] + 2} ${all[3] + 2}" width="${MW}" height="${MH}" preserveAspectRatio="none"><path d="${subs[i].d}"/></svg>`;
        const { px } = renderRGBA(svg, MW);
        const m = new Uint8Array(px.length / 4);
        for (let p = 0; p < m.length; p++) m[p] = px[p * 4 + 3] >= 128 ? 1 : 0;
        masks[i] = m;
      }
      return masks[i]!;
    };
    const touch = (a: number, b: number) => {
      const A = mask(a), B = mask(b);
      for (let p = 0; p < A.length; p++) if (A[p] && B[p]) return true;
      return false;
    };
    const par = subs.map((_, i) => i);
    const f = (i: number): number => (par[i] === i ? i : (par[i] = f(par[i])));
    for (let a = 0; a < subs.length; a++)
      for (let b = a + 1; b < subs.length; b++)
        if (f(a) !== f(b) && overlaps(boxes[a], boxes[b], 0.5) && touch(a, b)) par[f(a)] = f(b);
    const clusters = new Map<number, number[]>();
    subs.forEach((_, i) => {
      const r = f(i);
      if (!clusters.has(r)) clusters.set(r, []);
      clusters.get(r)!.push(i);
    });
    if (clusters.size < 2) continue;
    for (const idx of clusters.values()) {
      const p = c.cloneNode(false) as Element;
      p.setAttribute('d', idx.map((i) => subs[i].d).join(''));
      c.parentNode!.insertBefore(p, c);
    }
    c.parentNode!.removeChild(c);
  }
}

/**
 * The drawing a flag is cut up from, at its real shape (H high, `w` wide), with any colour fixes
 * from overrides.json applied. It's the Wikimedia drawing (sources/true-shape, else
 * sources/wikimedia); only flags with neither keep flag-icons' 4:3 drawing. The same drawing is the
 * picture players see of the flag (public/flags).
 */
export function sourceSvg(code: string, ov: Overrides[string] = {}): { svg: string; w: number } {
  const file = drawingFile(code);
  let src: string, w: number;
  if (file) ({ normalized: src, w } = readWikimedia(code, file));
  else [src, w] = [fs.readFileSync(path.join(SRC, `${code}.svg`), 'utf8'), 640];
  for (const [from, to] of Object.entries(ov.recolor ?? {})) src = src.replace(new RegExp(from, 'gi'), to);
  for (const [from, to] of ov.replace ?? []) {
    if (!src.includes(from)) throw new Error(`${code}: override "replace" text not found: ${from}`);
    src = src.replace(from, to);
  }
  return { svg: src, w };
}

const WIKI = path.join(ROOT, 'sources/wikimedia');

const TRUE_SHAPE = path.join(ROOT, 'sources/true-shape');
/** sources/wikimedia files that aren't the flag the game shows (Commons' Cocos (Keeling) Islands file is the Australian flag). */
const NOT_TRUE_SHAPE = new Set(['cc']);

/** The Wikimedia drawing of a flag, if there is one. */
function drawingFile(code: string): string | null {
  const files = [path.join(TRUE_SHAPE, `${code}.svg`), ...(NOT_TRUE_SHAPE.has(code) ? [] : [path.join(WIKI, `${code}.svg`)])];
  return files.find((f) => fs.existsSync(f)) ?? null;
}

/**
 * A Wikimedia SVG, cleaned of editor data, ids prefixed (so they can't clash) and scaled to H high
 * at its own shape: `w` x H (w rounded to an even number, so measuring pixels come out whole).
 */
function readWikimedia(code: string, file: string): { normalized: string; w: number } {
  let wm = fs.readFileSync(file, 'utf8')
    // drop editor annotations (Inkscape/Sodipodi) and metadata: they draw nothing and confuse renderers
    .replace(/<(sodipodi|inkscape):[\w-]+[^>]*\/>/g, '')
    .replace(/<(sodipodi|inkscape):([\w-]+)[^>]*>[\s\S]*?<\/\1:\2>/g, '')
    .replace(/<metadata[\s\S]*?<\/metadata>/g, '')
    .replace(/\s(sodipodi|inkscape|rdf|cc|dc):[\w-]+="[^"]*"/g, '');
  // A shape drawn huge and scaled down by a tiny amount (Pakistan's and Niue's stars) is lost by the
  // renderer's rounding: scale its numbers directly instead. Every number of points / a path without
  // arcs scales the same way.
  wm = wm.replace(/<(polygon|path)\b([^>]*?)\s(points|d)="([^"]*)"([^>]*?)\stransform="([^"]*?)\s*scale\(([\d.e-]+)\)"/g, (all, tag, a, attr, val, b, tf, k) => {
    const f = +k;
    if (!(f > 0 && f < 1e-3) || /[aA]/.test(val)) return all;
    const scaled = val.replace(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g, (n: string) => String(Math.round(+n * f * 1e4) / 1e4));
    const rest = tf.trim();
    return `<${tag}${a} ${attr}="${scaled}"${b}${rest ? ` transform="${rest}"` : ''}`;
  });
  const pre = `wm${code.replace(/[^a-z]/g, '')}-`;
  wm = wm
    .replace(/(\sid=")([^"]+)(")/g, (_, a, id, b) => a + pre + id + b)
    .replace(/url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/g, (_, id) => `url(#${pre}${id})`)
    .replace(/((?:xlink:)?href=")#([^"]+)(")/g, (_, a, id, b) => `${a}#${pre}${id}${b}`);
  const doc = new DOMParser().parseFromString(wm, 'image/svg+xml');
  const root = doc.documentElement as unknown as Element;
  const vbAttr = root.getAttribute('viewBox');
  const num = (v: string | null) => parseFloat(v ?? '') || 0;
  const vb = vbAttr ? vbAttr.trim().split(/[\s,]+/).map(Number) : [0, 0, num(root.getAttribute('width')), num(root.getAttribute('height'))];
  // Qatar's file draws in a 75 x 18 box stretched to its real 28:11 (preserveAspectRatio="none"): then
  // the width and height give the shape.
  const [aw, ah] = [num(root.getAttribute('width')), num(root.getAttribute('height'))];
  const stretched = root.getAttribute('preserveAspectRatio') === 'none' && aw > 0 && ah > 0;
  const w = Math.round(((stretched ? aw / ah : vb[2] / vb[3]) * H) / 2) * 2;
  const [sx, sy] = [w / vb[2], H / vb[3]]; // the same, give or take the rounding (unless stretched)
  // Sizes in % mean "of the drawing" (Paraíba's width="100%"): spell them out, as pieces get moved into groups.
  const pct = (v: string, of: number) => String((parseFloat(v) / 100) * of);
  const inner = children(root)
    .map((c) => serialize(c))
    .join('')
    .replace(/\s(width|x|cx|x1|x2)="(-?[\d.]+)%"/g, (_, a, v) => ` ${a}="${pct(v, vb[2])}"`)
    .replace(/\s(height|y|cy|y1|y2)="(-?[\d.]+)%"/g, (_, a, v) => ` ${a}="${pct(v, vb[3])}"`);
  const presentation = attrString(root, new Set([...ROOT_SKIP, 'preserveAspectRatio', 'class']));
  // keep the file's namespace declarations (Inkscape files use inkscape:/sodipodi: attributes)
  const ns = Array.from({ length: root.attributes.length }, (_, i) => root.attributes[i])
    .filter((a) => a.name.startsWith('xmlns:') && a.name !== 'xmlns:xlink')
    .map((a) => ` ${a.name}="${a.value}"`)
    .join('');
  const normalized = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${ns} viewBox="0 0 ${w} ${H}"><g transform="scale(${sx} ${sy}) translate(${-vb[0]} ${-vb[1]})"${presentation}>${inner}</g></svg>`;
  return { normalized, w };
}

/** Do two shapes touch (within 2 measuring pixels, about 4 flag units)? */
function touching(a: Mask, b: Mask, reach = 2): boolean {
  const x0 = Math.max(a.x0, b.x0 - reach), x1 = Math.min(a.x0 + a.w, b.x0 + b.w + reach);
  const y0 = Math.max(a.y0, b.y0 - reach), y1 = Math.min(a.y0 + a.h, b.y0 + b.h + reach);
  if (x0 >= x1 || y0 >= y1) return false;
  const bAt = (x: number, y: number) => {
    const lx = x - b.x0, ly = y - b.y0;
    return lx >= 0 && ly >= 0 && lx < b.w && ly < b.h && b.bits[ly * b.w + lx] === 1;
  };
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (!a.bits[(y - a.y0) * a.w + (x - a.x0)]) continue;
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (bAt(x + dx, y + dy)) return true;
    }
  return false;
}

// ---------------------------------------------------------------------------

/** Reads any SVG into its defs and drawable pieces (each piece keeps its parent groups). */
function piecesOf(src: string): { defs: string; rawLeaves: { m: string }[] } {
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  const root = doc.documentElement as unknown as Element;
  normalizeColors(root);
  expandMarkers(root);
  expandUses(root);
  splitCompoundPaths(root);

  const defsParts: string[] = [];
  const rawLeaves: { m: string }[] = [];
  const rootAttrs = attrString(root, ROOT_SKIP, { fill: '#000000' });

  // Collect defs and outermost id-bearing renderable elements (targets of <use>).
  const collectIds = (el: Element, inDefs: boolean) => {
    for (const c of children(el)) {
      const tag = c.tagName;
      if (tag === 'defs') {
        for (const d of children(c)) defsParts.push(cleanMarkup(serialize(d)));
        continue;
      }
      if (NON_RENDER.has(tag)) {
        defsParts.push(cleanMarkup(serialize(c)));
        continue;
      }
      if (!inDefs && c.getAttribute('id')) {
        defsParts.push(cleanMarkup(serialize(c)));
        continue; // descendants are already included in this clone
      }
      collectIds(c, inDefs);
    }
  };
  collectIds(root, false);
  const defs = defsParts.join('');

  // Walk drawable leaves in paint order, keeping their ancestor chain.
  const walk = (el: Element, open: string[], close: string[]) => {
    for (const c of children(el)) {
      const tag = c.tagName;
      if (NON_RENDER.has(tag)) continue;
      if (CONTAINERS.has(tag)) {
        open.push(`<g${attrString(c, new Set(['id', 'href', 'xlink:href', 'target']))}>`);
        close.push('</g>');
        walk(c, open, close);
        open.pop();
        close.pop();
        continue;
      }
      const clone = c.cloneNode(true) as Element;
      stripIds(clone);
      const m = `<g${rootAttrs}>${open.join('')}${cleanMarkup(serialize(clone))}${close.join('')}</g>`;
      rawLeaves.push({ m });
    }
  };
  walk(root, [], []);
  return { defs, rawLeaves };
}

function extractFlag(code: string, name: string, ov: Overrides[string] = {}) {
  const { svg: src, w } = sourceSvg(code, ov);
  setWidth(w);
  const { defs: srcDefs, rawLeaves } = piecesOf(src);
  let defs = srcDefs;

  // Measure every leaf alone.
  const leaves: (Leaf & { area: number; color: string; mask: Mask | null })[] = [];
  const warnings: string[] = [];
  for (const raw of rawLeaves) {
    const { area, box, color, mask } = measure(wrap(defs, raw.m));
    if (!box) continue; // draws nothing at all (thin lines are kept: they matter in coats of arms)
    leaves.push({ m: raw.m, k: 'f', g: -1, c: false, b: box, area, color, mask });
  }

  // Hand fix: pieces painted in the background colour to look like gaps (India's white disc, the
  // Star of David's insides) become real see-through holes, so they don't carry that colour onto
  // another flag. The flag itself looks the same.
  // "covers": pieces painted in the background colour to hide part of an emblem (a crescent drawn as a
  // white disc with a green disc over it). Each becomes a see-through hole in the emblem pieces drawn
  // before it, so the trick doesn't carry the old background onto another flag.
  if (ov.covers?.length) {
    const fieldish = (b: Box) => {
      const t = touches(b);
      return ((t.l || t.t || t.r || t.b) && (b[2] >= 0.25 * W || b[3] >= 0.25 * H)) || boxArea(b) >= 0.5;
    };
    const hit = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
    const covers = new Set(ov.covers);
    ov.holes = [
      ...(ov.holes ?? []),
      ...[...covers].sort((a, b) => a - b).map((c) => ({
        cut: [c],
        from: leaves.map((l, j) => (j < c && !covers.has(j) && !fieldish(l.b) && hit(l.b, leaves[c].b) ? j : -1)).filter((j) => j >= 0),
      })),
    ];
  }
  if (ov.holes?.length) {
    const R = `x="${-W}" y="${-H}" width="${3 * W}" height="${3 * H}"`;
    const black = (m: string) => m.replace(/\b(fill|stroke)="(?!none")[^"]*"/g, '$1="black"');
    const cut = new Set(ov.holes.flatMap((h) => h.cut));
    ov.holes.forEach((h, n) => {
      const id = `${code}-hole${n}`;
      defs += `<mask id="${id}" maskUnits="userSpaceOnUse" ${R}><rect ${R} fill="white"/>${h.cut.map((i) => black(leaves[i].m)).join('')}</mask>`;
      for (const i of h.from) {
        const m = `<g mask="url(#${id})">${leaves[i].m}</g>`;
        const { area, box, color, mask } = measure(wrap(defs, m));
        if (box) Object.assign(leaves[i], { m, b: box, area, color, mask });
        else cut.add(i); // nothing left of it
      }
    });
    for (let i = leaves.length - 1; i >= 0; i--) if (cut.has(i)) leaves.splice(i, 1);
  }

  // Classify field vs emblem.
  leaves.forEach((lf, i) => {
    const t = touches(lf.b);
    const touchesAny = t.l || t.t || t.r || t.b;
    const big = lf.b[2] >= 0.25 * W || lf.b[3] >= 0.25 * H;
    let field = (touchesAny && big) || boxArea(lf.b) >= 0.5;
    if (ov.emblemBox) field = !inside(lf.b, ov.emblemBox as Box);
    if (ov.allField) field = true;
    if (ov.field?.includes(i)) field = true;
    if (ov.emblem?.includes(i)) field = false;
    lf.k = field ? 'f' : 'e';
  });

  // Canton: field pieces in the top-left corner (not full-width / full-height).
  let canton: FlagData['canton'] = null;
  const bgUnder = (first: number, cb: Box): string | null => {
    // Background colour under the canton: last full-flag field piece drawn before it.
    for (let i = first - 1; i >= 0; i--) {
      if (leaves[i].k === 'f' && inside(cb, leaves[i].b, 2)) return (leaves[i].m.match(/fill="(#[0-9a-f]{6})"/g) ?? []).pop()?.slice(6, 13) ?? null;
    }
    return null;
  };
  if (ov.cantonBox && !ov.noCanton) {
    // A set corner box: its pieces are the ones mostly inside it, even ones a later piece cuts short
    // (Chile's blue runs down under the red; the Union Jack's cross runs on under the blue).
    const cb = ov.cantonBox as Box;
    const members = leaves
      .map((l, i) => {
        if (l.b[2] >= 0.9 * W || l.b[3] >= 0.9 * H) return -1; // a whole-flag piece: the background
        const ix = Math.max(0, Math.min(l.b[0] + l.b[2], cb[0] + cb[2]) - Math.max(l.b[0], cb[0]));
        const iy = Math.max(0, Math.min(l.b[1] + l.b[3], cb[1] + cb[3]) - Math.max(l.b[1], cb[1]));
        return ix * iy >= 0.5 * l.b[2] * l.b[3] ? i : -1;
      })
      .filter((i) => i >= 0);
    if (members.length) {
      canton = { b: roundBox(cb), bg: bgUnder(Math.min(...members), cb), leaves: members };
      members.forEach((i) => (leaves[i].c = true));
    }
  } else if (!ov.noCanton) {
    const cornerField = leaves.filter((l) => {
      if (l.k !== 'f') return false;
      const x1 = l.b[0] + l.b[2], y1 = l.b[1] + l.b[3];
      return x1 <= 0.62 * W + EDGE && y1 <= 0.62 * H + EDGE;
    });
    if (cornerField.length) {
      const cb = cornerField.map((l) => l.b).reduce(union);
      const anchored = cb[0] <= EDGE && cb[1] <= EDGE;
      const sized = cb[2] >= 0.25 * W && cb[3] >= 0.3 * H;
      // The corner pieces must fill most of their box (a real canton, not a diagonal sliver).
      const cover = anchored && sized ? measure(wrap(defs, cornerField.map((l) => l.m).join(''))).area / boxArea(cb) : 0;
      const members = leaves.map((l, i) => (inside(l.b, cb) ? i : -1)).filter((i) => i >= 0);
      // Needs something inside it: a plain coloured quarter (Norway, Dominican Rep.) is not a canton.
      if (anchored && sized && cover >= 0.45 && members.length >= 2) {
        canton = { b: roundBox(cb), bg: bgUnder(Math.min(...members), cb), leaves: members };
        members.forEach((i) => (leaves[i].c = true));
      }
    }
  }

  // Inside a canton, big pieces that reach the canton's edge are part of it (Union Jack bits), not emblems.
  if (canton) {
    const cb = canton.b;
    for (const i of canton.leaves) {
      const l = leaves[i];
      if (l.k !== 'e' || ov.emblem?.includes(i)) continue;
      const reach = l.b[0] <= cb[0] + EDGE || l.b[1] <= cb[1] + EDGE || l.b[0] + l.b[2] >= cb[0] + cb[2] - EDGE || l.b[1] + l.b[3] >= cb[1] + cb[3] - EDGE;
      const big = l.b[2] >= 0.25 * cb[2] || l.b[3] >= 0.25 * cb[3];
      if (reach && big) l.k = 'f';
    }
  }

  // Group emblem leaves into parts you can move separately. Two pieces are one part when their
  // shapes actually touch (not just their boxes: a crescent and its star are two parts), or when
  // they are look-alike copies (rows / rings of stars).
  const em = leaves.map((l, i) => (l.k === 'e' ? i : -1)).filter((i) => i >= 0);
  const parent = new Map<number, number>(em.map((i) => [i, i]));
  const find = (i: number): number => {
    while (parent.get(i) !== i) i = parent.get(i)!;
    return i;
  };
  const join = (a: number, b: number) => parent.set(find(a), find(b));
  const colorsOf = (i: number) => leaves[i].color;
  const lookAlike = (a: Leaf & { area: number }, b: Leaf & { area: number }, ca: string, cb: string) =>
    ca === cb &&
    a.area < 0.02 &&
    Math.abs(a.b[2] - b.b[2]) <= Math.max(3, 0.1 * a.b[2]) &&
    Math.abs(a.b[3] - b.b[3]) <= Math.max(3, 0.1 * a.b[3]) &&
    Math.abs(a.area - b.area) <= 0.15 * Math.max(a.area, b.area);
  const emColors = em.map(colorsOf);
  for (let a = 0; a < em.length; a++)
    for (let b = a + 1; b < em.length; b++) {
      const A = leaves[em[a]], B = leaves[em[b]];
      if (A.c !== B.c) continue; // never mix canton pieces (Union Jack bits) with emblems outside it
      if (find(em[a]) === find(em[b])) continue;
      if (ov.mergeEmblems || lookAlike(A, B, emColors[a], emColors[b]) || (overlaps(A.b, B.b, 6) && touching(A.mask!, B.mask!))) join(em[a], em[b]);
    }

  let clusters = [...em.reduce((m, i) => {
    const r = find(i);
    if (!m.has(r)) m.set(r, []);
    m.get(r)!.push(i);
    return m;
  }, new Map<number, number[]>()).values()];

  // A part that sits on top of a bigger part (stars on Brazil's globe, details on a shield), or is
  // enclosed by it (the picture inside a seal's ring), belongs to it. Tiny floating bits join the
  // nearest part, so coats of arms don't fall apart into crumbs.
  const fullMask = (idx: number[]) => {
    const m = new Uint8Array(RW * RH);
    for (const i of idx) {
      const k = leaves[i].mask!;
      for (let y = 0; y < k.h; y++) for (let x = 0; x < k.w; x++) if (k.bits[y * k.w + x]) m[(y + k.y0) * RW + x + k.x0] = 1;
    }
    return m;
  };
  const holds = (outer: Uint8Array, ob: Box, inner: Box) => {
    const cx = Math.round((inner[0] + inner[2] / 2) * S), cy = Math.round((inner[1] + inner[3] / 2) * S);
    const at = (x: number, y: number) => x >= 0 && y >= 0 && x < RW && y < RH && outer[y * RW + x] === 1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (at(cx + dx, cy + dy)) return true; // sits on it
    const [bx0, by0, bx1, by1] = [ob[0] * S, ob[1] * S, (ob[0] + ob[2]) * S, (ob[1] + ob[3]) * S].map(Math.round);
    const ray = (sx: number, sy: number) => {
      for (let x = cx + sx, y = cy + sy; x >= bx0 && x <= bx1 && y >= by0 && y <= by1; x += sx, y += sy) if (at(x, y)) return true;
      return false;
    };
    return ray(1, 0) && ray(-1, 0) && ray(0, 1) && ray(0, -1); // enclosed on all four sides
  };
  for (let changed = true; changed; ) {
    changed = false;
    const boxes = clusters.map((idx) => idx.map((i) => leaves[i].b).reduce(union));
    const areas = clusters.map((idx) => idx.reduce((s, i) => s + leaves[i].area, 0));
    const masks = new Map<number, Uint8Array>();
    const maskOf = (k: number) => masks.get(k) ?? (masks.set(k, fullMask(clusters[k])), masks.get(k)!);
    outer: for (let a = 0; a < clusters.length; a++) {
      const side = leaves[clusters[a][0]].c;
      for (let b = 0; b < clusters.length; b++) {
        if (a === b || boxArea(boxes[a]) > boxArea(boxes[b]) || leaves[clusters[b][0]].c !== side) continue;
        if (overlaps(boxes[a], boxes[b], 0) && holds(maskOf(b), boxes[b], boxes[a])) {
          clusters[b].push(...clusters[a]);
          clusters.splice(a, 1);
          changed = true;
          break outer;
        }
      }
      // tiny crumb: join the closest part nearby
      if (areas[a] < 0.0015) {
        let best = -1, bestGap = 30;
        for (let b = 0; b < clusters.length; b++) {
          if (a === b || leaves[clusters[b][0]].c !== side) continue;
          const A = boxes[a], B = boxes[b];
          const gap = Math.max(0, B[0] - (A[0] + A[2]), A[0] - (B[0] + B[2]), B[1] - (A[1] + A[3]), A[1] - (B[1] + B[3]));
          if (gap < bestGap) { bestGap = gap; best = b; }
        }
        if (best >= 0) {
          clusters[best].push(...clusters[a]);
          clusters.splice(a, 1);
          changed = true;
          break outer;
        }
      }
    }
  }

  // Hand fix: parts inside the same box become one part.
  for (const mb of ov.mergeBoxes ?? []) {
    const inBox = clusters.filter((idx) => {
      const b = idx.map((i) => leaves[i].b).reduce(union);
      const cx = b[0] + b[2] / 2, cy = b[1] + b[3] / 2;
      return cx >= mb[0] && cx <= mb[0] + mb[2] && cy >= mb[1] && cy <= mb[1] + mb[3];
    });
    if (inBox.length > 1) clusters = [...clusters.filter((c) => !inBox.includes(c)), inBox.flat()];
  }
  // Hand fix: exact parts, by piece index (can split as well as merge, e.g. a star the canoe swallowed).
  for (const want of (ov.groups ?? []).map((g) => [...new Set(g)]).filter((g) => g.length)) {
    const inSome = new Set(clusters.flat());
    const part = want.filter((i) => inSome.has(i));
    if (part.length !== want.length) throw new Error(`override "groups": pieces ${want.filter((i) => !inSome.has(i))} are not emblem pieces`);
    clusters = clusters.map((c) => c.filter((i) => !part.includes(i))).filter((c) => c.length);
    clusters.push(part);
  }

  const groups: Group[] = clusters
    .map((idx) => idx.sort((a, b) => a - b))
    .map((idx) => {
      const b = idx.map((i) => leaves[i].b).reduce(union);
      return { b: roundBox(b), a: Math.round(idx.reduce((s, i) => s + leaves[i].area, 0) * 10000) / 10000, leaves: idx };
    })
    .sort((a, b) => b.a - a.a);
  groups.forEach((g, gi) => g.leaves.forEach((i) => (leaves[i].g = gi)));

  // Main emblem: the biggest group outside the canton (or inside it if that's all there is, e.g. the US stars).
  const big = groups.map((g, gi) => gi).filter((gi) => boxArea(groups[gi].b) >= 0.008);
  const outside = big.filter((gi) => !groups[gi].leaves.every((i) => leaves[i].c));
  const primary = outside.length ? outside[0] : big.length ? big[0] : -1;

  // Horizontal-stripes flag (can receive a canton): every field piece spans the full width.
  const fieldLeaves = leaves.filter((l) => l.k === 'f');
  const striped =
    !ov.noStriped &&
    !canton &&
    fieldLeaves.length > 0 &&
    fieldLeaves.every((l) => l.b[0] <= EDGE && l.b[0] + l.b[2] >= W - EDGE && l.area >= 0.95 * boxArea(l.b));

  // Palette by visible area in the full flag, and colours of the field alone.
  const paletteOf = (pieces: typeof leaves) => {
    const svg = wrap(defs, pieces.map((l) => l.m).join(''));
    const { px, w: fw, h: fh } = renderRGBA(svg);
    const used = [...new Set(svg.match(/#[0-9a-f]{6}/g) ?? [])];
    const rgb = used.map((c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
    const counts = new Array(used.length).fill(0);
    for (let p = 0; p < fw * fh; p++) {
      if (px[p * 4 + 3] < 255) continue;
      const R = px[p * 4], G = px[p * 4 + 1], B = px[p * 4 + 2];
      let best = -1, bestD = 6;
      for (let k = 0; k < rgb.length; k++) {
        const d = Math.abs(rgb[k][0] - R) + Math.abs(rgb[k][1] - G) + Math.abs(rgb[k][2] - B);
        if (d < bestD) { bestD = d; best = k; }
      }
      if (best >= 0) counts[best]++;
    }
    return used
      .map((c, k) => ({ c, a: Math.round((counts[k] / (fw * fh)) * 1000) / 1000 }))
      .filter((p) => p.a > 0)
      .sort((a, b) => b.a - a.a);
  };
  const palette = paletteOf(leaves);
  // Field colours with the main emblem taken out (Japan -> just white).
  // Field colours with the emblems taken out (Japan -> just white). This is what a new colour scheme repaints.
  const allEmblems = new Set(emblemGroupsOf(groups, leaves, primary, W));
  const fieldPalette = paletteOf(leaves.filter((l) => !allEmblems.has(l.g)));
  const fieldColors = majorColors(fieldPalette).length; // same rule as a colours flag, on the field alone

  // Tiny thumbnails: 32px for spotting look-alike flags here, 16px stored for the game.
  const thumb = renderRGBA(wrap43(defs, leaves.map((l) => l.m).join(''), 32), 32);
  const t16 = renderRGBA(wrap43(defs, leaves.map((l) => l.m).join(''), 16), 16);
  const rgb16 = Buffer.alloc((t16.px.length / 4) * 3);
  for (let p = 0; p < t16.px.length / 4; p++) for (let k = 0; k < 3; k++) rgb16[p * 3 + k] = t16.px[p * 4 + k];

  // Signatures used to keep confusable flags out of the wrong-answer choices.
  const rgbOf = (px: Buffer) => {
    const out = Buffer.alloc((px.length / 4) * 3);
    for (let p = 0; p < px.length / 4; p++) for (let k = 0; k < 3; k++) out[p * 3 + k] = px[p * 4 + k];
    return out;
  };
  const sigSvg = (vb: Box, body: string, w: number, h: number, par = 'none') =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" width="${w}" height="${h}" preserveAspectRatio="${par}"><defs>${defs}</defs>${body}</svg>`;
  const markupOf = (idx: number[]) => idx.map((i) => leaves[i].m).join('');
  const baseSig = rgbOf(renderRGBA(wrap43(defs, leaves.filter((l) => primary < 0 || l.g !== primary).map((l) => l.m).join(''), 16), 16, '#ffffff').px);
  const emblemSig =
    primary >= 0 ? rgbOf(renderRGBA(sigSvg(groups[primary].b, markupOf(groups[primary].leaves), 16, 16, 'xMidYMid meet'), 16, '#808080').px) : null;
  const cantonSig = canton
    ? rgbOf(renderRGBA(sigSvg(canton.b, (canton.bg ? `<rect x="${canton.b[0]}" y="${canton.b[1]}" width="${canton.b[2]}" height="${canton.b[3]}" fill="${canton.bg}"/>` : '') + markupOf(canton.leaves), 16, 12), 16, '#ffffff').px)
    : null;
  // Layout: each pixel labelled by which major colour it is (1st, 2nd, ...), so France and Italy match.
  const layoutOf = (rgb: Buffer, pal: { c: string; a: number }[]) => {
    const majors = pal.filter((p) => p.a >= 0.03).map((p) => [parseInt(p.c.slice(1, 3), 16), parseInt(p.c.slice(3, 5), 16), parseInt(p.c.slice(5, 7), 16)]);
    let out = '';
    for (let p = 0; p < rgb.length / 3; p++) {
      let best = 9, bestD = 80;
      majors.forEach((c, k) => {
        const dd = Math.hypot(c[0] - rgb[p * 3], c[1] - rgb[p * 3 + 1], c[2] - rgb[p * 3 + 2]);
        if (dd < bestD) { bestD = dd; best = k; }
      });
      out += String(Math.min(best, 9));
    }
    return out;
  };
  const layout = layoutOf(rgb16, palette);
  // The same with all emblems taken off: the pattern a party "base" really shows.
  const field16 = rgbOf(renderRGBA(wrap43(defs, leaves.filter((l) => !allEmblems.has(l.g)).map((l) => l.m).join(''), 16), 16, '#ffffff').px);
  const fieldLayout = layoutOf(field16, fieldPalette);

  if (!fieldLeaves.length) warnings.push('no field pieces');
  if (primary >= 0 && boxArea(groups[primary].b) > 0.45) warnings.push('emblem is very large');
  if (groups.length > 6) warnings.push(`${groups.length} emblem groups`);
  if (leaves.length === 1) warnings.push('only one piece');

  const data: FlagData = {
    code,
    name,
    w: W,
    defs,
    leaves: leaves.map(({ area, color, mask, ...l }, i) => ({ ...l, b: roundBox(l.b), ...((ov.writing ?? []).some(([a, z]) => i >= a && i <= z) ? { t: true } : {}) })),
    groups,
    primary,
    canton,
    palette,
    fieldPalette,
  };
  const meta: FlagMeta = {
    code,
    name,
    w: W,
    emblem: primary >= 0 ? groups[primary].b : null,
    emblems: groups.map((g) => g.b),
    canton: canton ? canton.b : null,
    striped,
    palette,
    fieldColors,
    thumb: rgb16.toString('base64'),
    twins: [],
    baseTwins: [],
    emblemTwins: [],
    cantonTwins: [],
    layoutTwins: [],
    patternTwins: [],
    warnings,
  };
  return { data, meta, thumb: thumb.px, sigs: { full: rgb16, base: baseSig, emblem: emblemSig, canton: cantonSig, layout, fieldLayout } };
}

// ---------------------------------------------------------------------------

// A child process stops taking new flags once it uses this much memory (MB); the parent then starts
// a fresh one for the flags that are left.
const WORKER_MB = 2000;

type Result = { failed: true } | { meta: FlagMeta; thumb: Buffer; sigs: ReturnType<typeof extractFlag>['sigs'] };
const reviveBuffers = (_k: string, v: unknown) =>
  v && typeof v === 'object' && (v as { type?: unknown }).type === 'Buffer' && Array.isArray((v as { data?: unknown }).data)
    ? Buffer.from((v as { data: number[] }).data)
    : v;

export function loadInputs() {
  const countries: { code: string; name: string }[] = [
    ...JSON.parse(fs.readFileSync(COUNTRIES, 'utf8')),
    ...EXTRA_FLAGS.map((f) => ({ code: f.code, name: f.name })),
  ];
  const overrides: Overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : {};
  return { countries, overrides };
}

// Child process: extract the given flags in order, writing <dir>/<code>.json for each, until memory runs high.
function worker(dir: string, codes: string[]) {
  const { countries, overrides } = loadInputs();
  const names = new Map(countries.map((c) => [c.code, c.name]));
  for (const code of codes) {
    const ov = overrides[code];
    let res: Result;
    try {
      const { data, meta, thumb, sigs } = extractFlag(code, ov?.name ?? names.get(code)!, ov);
      fs.writeFileSync(path.join(OUT_DATA, 'flags', `${code}.json`), JSON.stringify(data));
      fs.writeFileSync(path.join(OUT_FLAGS, `${code}.svg`), sourceSvg(code, ov).svg); // the drawing it was cut from (real shape, colour fixes)
      const g = data.groups.length;
      console.log(
        `${code.padEnd(7)} ${String(data.leaves.length).padStart(4)} pieces  ${g} emblem group${g === 1 ? ' ' : 's'}` +
          `${data.canton ? '  canton' : ''}${meta.striped ? '  striped' : ''}${meta.warnings.length ? '  ! ' + meta.warnings.join('; ') : ''}`,
      );
      res = { meta, thumb, sigs };
    } catch (e) {
      console.log(`${code.padEnd(7)} FAILED: ${(e as Error).message}`);
      res = { failed: true };
    }
    fs.writeFileSync(path.join(dir, `${code}.json`), JSON.stringify(res));
    if (process.memoryUsage().rss > WORKER_MB * 1e6) return;
  }
}

function main() {
  const { countries, overrides } = loadInputs();
  const only = process.argv.slice(2);
  const todo = countries.filter((c) => fs.existsSync(path.join(EXTRA_BY_CODE.has(c.code) ? WIKI : SRC, `${c.code}.svg`)) && (!only.length || only.includes(c.code)) && !overrides[c.code]?.exclude);

  fs.mkdirSync(path.join(OUT_DATA, 'flags'), { recursive: true });
  fs.mkdirSync(OUT_FLAGS, { recursive: true });

  const metas: FlagMeta[] = [];
  const thumbs = new Map<string, Buffer>();
  const sigs = new Map<string, ReturnType<typeof extractFlag>['sigs']>();
  const t0 = Date.now();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flag-fusion-extract-'));
  try {
    let left = todo.map((c) => c.code);
    while (left.length) {
      const r = spawnSync(process.execPath, [...process.execArgv, import.meta.filename, '--worker', dir, ...left], { stdio: 'inherit' });
      const done = new Set(left.filter((code) => fs.existsSync(path.join(dir, `${code}.json`))));
      if (!done.size) {
        // the child died on its first flag: skip that flag rather than retry it forever
        console.log(`${left[0].padEnd(7)} FAILED: extraction process crashed (exit ${r.status ?? r.signal})`);
        done.add(left[0]);
      }
      left = left.filter((code) => !done.has(code));
    }
    for (const c of todo) {
      const file = path.join(dir, `${c.code}.json`);
      if (!fs.existsSync(file)) continue;
      const res: Result = JSON.parse(fs.readFileSync(file, 'utf8'), reviveBuffers);
      if ('failed' in res) continue;
      metas.push(res.meta);
      thumbs.set(c.code, res.thumb);
      sigs.set(c.code, res.sigs);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Confusable flags per question type (see src/main.ts makeOptions).
  const diff = (a: Buffer, b: Buffer) => {
    let t = 0;
    for (let i = 0; i < a.length; i++) t += Math.abs(a[i] - b[i]);
    return t / a.length;
  };
  const agree = (a: string, b: string) => {
    const one = (x: string, y: string) => {
      const counts = new Map<string, Map<string, number>>();
      for (let i = 0; i < x.length; i++) {
        if (!counts.has(x[i])) counts.set(x[i], new Map());
        const m = counts.get(x[i])!;
        m.set(y[i], (m.get(y[i]) ?? 0) + 1);
      }
      let hit = 0;
      for (const m of counts.values()) hit += Math.max(...m.values());
      return hit / x.length;
    };
    return Math.min(one(a, b), one(b, a));
  };
  for (const a of metas) {
    const sa = sigs.get(a.code)!;
    for (const b of metas) {
      if (a === b) continue;
      const sb = sigs.get(b.code)!;
      if (diff(sa.base, sb.full) < 18 || diff(sa.base, sb.base) < 18) a.baseTwins.push(b.code);
      if (sa.emblem && sb.emblem && diff(sa.emblem, sb.emblem) < 22) a.emblemTwins.push(b.code);
      if (sa.canton && ((sb.canton && diff(sa.canton, sb.canton) < 25) || diff(sa.canton, sb.full) < 25)) a.cantonTwins.push(b.code);
      if (agree(sa.layout, sb.layout) >= 0.9) a.layoutTwins.push(b.code);
      if (agree(sa.fieldLayout, sb.layout) >= 0.9 || agree(sa.fieldLayout, sb.fieldLayout) >= 0.9) a.patternTwins.push(b.code);
    }
  }

  // Identical flags (France / Réunion, and Chad / Romania with slightly different shades): nearly
  // every pixel close in colour, and the same emblem situation (Egypt's eagle vs Yemen's plain
  // stripes are different flags). Twins are never both offered as answers, and only one of each
  // group is dealt.
  for (const a of metas)
    for (const b of metas) {
      if (a === b || a.twins.includes(b.code)) continue;
      const sameEmblem = (!a.emblem && !b.emblem) || (a.emblemTwins.includes(b.code) && b.emblemTwins.includes(a.code));
      if (!sameEmblem) continue;
      const x = sigs.get(a.code)!.full, y = sigs.get(b.code)!.full;
      let close = 0;
      for (let p = 0; p < x.length / 3; p++)
        if (Math.hypot(x[p * 3] - y[p * 3], x[p * 3 + 1] - y[p * 3 + 1], x[p * 3 + 2] - y[p * 3 + 2]) < 60) close++;
      // also: almost no difference at all at 32 px (France / Réunion)
      const pa = thumbs.get(a.code)!, pb = thumbs.get(b.code)!;
      let diff = 0;
      for (let i = 0; i < pa.length; i += 4) diff += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
      if (close >= 0.97 * (x.length / 3) || diff / (pa.length / 4) / 3 < 14) {
        a.twins.push(b.code);
        if (!b.twins.includes(a.code)) b.twins.push(a.code);
      }
    }

  // Merge with existing index when only some flags were run.
  const indexPath = path.join(OUT_DATA, 'index.json');
  let all = metas;
  if (only.length && fs.existsSync(indexPath)) {
    const prev: FlagMeta[] = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    // flags taken out of the game (their data file deleted) drop out of the index, and out of every twin list
    const kept = prev.filter((p) => !only.includes(p.code) && fs.existsSync(path.join(OUT_DATA, 'flags', `${p.code}.json`)));
    all = [...kept, ...metas].sort((a, b) => a.name.localeCompare(b.name));
    const live = new Set(all.map((m) => m.code));
    for (const m of all) for (const k of ['twins', 'baseTwins', 'emblemTwins', 'cantonTwins', 'layoutTwins', 'patternTwins'] as const) m[k] = m[k].filter((c) => live.has(c));
  }
  fs.writeFileSync(indexPath, JSON.stringify(all));
  console.log(`\n${metas.length} flags in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.argv[2] === '--worker') worker(process.argv[3], process.argv.slice(4));
  else main();
}
