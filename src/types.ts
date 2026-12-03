// All boxes are [x, y, width, height] in flag units. Every flag is 480 high and as wide as its real
// shape (w: 640 for 4:3, 480 for Switzerland, 960 for the UK).
export type Box = [number, number, number, number];

export interface Leaf {
  m: string; // SVG markup of this piece (with its parent groups, so it draws exactly as in the flag)
  k: 'f' | 'e'; // field or emblem
  g: number; // emblem group index, -1 for field
  c: boolean; // part of the canton
  t?: true; // a country's name written on an emblem (hidden by the host setting "Hide names on emblems")
  b: Box;
}

export interface Group {
  b: Box;
  a: number; // fraction of the flag it covers
  leaves: number[];
}

export interface PaletteEntry {
  c: string; // #rrggbb
  a: number; // fraction of the flag
}

export interface FlagData {
  code: string;
  name: string;
  w: number; // width in flag units (480 high)
  defs: string;
  leaves: Leaf[];
  groups: Group[];
  primary: number; // main emblem group, -1 if none
  canton: { b: Box; bg: string | null; leaves: number[] } | null;
  palette: PaletteEntry[];
  fieldPalette: PaletteEntry[]; // colours left once all its emblems are taken off (what a new colour scheme repaints)
  emblemList?: number[]; // several emblem flags merged into one (mergeEmblems): exactly these groups are its emblems
  emblemSets?: number[]; // ...and how many of them came from each flag, in order
}

export interface FlagMeta {
  code: string;
  name: string;
  w: number; // width in flag units (480 high)
  emblem: Box | null; // main emblem box
  emblems: Box[];
  canton: Box | null;
  striped: boolean; // full-width stripes only, can receive a canton
  palette: PaletteEntry[];
  fieldColors: number; // major colours left once its emblems are removed
  thumb: string; // 16x12 RGB, base64 (look-alike check)
  twins: string[]; // flags that look (almost) the same
  baseTwins: string[]; // flags that look like this one with its emblem removed (Mexico -> Italy)
  emblemTwins: string[]; // flags with a similar main emblem (plain white stars...)
  cantonTwins: string[]; // flags with a similar corner, or that look like this corner (Union Jack)
  layoutTwins: string[]; // flags with the same pattern in other colours (France / Italy)
  patternTwins: string[]; // flags whose pattern matches this one's with its emblems taken off (Mexico -> Italy, France...)
  warnings: string[];
}
