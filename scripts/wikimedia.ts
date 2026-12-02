// Downloads detailed flag SVGs from Wikimedia Commons (mostly public domain) for flags whose
// emblem flag-icons draws in a simplified way. Saved to sources/wikimedia/<code>.svg.
//   npx tsx scripts/wikimedia.ts            -> download missing ones
//   npx tsx scripts/wikimedia.ts md ki      -> only these (re-download)

import fs from 'node:fs';
import path from 'node:path';
import { EXTRA_FLAGS } from '../src/extraflags';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'sources/wikimedia');

/** flag code -> Commons file name. Commons hosts the detailed versions (coats of arms etc). */
export const COMMONS: Record<string, string> = {
  af: 'Flag of Afghanistan (2013–2021).svg',
  as: 'Flag of American Samoa.svg',
  ad: 'Flag of Andorra.svg',
  ao: 'Flag of Angola.svg',
  ai: 'Flag of Anguilla.svg',
  ar: 'Flag of Argentina.svg',
  'sh-ac': 'Flag of Ascension Island.svg',
  asean: 'Flag of ASEAN.svg',
  bz: 'Flag of Belize.svg',
  bm: 'Flag of Bermuda.svg',
  bt: 'Flag of Bhutan.svg',
  bo: 'Flag of Bolivia (state).svg',
  br: 'Flag of Brazil.svg',
  io: 'Flag of the British Indian Ocean Territory.svg',
  bn: 'Flag of Brunei.svg',
  kh: 'Flag of Cambodia.svg',
  ky: 'Flag of the Cayman Islands.svg',
  cx: 'Flag of Christmas Island.svg',
  cc: 'Flag of the Cocos (Keeling) Islands.svg',
  hr: 'Flag of Croatia.svg',
  dg: 'Flag of the British Indian Ocean Territory.svg',
  dm: 'Flag of Dominica.svg',
  do: 'Flag of the Dominican Republic.svg',
  eac: 'Flag of the East African Community.svg',
  ec: 'Flag of Ecuador.svg',
  eg: 'Flag of Egypt.svg',
  sv: 'Flag of El Salvador.svg',
  gq: 'Flag of Equatorial Guinea.svg',
  sz: 'Flag of Eswatini.svg',
  et: 'Flag of Ethiopia.svg',
  fk: 'Flag of the Falkland Islands.svg',
  fj: 'Flag of Fiji.svg',
  pf: 'Flag of French Polynesia.svg',
  'es-ga': 'Flag of Galicia.svg',
  gi: 'Flag of Gibraltar.svg',
  gd: 'Flag of Grenada.svg',
  gu: 'Flag of Guam.svg',
  gt: 'Flag of Guatemala.svg',
  ht: 'Flag of Haiti.svg',
  hn: 'Flag of Honduras.svg',
  in: 'Flag of India.svg',
  im: 'Flag of the Isle of Man.svg',
  je: 'Flag of Jersey.svg',
  kz: 'Flag of Kazakhstan.svg',
  ke: 'Flag of Kenya.svg',
  ki: 'Flag of Kiribati.svg',
  kg: 'Flag of Kyrgyzstan.svg',
  arab: 'Flag of the Arab League.svg',
  lb: 'Flag of Lebanon.svg',
  ls: 'Flag of Lesotho.svg',
  li: 'Flag of Liechtenstein.svg',
  mo: 'Flag of Macau.svg',
  mw: 'Flag of Malawi.svg',
  mt: 'Flag of Malta.svg',
  mx: 'Flag of Mexico.svg',
  md: 'Flag of Moldova.svg',
  mn: 'Flag of Mongolia.svg',
  me: 'Flag of Montenegro.svg',
  ms: 'Flag of Montserrat.svg',
  ni: 'Flag of Nicaragua.svg',
  nf: 'Flag of Norfolk Island.svg',
  mp: 'Flag of the Northern Mariana Islands.svg',
  om: 'Flag of Oman.svg',
  pc: 'Flag of the Pacific Community.svg',
  py: 'Flag of Paraguay.svg',
  pn: 'Flag of the Pitcairn Islands.svg',
  pt: 'Flag of Portugal.svg',
  'sh-hl': 'Flag of Saint Helena.svg',
  sm: 'Flag of San Marino.svg',
  st: 'Flag of Sao Tome and Principe.svg',
  sa: 'Flag of Saudi Arabia.svg',
  rs: 'Flag of Serbia.svg',
  sx: 'Flag of Sint Maarten.svg',
  si: 'Flag of Slovenia.svg',
  gs: 'Flag of South Georgia and the South Sandwich Islands.svg',
  kr: 'Flag of South Korea.svg',
  es: 'Flag of Spain.svg',
  lk: 'Flag of Sri Lanka.svg',
  tw: 'Flag of the Republic of China.svg',
  tj: 'Flag of Tajikistan.svg',
  'sh-ta': 'Flag of Tristan da Cunha.svg',
  tc: 'Flag of the Turks and Caicos Islands.svg',
  ug: 'Flag of Uganda.svg',
  un: 'Flag of the United Nations.svg',
  uy: 'Flag of Uruguay.svg',
  uz: 'Flag of Uzbekistan.svg',
  vg: 'Flag of the British Virgin Islands.svg',
  vi: 'Flag of the United States Virgin Islands.svg',
  'gb-wls': 'Flag of Wales.svg',
  'gb-nir': 'Flag of Northern Ireland (1953–1972).svg',
  zm: 'Flag of Zambia.svg',
  zw: 'Flag of Zimbabwe.svg',
  va: 'Flag of the Vatican City.svg',
  // whole flags (overrides.json wikimediaFlag): flag-icons draws these as the French tricolour
  gf: 'Flag of French Guiana.svg',
  gp: 'Flag of Guadeloupe (local).svg',
  yt: 'Flag of Mayotte (local).svg',
  re: 'Proposed flag of Réunion (VAR).svg',
  bl: 'Flag of Saint Barthélemy (local).svg',
  pm: 'Flag of Saint-Pierre and Miquelon.svg',
  wf: 'Flag of Wallis and Futuna.svg',
};

// The flags flag-icons doesn't have at all (src/extraflags.ts): war flags, space, more organisations...
for (const f of EXTRA_FLAGS) COMMONS[f.code] = f.commons;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  const codes = only.length ? only : Object.keys(COMMONS);
  const failed: string[] = [];
  for (const code of codes) {
    const file = path.join(OUT, `${code}.svg`);
    if (!only.length && fs.existsSync(file)) continue;
    const name = COMMONS[code];
    if (!name) {
      console.log(`${code}: no Commons file listed`);
      continue;
    }
    const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g, '_'))}`;
    try {
      let res: Response | null = null;
      let text = '';
      // Commons rate-limits: on "429 too many requests" wait (as long as it asks) and try again.
      for (let attempt = 0; attempt < 5; attempt++) {
        res = await fetch(url, { headers: { 'User-Agent': 'FlagFusionGame/1.0 (personal flag game; reads public-domain flag SVGs)' } });
        text = await res.text();
        if (res.status !== 429) break;
        const wait = Math.max(Number(res.headers.get('retry-after') ?? 0) * 1000, 15000 * (attempt + 1));
        console.log(`${code}: rate limited, waiting ${wait / 1000}s`);
        await sleep(wait);
      }
      if (!res!.ok || !/<svg[\s>]/.test(text.slice(0, 5000))) throw new Error(`HTTP ${res!.status}, not an SVG`);
      fs.writeFileSync(file, text);
      console.log(`${code}: ${(text.length / 1024).toFixed(0)} KB  ${name}`);
    } catch (e) {
      failed.push(code);
      console.log(`${code}: FAILED ${(e as Error).message}  (${name})`);
    }
    await sleep(2500); // be polite to Wikimedia
  }
  if (failed.length) console.log('\nfailed:', failed.join(' '));
}

main();
