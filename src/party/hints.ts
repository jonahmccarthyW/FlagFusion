// Drawing the catch-up hints on a guesser's phone: the colours pie chart, the tiny blurry base flag,
// and the outline of where the emblem sits on its own flag.

import { type HintComing, type Hints, ROLE_NAME, type Role } from './protocol';

export const HINT_ICON: Record<Role, string> = { colors: '🥧', base: '🔲', emblem: '📍' };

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

/** "top right, small" for an emblem box on a 640x480 flag. */
export function describeSpot(b: [number, number, number, number]): string {
  const [x, y, w, h] = b;
  const cx = (x + w / 2) / 640, cy = (y + h / 2) / 480;
  const row = cy < 0.36 ? 'top' : cy > 0.64 ? 'bottom' : 'middle';
  const col = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : 'centre';
  const where = row === 'middle' && col === 'centre' ? 'in the centre' : row === 'middle' ? `on the ${col}` : col === 'centre' ? `at the ${row}` : `${row} ${col}`;
  const area = (w * h) / (640 * 480);
  const size = area < 0.04 ? 'small' : area < 0.15 ? 'medium-sized' : 'big';
  return `${where}, ${size}`;
}

/**
 * Marks where the emblem sits on its own flag: everything outside that box is dimmed, and the box
 * gets a black and yellow edge, so it shows up on any flag (white ones like Nepal's too).
 */
export function withEmblemSpot(svg: string, b: [number, number, number, number]): string {
  const [x, y, w, h] = b;
  const box =
    `<g class="hint-spot" pointer-events="none">` +
    `<path d="M-50,-50H690V530H-50Z M${x},${y}v${h}h${w}v${-h}Z" fill="#000" fill-opacity="0.45" fill-rule="evenodd"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#000" stroke-width="8"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#ffe14d" stroke-width="4" stroke-dasharray="14 8"/></g>`;
  return svg.replace(/<\/svg>\s*$/, `${box}</svg>`);
}

/** Percentages for the pie's tooltip: "red 50%, white 30%...". */
const pieTitle = (slices: { c: string; a: number }[]) => slices.map((s) => `${Math.round(s.a * 100)}%`).join(' / ');

/** The small hint that sits right on a part's button (nothing if there's no hint for it). */
export function miniHint(h: Hints, r: Role): string {
  if (r === 'colors' && h.colors) return `<span class="mini-hint" title="Colours hint: ${pieTitle(h.colors)}">${pieSvg(h.colors)}</span>`;
  if (r === 'base' && h.base) return `<span class="mini-hint" title="Base hint: the base flag, blurry">${pixelFlagSvg(h.base)}</span>`;
  if (r === 'emblem' && h.emblem) return `<span class="mini-hint pin" title="Emblem hint: the box on the flag is where it sits on its own flag (${describeSpot(h.emblem)})">📍</span>`;
  if (h.crossed?.[r] || h.letters?.[r]) return `<span class="mini-hint pin" title="50/50">✂️</span>`;
  return '';
}

/** "🥧 Colours, 🔲 Base (+ 50/50)" */
export function comingText(coming: HintComing[]): string {
  return coming.map((c) => `${HINT_ICON[c.role]} ${ROLE_NAME[c.role]}${c.fifty ? ' + ✂️ 50/50' : ''}`).join(', ');
}
