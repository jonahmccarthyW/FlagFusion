// Continent toggles in the lobby, on the host screen and every phone: tap a continent to switch its
// flags on or off. Anyone in the game can change them before it starts.

import { CONTINENT_NAME, CONTINENTS } from '../continents';
import type { ClientMsg, View } from './protocol';

/** The toggle buttons for the current settings, with how many flags each continent brings. */
export function continentChips(v: View): string {
  return CONTINENTS.map((c) => {
    const on = !v.settings.continentsOff.includes(c);
    const n = v.continentCounts?.[c];
    return `<button class="cont-chip${on ? ' on' : ''}" data-c="${c}" aria-pressed="${on}">${on ? '✓ ' : ''}${CONTINENT_NAME[c]}${n !== undefined ? ` <small>${n}</small>` : ''}</button>`;
  }).join('');
}

/** One click handler on the box, so it keeps working when the buttons are redrawn. */
export function wireContinentChips(box: Element, view: () => View | null, send: (m: ClientMsg) => void) {
  box.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('.cont-chip');
    const v = view();
    if (!b || !v) return;
    const c = b.dataset.c as (typeof CONTINENTS)[number];
    send({ t: 'continent', continent: c, on: v.settings.continentsOff.includes(c) });
  });
}
