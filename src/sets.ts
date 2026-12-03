import { type Continent, continentOf } from './continents';
import { EXTRA_BY_CODE, type RegionGroup } from './extraflags';

export { REGION_GROUP_NAME, REGION_GROUPS, type RegionGroup } from './extraflags';

// Which kind of flag each code is. Each set can be switched on or off (the party lobby, build mode).

export type FlagSet = 'country' | 'territory' | 'region' | 'org' | 'war' | 'space';

const ORGS = new Set(['asean', 'cefta', 'eac', 'eu', 'arab', 'pc', 'un']);
const REGIONS = new Set(['es-pv', 'es-ct', 'es-ga', 'gb-eng', 'gb-nir', 'gb-sct', 'gb-wls', 'ic']);
const TERRITORIES = new Set([
  'ax', 'as', 'ai', 'aq', 'aw', 'bm', 'bv', 'io', 'ky', 'cx', 'cc', 'ck', 'cw', 'fk', 'fo', 'gf', 'pf',
  'tf', 'gi', 'gl', 'gp', 'gu', 'gg', 'hk', 'im', 'je', 'mo', 'mq', 'yt', 'ms', 'nc', 'nu', 'nf', 'mp',
  'pn', 'pr', 're', 'bl', 'pm', 'sx', 'gs', 'tk', 'tc', 'vg', 'vi', 'wf', 'eh',
  'sh-ac', 'sh-hl', 'sh-ta',
]);

/** The flag-icons regions (the rest say their group in extraflags.ts). */
const OLD_REGION_GROUP: Record<string, RegionGroup> = {
  'gb-eng': 'uk', 'gb-sct': 'uk', 'gb-wls': 'uk', 'gb-nir': 'uk',
  'es-pv': 'spain', 'es-ct': 'spain', 'es-ga': 'spain', ic: 'spain',
};

/** A region's group (its country), or null for flags that aren't regions. */
export function regionGroup(code: string): RegionGroup | null {
  return EXTRA_BY_CODE.get(code)?.group ?? OLD_REGION_GROUP[code] ?? null;
}

export function flagSet(code: string): FlagSet {
  const extra = EXTRA_BY_CODE.get(code);
  if (extra) return extra.set;
  if (ORGS.has(code)) return 'org';
  if (REGIONS.has(code)) return 'region';
  if (TERRITORIES.has(code)) return 'territory';
  return 'country';
}

export interface SetChoice {
  countries?: boolean; // missing = on
  war?: boolean; // missing = off
  space?: boolean; // missing = off
  continentsOff?: Continent[]; // party game: flags from these continents are left out
  regionGroupsOff?: RegionGroup[]; // regions from these countries are left out (while regions are on)
  territories: boolean;
  regions: boolean;
  orgs: boolean;
}

export function setAllowed(code: string, s: SetChoice): boolean {
  const c = continentOf(code);
  if (c && s.continentsOff?.includes(c)) return false;
  const k = flagSet(code);
  return (k === 'country' && s.countries !== false) || (k === 'territory' && s.territories) || (k === 'region' && s.regions && !s.regionGroupsOff?.includes(regionGroup(code)!)) || (k === 'org' && s.orgs) || (k === 'war' && !!s.war) || (k === 'space' && !!s.space);
}
