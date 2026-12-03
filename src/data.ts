// Loading flag data in the browser.

import type { FlagData, FlagMeta } from './types';

const BASE = import.meta.env?.BASE_URL ?? '/'; // (no env outside Vite, e.g. in tests)
const cache = new Map<string, Promise<FlagData>>();
let indexPromise: Promise<FlagMeta[]> | null = null;

export function loadIndex(): Promise<FlagMeta[]> {
  indexPromise ??= fetch(`${BASE}data/index.json`).then((r) => r.json());
  return indexPromise;
}

export function loadFlag(code: string): Promise<FlagData> {
  let p = cache.get(code);
  if (!p) {
    p = fetch(`${BASE}data/flags/${code}.json`).then((r) => {
      if (!r.ok) throw new Error(`missing flag ${code}`);
      return r.json();
    });
    cache.set(code, p);
  }
  return p;
}

export const flagUrl = (code: string) => `${BASE}flags/${code}.svg`;
