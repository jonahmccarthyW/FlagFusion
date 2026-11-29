// Funny names for made flags, built from the countries that went into them:
// France + Japan -> "The Grand Duchy of Frapan", Spain + Canada -> "Spanada Free State".
// Used on the maker's phone (they can reroll it or type their own) and by the server when none is sent.

import { MAX_TITLE } from './protocol';

// Words that don't make a country sound like itself ("Republic of the Congo" -> "Congo").
const FILLER = new Set([
  'the', 'of', 'and', 'republic', 'democratic', 'united', 'islands', 'island', 'saint', 'st', 'kingdom', 'federated',
  'states', 'state', 'people', 'peoples', 'federation', 'union', 'city', 'territory', 'british', 'french', 'american',
  'north', 'south', 'east', 'west', 'central', 'new', 'great', 'sint', 'san', 'santa', 'sao', 'el', 'la', 'le', 'de',
]);

const PLAIN = [
  '{X}',
  '{X}stan',
  '{X}ia',
  'Greater {X}',
  'Lesser {X}',
  'New {X}',
  'Upper {X}',
  'Lower {X}',
  'Outer {X}',
  'The Kingdom of {X}',
  'The Grand Duchy of {X}',
  "The People's Republic of {X}",
  'The Most Serene Republic of {X}',
  'The Federated States of {X}',
  'The United Emirates of {X}',
  'The Holy {X} Empire',
  'The Principality of {X}',
  '{X} Free State',
  'The {X} Archipelago',
  'The {X} Commonwealth',
  'The Isle of {X}',
  'The Sovereign Sandbar of {X}',
  '{X} (Probably)',
  '{X}, Population 4',
  '{X}: The Sequel',
  'Definitely Real {X}',
  'The Snack Republic of {X}',
  'The Disputed Roundabout of {X}',
  'The Unsinkable Isle of {X}',
  'The Lost Kingdom of {X}',
  'The Duchy of {X}-on-Sea',
  'Royal {X}',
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
  }
  let template = pick(PLAIN);
  // "Frapanstan" yes, "Swedenia" no: endings only go on names that end in a consonant.
  if ((template === '{X}stan' || template === '{X}ia') && VOWEL.test(x.slice(-1))) template = 'Greater {X}';
  return cleanTitle(template.replace('{X}', x));
}

/** What a typed name is trimmed to (empty if nothing usable was typed). */
export function cleanTitle(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '';
}
