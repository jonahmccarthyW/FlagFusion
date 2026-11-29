// Turns any SVG colour value into lowercase #rrggbb so colours can be swapped by simple text replace.

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', gold: '#ffd700', silver: '#c0c0c0', gray: '#808080',
  grey: '#808080', navy: '#000080', maroon: '#800000', purple: '#800080', lime: '#00ff00',
  aqua: '#00ffff', cyan: '#00ffff', fuchsia: '#ff00ff', magenta: '#ff00ff', teal: '#008080',
  olive: '#808000', brown: '#a52a2a', darkgreen: '#006400', darkblue: '#00008b', darkred: '#8b0000',
  crimson: '#dc143c', khaki: '#f0e68c', tan: '#d2b48c', beige: '#f5f5dc', ivory: '#fffff0',
  wheat: '#f5deb3', goldenrod: '#daa520', darkgoldenrod: '#b8860b', chocolate: '#d2691e',
  sienna: '#a0522d', saddlebrown: '#8b4513', pink: '#ffc0cb', skyblue: '#87ceeb',
  lightblue: '#add8e6', royalblue: '#4169e1', steelblue: '#4682b4', forestgreen: '#228b22',
  limegreen: '#32cd32', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', dimgray: '#696969', dimgrey: '#696969', firebrick: '#b22222',
  orangered: '#ff4500', tomato: '#ff6347', coral: '#ff7f50', salmon: '#fa8072',
};

export function normalizeColor(v: string): string {
  const s = v.trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = s.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  m = s.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (m) return '#' + [m[1], m[2], m[3]].map((n) => Math.min(255, +n).toString(16).padStart(2, '0')).join('');
  return v; // none, url(#..), currentColor, ...
}
