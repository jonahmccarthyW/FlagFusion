// The room chat, like the trivia quiz: a round button in the corner opens a panel. On a phone the
// panel fills the screen and follows the on-screen keyboard; on a wider screen (the host laptop) it
// floats above the button. Messages come and go over the game's WebSocket. Everything is built with
// textContent: messages are typed by other people.

import { type ChatMessage, MAX_CHAT, type ServerMsg } from './protocol';
import type { PartySocket } from './socket';

const NEAR_BOTTOM_PX = 80;
const GROUP_MS = 2 * 60 * 1000; // lines from the same person this close together share one name
const SVG = 'http://www.w3.org/2000/svg';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(d: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export interface Chat {
  /** A 'chat' message from the server. */
  receive(msg: Extract<ServerMsg, { t: 'chat' }>): void;
  /** Shows or hides the whole chat (a phone hides it on the join form). */
  show(on: boolean): void;
  /** Forgets every message (left the room, or it's gone). */
  reset(): void;
}

/** `mine` says which messages were sent from this screen (drawn on the right, never unread). */
export function startChat(socket: PartySocket, mine: (m: ChatMessage) => boolean): Chat {
  let lastId = 0;
  let open = false;
  let unread = 0;
  let previous: ChatMessage | null = null; // the last message drawn, for grouping

  const toggle = el('button', 'chat-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Open chat');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'chat-panel');
  toggle.append(icon('M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z'));
  const badge = el('span', 'chat-badge');
  badge.hidden = true;
  toggle.append(badge);

  const panel = el('section', 'chat-panel');
  panel.id = 'chat-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Room chat');
  panel.hidden = true;

  const header = el('div', 'chat-header');
  header.append(el('h2', 'chat-title', 'Chat'));
  const close = el('button', 'chat-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close chat');
  close.append(icon('M6 6l12 12M18 6L6 18'));
  header.append(close);

  const scroller = el('div', 'chat-scroller');
  const empty = el('p', 'chat-empty', 'No messages yet. Say hi!');
  const list = el('ol', 'chat-messages');
  list.setAttribute('aria-live', 'polite');
  scroller.append(empty, list);

  const form = el('form', 'chat-form');
  const input = el('input', 'chat-input');
  input.type = 'text';
  input.placeholder = 'Message';
  input.maxLength = MAX_CHAT;
  input.autocomplete = 'off';
  input.setAttribute('enterkeyhint', 'send');
  input.setAttribute('aria-label', 'Message');
  const sendButton = el('button', 'chat-send');
  sendButton.type = 'submit';
  sendButton.setAttribute('aria-label', 'Send');
  sendButton.append(icon('M3 20l18-8L3 4v6l12 2-12 2z'));
  form.append(input, sendButton);

  panel.append(header, scroller, form);
  document.body.append(panel, toggle);

  const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < NEAR_BOTTOM_PX;
  const scrollToBottom = () => (scroller.scrollTop = scroller.scrollHeight);

  const updateBadge = () => {
    badge.hidden = unread === 0;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    toggle.setAttribute('aria-label', unread ? `Open chat, ${unread} new` : 'Open chat');
  };

  const draw = (m: ChatMessage) => {
    const own = mine(m);
    const grouped = !!previous && previous.from === m.from && previous.host === m.host && m.at - previous.at < GROUP_MS;
    const item = el('li', `chat-message${own ? ' mine' : ''}${m.host ? ' host' : ''}${grouped ? ' grouped' : ''}`);
    if (!own && !grouped) item.append(el('span', 'chat-author', m.name));
    const bubble = el('span', 'chat-bubble', m.text);
    const time = el('time', 'chat-time', timeOf(m.at));
    time.dateTime = new Date(m.at).toISOString();
    bubble.append(time);
    item.append(bubble);
    list.append(item);
    previous = m;
  };

  // The on-screen keyboard shrinks the visual viewport but not the layout one on iOS, so a
  // full-screen panel would end up behind it. Size the panel to what is actually visible.
  const fitToViewport = () => {
    const vv = window.visualViewport;
    if (!vv) return;
    panel.style.setProperty('--chat-viewport-height', `${vv.height}px`);
    panel.style.setProperty('--chat-viewport-top', `${vv.offsetTop}px`);
    if (open && nearBottom()) scrollToBottom();
  };

  const setOpen = (next: boolean) => {
    open = next;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('chat-open', open);
    if (open) {
      unread = 0;
      updateBadge();
      fitToViewport();
      scrollToBottom();
      // Only a mouse-and-keyboard screen gets the cursor straight away; on a phone it would pop
      // the keyboard up over the messages before they've been read.
      if (window.matchMedia?.('(pointer: fine)').matches) input.focus();
    } else {
      input.blur();
      toggle.focus();
    }
  };

  toggle.onclick = () => setOpen(!open);
  close.onclick = () => setOpen(false);
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    socket.send({ t: 'chat', text });
    input.value = '';
    input.focus(); // keeps a phone's keyboard up for the next message
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) setOpen(false);
  });
  window.visualViewport?.addEventListener('resize', fitToViewport);
  window.visualViewport?.addEventListener('scroll', fitToViewport);

  return {
    receive(msg) {
      // Coming back after a drop sends the whole log again: only draw what's new.
      const fresh = msg.messages.filter((m) => m.id > lastId);
      if (!fresh.length) return;
      const stick = nearBottom() || fresh.some(mine);
      fresh.forEach(draw);
      lastId = fresh[fresh.length - 1].id;
      empty.hidden = true;
      if (!open && !msg.history) {
        const incoming = fresh.filter((m) => !mine(m)).length;
        if (incoming) {
          unread += incoming;
          updateBadge();
          toggle.classList.remove('nudge');
          void toggle.offsetWidth; // restart the animation
          toggle.classList.add('nudge');
        }
      }
      if (stick || msg.history) scrollToBottom();
    },
    show(on) {
      if (!on && open) setOpen(false);
      toggle.hidden = !on;
      document.body.classList.toggle('has-chat', on);
    },
    reset() {
      list.replaceChildren();
      empty.hidden = false;
      lastId = 0;
      previous = null;
      unread = 0;
      updateBadge();
    },
  };
}
