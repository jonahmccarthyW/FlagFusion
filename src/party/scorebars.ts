// Scores as a bar chart, like the trivia quiz: one bar per player, highest first. Rows keep their
// place in the page and are moved with a transform, so when the order changes they slide instead of
// jumping, and the bars grow as scores go up.

import type { PlayerView } from './protocol';
import { esc, fireBadges, halfBadge, hardBadge, standings } from './socket';

const ROW_PX = 40;
const MIN_SCALE = 10; // so the first few points don't fill the whole bar

interface Row {
  node: HTMLElement;
  place: HTMLElement;
  name: HTMLElement;
  bar: HTMLElement;
  value: HTMLElement;
  kick: HTMLButtonElement | null;
  half: HTMLButtonElement | null;
  hard: HTMLButtonElement | null;
}

export interface BarOptions {
  me?: string | null; // highlighted ("you")
  makerId?: string | null; // marked as making
  streaks?: boolean; // show 🔥 badges
  onKick?: (p: PlayerView) => void; // host only: remove button per player
  onHalf?: (p: PlayerView) => void; // host only: half-points button per player
  onHard?: (p: PlayerView) => void; // host only: extra hard mode button per player
}

const charts = new WeakMap<HTMLElement, Map<string, Row>>();

/** Draws (or updates) the bar chart inside `box`. */
export function scoreBars(box: HTMLElement, players: PlayerView[], opts: BarOptions = {}) {
  let rows = charts.get(box);
  if (!rows) {
    rows = new Map();
    charts.set(box, rows);
    box.classList.add('score-bars');
    box.setAttribute('aria-label', 'Scores');
  }
  for (const [id, row] of rows)
    if (!players.some((p) => p.id === id)) {
      row.node.remove();
      rows.delete(id);
    }
  const high = Math.max(MIN_SCALE, ...players.map((p) => p.score));
  const ranked = standings(players);
  box.style.height = `${ranked.length * ROW_PX}px`;
  ranked.forEach((p, rank) => {
    let row = rows!.get(p.id);
    if (!row) {
      const node = document.createElement('div');
      node.className = 'bar-row';
      node.innerHTML = `<span class="bar-place"></span><span class="bar-name"></span><span class="bar-track"><span class="bar-fill"></span></span><b class="bar-value"></b>`;
      const half = opts.onHalf ? document.createElement('button') : null;
      if (half) {
        half.className = 'half-btn';
        half.textContent = '½ points';
        node.append(half);
      }
      const hard = opts.onHard ? document.createElement('button') : null;
      if (hard) {
        hard.className = 'half-btn hard-btn';
        hard.textContent = 'Extra hard';
        node.append(hard);
      }
      const kick = opts.onKick ? document.createElement('button') : null;
      if (kick) {
        kick.className = 'kick';
        kick.title = 'Remove';
        kick.innerHTML = '&times;';
        node.append(kick);
      }
      box.append(node);
      row = {
        node,
        place: node.querySelector('.bar-place')!,
        name: node.querySelector('.bar-name')!,
        bar: node.querySelector('.bar-fill')!,
        value: node.querySelector('.bar-value')!,
        kick,
        half,
        hard,
      };
      rows!.set(p.id, row);
    }
    const r = row;
    r.node.style.transform = `translateY(${rank * ROW_PX}px)`;
    r.node.classList.toggle('me', p.id === opts.me);
    r.node.classList.toggle('maker', p.id === opts.makerId);
    r.node.classList.toggle('away', !p.connected);
    r.node.classList.toggle('top', p.place === 1 && p.score > 0);
    r.place.textContent = String(p.place);
    r.name.innerHTML =
      esc(p.name) + halfBadge(p) + hardBadge(p) + (p.id === opts.me ? ' <small>(you)</small>' : '') + (p.id === opts.makerId ? ' <small>making</small>' : '') + (opts.streaks ? fireBadges(p.streaks) : '');
    r.value.textContent = String(p.score);
    // Next frame, so a new bar grows from nothing instead of appearing full.
    requestAnimationFrame(() => (r.bar.style.width = `${(p.score / high) * 100}%`));
    if (r.kick) r.kick.onclick = () => opts.onKick?.(p);
    if (r.half) {
      r.half.classList.toggle('on', p.half);
      r.half.title = p.half ? 'Back to full points' : 'Give half points from now on (handicap)';
      r.half.onclick = () => opts.onHalf?.(p);
    }
    if (r.hard) {
      r.hard.classList.toggle('on', p.hard);
      r.hard.title = p.hard ? 'Back to normal (from the next flag)' : 'Extra hard from the next flag: it shows for a few seconds, guessing points count double';
      r.hard.onclick = () => opts.onHard?.(p);
    }
  });
}
