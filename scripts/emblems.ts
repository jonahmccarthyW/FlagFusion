// Renders every flag's main emblem on its own (what Build mode adds), for checking stray parts.
//   npx tsx scripts/emblems.ts <outDir> [codes...]

import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import type { FlagData, FlagMeta } from '../src/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const only = process.argv.slice(3);
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const codes = (only.length ? only : index.filter((m) => m.emblem).map((m) => m.code));
const COLS = 8, CELL = 300, PER = 48;

fs.mkdirSync(out, { recursive: true });
for (let s = 0; s * PER < codes.length; s++) {
  const batch = codes.slice(s * PER, (s + 1) * PER);
  let body = '';
  batch.forEach((code, i) => {
    const d: FlagData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${code}.json`), 'utf8'));
    if (d.primary < 0) return;
    const g = d.groups[d.primary];
    const x = (i % COLS) * CELL, y = Math.floor(i / COLS) * (CELL + 40);
    const pad = Math.max(g.b[2], g.b[3]) * 0.05;
    body +=
      `<rect x="${x + 5}" y="${y + 5}" width="${CELL - 10}" height="${CELL - 10}" fill="#9aa3b2"/>` +
      `<svg x="${x + 5}" y="${y + 5}" width="${CELL - 10}" height="${CELL - 10}" viewBox="${g.b[0] - pad} ${g.b[1] - pad} ${g.b[2] + 2 * pad} ${g.b[3] + 2 * pad}"><defs>${d.defs}</defs>${g.leaves.map((li) => d.leaves[li].m).join('')}</svg>` +
      `<text x="${x + 10}" y="${y + CELL + 28}" font-size="26" font-family="sans-serif">${code}</text>`;
  });
  const rows = Math.ceil(batch.length / COLS);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CELL}" height="${rows * (CELL + 40)}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
  fs.writeFileSync(path.join(out, `emblems-${String(s + 1).padStart(2, '0')}.png`), new Resvg(svg, { fitTo: { mode: 'width', value: 1600 } }).render().asPng());
}
console.log(codes.length, 'emblems');
