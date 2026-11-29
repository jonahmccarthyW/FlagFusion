// Renders each flag's emblem parts (what you can move separately in Build / party mode),
// each part outlined in its own colour.   npx tsx scripts/parts.ts <outDir> [codes...]
import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import { emblemGroups, emblemsBox } from '../src/fusion';
import type { FlagData, FlagMeta } from '../src/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const only = process.argv.slice(3);
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const load = (c: string): FlagData => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${c}.json`), 'utf8'));
const codes = only.length ? only : index.filter((m) => m.emblem).map((m) => m.code);
const HUES = ['#ff00ff', '#00e5ff', '#ffea00', '#00ff6a', '#ff6d00', '#2979ff', '#ff1744'];
const COLS = 8, CELL = 300, PER = 48;
fs.mkdirSync(out, { recursive: true });
for (let s = 0; s * PER < codes.length; s++) {
  const batch = codes.slice(s * PER, (s + 1) * PER);
  let body = '';
  batch.forEach((code, i) => {
    const d = load(code);
    const gs = emblemGroups(d);
    if (!gs.length) return;
    const u = emblemsBox(d);
    const pad = Math.max(u[2], u[3]) * 0.06;
    const x = (i % COLS) * CELL, y = Math.floor(i / COLS) * (CELL + 40);
    const marks = gs.map((gi, k) => { const b = d.groups[gi].b; return `<rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" fill="none" stroke="${HUES[k % HUES.length]}" stroke-width="${Math.max(u[2], u[3]) / 90}"/>`; }).join('');
    body += `<rect x="${x + 5}" y="${y + 5}" width="${CELL - 10}" height="${CELL - 10}" fill="#9aa3b2"/>` +
      `<svg x="${x + 5}" y="${y + 5}" width="${CELL - 10}" height="${CELL - 10}" viewBox="${u[0] - pad} ${u[1] - pad} ${u[2] + 2 * pad} ${u[3] + 2 * pad}"><defs>${d.defs}</defs>${gs.flatMap((gi) => d.groups[gi].leaves.map((li) => d.leaves[li].m)).join('')}${marks}</svg>` +
      `<text x="${x + 10}" y="${y + CELL + 28}" font-size="26" font-family="sans-serif">${code} (${gs.length})</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CELL}" height="${Math.ceil(batch.length / COLS) * (CELL + 40)}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
  fs.writeFileSync(path.join(out, `parts-${String(s + 1).padStart(2, '0')}.png`), new Resvg(svg, { fitTo: { mode: 'width', value: 1600 } }).render().asPng());
}
console.log(codes.length, 'flags with emblems');
