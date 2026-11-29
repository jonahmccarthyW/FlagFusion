// Emoji reactions, like the trivia quiz: a row of emoji on the phones, and each reaction floats up
// every screen (host and phones) with the sender's name. Only during reveals, the vote and the end.

import { REACTIONS, type ServerMsg } from './protocol';
import type { PartySocket } from './socket';

const MAX_FLOATING = 12; // a burst of reactions mustn't pile up hundreds of animations

let floats: HTMLElement | null = null;

function layer(): HTMLElement {
  if (!floats) {
    floats = document.createElement('div');
    floats.className = 'reaction-floats';
    floats.setAttribute('aria-hidden', 'true');
    document.body.append(floats);
  }
  return floats;
}

/** Shows one reaction floating up the screen. */
export function floatReaction(msg: Extract<ServerMsg, { t: 'reaction' }>, mine: boolean) {
  const box = layer();
  const bubble = document.createElement('div');
  bubble.className = 'reaction-float';
  bubble.style.left = `${10 + Math.random() * 80}%`;
  const emoji = document.createElement('span');
  emoji.className = 'reaction-float-emoji';
  emoji.textContent = msg.emoji;
  const name = document.createElement('span');
  name.className = 'reaction-float-name';
  name.textContent = mine ? 'You' : msg.name;
  bubble.append(emoji, name);
  bubble.addEventListener('animationend', () => bubble.remove());
  box.append(bubble);
  while (box.childNodes.length > MAX_FLOATING) box.firstChild!.remove();
}

/** The row of emoji buttons along the bottom of a phone. Returns a function that shows or hides it. */
export function reactionTray(socket: PartySocket): (show: boolean) => void {
  const tray = document.createElement('div');
  tray.className = 'react-tray';
  tray.setAttribute('role', 'group');
  tray.setAttribute('aria-label', 'Reactions');
  tray.hidden = true;
  for (const e of REACTIONS) {
    const b = document.createElement('button');
    b.className = 'reaction-choice';
    b.textContent = e;
    b.setAttribute('aria-label', `React ${e}`);
    b.onclick = () => {
      socket.send({ t: 'react', emoji: e });
      b.classList.remove('pop');
      void b.offsetWidth; // restart the animation
      b.classList.add('pop');
    };
    tray.append(b);
  }
  document.body.append(tray);
  return (show) => {
    tray.hidden = !show;
    document.body.classList.toggle('has-tray', show);
  };
}
