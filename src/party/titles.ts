// Names for made flags: a mix of the countries that went into them, sometimes in a real-country
// style: France + Japan -> "Frapan" or "Republic of Frapan", Spain + Canada -> "Spainada".
// Used on the maker's phone (they can reroll it or type their own) and by the server when none is sent.

import { MAX_TITLE } from './protocol';

// Words that don't make a country sound like itself ("Republic of the Congo" -> "Congo").
const FILLER = new Set([
  'the', 'of', 'and', 'republic', 'democratic', 'united', 'islands', 'island', 'saint', 'st', 'kingdom', 'federated',
  'states', 'state', 'people', 'peoples', 'federation', 'union', 'city', 'territory', 'british', 'french', 'american',
  'north', 'south', 'east', 'west', 'central', 'new', 'great', 'sint', 'san', 'santa', 'sao', 'el', 'la', 'le', 'de',
]);

// Real-country styles. About half the time the name is just the mix on its own.
const PLAIN = [
  '{X}stan',
  '{X}ia',
  'Greater {X}',
  'New {X}',
  'North {X}',
  'South {X}',
  'Republic of {X}',
  'Kingdom of {X}',
  'United States of {X}',
  'Grand Duchy of {X}',
  'Principality of {X}',
  'Federation of {X}',
  '{X} Islands',
];

// Countries whose every word is filler.
const SHORT: Record<string, string> = { 'United States': 'America', 'United Kingdom': 'Britain' };

/** The one word that best stands for a country ("Bosnia and Herzegovina" -> "Herzegovina"). */
function keyWord(name: string): string {
  if (SHORT[name]) return SHORT[name];
  const words = name
    .replace(/\(.*?\)/g, ' ')
    .replace(/\b[dl]['’]/gi, '') // "Côte d'Ivoire" -> "Côte Ivoire"
    .split(/[\s,\-]+/)
    .map((w) => w.replace(/[^\p{L}']/gu, ''))
    .filter(Boolean);
  const good = words.filter((w) => !FILLER.has(w.toLowerCase()));
  const pool = good.length ? good : words;
  return pool.reduce((a, b) => (b.length > a.length ? b : a), pool[0] ?? name);
}

const VOWEL = /[aeiouyàáâãäåèéêëìíîïòóôõöùúûü]/i;

/** The start of a word up to the end of its first (or second) group of vowels: "France" -> "Fra". */
function head(w: string, syllables: number): string {
  let i = 0, seen = 0;
  while (i < w.length) {
    while (i < w.length && !VOWEL.test(w[i])) i++;
    while (i < w.length && VOWEL.test(w[i])) i++;
    if (++seen >= syllables) break;
  }
  return w.slice(0, Math.max(2, i));
}

/** The end of a word from the consonant before its last (or second-last) vowel group: "Japan" -> "pan", "Canada" -> "nada". */
function tail(w: string, syllables: number): string {
  let i = w.length;
  for (let k = 0; k < syllables && i > 1; k++) {
    i--;
    while (i > 0 && !VOWEL.test(w[i])) i--; // consonants after the vowels
    while (i > 0 && VOWEL.test(w[i - 1])) i--; // the whole vowel group
    while (i > 0 && !VOWEL.test(w[i - 1])) i--; // the consonants before it
  }
  if (i === 0) return w.slice(Math.min(1, w.length - 1)).toLowerCase();
  return w.slice(i).toLowerCase();
}

/** Two countries squashed into one word: France + Japan -> "Frapan". */
export function blend(a: string, b: string, rand: () => number = Math.random): string {
  const x = keyWord(a), y = keyWord(b);
  if (x.toLowerCase() === y.toLowerCase()) return x;
  let h = head(x, rand() < 0.35 ? 2 : 1);
  if (h.length >= x.length - 1) h = head(x, 1);
  let t = tail(y, rand() < 0.5 ? 2 : 1);
  if (t.length >= y.length - 1) t = tail(y, 1);
  // Don't double a letter where they join ("Spa" + "anada").
  if (h.slice(-1).toLowerCase() === t[0]) t = t.slice(1);
  const word = h + t;
  return word[0].toUpperCase() + word.slice(1);
}

// Words a country name starts with that can go in front of the mix: Saint Lucia -> "Saint Frapan".
const LEADING = ['Saint', 'New', 'North', 'South', 'East', 'West', 'Central', 'Equatorial', 'United', 'Great', 'Northern', 'Western'];

/**
 * Uses the third country too: its leading word ("Saint", "New"...), its "and ..." ending
 * ("Trinidad and Tobago" -> "Frapan and Tobago"), its "Islands", or else a three-way mix
 * (France + Japan + Peru -> "Frajaru").
 */
function withThird(x: string, a: string, b: string, c: string, rand: () => number): string {
  const clean = c.replace(/\(.*?\)/g, '').trim();
  const first = clean.split(/\s+/)[0];
  if (LEADING.includes(first) && clean.split(/\s+/).length > 1) return `${first} ${x}`;
  const and = clean.match(/ and (.+)$/);
  if (and) return `${x} and ${and[1]}`;
  if (/ Islands?$/.test(clean)) return `${x} Islands`;
  // Three-way: start of the first, first syllable of the second, end of the third.
  const [ka, kb, kc] = [a, b, c].map(keyWord);
  if (new Set([ka, kb, kc].map((w) => w.toLowerCase())).size < 3) return x;
  let mid = head(kb, 1).toLowerCase();
  let end = tail(kc, rand() < 0.5 ? 2 : 1);
  let start = head(ka, 1);
  if (start.slice(-1).toLowerCase() === mid[0]) mid = mid.slice(1);
  if (mid.slice(-1) === end[0]) end = end.slice(1);
  const word = start + mid + end;
  return word[0].toUpperCase() + word.slice(1);
}

/** A funny name from the country names of the parts (base, colours, emblem). */
export function funnyTitle(countries: string[], rand: () => number = Math.random): string {
  const names = [...new Set(countries.filter(Boolean))];
  const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)];
  let x: string;
  if (names.length < 2) x = keyWord(names[0] ?? 'Nowhere');
  else {
    const a = pick(names);
    const b = pick(names.filter((n) => n !== a));
    x = blend(a, b, rand);
    // About a third of the time, the third country joins in.
    const c = names.find((n) => n !== a && n !== b);
    if (c && rand() < 0.35) return cleanTitle(withThird(x, a, b, c, rand));
  }
  let template = rand() < 0.5 ? '{X}' : pick(PLAIN);
  // "Frapanstan" yes, "Swedenia" no: endings only go on names that end in a consonant.
  if ((template === '{X}stan' || template === '{X}ia') && VOWEL.test(x.slice(-1))) template = 'Greater {X}';
  return cleanTitle(template.replace('{X}', x));
}

/** What a typed name is trimmed to (empty if nothing usable was typed). */
export function cleanTitle(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '';
}
