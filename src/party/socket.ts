// WebSocket to the party server that reconnects by itself (phones sleep, Wi-Fi drops, switching
// from the camera app to the browser can kill the first connection).

import { EXTRA_HARD_BONUS, EXTRA_HARD_DEFAULT_LEVEL, extraHardBonus, FEWER_OPTIONS, FEWER_PENALTY, HINT_PENALTY, LOOK_ALIKE_BONUS } from './protocol';
import type { ClientMsg, ServerMsg } from './protocol';

const CONNECT_TIMEOUT = 4000; // a connection attempt that hangs this long is abandoned and retried

export class PartySocket {
  private ws: WebSocket | null = null;
  private retry = 300;
  private closed = false;
  private queue: ClientMsg[] = [];
  connected = false;

  constructor(
    private onOpen: () => void,
    private onMessage: (msg: ServerMsg) => void,
    private onStatus: (connected: boolean) => void,
  ) {
    this.connect();
    // Coming back to the tab (phone unlocked, back from another app): reconnect at once.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !this.connected) this.reconnectNow();
    });
    window.addEventListener('online', () => !this.connected && this.reconnectNow());
  }

  private connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    const timeout = setTimeout(() => {
      if (ws.readyState !== WebSocket.OPEN) ws.close();
    }, CONNECT_TIMEOUT);
    ws.onopen = () => {
      clearTimeout(timeout);
      if (this.ws !== ws) return;
      this.retry = 300;
      this.connected = true;
      this.onStatus(true);
      this.onOpen();
      // Anything sent while we were offline goes now.
      const q = this.queue;
      this.queue = [];
      q.forEach((m) => ws.send(JSON.stringify(m)));
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
    ws.onclose = () => {
      clearTimeout(timeout);
      if (this.ws !== ws) return;
      this.connected = false;
      this.onStatus(false);
      if (this.closed) return;
      setTimeout(() => this.ws === ws && this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 3000);
    };
  }

  private reconnectNow() {
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.retry = 300;
    this.connect();
  }

  /** Sends now, or as soon as the connection is back. */
  send(msg: ClientMsg) {
    if (this.connected && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
    else this.queue.push(msg);
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function toast(message: string, kind: 'error' | 'info' = 'error') {
  let box = document.querySelector<HTMLElement>('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    document.body.append(box);
  }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = message;
  box.append(t);
  setTimeout(() => t.remove(), 4000);
}

/** 🔥 badges for parts with 2+ right in a row, e.g. "🔥3 Emblem". */
export function fireBadges(streaks: Record<string, number> | undefined): string {
  if (!streaks) return '';
  const names: Record<string, string> = { base: 'Base', colors: 'Colours', emblem: 'Emblem' };
  return Object.entries(streaks)
    .filter(([, n]) => n >= 2)
    .map(([r, n]) => `<span class="fire" title="${n} right in a row: ${names[r]}">🔥${n} ${names[r]}</span>`)
    .join('');
}

/** "½" next to the name of a player with the host's half-points handicap: a cursed chip (dark purple, eerie glow). */
export function halfBadge(p: { half?: boolean }): string {
  return p.half ? ' <span class="half-tag cursed" title="Cursed: earns half points (the host\'s handicap)">½</span>' : '';
}

type BadgePlayer = { half?: boolean; hard?: boolean; hardLevel?: number; hardSeconds?: number; lookAlike?: boolean; fewer?: boolean; hintsOn?: Record<string, boolean> };

/**
 * One chip next to a player's name showing how hard they're playing, and it looks the part: the bonus
 * per right part (extra hard + hard options) less HINT_PENALTY per hint switched on, less FEWER_PENALTY
 * for 4 options, decides the look.
 *   legend  (the fastest extra hard level + hard options, no hints, not 4 options): animated rainbow glow, ☠️
 *   intense (+3 or more): red, pulsing
 *   hard    (+2 or more): orange
 *   chill   (some hints, no bonus to speak of): soft green
 *   easy    (all three hints or 4 options, and nothing making up for it): green 🌱
 */
export function modeBadge(p: BadgePlayer): string {
  const level = p.hardLevel ?? EXTRA_HARD_DEFAULT_LEVEL;
  const secs = p.hardSeconds ?? 0;
  const bonus = (p.hard ? extraHardBonus(level) : 0) + (p.lookAlike ? LOOK_ALIKE_BONUS : 0);
  const hints = Object.values(p.hintsOn ?? {}).filter(Boolean).length;
  if (!bonus && !hints && !p.fewer) return '';
  const net = bonus - hints * HINT_PENALTY - (p.fewer ? FEWER_PENALTY : 0);
  // The rainbow is only for the fastest level with hard options (and nothing making it easier).
  const tier =
    p.hard && level === EXTRA_HARD_BONUS.length - 1 && p.lookAlike && !p.fewer && net >= extraHardBonus(EXTRA_HARD_BONUS.length - 1) + LOOK_ALIKE_BONUS ? 'legend'
    : net >= 3 ? 'intense'
    : net >= 2 ? 'hard'
    : (hints >= 3 || p.fewer) && net <= 0 ? 'easy'
    : 'chill';
  const bits = [
    tier === 'legend' ? '☠️' : '',
    p.lookAlike ? '🎯' : '',
    p.hard ? `⏱${secs}s` : '',
    tier === 'easy' ? '🌱 easy' : '',
    p.fewer ? `${FEWER_OPTIONS}️⃣` : '',
    hints && tier !== 'easy' ? `💡${hints}` : '',
  ].filter(Boolean);
  const what = [
    p.hard ? `extra hard ${secs} s (+${extraHardBonus(level)} a right part)` : '',
    p.lookAlike ? `harder multiple choice options (+${LOOK_ALIKE_BONUS} a right part)` : '',
    p.fewer ? `${FEWER_OPTIONS} options (-${FEWER_PENALTY} a right part)` : '',
    hints ? `${hints} hint${hints === 1 ? '' : 's'} on (−${HINT_PENALTY} for ${hints === 1 ? 'that part' : 'those parts'} if right)` : '',
  ].filter(Boolean);
  return ` <span class="mode-tag ${tier}" title="${what.join(', ')}">${bits.join(' ')}</span>`;
}

/** All the marks next to a player's name: ½ points (cursed), and how hard they're playing. */
export function playerBadges(p: BadgePlayer): string {
  return halfBadge(p) + modeBadge(p);
}

/** Players sorted by score, with places (ties share a place). */
export function standings<T extends { score: number }>(players: T[]): (T & { place: number })[] {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return sorted.map((p) => ({ ...p, place: sorted.findIndex((q) => q.score === p.score) + 1 }));
}
