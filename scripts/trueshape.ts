// Downloads the true-shape Wikimedia drawing of the flags that only come from flag-icons (whose
// drawings are all redrawn to 4:3), so single flags can be shown at their real shape. Saved to
// sources/true-shape/<code>.svg. Flags already in sources/wikimedia are true-shape there.
//   npx tsx scripts/trueshape.ts          -> download missing ones
//   npx tsx scripts/trueshape.ts gb us    -> only these (re-download)
// Left out (stay 4:3): organisations with no good Commons file (ASEAN, CEFTA, EAC, Pacific Community).

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'sources/true-shape');

/** flag code -> Commons file name (mostly from Wikidata's flag image for the ISO code). */
export const TRUE_SHAPE: Record<string, string> = {
  ae: "Flag of the United Arab Emirates.svg",
  ag: "Flag of Antigua and Barbuda.svg",
  al: "Flag of Albania.svg",
  am: "Flag of Armenia.svg",
  aq: "Proposed flag of Antarctica (Graham Bartram).svg",
  at: "Flag of Austria.svg",
  au: "Flag of Australia.svg",
  aw: "Flag of Aruba.svg",
  ax: "Flag of Åland.svg",
  az: "Flag of Azerbaijan.svg",
  ba: "Flag of Bosnia and Herzegovina.svg",
  bb: "Flag of Barbados.svg",
  bd: "Flag of Bangladesh.svg",
  be: "Flag of Belgium.svg",
  bf: "Flag of Burkina Faso.svg",
  bg: "Flag of Bulgaria.svg",
  bh: "Flag of Bahrain.svg",
  bi: "Flag of Burundi.svg",
  bj: "Flag of Benin.svg",
  bs: "Flag of the Bahamas.svg",
  bv: "Flag of Norway.svg",
  bw: "Flag of Botswana.svg",
  by: "Flag of Belarus.svg",
  ca: "Flag of Canada.svg",
  cd: "Flag of the Democratic Republic of the Congo.svg",
  cf: "Flag of the Central African Republic.svg",
  cg: "Flag of the Republic of the Congo.svg",
  ch: "Flag of Switzerland.svg",
  ci: "Flag of Côte d'Ivoire.svg",
  ck: "Flag of the Cook Islands.svg",
  cl: "Flag of Chile.svg",
  cm: "Flag of Cameroon.svg",
  cn: "Flag of the People's Republic of China.svg",
  co: "Flag of Colombia.svg",
  cr: "Flag of Costa Rica.svg",
  cu: "Flag of Cuba.svg",
  cv: "Flag of Cape Verde.svg",
  cw: "Flag of Curaçao.svg",
  cy: "Flag of Cyprus.svg",
  cz: "Flag of the Czech Republic.svg",
  de: "Flag of Germany.svg",
  dj: "Flag of Djibouti.svg",
  dk: "Flag of Denmark.svg",
  dz: "Flag of Algeria.svg",
  ee: "Flag of Estonia.svg",
  eh: "Flag of the Sahrawi Arab Democratic Republic.svg",
  er: "Flag of Eritrea.svg",
  "es-ct": "Flag of Catalonia.svg",
  "es-pv": "Flag of the Basque Country.svg",
  eu: "Flag of Europe.svg",
  fi: "Flag of Finland.svg",
  fm: "Flag of the Federated States of Micronesia.svg",
  fo: "Flag of the Faroe Islands.svg",
  fr: "Flag of France.svg",
  ga: "Flag of Gabon.svg",
  gb: "Flag of the United Kingdom (1-2).svg", // the main Commons file is 3:5 now
  "gb-eng": "Flag of England.svg",
  "gb-sct": "Flag of Scotland.svg",
  ge: "Flag of Georgia.svg",
  gg: "Flag of Guernsey.svg",
  gh: "Flag of Ghana.svg",
  gl: "Flag of Greenland.svg",
  gm: "Flag of The Gambia.svg",
  gn: "Flag of Guinea.svg",
  gr: "Flag of Greece.svg",
  gw: "Flag of Guinea-Bissau.svg",
  gy: "Flag of Guyana.svg",
  hk: "Flag of Hong Kong.svg",
  hu: "Flag of Hungary.svg",
  ic: "Flag of the Canary Islands.svg",
  id: "Flag of Indonesia.svg",
  ie: "Flag of Ireland.svg",
  il: "Flag of Israel.svg",
  iq: "Flag of Iraq.svg",
  ir: "Flag of Iran.svg",
  is: "Flag of Iceland.svg",
  it: "Flag of Italy.svg",
  jm: "Flag of Jamaica.svg",
  jo: "Flag of Jordan.svg",
  jp: "Flag of Japan.svg",
  km: "Flag of the Comoros.svg",
  kn: "Flag of Saint Kitts and Nevis.svg",
  kp: "Flag of North Korea.svg",
  kw: "Flag of Kuwait.svg",
  la: "Flag of Laos.svg",
  lc: "Flag of Saint Lucia.svg",
  lr: "Flag of Liberia.svg",
  lt: "Flag of Lithuania.svg",
  lu: "Flag of Luxembourg.svg",
  lv: "Flag of Latvia.svg",
  ly: "Flag of Libya.svg",
  ma: "Flag of Morocco.svg",
  mc: "Flag of Monaco.svg",
  mg: "Flag of Madagascar.svg",
  mh: "Flag of the Marshall Islands.svg",
  mk: "Flag of North Macedonia.svg",
  ml: "Flag of Mali.svg",
  mm: "Flag of Myanmar.svg",
  mq: "Flag-of-Martinique.svg",
  mr: "Flag of Mauritania.svg",
  mu: "Flag of Mauritius.svg",
  mv: "Flag of Maldives.svg",
  my: "Flag of Malaysia.svg",
  mz: "Flag of Mozambique.svg",
  na: "Flag of Namibia.svg",
  nc: "Flag of FLNKS.svg",
  ne: "Flag of Niger.svg",
  ng: "Flag of Nigeria.svg",
  nl: "Flag of the Netherlands.svg",
  no: "Flag of Norway.svg",
  np: "Flag of Nepal.svg",
  nr: "Flag of Nauru.svg",
  nu: "Flag of Niue.svg",
  nz: "Flag of New Zealand.svg",
  pa: "Flag of Panama.svg",
  pe: "Flag of Peru.svg",
  pg: "Flag of Papua New Guinea.svg",
  ph: "Flag of the Philippines.svg",
  pk: "Flag of Pakistan.svg",
  pl: "Flag of Poland.svg",
  pr: "Flag of Puerto Rico.svg",
  ps: "Flag of Palestine.svg",
  pw: "Flag of Palau.svg",
  qa: "Flag of Qatar.svg",
  ro: "Flag of Romania.svg",
  ru: "Flag of Russia.svg",
  rw: "Flag of Rwanda.svg",
  sb: "Flag of the Solomon Islands.svg",
  sc: "Flag of Seychelles.svg",
  sd: "Flag of Sudan.svg",
  se: "Flag of Sweden.svg",
  sg: "Flag of Singapore.svg",
  sk: "Flag of Slovakia.svg",
  sl: "Flag of Sierra Leone.svg",
  sn: "Flag of Senegal.svg",
  so: "Flag of Somalia.svg",
  sr: "Flag of Suriname.svg",
  ss: "Flag of South Sudan.svg",
  sy: "Flag of Syria (2025-).svg",
  td: "Flag of Chad.svg",
  tf: "Flag of the French Southern and Antarctic Lands.svg",
  tg: "Flag of Togo.svg",
  th: "Flag of Thailand.svg",
  tk: "Flag of Tokelau.svg",
  tl: "Flag of East Timor.svg",
  tm: "Flag of Turkmenistan.svg",
  tn: "Flag of Tunisia.svg",
  to: "Flag of Tonga.svg",
  tr: "Flag of Turkey.svg",
  tt: "Flag of Trinidad and Tobago.svg",
  tv: "Flag of Tuvalu.svg",
  tz: "Flag of Tanzania.svg",
  ua: "Flag of Ukraine.svg",
  us: "Flag of the United States.svg",
  vc: "Flag of Saint Vincent and the Grenadines.svg",
  ve: "Flag of Venezuela.svg",
  vn: "Flag of Vietnam.svg",
  vu: "Flag of Vanuatu.svg",
  ws: "Flag of Samoa.svg",
  xk: "Flag of Kosovo.svg",
  ye: "Flag of Yemen.svg",
  za: "Flag of South Africa.svg",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  const failed: string[] = [];
  for (const code of only.length ? only : Object.keys(TRUE_SHAPE)) {
    const file = path.join(OUT, `${code}.svg`);
    if (!only.length && fs.existsSync(file)) continue;
    const name = TRUE_SHAPE[code];
    const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g, '_'))}`;
    try {
      let res: Response | null = null;
      let text = '';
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

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main();
