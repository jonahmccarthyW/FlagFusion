// Minimal SVG path parser: converts path data to absolute commands, split per subpath.

export interface Subpath {
  d: string; // absolute path data for this subpath only
  pts: [number, number][]; // all coordinates touched (end points + control points), for a rough box
  vertices: [number, number][]; // segment end points (where markers go)
}

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

export function splitPath(d: string): Subpath[] {
  let pos = 0;
  const skip = () => {
    while (pos < d.length && /[\s,]/.test(d[pos])) pos++;
  };
  const readNum = (): number | null => {
    skip();
    NUM.lastIndex = pos;
    const m = NUM.exec(d);
    if (!m) return null;
    pos = NUM.lastIndex;
    return parseFloat(m[0]);
  };
  const readFlag = (): number | null => {
    skip();
    if (d[pos] === '0' || d[pos] === '1') return +d[pos++];
    return null;
  };

  const subs: Subpath[] = [];
  let cur: Subpath | null = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  let cmd = '';
  const sub = (): Subpath => {
    if (!cur) {
      cur = { d: `M${fmt(x)} ${fmt(y)}`, pts: [[x, y]], vertices: [[x, y]] };
      subs.push(cur);
    }
    return cur;
  };

  for (;;) {
    skip();
    if (pos >= d.length) break;
    if (/[A-Za-z]/.test(d[pos])) cmd = d[pos++];
    else if (!cmd) break;
    const lower = cmd.toLowerCase();
    const rel = cmd !== cmd.toUpperCase();
    if (!(lower in ARGS)) break;

    if (lower === 'z') {
      if (cur) {
        const c = cur as Subpath;
        c.d += 'Z';
        x = sx; y = sy;
        c.vertices.push([x, y]);
        cur = null; // a new subpath starts on the next drawing command
      }
      cmd = '';
      continue;
    }

    const vals: number[] = [];
    for (let k = 0; k < ARGS[lower]; k++) {
      const v = lower === 'a' && (k === 3 || k === 4) ? readFlag() : readNum();
      if (v === null) break;
      vals.push(v);
    }
    if (vals.length < ARGS[lower]) break;

    switch (lower) {
      case 'm': {
        x = rel ? x + vals[0] : vals[0];
        y = rel ? y + vals[1] : vals[1];
        sx = x; sy = y;
        cur = { d: `M${fmt(x)} ${fmt(y)}`, pts: [[x, y]], vertices: [[x, y]] };
        subs.push(cur);
        cmd = rel ? 'l' : 'L'; // extra pairs after a moveto are line-tos
        break;
      }
      case 'l': case 't': {
        const c = sub();
        x = rel ? x + vals[0] : vals[0];
        y = rel ? y + vals[1] : vals[1];
        c.d += `${lower === 'l' ? 'L' : 'T'}${fmt(x)} ${fmt(y)}`;
        c.pts.push([x, y]);
        c.vertices.push([x, y]);
        break;
      }
      case 'h': case 'v': {
        const c = sub();
        if (lower === 'h') x = rel ? x + vals[0] : vals[0];
        else y = rel ? y + vals[0] : vals[0];
        c.d += `L${fmt(x)} ${fmt(y)}`;
        c.pts.push([x, y]);
        c.vertices.push([x, y]);
        break;
      }
      case 'c': case 's': case 'q': {
        const c = sub();
        const abs: number[] = [];
        for (let k = 0; k < vals.length; k += 2) abs.push(rel ? x + vals[k] : vals[k], rel ? y + vals[k + 1] : vals[k + 1]);
        for (let k = 0; k < abs.length; k += 2) c.pts.push([abs[k], abs[k + 1]]);
        x = abs[abs.length - 2];
        y = abs[abs.length - 1];
        c.d += lower.toUpperCase() + abs.map(fmt).join(' ');
        c.vertices.push([x, y]);
        break;
      }
      case 'a': {
        const c = sub();
        const [rx, ry, rot, large, sweep] = vals;
        const ex = rel ? x + vals[5] : vals[5];
        const ey = rel ? y + vals[6] : vals[6];
        const r = Math.max(Math.abs(rx), Math.abs(ry));
        c.pts.push([x - r, y - r], [x + r, y + r], [ex - r, ey - r], [ex + r, ey + r]);
        x = ex; y = ey;
        c.d += `A${fmt(rx)} ${fmt(ry)} ${fmt(rot)} ${large} ${sweep} ${fmt(x)} ${fmt(y)}`;
        c.vertices.push([x, y]);
        break;
      }
    }
  }
  return subs;
}

export function roughBox(pts: [number, number][]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1 - x0, y1 - y0];
}
