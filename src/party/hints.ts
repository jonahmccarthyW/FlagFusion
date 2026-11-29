// Drawing the catch-up hints on a guesser's phone: the colours pie chart, the tiny blurry base flag,
// and the outline of where the emblem sits on its own flag.

import { type HintComing, type Hints, ROLE_NAME, type Role } from './protocol';

export const HINT_ICON: Record<Role, string> = { colors: '🥧', base: '🔲', emblem: '📍' };

/** A pie chart of colours (shares add up to 1), each slice labelled with its percentage. */
export function pieSvg(slices: { c: string; a: number }[]): string {
  const r = 50, cx = 60, cy = 60;
  let angle = -Math.PI / 2;
  let out = '';
  const labels: string[] = [];
  for (const s of slices) {
    const sweep = s.a * Math.PI * 2;
    const end = angle + sweep;
    if (s.a >= 0.999) out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.c}"/>`;
    else {
      const [x1, y1] = [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
      const [x2, y2] = [cx + r * Math.cos(end), cy + r * Math.sin(end)];
      out += `<path d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z" fill="${s.c}"/>`;
    }
    labels.push(`<li><i style="background:${s.c}"></i>${Math.round(s.a * 100)}%</li>`);
    angle = end;
  }
  // A thin ring so white and pale slices still show against the page.
  out += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#fff6" stroke-width="1.5"/>`;
  return `<div class="pie"><svg viewBox="0 0 120 120" aria-hidden="true">${out}</svg><ul>${labels.join('')}</ul></div>`;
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

/** Adds the emblem's home-spot outline to the fused flag's SVG markup. */
export function withEmblemSpot(svg: string, b: [number, number, number, number]): string {
  const [x, y, w, h] = b;
  const box =
    `<g class="hint-spot" pointer-events="none"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#000" stroke-width="7" opacity="0.6"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#ffe14d" stroke-width="4" stroke-dasharray="14 8"/></g>`;
  return svg.replace(/<\/svg>\s*$/, `${box}</svg>`);
}

/** The hint cards under the flag on the guess screen. */
export function hintPanel(h: Hints, typing: boolean): string {
  const cards: string[] = [];
  if (h.colors)
    cards.push(`<div class="hint-card"><b>${HINT_ICON.colors} Colours hint</b><small>The colours flag's real colours, and how much of it each one covers</small>${pieSvg(h.colors)}</div>`);
  if (h.base) cards.push(`<div class="hint-card"><b>${HINT_ICON.base} Base hint</b><small>The base flag, very blurry, in its own colours</small>${pixelFlagSvg(h.base)}</div>`);
  if (h.emblem)
    cards.push(`<div class="hint-card"><b>${HINT_ICON.emblem} Emblem hint</b><small>The yellow box on the flag is where the emblem sits on its own flag: ${describeSpot(h.emblem)}</small></div>`);
  const fifty = Object.keys((typing ? h.letters : h.crossed) ?? {}) as Role[];
  if (fifty.length)
    cards.push(
      `<div class="hint-card"><b>✂️ 50/50</b><small>${
        typing ? 'The first letter and the number of letters, under the box' : "Half the wrong names are crossed out on that part's tab"
      }: ${fifty.map((r) => ROLE_NAME[r]).join(', ')}</small></div>`,
    );
  return cards.length ? `<div class="hint-panel">${cards.join('')}</div>` : '';
}

/** "🥧 Colours, 🔲 Base (+ 50/50)" */
export function comingText(coming: HintComing[]): string {
  return coming.map((c) => `${HINT_ICON[c.role]} ${ROLE_NAME[c.role]}${c.fifty ? ' + ✂️ 50/50' : ''}`).join(', ');
}
