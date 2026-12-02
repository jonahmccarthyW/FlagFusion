// Which continent each flag belongs to, for the party game's continent toggles. Geography, not
// politics: territories go where they are (Greenland: North America, Réunion: Africa). Central
// America and the Caribbean count as North America. Organisations go with their region; the UN has
// none (it's in whenever organisations are).

import { EXTRA_BY_CODE } from './extraflags';

export type Continent = 'africa' | 'asia' | 'europe' | 'northAmerica' | 'southAmerica' | 'oceania' | 'antarctica';

export const CONTINENTS: Continent[] = ['africa', 'asia', 'europe', 'northAmerica', 'southAmerica', 'oceania', 'antarctica'];

export const CONTINENT_NAME: Record<Continent, string> = {
  africa: 'Africa',
  asia: 'Asia',
  europe: 'Europe',
  northAmerica: 'North America',
  southAmerica: 'South America',
  oceania: 'Oceania',
  antarctica: 'Antarctica',
};

const LISTS: Record<Continent, string> = {
  africa:
    'dz ao bj bw bf bi cv cm cf td km cd cg ci dj eg gq er sz et ga gm gh gn gw ke ls lr ly mg mw ml mr mu yt ma mz na ne ng re rw ' +
    'sh sh-hl sh-ac sh-ta st sn sc sl so za ss sd tz tg tn ug eh zm zw eac ic',
  asia:
    'af am az bh bd bt bn kh cn ge hk in id ir iq il jp jo kz kw kg la lb mo my mv mn mm np kp om pk ps ph qa sa sg kr lk sy tw tj ' +
    'th tl tm tr ae uz vn ye io dg asean arab',
  europe:
    'ax al ad at by be ba bg hr cy cz dk ee fo fi fr de gi gr gg hu is ie im it je xk lv li lt lu mt md mc me nl mk no pl pt ro ru ' +
    'sm rs sk si es se ch ua gb gb-eng gb-sct gb-wls gb-nir es-pv es-ct es-ga va sj cefta eu',
  northAmerica:
    'ai ag aw bs bb bz bm bq vg ca ky cr cu cw dm do sv gl gd gp gt ht hn jm mq mx ms ni pa pr bl kn lc mf pm vc sx tt tc us vi cp',
  southAmerica: 'ar bo br cl co ec fk gf gy py pe sr uy ve',
  oceania: 'as au ck fj pf gu ki mh fm nr nc nz nu nf mp pw pg pn ws sb tk to tv vu wf pc um cx cc',
  antarctica: 'aq bv hm tf gs',
};

const BY_CODE = new Map<string, Continent>();
for (const c of CONTINENTS) for (const code of LISTS[c].split(' ')) BY_CODE.set(code, c);

/** The flag's continent, or null for one that has none (the UN). */
export function continentOf(code: string): Continent | null {
  return BY_CODE.get(code) ?? EXTRA_BY_CODE.get(code)?.continent ?? null;
}
