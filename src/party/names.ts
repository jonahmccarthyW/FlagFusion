// Matching a typed country name to a flag: ignores case, accents and punctuation, knows common
// short names ("USA", "UK", "Ivory Coast"), and forgives small typos.

import type { FlagMeta } from '../types';

const ALIASES: Record<string, string[]> = {
  us: ['usa', 'us', 'united states', 'america', 'united states of america'],
  eturkistan: ['east turkestan', 'uyghurstan', 'uyghuristan', 'xinjiang'],
  innermongolia: ['southern mongolia', 'south mongolia'],
  ncyprus: ['trnc', 'turkish republic of northern cyprus', 'north cyprus'],
  kurdistan: ['kurdistan region', 'iraqi kurdistan'],
  transnistria: ['pridnestrovie'],
  sossetia: ['ossetia'],
  sadc: ['sadc'],
  gcc: ['gcc', 'gulf council'],
  can: ['andean community of nations'],
  sica: ['sica', 'central american integration system'],
  amu: ['maghreb union', 'uma'],
  gb: ['uk', 'great britain', 'britain', 'united kingdom'],
  ci: ['ivory coast', 'cote divoire'],
  cz: ['czechia', 'czech republic'],
  tr: ['turkey', 'turkiye'],
  kr: ['korea', 'south korea', 'republic of korea'],
  kp: ['north korea', 'dprk'],
  cd: ['dr congo', 'drc', 'congo kinshasa', 'democratic republic of congo'],
  cg: ['congo', 'congo brazzaville', 'republic of congo'],
  va: ['vatican', 'vatican city', 'holy see'],
  mk: ['macedonia', 'north macedonia'],
  sz: ['swaziland', 'eswatini'],
  cv: ['cape verde', 'cabo verde'],
  tl: ['east timor', 'timor leste'],
  mm: ['burma', 'myanmar'],
  bn: ['brunei'],
  la: ['lao'],
  ru: ['russian federation'],
  fm: ['micronesia'],
  ps: ['palestine'],
  vg: ['bvi', 'british virgin islands'],
  vi: ['usvi', 'us virgin islands'],
  ae: ['uae', 'emirates'],
  ba: ['bosnia', 'bosnia herzegovina'],
  tt: ['trinidad'],
  ag: ['antigua'],
  kn: ['saint kitts', 'st kitts'],
  lc: ['saint lucia', 'st lucia'],
  vc: ['saint vincent', 'st vincent'],
  st: ['sao tome'],
  gs: ['south georgia'],
  hm: ['heard island'],
  io: ['biot', 'british indian ocean'],
  pn: ['pitcairn islands'],
  sx: ['st maarten'],
  mf: ['st martin'],
  bl: ['st barts', 'st barthelemy', 'saint barts'],
  pm: ['st pierre', 'saint pierre'],
  nl: ['holland'],
  eu: ['european union', 'eu'],
  un: ['un'],
  arab: ['arab league'],
  'gb-eng': ['england'],
  'gb-sct': ['scotland'],
  'gb-wls': ['wales'],
  'gb-nir': ['northern ireland', 'ulster'],
  'es-ct': ['catalonia', 'catalunya'],
  'es-pv': ['basque country', 'basque', 'euskadi'],
  // navy flags
  'jp-navy': ['japanese navy', 'rising sun', 'japan naval ensign'],
  'gb-navy': ['royal navy', 'white ensign', 'british navy', 'united kingdom navy'],
  'de-navy': ['german navy'],
  'ru-navy': ['russian navy', 'saint andrews flag'],
  'ua-navy': ['ukrainian navy'],
  'pl-navy': ['polish navy'],
  'it-navy': ['italian navy'],
  'lt-navy': ['lithuanian navy'],
  'be-navy': ['belgian navy'],
  'bg-navy': ['bulgarian navy'],
  'th-navy': ['thai navy'],
  'cn-navy': ['chinese navy', 'plan'],
  'in-navy': ['indian navy'],
  'pk-navy': ['pakistani navy'],
  'bd-navy': ['bangladeshi navy'],
  'lk-navy': ['sri lankan navy'],
  'my-navy': ['malaysian navy'],
  'sg-navy': ['singaporean navy'],
  'il-navy': ['israeli navy'],
  'au-navy': ['australian navy', 'royal australian navy'],
  'nz-navy': ['royal new zealand navy'],
  'ca-navy': ['canadian navy', 'royal canadian navy'],
  'us-navy': ['united states navy', 'american navy'],
  'za-navy': ['south african navy'],
  'ng-navy': ['nigerian navy'],
  'ke-navy': ['kenyan navy'],
  'gh-navy': ['ghanaian navy'],
  'al-navy': ['albanian navy', 'albania naval ensign'],
  'dz-navy': ['algerian navy', 'algeria naval ensign'],
  'az-navy': ['azerbaijani navy', 'azerbaijan naval ensign'],
  'bs-navy': ['bahamian navy', 'bahamas naval ensign'],
  'bb-navy': ['barbadian navy', 'barbados naval ensign'],
  'bo-navy': ['bolivian navy', 'bolivia naval ensign'],
  'bn-navy': ['bruneian navy', 'brunei naval ensign'],
  'co-navy': ['colombian navy', 'colombia naval ensign'],
  'hr-navy': ['croatian navy', 'croatia naval ensign'],
  'dk-navy': ['danish navy', 'denmark naval ensign'],
  'do-navy': ['dominican navy', 'dominican republic naval ensign'],
  'eg-navy': ['egyptian navy', 'egypt naval ensign'],
  'ee-navy': ['estonian navy', 'estonia naval ensign'],
  'fj-navy': ['fijian navy', 'fiji naval ensign'],
  'fi-navy': ['finnish navy', 'finland naval ensign'],
  'ge-navy': ['georgian navy', 'georgia naval ensign'],
  'gd-navy': ['grenadian navy', 'grenada naval ensign'],
  'hn-navy': ['honduran navy', 'honduras naval ensign'],
  'hu-navy': ['hungarian navy', 'hungary naval ensign'],
  'id-navy': ['indonesian navy', 'indonesia naval ensign'],
  'jm-navy': ['jamaican navy', 'jamaica naval ensign'],
  'jo-navy': ['jordanian navy', 'jordan naval ensign'],
  'kz-navy': ['kazakh navy', 'kazakhstan naval ensign'],
  'lv-navy': ['latvian navy', 'latvia naval ensign'],
  'ly-navy': ['libyan navy', 'libya naval ensign'],
  'mv-navy': ['maldivian navy', 'maldives naval ensign'],
  'mu-navy': ['mauritian navy', 'mauritius naval ensign'],
  'me-navy': ['montenegrin navy', 'montenegro naval ensign'],
  'ma-navy': ['moroccan navy', 'morocco naval ensign'],
  'mm-navy': ['burmese navy', 'myanmar naval ensign'],
  'kp-navy': ['north korean navy', 'north korea naval ensign'],
  'om-navy': ['omani navy', 'oman naval ensign'],
  'pg-navy': ['png navy', 'papua new guinea naval ensign'],
  'kn-navy': ['st kitts navy', 'saint kitts and nevis naval ensign'],
  'sa-navy': ['saudi navy', 'saudi arabia naval ensign'],
  'rs-navy': ['serbian navy', 'serbia naval ensign'],
  'sl-navy': ['sierra leonean navy', 'sierra leone naval ensign'],
  'sb-navy': ['solomon islands navy', 'solomon islands naval ensign'],
  'sd-navy': ['sudanese navy', 'sudan naval ensign'],
  'se-navy': ['swedish navy', 'sweden naval ensign'],
  'to-navy': ['tongan navy', 'tonga naval ensign'],
  'tt-navy': ['trinidad navy', 'trinidad and tobago naval ensign'],
  'uz-navy': ['uzbek navy', 'uzbekistan naval ensign'],
  'vu-navy': ['vanuatuan navy', 'vanuatu naval ensign'],
  // organisations, territories, regions
  afrunion: ['au', 'african union'],
  oas: ['oas'],
  'cl-rapanui': ['rapa nui'],
  'bq-se': ['statia'],
};

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\bst\.?\s/g, 'saint ')
    .replace(/\bthe\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export class NameMatcher {
  private names: { key: string; code: string }[] = [];

  constructor(index: FlagMeta[]) {
    for (const m of index) {
      this.names.push({ key: normalize(m.name), code: m.code });
      // "Virgin Islands (British)" -> also "Virgin Islands"; "Bonaire, Sint Eustatius and Saba" -> "Bonaire"
      const short = m.name.split(/[(,]/)[0];
      if (short !== m.name) this.names.push({ key: normalize(short), code: m.code });
    }
    for (const [code, list] of Object.entries(ALIASES))
      if (index.some((m) => m.code === code)) for (const a of list) this.names.push({ key: normalize(a), code });
  }

  /** The flag code a typed name means, or null. */
  match(typed: string): string | null {
    const t = normalize(typed);
    if (!t) return null;
    const exact = this.names.find((n) => n.key === t);
    if (exact) return exact.code;
    const allowed = t.length >= 8 ? 2 : t.length >= 5 ? 1 : 0;
    if (!allowed) return null;
    let best: { code: string; d: number } | null = null;
    for (const n of this.names) {
      const d = levenshtein(t, n.key);
      if (d <= allowed && (!best || d < best.d)) best = { code: n.code, d };
    }
    return best?.code ?? null;
  }
}

/** Shorter names for showing in tight spots (cards, buttons). Typing still matches the full names. */
const SHORT: Record<string, string> = {
  'South Georgia and the South Sandwich Islands': 'South Georgia',
  'Association of Southeast Asian Nations': 'ASEAN',
  'Central European Free Trade Agreement': 'CEFTA',
  'Democratic Republic of the Congo': 'DR Congo',
  'Republic of the Congo': 'Congo',
  'Federated States of Micronesia': 'Micronesia',
  'British Indian Ocean Territory': 'Br. Indian Ocean',
  'French Southern Territories': 'French Southern',
  'Virgin Islands (British)': 'British Virgin Is.',
  'Virgin Islands (U.S.)': 'US Virgin Is.',
  'United States of America': 'USA',
  'United Arab Emirates': 'UAE',
  'Northern Mariana Islands': 'N. Mariana Is.',
  'Central African Republic': 'C. African Rep.',
  'Cocos (Keeling) Islands': 'Cocos Islands',
  'East African Community': 'EAC',
  'League of Arab States': 'Arab League',
  'Bosnia and Herzegovina': 'Bosnia',
  'Sao Tome and Principe': 'São Tomé',
};

export function shortName(name: string): string {
  if (SHORT[name]) return SHORT[name];
  return name.replace(/^Saint /, 'St ').replace(/ and /g, ' & ');
}
