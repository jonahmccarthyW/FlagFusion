// Side-by-side: flag-icons emblem (left) vs the Wikimedia emblem swapped in (right), for checking.
//   npx tsx scripts/compare-emblems.ts <outDir> [codes...]
import { Resvg } from '@resvg/resvg-js';
import fs from 'node:fs';
import path from 'node:path';
import { emblemGroups, emblemsBox } from '../src/fusion';
import { hybridSvg } from './extract';

const ROOT = path.resolve(import.meta.dirname, '..');
const out = process.argv[2];
const only = process.argv.slice(3);
const codes = only.length ? only : fs.readdirSync(path.join(ROOT, 'sources/wikimedia')).map((f) => f.replace('.svg', ''));
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/overrides.json'), 'utf8'));
fs.mkdirSync(out, { recursive: true });
const PER = 12, COLS = 4, CW = 760, CH = 330;
for (let s = 0; s * PER < codes.length; s++) {
  let body = '';
  codes.slice(s * PER, (s + 1) * PER).forEach((code, i) => {
    const d = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/flags', `${code}.json`), 'utf8'));
    if (!emblemGroups(d).length) return;
    const u = emblemsBox(d);
    const pad = Math.max(u[2], u[3]) * 0.15;
    const vb = `${u[0] - pad} ${u[1] - pad} ${u[2] + 2 * pad} ${u[3] + 2 * pad}`;
    const fiSrc = fs.readFileSync(path.join(ROOT, 'node_modules/flag-icons/flags/4x3', `${code}.svg`), 'utf8');
    let hy = '';
    try { hy = hybridSvg(code, fiSrc, { ...(overrides[code] ?? {}), wikimediaEmblem: true }); } catch (e) { hy = ''; console.log(code, 'FAILED', (e as Error).message); }
    const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
    const cell = (src: string, dx: number) => src.replace(/<svg([^>]*?)viewBox="[^"]*"/, `<svg$1 x="${x + dx}" y="${y + 10}" width="360" height="270" viewBox="${vb}"`);
    body += cell(fiSrc, 10) + (hy ? cell(hy, 380) : '') + `<text x="${x + 10}" y="${y + 310}" font-size="24" font-family="sans-serif">${code}: flag-icons | Wikimedia</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${COLS * CW}" height="${3 * CH}"><rect width="100%" height="100%" fill="#9aa3b2"/>${body}</svg>`;
  fs.writeFileSync(path.join(out, `compare-${String(s + 1).padStart(2, '0')}.png`), new Resvg(svg, { fitTo: { mode: 'width', value: 1800 }, font: { loadSystemFonts: true } }).render().asPng());
  console.log('sheet', s + 1);
}
