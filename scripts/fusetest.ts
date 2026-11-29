// Renders random fusions to a PNG sheet for eyeballing.
//   npx tsx scripts/fusetest.ts <out.png> [count-per-kind] [seed]

import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import { canFuse, fuse, type FusionKind } from '../src/fusion';
import type { FlagData, FlagMeta } from '../src/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const per = +(process.argv[3] ?? 8);
let seed = +(process.argv[4] ?? 1);
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const load = (c: string): FlagData => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${c}.json`), 'utf8'));

const items: { svg: string; label: string }[] = [];
for (const kind of ['colors', 'emblem', 'canton'] as FusionKind[]) {
  const pairs: [FlagMeta, FlagMeta][] = [];
  for (const A of index) for (const B of index) if (canFuse(kind, A, B)) pairs.push([A, B]);
  console.log(kind, pairs.length, 'possible pairs');
  for (let i = 0; i < per; i++) {
    const [A, B] = pairs[Math.floor(rand() * pairs.length)];
    items.push({ svg: fuse(kind, load(A.code), load(B.code)), label: `${kind}: ${A.code} + ${B.code}` });
  }
}
const COLS = 4, CW = 680, CH = 560;
const body = items
  .map((it, i) => {
    const x = (i % COLS) * CW + 20, y = Math.floor(i / COLS) * CH + 10;
    const inner = it.svg.replace('<svg ', `<svg x="${x}" y="${y}" `);
    return `${inner}<rect x="${x}" y="${y}" width="640" height="480" fill="none" stroke="#000" stroke-width="2"/><text x="${x}" y="${y + 525}" font-size="36" font-family="sans-serif">${it.label}</text>`;
  })
  .join('');
const rows = Math.ceil(items.length / COLS);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CW}" height="${rows * CH}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
fs.writeFileSync(out, new Resvg(svg, { fitTo: { mode: 'width', value: 1600 } }).render().asPng());
console.log('wrote', out);
