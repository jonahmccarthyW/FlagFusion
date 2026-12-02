// Flags that flag-icons doesn't have, drawn from Wikimedia Commons (scripts/wikimedia.ts downloads
// them, scripts/extract.ts splits them like the others). Each belongs to one set (see sets.ts) and,
// for the continent toggles, one continent (none: always in while its set is).

import type { Continent } from './continents';

export type ExtraSet = 'territory' | 'region' | 'org' | 'war' | 'space';

export interface ExtraFlag {
  code: string;
  name: string;
  set: ExtraSet;
  commons: string; // file name on Wikimedia Commons
  continent: Continent | null;
  /** A logo, not a flag: drawn centred on a plain field of this colour. */
  logoOn?: string;
}

const war = (code: string, name: string, commons: string, continent: Continent): ExtraFlag => ({ code, name, set: 'war', commons, continent });

export const EXTRA_FLAGS: ExtraFlag[] = [
  // ---------------------------------------------------------------- war flags (naval ensigns, armed forces)
  war('jp-navy', 'Japan Navy', 'Naval Ensign of Japan.svg', 'asia'),
  war('jp-sdf', 'Japan Self-Defense Forces', 'Flag of the Japan Self-Defense Forces.svg', 'asia'),
  war('gb-navy', 'UK Navy', 'Naval ensign of the United Kingdom.svg', 'europe'),
  war('de-navy', 'Germany Navy', 'Naval Ensign of Germany.svg', 'europe'),
  war('ru-navy', 'Russia Navy', 'Naval ensign of Russia.svg', 'europe'),
  war('ua-navy', 'Ukraine Navy', 'Naval Ensign of Ukraine.svg', 'europe'),
  war('pl-navy', 'Poland Navy', 'Naval Ensign of Poland.svg', 'europe'),
  war('it-navy', 'Italy Navy', 'Naval ensign of Italy.svg', 'europe'),
  war('lt-navy', 'Lithuania Navy', 'Naval Ensign of Lithuania.svg', 'europe'),
  war('be-navy', 'Belgium Navy', 'Naval Ensign of Belgium.svg', 'europe'),
  war('bg-navy', 'Bulgaria Navy', 'Naval Ensign of Bulgaria.svg', 'europe'),
  war('th-navy', 'Thailand Navy', 'Naval Ensign of Thailand.svg', 'asia'),
  war('cn-navy', 'China Navy', 'Naval Ensign of China.svg', 'asia'),
  war('in-navy', 'India Navy', 'Naval Ensign of India.svg', 'asia'),
  war('pk-navy', 'Pakistan Navy', 'Naval Ensign of Pakistan.svg', 'asia'),
  war('bd-navy', 'Bangladesh Navy', 'Naval Ensign of Bangladesh.svg', 'asia'),
  war('lk-navy', 'Sri Lanka Navy', 'Naval Ensign of Sri Lanka.svg', 'asia'),
  war('my-navy', 'Malaysia Navy', 'Naval Ensign of Malaysia.svg', 'asia'),
  war('sg-navy', 'Singapore Navy', 'Naval Ensign of Singapore.svg', 'asia'),
  war('il-navy', 'Israel Navy', 'Naval Ensign of Israel.svg', 'asia'),
  war('au-navy', 'Australia Navy', 'Naval Ensign of Australia.svg', 'oceania'),
  war('nz-navy', 'New Zealand Navy', 'Naval Ensign of New Zealand.svg', 'oceania'),
  war('ca-navy', 'Canada Navy', 'Naval ensign of Canada.svg', 'northAmerica'),
  war('us-navy', 'US Navy', 'Flag of the United States Navy.svg', 'northAmerica'),
  war('us-army', 'US Army', 'Flag of the United States Army.svg', 'northAmerica'),
  war('us-marines', 'US Marines', 'Flag of the United States Marine Corps.svg', 'northAmerica'),
  war('us-airforce', 'US Air Force', 'Flag of the United States Air Force.svg', 'northAmerica'),
  war('za-navy', 'South Africa Navy', 'Naval Ensign of South Africa.svg', 'africa'),
  war('ng-navy', 'Nigeria Navy', 'Naval Ensign of Nigeria.svg', 'africa'),
  war('ke-navy', 'Kenya Navy', 'Naval Ensign of Kenya.svg', 'africa'),
  war('gh-navy', 'Ghana Navy', 'Naval Ensign of Ghana.svg', 'africa'),

  // ---------------------------------------------------------------- space
  { code: 'nasa', name: 'NASA', set: 'space', commons: 'NASA Logo Flag.svg', continent: null },
  { code: 'shuttle-columbia', name: 'Space Shuttle Columbia', set: 'space', commons: 'NASA-ColumbiaShuttleFlag.svg', continent: null },
  { code: 'shuttle-discovery', name: 'Space Shuttle Discovery', set: 'space', commons: 'NASA-DiscoveryShuttleFlag.svg', continent: null },
  { code: 'shuttle-atlantis', name: 'Space Shuttle Atlantis', set: 'space', commons: 'NASA-AtlantisShuttleFlag.svg', continent: null },
  { code: 'esa', name: 'ESA', set: 'space', commons: 'European Space Agency logo.svg', continent: null, logoOn: '#ffffff' },
  { code: 'roscosmos', name: 'Roscosmos', set: 'space', commons: 'Roscosmos logo en.svg', continent: null, logoOn: '#ffffff' },
  { code: 'jaxa', name: 'JAXA', set: 'space', commons: 'Jaxa logo.svg', continent: null, logoOn: '#ffffff' },
  { code: 'cnsa', name: 'CNSA', set: 'space', commons: 'Insignia of CNSA.svg', continent: null, logoOn: '#ffffff' },
  { code: 'isro', name: 'ISRO', set: 'space', commons: 'Indian Space Research Organisation Logo.svg', continent: null, logoOn: '#ffffff' },
  { code: 'earth', name: 'Earth', set: 'space', commons: 'International Flag of Planet Earth.svg', continent: null },
  { code: 'mars', name: 'Mars', set: 'space', commons: 'Flag of Mars.svg', continent: null },
  { code: 'moon', name: 'Moon', set: 'space', commons: 'Moon Flag.svg', continent: null },

  // ---------------------------------------------------------------- organisations
  { code: 'nato', name: 'NATO', set: 'org', commons: 'Flag of NATO.svg', continent: null },
  { code: 'afrunion', name: 'African Union', set: 'org', commons: 'Flag of the African Union.svg', continent: 'africa' },
  { code: 'olympics', name: 'Olympics', set: 'org', commons: 'Olympic flag.svg', continent: null },
  { code: 'redcross', name: 'Red Cross', set: 'org', commons: 'Flag of the Red Cross.svg', continent: null },
  { code: 'redcrescent', name: 'Red Crescent', set: 'org', commons: 'Flag of the Red Crescent.svg', continent: null },
  { code: 'opec', name: 'OPEC', set: 'org', commons: 'Flag of OPEC.svg', continent: null },
  { code: 'mercosur', name: 'Mercosur', set: 'org', commons: 'Flag of Mercosur.svg', continent: 'southAmerica' },
  { code: 'unasur', name: 'UNASUR', set: 'org', commons: 'Flag of UNASUR.svg', continent: 'southAmerica' },
  { code: 'caricom', name: 'CARICOM', set: 'org', commons: 'Flag of CARICOM.svg', continent: 'northAmerica' },
  { code: 'oas', name: 'Organization of American States', set: 'org', commons: 'Flag of the Organization of American States.svg', continent: null },
  { code: 'nordic', name: 'Nordic Council', set: 'org', commons: 'Flag of the Nordic Council.svg', continent: 'europe' },
  { code: 'who', name: 'World Health Organization', set: 'org', commons: 'Flag of WHO.svg', continent: null },

  // ---------------------------------------------------------------- territories
  { code: 'cl-rapanui', name: 'Easter Island', set: 'territory', commons: 'Flag of Rapa Nui, Chile.svg', continent: 'oceania' },
  { code: 'tz-zanzibar', name: 'Zanzibar', set: 'territory', commons: 'Flag of Zanzibar.svg', continent: 'africa' },
  { code: 'bq-bo', name: 'Bonaire', set: 'territory', commons: 'Flag of Bonaire.svg', continent: 'northAmerica' },
  { code: 'bq-sa', name: 'Saba', set: 'territory', commons: 'Flag of Saba.svg', continent: 'northAmerica' },
  { code: 'bq-se', name: 'Sint Eustatius', set: 'territory', commons: 'Flag of Sint Eustatius.svg', continent: 'northAmerica' },
  { code: 'pg-bougainville', name: 'Bougainville', set: 'territory', commons: 'Flag of Bougainville.svg', continent: 'oceania' },
  { code: 'gg-alderney', name: 'Alderney', set: 'territory', commons: 'Flag of Alderney.svg', continent: 'europe' },
  { code: 'gg-sark', name: 'Sark', set: 'territory', commons: 'Flag of Sark.svg', continent: 'europe' },

  // ---------------------------------------------------------------- regions
  { code: 'pt-madeira', name: 'Madeira', set: 'region', commons: 'Flag of Madeira.svg', continent: 'africa' },
  { code: 'pt-azores', name: 'Azores', set: 'region', commons: 'Flag of the Azores.svg', continent: 'europe' },
  { code: 'fr-corsica', name: 'Corsica', set: 'region', commons: 'Flag of Corsica.svg', continent: 'europe' },
  { code: 'fr-brittany', name: 'Brittany', set: 'region', commons: 'Flag of Brittany.svg', continent: 'europe' },
  { code: 'it-sardinia', name: 'Sardinia', set: 'region', commons: 'Flag of Sardinia, Italy.svg', continent: 'europe' },
  { code: 'it-sicily', name: 'Sicily', set: 'region', commons: 'Flag of Sicily.svg', continent: 'europe' },
  { code: 'de-bavaria', name: 'Bavaria', set: 'region', commons: 'Flag of Bavaria (lozengy).svg', continent: 'europe' },
  { code: 'ca-quebec', name: 'Quebec', set: 'region', commons: 'Flag of Quebec.svg', continent: 'northAmerica' },
  { code: 'ca-nunavut', name: 'Nunavut', set: 'region', commons: 'Flag of Nunavut.svg', continent: 'northAmerica' },
  { code: 'us-texas', name: 'Texas', set: 'region', commons: 'Flag of Texas.svg', continent: 'northAmerica' },
  { code: 'us-california', name: 'California', set: 'region', commons: 'Flag of California.svg', continent: 'northAmerica' },
  { code: 'us-hawaii', name: 'Hawaii', set: 'region', commons: 'Flag of Hawaii.svg', continent: 'oceania' },
  { code: 'au-nt', name: 'Northern Territory', set: 'region', commons: 'Flag of the Northern Territory.svg', continent: 'oceania' },
];

export const EXTRA_BY_CODE = new Map(EXTRA_FLAGS.map((f) => [f.code, f]));
