// Review page: every flag with its detected parts drawn on top, to spot splitting mistakes.
// Fixes go in scripts/overrides.json, then `npm run extract`.

import './review.css';
import { addHomeButton } from './home';
import { loadFlag, loadIndex } from './data';
import { flagW, H, svgDoc } from './fusion';
import { RECUT } from './recut';
import { flagSet, regionGroup, REGION_GROUP_NAME, REGION_GROUPS, type FlagSet, type RegionGroup } from './sets';
import type { FlagData, FlagMeta } from './types';

const root = document.getElementById('review')!;
const KINDS: [FlagSet, string][] = [
  ['country', 'Countries'],
  ['territory', 'Territories'],
  ['region', 'Regions'],
  ['org', 'Organisations'],
  ['war', 'Navy flags'],
];
const HUES = ['#ff00ff', '#00e5ff', '#ffea00', '#00ff6a', '#ff6d00', '#2979ff', '#ff1744'];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function overlay(d: FlagData, highlight = -1): string {
  const field = d.leaves.filter((l) => l.k === 'f').map((l) => l.m).join('');
  const emb = d.leaves.filter((l) => l.k === 'e').map((l) => l.m).join('');
  let marks = '';
  d.groups.forEach((g, gi) => {
    marks += `<rect x="${g.b[0]}" y="${g.b[1]}" width="${g.b[2]}" height="${g.b[3]}" fill="none" stroke="${HUES[gi % HUES.length]}" stroke-width="${gi === d.primary ? 12 : 5}"/>`;
  });
  if (d.canton) {
    const b = d.canton.b;
    marks += `<rect x="${b[0] + 4}" y="${b[1] + 4}" width="${b[2] - 8}" height="${b[3] - 8}" fill="none" stroke="#000" stroke-width="8" stroke-dasharray="24 12"/>`;
  }
  if (highlight >= 0) {
    const b = d.leaves[highlight].b;
    marks += `<rect x="${b[0]}" y="${b[1]}" width="${b[2]}" height="${b[3]}" fill="#ff00ff33" stroke="#fff" stroke-width="4" stroke-dasharray="8 6"/>`;
  }
  return svgDoc(d.defs, `${field}<rect width="${flagW(d)}" height="${H}" fill="#808080" opacity="0.45"/>${emb}${marks}`, undefined, undefined, { viewBox: `0 0 ${flagW(d)} ${H}` });
}

async function main() {
  const index = await loadIndex();
  // Which kinds of flag (and which countries' regions) are shown. Remembered between visits.
  const KEY = 'ff-review-sets';
  let saved: { shown?: FlagSet[]; groupsOff?: RegionGroup[] } = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {}
  const shown = new Set<FlagSet>(saved.shown ?? KINDS.map(([k]) => k));
  const groupsOff = new Set<RegionGroup>(saved.groupsOff ?? []);
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ shown: [...shown], groupsOff: [...groupsOff] }));
    } catch {}
  };
  root.innerHTML = `
    <header>
      <h1>Flag parts review</h1>
      <p>Grey wash = field. Coloured boxes = emblem groups (thick = main emblem). Dashed black = canton (corner).
      Click a flag to see every piece. Fixes go in <code>scripts/overrides.json</code>, then run <code>npm run extract</code>.</p>
      <div class="controls">
        <input class="search" placeholder="Search name or code">
        <label><input type="checkbox" class="warn-only"> Only flags with warnings</label>
        <label title="Cut up again from a new drawing when flags got their real shapes: check their emblems"><input type="checkbox" class="recut-only"> Only re-cut flags <small>${index.filter((m) => RECUT.has(m.code)).length}</small></label>
        <span class="count"></span>
      </div>
      <div class="controls set-filter">${KINDS.map(([k, label]) => `<label><input type="checkbox" data-set="${k}"${shown.has(k) ? ' checked' : ''}> ${label} <small>${index.filter((m) => flagSet(m.code) === k).length}</small></label>`).join('')}</div>
      <div class="controls region-filter">${REGION_GROUPS.map((g) => `<label><input type="checkbox" data-group="${g}"${groupsOff.has(g) ? '' : ' checked'}> ${REGION_GROUP_NAME[g]} <small>${index.filter((m) => regionGroup(m.code) === g).length}</small></label>`).join('')}</div>
    </header>
    <div class="grid"></div>
    <dialog class="detail"></dialog>`;
  const grid = root.querySelector('.grid')!;
  const search = root.querySelector<HTMLInputElement>('.search')!;
  const warnOnly = root.querySelector<HTMLInputElement>('.warn-only')!;
  const recutOnly = root.querySelector<HTMLInputElement>('.recut-only')!;
  const count = root.querySelector('.count')!;
  const dialog = root.querySelector<HTMLDialogElement>('.detail')!;

  const cards = new Map<string, HTMLElement>();
  for (const m of index) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `<div class="pic"></div><div class="info"><b>${esc(m.name)}</b> <code>${m.code}</code><br>
      <small>${[m.emblem ? 'emblem' : 'no emblem', m.canton ? 'canton' : '', m.striped ? 'striped' : '', `${m.fieldColors} field colours`].filter(Boolean).join(' · ')}</small>
      ${m.warnings.length ? `<div class="warn">⚠ ${esc(m.warnings.join('; '))}</div>` : ''}</div>`;
    card.onclick = () => openDetail(m);
    grid.append(card);
    cards.set(m.code, card);
  }

  // Draw pictures lazily as cards scroll into view.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const card = e.target as HTMLElement;
      io.unobserve(card);
      const code = [...cards].find(([, c]) => c === card)![0];
      loadFlag(code).then((d) => (card.querySelector('.pic')!.innerHTML = overlay(d)));
    }
  }, { rootMargin: '400px' });
  cards.forEach((c) => io.observe(c));

  const filter = () => {
    const q = search.value.trim().toLowerCase();
    let n = 0;
    for (const m of index) {
      const g = regionGroup(m.code);
      const show =
        (!q || m.name.toLowerCase().includes(q) || m.code.includes(q)) &&
        (!warnOnly.checked || m.warnings.length > 0) &&
        (!recutOnly.checked || RECUT.has(m.code)) &&
        shown.has(flagSet(m.code)) &&
        !(g && groupsOff.has(g));
      cards.get(m.code)!.hidden = !show;
      if (show) n++;
    }
    count.textContent = `${n} flags`;
  };
  search.oninput = filter;
  warnOnly.onchange = filter;
  recutOnly.onchange = filter;
  const regionRow = root.querySelector<HTMLElement>('.region-filter')!;
  regionRow.hidden = !shown.has('region');
  root.querySelectorAll<HTMLInputElement>('.set-filter input').forEach((c) => {
    c.onchange = () => {
      const k = c.dataset.set as FlagSet;
      if (c.checked) shown.add(k);
      else shown.delete(k);
      regionRow.hidden = !shown.has('region');
      save();
      filter();
    };
  });
  root.querySelectorAll<HTMLInputElement>('.region-filter input').forEach((c) => {
    c.onchange = () => {
      const g = c.dataset.group as RegionGroup;
      if (c.checked) groupsOff.delete(g);
      else groupsOff.add(g);
      save();
      filter();
    };
  });
  filter();

  async function openDetail(m: FlagMeta) {
    const d = await loadFlag(m.code);
    dialog.innerHTML = `
      <div class="detail-head"><h2>${esc(m.name)} <code>${m.code}</code></h2><button class="close">Close</button></div>
      <div class="detail-body">
        <div class="big-pic">${overlay(d)}</div>
        <div class="pieces">
          <table><thead><tr><th>#</th><th>kind</th><th>group</th><th>box (x, y, w, h)</th></tr></thead><tbody>
          ${d.leaves.map((l, i) => `<tr data-i="${i}"><td>${i}</td><td>${l.k === 'f' ? 'field' : 'emblem'}${l.c ? ' (canton)' : ''}</td><td>${l.g >= 0 ? l.g + (l.g === d.primary ? ' ★' : '') : ''}</td><td>${l.b.join(', ')}</td></tr>`).join('')}
          </tbody></table>
        </div>
      </div>`;
    dialog.querySelector<HTMLButtonElement>('.close')!.onclick = () => dialog.close();
    const pic = dialog.querySelector('.big-pic')!;
    dialog.querySelectorAll<HTMLTableRowElement>('tr[data-i]').forEach((tr) => {
      tr.onmouseenter = () => (pic.innerHTML = overlay(d, Number(tr.dataset.i)));
      tr.onmouseleave = () => (pic.innerHTML = overlay(d));
    });
    dialog.showModal();
  }
}

addHomeButton();
main();
