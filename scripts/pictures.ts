// Rewrites only the pictures of single flags (public/flags/<code>.svg), the drawings flags are cut
// from, without extracting parts again (that's npm run extract, ~16 min). Takes seconds.
//   npx tsx scripts/pictures.ts           -> every flag in public/data/index.json
//   npx tsx scripts/pictures.ts ch gb     -> only these

import fs from 'node:fs';
import path from 'node:path';
import { loadInputs, sourceSvg } from './extract';

const ROOT = path.resolve(import.meta.dirname, '..');
const { overrides } = loadInputs();
const index: { code: string }[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/index.json'), 'utf8'));
const only = process.argv.slice(2);
let n = 0;
for (const { code } of index) {
  if (only.length && !only.includes(code)) continue;
  fs.writeFileSync(path.join(ROOT, 'public/flags', `${code}.svg`), sourceSvg(code, overrides[code]).svg);
  n++;
}
console.log(`${n} flag pictures written`);
