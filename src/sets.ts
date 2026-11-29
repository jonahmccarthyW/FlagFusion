import { type Continent, continentOf } from './continents';

// Which kind of flag each code is. In the party game countries are always in and the rest can be
// switched on; build mode can switch countries off too.

export type FlagSet = 'country' | 'territory' | 'region' | 'org';

const ORGS = new Set(['asean', 'cefta', 'eac', 'eu', 'arab', 'pc', 'un']);
const REGIONS = new Set(['es-pv', 'es-ct', 'es-ga', 'gb-eng', 'gb-nir', 'gb-sct', 'gb-wls', 'ic']);
const TERRITORIES = new Set([
  'ax', 'as', 'ai', 'aq', 'aw', 'bm', 'bq', 'bv', 'io', 'ky', 'cx', 'cc', 'ck', 'cw', 'fk', 'fo', 'gf', 'pf',
  'tf', 'gi', 'gl', 'gp', 'gu', 'gg', 'hm', 'hk', 'im', 'je', 'mo', 'mq', 'yt', 'ms', 'nc', 'nu', 'nf', 'mp',
  'pn', 'pr', 're', 'bl', 'sh', 'mf', 'pm', 'sx', 'gs', 'sj', 'tk', 'tc', 'um', 'vg', 'vi', 'wf', 'eh',
  'sh-ac', 'sh-hl', 'sh-ta', 'cp', 'dg',
]);

export function flagSet(code: string): FlagSet {
  if (ORGS.has(code)) return 'org';
  if (REGIONS.has(code)) return 'region';
  if (TERRITORIES.has(code)) return 'territory';
  return 'country';
}

export interface SetChoice {
  countries?: boolean; // only build mode switches these off (missing = on)
  continentsOff?: Continent[]; // party game: flags from these continents are left out
  territories: boolean;
  regions: boolean;
  orgs: boolean;
}

export function setAllowed(code: string, s: SetChoice): boolean {
  const c = continentOf(code);
  if (c && s.continentsOff?.includes(c)) return false;
  const k = flagSet(code);
  return (k === 'country' && s.countries !== false) || (k === 'territory' && s.territories) || (k === 'region' && s.regions) || (k === 'org' && s.orgs);
}
