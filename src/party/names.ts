// Matching a typed country name to a flag: ignores case, accents and punctuation, knows common
// short names ("USA", "UK", "Ivory Coast"), and forgives small typos.

import type { FlagMeta } from '../types';

const ALIASES: Record<string, string[]> = {
  us: ['usa', 'us', 'united states', 'america', 'united states of america'],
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
