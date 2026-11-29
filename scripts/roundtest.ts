// Simulates the game's round generation (same rules as the browser) and renders accepted rounds.
//   npx tsx scripts/roundtest.ts <out.png> [rounds] [seed]
import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import { CHECK_H, CHECK_W, judge } from '../src/check';
import { canFuse, flagSvg, fuseDetail, type FusionKind, KIND_TEXT } from '../src/fusion';
import { isCanonical, makeOptions } from '../src/rounds';
import type { FlagData, FlagMeta } from '../src/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const n = +(process.argv[3] ?? 24);
let seed = +(process.argv[4] ?? 1);
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const load = (c: string): FlagData => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${c}.json`), 'utf8'));
const px = (svg: string, w: number) => {
  const img = new Resvg(svg, { fitTo: { mode: 'width', value: w }, background: '#fff', font: { loadSystemFonts: false } }).render();
  return new Uint8Array(img.pixels);
};
const kinds: FusionKind[] = ['emblem', 'colors', 'canton'];
const pairs = Object.fromEntries(kinds.map((k) => [k, [] as [FlagMeta, FlagMeta][]]));
const byCode = new Map(index.map((m) => [m.code, m]));
for (const k of kinds) for (const A of index) for (const B of index) if (isCanonical(A, byCode) && isCanonical(B, byCode) && canFuse(k, A, B)) pairs[k].push([A, B]);
const rejects: Record<string, number> = {};
const items: { svg: string; label: string }[] = [];
let tries = 0;
while (items.length < n) {
  const kind = kinds[Math.floor(rand() * 3)];
  const [a, b] = pairs[kind][Math.floor(rand() * pairs[kind].length)];
  tries++;
  const A = load(a.code), B = load(b.code);
  const res = fuseDetail(kind, A, B);
  const why = judge(kind, { F: px(res.svg, CHECK_W), orig: px(flagSvg(A), CHECK_W), base: px(res.base, CHECK_W), small: px(res.svg, 16) }, res.box, index, a.code);
  if (why) { const key = `${kind}: ${why.startsWith('looks like') ? 'looks like a real flag' : why}`; rejects[key] = (rejects[key] ?? 0) + 1; continue; }
  items.push({ svg: res.svg, label: `${items.length + 1}. ${kind}: ${a.name.slice(0, 16)} + ${b.name.slice(0, 16)}` });
  const ex = new Set([a.code, b.code, ...a.twins, ...b.twins]);
  const oa = makeOptions(a, ex, kind, 'a', index, rand).map((m) => (m === a ? `[${m.name}]` : m.name));
  const ob = makeOptions(b, ex, kind, 'b', index, rand).map((m) => (m === b ? `[${m.name}]` : m.name));
  console.log(`${items.length}. ${KIND_TEXT[kind].a} ${oa.join(' | ')}
    ${KIND_TEXT[kind].b} ${ob.join(' | ')}`);
}
console.log(`${n} accepted out of ${tries} tries`, rejects);
const COLS = 4, CW = 680, CH = 560;
const body = items.map((it, i) => {
  const x = (i % COLS) * CW + 20, y = Math.floor(i / COLS) * CH + 10;
  return `${it.svg.replace('<svg ', `<svg x="${x}" y="${y}" `)}<rect x="${x}" y="${y}" width="640" height="480" fill="none" stroke="#000" stroke-width="2"/><text x="${x}" y="${y + 525}" font-size="32" font-family="sans-serif">${it.label.replace(/&/g, '&amp;')}</text>`;
}).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CW}" height="${Math.ceil(items.length / COLS) * CH}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
fs.writeFileSync(out, new Resvg(svg, { fitTo: { mode: 'width', value: 1600 } }).render().asPng());
