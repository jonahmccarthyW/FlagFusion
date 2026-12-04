// Renders contact sheets (PNG) of flags with their detected parts drawn on top, for checking the split.
//   npx tsx scripts/sheet.ts <outDir> [codes...]
// Grey wash = field, coloured boxes = emblem groups (thick = main emblem), dashed = canton.

import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import type { FlagData, FlagMeta } from '../src/types';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const only = process.argv.slice(3);
const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const codes = only.length ? only : index.map((m) => m.code);
const COLS = 4, CW = 680, CH = 560, PER = 12;
const HUES = ['#ff00ff', '#00e5ff', '#ffea00', '#00ff6a', '#ff6d00', '#2979ff', '#ff1744'];

fs.mkdirSync(out, { recursive: true });
for (let s = 0; s * PER < codes.length; s++) {
  const batch = codes.slice(s * PER, (s + 1) * PER);
  const rows = Math.ceil(batch.length / COLS);
  let body = '';
  batch.forEach((code, i) => {
    const d: FlagData = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${code}.json`), 'utf8'));
    const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
    const field = d.leaves.filter((l) => l.k === 'f').map((l) => l.m).join('');
    const emb = d.leaves.filter((l) => l.k === 'e').map((l) => l.m).join('');
    let marks = '';
    d.groups.forEach((g, gi) => {
      const c = HUES[gi % HUES.length];
      marks += `<rect x="${g.b[0]}" y="${g.b[1]}" width="${g.b[2]}" height="${g.b[3]}" fill="none" stroke="${c}" stroke-width="${gi === d.primary ? 12 : 5}"/>`;
    });
    if (d.canton) {
      const b = d.canton.b;
      marks += `<rect x="${b[0] + 4}" y="${b[1] + 4}" width="${b[2] - 8}" height="${b[3] - 8}" fill="none" stroke="#000" stroke-width="8" stroke-dasharray="24 12"/>`;
    }
    body += `<g transform="translate(${x + 10} ${y + 10}) scale(0.96)"><defs>${d.defs}</defs><svg viewBox="0 0 ${d.w ?? 640} 480" width="640" height="480" overflow="hidden">${field}<rect width="${d.w ?? 640}" height="480" fill="#808080" opacity="0.45"/>${emb}${marks}</svg>` +
      `<rect x="${(640 - Math.min(640, (d.w ?? 640) * (480 / Math.max(480, (d.w ?? 640) * 0.75)))) / 2}" y="${(480 - 480 * Math.min(1, 640 / (d.w ?? 640))) / 2}" width="${Math.min(640, (d.w ?? 640) * (480 / Math.max(480, (d.w ?? 640) * 0.75)))}" height="${480 * Math.min(1, 640 / (d.w ?? 640))}" fill="none" stroke="#000" stroke-width="2"/></g>` +
      `<text x="${x + 20}" y="${y + 535}" font-size="40" font-family="sans-serif">${code}  (${d.leaves.length}p, ${d.groups.length}g)</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * CW}" height="${rows * CH}"><rect width="100%" height="100%" fill="#fff"/>${body}</svg>`;
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 2000 } }).render().asPng();
  fs.writeFileSync(path.join(out, `sheet-${String(s + 1).padStart(2, '0')}.png`), png);
}
console.log('done');
