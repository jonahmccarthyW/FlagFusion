// WebSocket to the party server that reconnects by itself (phones sleep, Wi-Fi drops, switching
// from the camera app to the browser can kill the first connection).

import { EXTRA_HARD_DEFAULT_SECONDS, extraHardBonus } from './protocol';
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

/** "½" next to the name of a player with the host's half-points handicap. */
export function halfBadge(p: { half?: boolean }): string {
  return p.half ? ' <span class="half-tag" title="Handicap: earns half points">½</span>' : '';
}

/** "⏱+1.5" next to the name of a player in extra hard mode (their level's bonus per right part). */
export function hardBadge(p: { hard?: boolean; hardSeconds?: number }): string {
  if (!p.hard) return '';
  const secs = p.hardSeconds ?? EXTRA_HARD_DEFAULT_SECONDS;
  return ` <span class="hard-tag" title="Extra hard: the flag shows for ${secs} s, +${extraHardBonus(secs)} per right part">⏱+${extraHardBonus(secs)}</span>`;
}

/** "🎯+1" next to the name of a player with hard (look-alike) options. */
export function lookAlikeBadge(p: { lookAlike?: boolean }): string {
  return p.lookAlike ? ' <span class="hard-tag look-tag" title="Hard options: look-alike names to pick from, +1 per right part">🎯+1</span>' : '';
}

/** All the marks next to a player's name: ½ points, extra hard, hard options. */
export function playerBadges(p: { half?: boolean; hard?: boolean; hardSeconds?: number; lookAlike?: boolean }): string {
  return halfBadge(p) + hardBadge(p) + lookAlikeBadge(p);
}

/** Players sorted by score, with places (ties share a place). */
export function standings<T extends { score: number }>(players: T[]): (T & { place: number })[] {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return sorted.map((p) => ({ ...p, place: sorted.findIndex((q) => q.score === p.score) + 1 }));
}
