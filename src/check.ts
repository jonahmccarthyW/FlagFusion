// Checks a fusion actually looks like a fusion: the new part is visible, the result
// isn't just one of the two flags, and it doesn't accidentally look like a real flag.

import { flagSvg, type FuseResult, type FusionKind, H, W } from './fusion';
import type { Box, FlagData, FlagMeta } from './types';

async function pixels(svg: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

/** Fraction of pixels (optionally inside a box, in flag units) that clearly differ. */
function changed(a: Uint8ClampedArray | Uint8Array, b: Uint8ClampedArray | Uint8Array, w: number, h: number, box: Box = [0, 0, W, H]): number {
  const x0 = Math.max(0, Math.floor((box[0] / W) * w)), x1 = Math.min(w, Math.ceil(((box[0] + box[2]) / W) * w));
  const y0 = Math.max(0, Math.floor((box[1] / H) * h)), y1 = Math.min(h, Math.ceil(((box[1] + box[3]) / H) * h));
  let n = 0, total = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      const d = Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]);
      if (d > 60) n++;
      total++;
    }
  return total ? n / total : 0;
}

const thumbCache = new Map<string, Uint8Array>();
function thumb(m: FlagMeta): Uint8Array {
  let t = thumbCache.get(m.code);
  if (!t) {
    t = Uint8Array.from(atob(m.thumb), (c: string) => c.charCodeAt(0));
    thumbCache.set(m.code, t);
  }
  return t;
}

export interface Pixels {
  F: Uint8ClampedArray | Uint8Array; // fused, w x h RGBA
  orig: Uint8ClampedArray | Uint8Array; // flag A
  base: Uint8ClampedArray | Uint8Array; // flag A with the replaced part removed
  small: Uint8ClampedArray | Uint8Array; // fused, 16 x 12 RGBA
}
export const CHECK_W = 96;
export const CHECK_H = 72;

/** The rules, on already-rendered pixels (shared by the browser and the Node test script). */
export function judge(kind: FusionKind, px: Pixels, box: Box, index: FlagMeta[], aCode = ''): string | null {
  const w = CHECK_W, h = CHECK_H;
  if (kind === 'colors' && changed(px.F, px.orig, w, h) < 0.3) return 'colours barely changed';
  if (kind === 'emblem' && changed(px.F, px.base, w, h, box) < 0.12) return 'emblem hard to see';
  if (kind === 'emblem' && changed(px.F, px.orig, w, h) < 0.01) return 'same as base flag';
  if (kind === 'canton' && changed(px.F, px.orig, w, h, box) < 0.15) return 'corner barely changed';
  // Must not look like a real flag. For emblem/corner swaps the base flag itself is skipped:
  // a small new emblem barely shows at this size, and visibility was checked above.
  for (const m of index) {
    if (kind !== 'colors' && (m.code === aCode || m.twins.includes(aCode))) continue;
    const t = thumb(m);
    let diff = 0;
    for (let p = 0; p < 16 * 12; p++)
      diff += Math.abs(px.small[p * 4] - t[p * 3]) + Math.abs(px.small[p * 4 + 1] - t[p * 3 + 1]) + Math.abs(px.small[p * 4 + 2] - t[p * 3 + 2]);
    if (diff / (16 * 12 * 3) < 14) return `looks like ${m.code}`;
  }
  return null;
}

export async function goodFusion(kind: FusionKind, res: FuseResult, A: FlagData, index: FlagMeta[]): Promise<boolean> {
  const [F, orig, base, small] = await Promise.all([
    pixels(res.svg, CHECK_W, CHECK_H),
    pixels(flagSvg(A), CHECK_W, CHECK_H),
    pixels(res.base, CHECK_W, CHECK_H),
    pixels(res.svg, 16, 12),
  ]);
  return judge(kind, { F, orig, base, small }, res.box, index, A.code) === null;
}
