// Drawing the hints a guesser switches on, on their phone: the colours pie chart and the tiny blurry
// base flag. (The emblem hint is the flag itself, with the emblem moved back to its own spot.)

import type { Hints, Role } from './protocol';

export const HINT_ICON: Record<Role, string> = { colors: '🥧', base: '🔲', emblem: '📍' };

/** What each hint shows, in plain words (How to play, and the switches' tooltips). */
export const HINT_WHAT: Record<Role, string> = {
  colors: "a pie chart of the colours flag's colours and how much of it each covers",
  base: 'the base flag, tiny and blurry',
  emblem: 'the emblem moved back to where it sits on its own flag, at its own size and the right way round',
};

/** A pie chart of colours (shares add up to 1). */
export function pieSvg(slices: { c: string; a: number }[]): string {
  const r = 50, cx = 60, cy = 60;
  let angle = -Math.PI / 2;
  let out = '';
  for (const s of slices) {
    const sweep = s.a * Math.PI * 2;
    const end = angle + sweep;
    if (s.a >= 0.999) out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.c}"/>`;
    else {
      const [x1, y1] = [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
      const [x2, y2] = [cx + r * Math.cos(end), cy + r * Math.sin(end)];
      out += `<path d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z" fill="${s.c}"/>`;
    }
    angle = end;
  }
  // A thin ring so white and pale slices still show against the page.
  out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff6" stroke-width="1.5"/>`;
  return `<svg class="pie-chart" viewBox="0 0 120 120" aria-hidden="true">${out}</svg>`;
}

/** The base flag as a 16x12 block picture (from its base64 RGB thumbnail). */
export function pixelFlagSvg(b64: string): string {
  const px = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  let rects = '';
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 3;
      const hex = '#' + [px[i], px[i + 1], px[i + 2]].map((v) => (v ?? 0).toString(16).padStart(2, '0')).join('');
      rects += `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${hex}"/>`;
    }
  return `<svg class="pixel-flag" viewBox="0 0 16 12" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

/** Percentages for the pie's tooltip: "red 50%, white 30%...". */
const pieTitle = (slices: { c: string; a: number }[]) => slices.map((s) => `${Math.round(s.a * 100)}%`).join(' / ');

/** The small hint that sits right on a part's button (nothing if there's no hint for it). */
export function miniHint(h: Hints, r: Role): string {
  if (r === 'colors' && h.colors) return `<span class="mini-hint" title="Colours hint: ${pieTitle(h.colors)}">${pieSvg(h.colors)}</span>`;
  if (r === 'base' && h.base) return `<span class="mini-hint" title="Base hint: the base flag, blurry">${pixelFlagSvg(h.base)}</span>`;
  if (r === 'emblem' && h.emblem) return `<span class="mini-hint pin" title="Emblem hint: the emblem is where it sits on its own flag, at its own size and angle">📍</span>`;
  return '';
}
