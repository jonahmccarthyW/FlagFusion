// View flags: every flag in the game, just as it looks, with its name. Search and filter by kind and continent.

import './flags.css';
import { addHomeButton } from './home';
import { loadIndex, flagUrl } from './data';
import { CONTINENT_NAME, CONTINENTS, continentOf } from './continents';
import { type FlagSet, flagSet, REGION_GROUP_NAME, REGION_GROUPS, regionGroup } from './sets';
import type { FlagMeta } from './types';

const root = document.getElementById('flags')!;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const KINDS: [FlagSet, string][] = [
  ['country', 'Countries'],
  ['territory', 'Territories'],
  ['region', 'Regions'],
  ['org', 'Organisations'],
  ['war', 'War'],
  ['space', 'Space'],
];

async function main() {
  const index = [...(await loadIndex())].sort((a, b) => a.name.localeCompare(b.name));
  root.innerHTML = `
    <header>
      <h1>Flags</h1>
      <div class="controls">
        <input class="search" type="search" placeholder="Search name">
        <select class="kind"><option value="">All kinds</option>${KINDS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
        <select class="group" hidden><option value="">All countries</option>${REGION_GROUPS.map((g) => `<option value="${g}">${REGION_GROUP_NAME[g]}</option>`).join('')}</select>
        <select class="continent"><option value="">All continents</option>${CONTINENTS.map((c) => `<option value="${c}">${CONTINENT_NAME[c]}</option>`).join('')}</select>
        <span class="count"></span>
      </div>
    </header>
    <div class="grid"></div>
    <dialog class="detail"></dialog>`;
  const grid = root.querySelector('.grid')!;
  const search = root.querySelector<HTMLInputElement>('.search')!;
  const kind = root.querySelector<HTMLSelectElement>('.kind')!;
  const continent = root.querySelector<HTMLSelectElement>('.continent')!;
  const group = root.querySelector<HTMLSelectElement>('.group')!;
  const count = root.querySelector('.count')!;
  const dialog = root.querySelector<HTMLDialogElement>('.detail')!;

  const cards = new Map<string, HTMLElement>();
  for (const m of index) {
    const card = document.createElement('button');
    card.className = 'card';
    card.innerHTML = `<img src="${flagUrl(m.code)}" alt="" loading="lazy"><span>${esc(m.name)}</span>`;
    card.onclick = () => open(m);
    grid.append(card);
    cards.set(m.code, card);
  }

  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let n = 0;
    for (const m of index) {
      const show =
        (!q || m.name.toLowerCase().includes(q)) &&
        (!kind.value || flagSet(m.code) === kind.value) &&
        (!continent.value || continentOf(m.code) === continent.value) &&
        (kind.value !== 'region' || !group.value || regionGroup(m.code) === group.value);
      cards.get(m.code)!.hidden = !show;
      if (show) n++;
    }
    count.textContent = `${n} flags`;
  };
  search.oninput = filter;
  kind.onchange = () => {
    group.hidden = kind.value !== 'region'; // the country pick only means something for regions
    filter();
  };
  group.onchange = filter;
  continent.onchange = filter;
  filter();

  function open(m: FlagMeta) {
    const c = continentOf(m.code);
    const g = regionGroup(m.code);
    const k = KINDS.find(([s]) => s === flagSet(m.code))![1] + (g ? ` (${REGION_GROUP_NAME[g]})` : '');
    dialog.innerHTML = `
      <img src="${flagUrl(m.code)}" alt="">
      <h2>${esc(m.name)}</h2>
      <p>${[k, c ? CONTINENT_NAME[c] : ''].filter(Boolean).join(' · ')}</p>
      <button class="close">Close</button>`;
    dialog.querySelector<HTMLButtonElement>('.close')!.onclick = () => dialog.close();
    dialog.onclick = (e) => e.target === dialog && dialog.close(); // tap outside closes
    dialog.showModal();
  }
}

addHomeButton();
main();
