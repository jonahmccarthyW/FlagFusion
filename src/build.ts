// Build mode: pick a base flag, optionally paint it in another flag's colours,
// and drag emblems from any flag onto it. Save the result as a PNG.

import { flagUrl, loadFlag } from './data';
import { el, esc } from './dom';
import { clipToFlag, colorMap as colorMapOf, defaultPlacements, emblemGroups, emblemsBox, flagArea, flagBox, flagW, H, keepOnFlag, majorColors, ownSpot, recolorer, shapeFrame, snapToCorner, W } from './fusion';
import { flagSet, REGION_GROUP_NAME, REGION_GROUPS, type RegionGroup, regionGroup, type SetChoice, setAllowed } from './sets';
import type { Box, FlagData, FlagMeta } from './types';

interface Layer {
  id: number;
  code: string; // flag the emblem comes from
  group: number; // emblem group in that flag
  from: Box; // the emblem's box in its own flag
  x: number; // top-left where it is now
  y: number;
  s: number; // scale
  batch?: number; // emblems added together (Kiribati's bird and sun share a batch)
}

const SNAP = 14; // flag units
const MIN_W = 12;
const HANDLE = 26; // flag units: the resize handle as drawn
const HANDLE_TOUCH = 30; // ...and how close the pointer has to be to grab it
const TOUCH_PAD = 10; // flag units around an emblem's box that still pick it
const TAP_SLOP = 5; // flag units the pointer can wobble and still be a click

/** onLeave gets the clean-up to run when the page leaves build mode (the ⌂ Menu button). */
export function showBuild(app: HTMLElement, index: FlagMeta[], onLeave: (cleanup: () => void) => void) {
  const byCode = new Map(index.map((m) => [m.code, m]));
  const flags = new Map<string, FlagData>();
  const state = {
    base: null as FlagData | null,
    colors: null as FlagData | null,
    layers: [] as Layer[],
    selected: -1,
  };
  let nextId = 1;

  const get = async (code: string) => {
    if (!flags.has(code)) flags.set(code, await loadFlag(code));
    return flags.get(code)!;
  };

  // ------------------------------------------------------------ layout

  app.innerHTML = '';
  const screen = el(`
    <div class="build-screen">
      <header>
        <h2>Build a fusion</h2>
        <div class="header-buttons">
          <button class="reset-flag" title="Back to the plain base flag: original colours, no added emblems">Reset flag</button>
          <button class="present">Show flag only</button>
          <button class="save">Save image</button>
        </div>
      </header>
      <div class="build-main">
        <div class="build-left">
          <div class="summary"></div>
          <div class="canvas-wrap">
            <svg class="canvas" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"></svg>
          </div>
          <p class="build-help">Drag emblems to move them. Drag the corner handle or pinch with two fingers to resize. Where emblems overlap, click the selected one again to pick the one underneath. Delete key removes the selected one. Emblems snap to their original spot, the main emblem spot, the flag's corners and its middle lines when you get close.
            <label class="snap-toggle"><input type="checkbox" class="snap"> Snapping</label>
            <label class="snap-toggle" title="Country names written on emblems (REPÚBLICA DEL PARAGUAY, MAYOTTE...) are left out, like the party game's host setting"><input type="checkbox" class="hide-names"> Hide names on emblems</label></p>
          <div class="layers"></div>
        </div>
        <div class="build-right">
          <div class="tabs">
            <button data-tab="base" class="active"><small>Step 1</small>Base flag<span class="tab-pick"></span></button>
            <button data-tab="colors"><small>Step 2</small>Colours<span class="tab-pick"></span></button>
            <button data-tab="emblems"><small>Step 3</small>Emblems<span class="tab-pick"></span></button>
          </div>
          <div class="tab-body"></div>
        </div>
      </div>
    </div>`);
  app.append(screen);
  const svg = screen.querySelector<SVGSVGElement>('.canvas')!;
  const layersBox = screen.querySelector<HTMLElement>('.layers')!;
  const tabBody = screen.querySelector<HTMLElement>('.tab-body')!;
  const summary = screen.querySelector<HTMLElement>('.summary')!;
  // Snapping on or off. Remembered between visits.
  const SNAP_KEY = 'ff-build-snap';
  let snapping = localStorage.getItem(SNAP_KEY) !== 'off';
  const snapBox = screen.querySelector<HTMLInputElement>('.snap')!;
  snapBox.checked = snapping;
  snapBox.onchange = () => {
    snapping = snapBox.checked;
    localStorage.setItem(SNAP_KEY, snapping ? 'on' : 'off');
  };

  // Hide the country names written on emblems (as the party host setting does). Remembered too.
  const NAMES_KEY = 'ff-build-hide-names';
  let hideNames = localStorage.getItem(NAMES_KEY) === 'on';
  const namesBox = screen.querySelector<HTMLInputElement>('.hide-names')!;
  namesBox.checked = hideNames;
  namesBox.onchange = () => {
    hideNames = namesBox.checked;
    localStorage.setItem(NAMES_KEY, hideNames ? 'on' : 'off');
    render();
  };

  const cleanup = () => {
    exitPresent();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
  };
  onLeave(cleanup);
  screen.querySelector<HTMLButtonElement>('.save')!.onclick = () => savePng();
  screen.querySelector<HTMLButtonElement>('.reset-flag')!.onclick = () => {
    if (!state.base) return;
    if ((state.layers.length || state.colors) && !confirm('Reset to the plain base flag? This removes the new colours and every emblem you added.')) return;
    resetFlag();
  };
  screen.querySelector<HTMLButtonElement>('.present')!.onclick = (e) => {
    e.stopPropagation(); // otherwise this same click reaches the "click to go back" handler
    enterPresent();
  };

  // ------------------------------------------------------------ "show flag only" (for showing someone your screen)

  let presenting = false;
  const exitHint = el('<div class="present-hint">Press Esc or click to go back</div>');

  function enterPresent() {
    presenting = true;
    state.selected = -1;
    drawOverlay();
    screen.classList.add('presenting');
    screen.append(exitHint);
    exitHint.classList.remove('fade');
    setTimeout(() => exitHint.classList.add('fade'), 2000);
    document.documentElement.requestFullscreen?.().catch(() => {}); // fine if the browser says no
  }

  function exitPresent() {
    if (!presenting) return;
    presenting = false;
    screen.classList.remove('presenting');
    exitHint.remove();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    renderLayers();
  }

  // Esc in fullscreen leaves fullscreen first; leave the flag-only view with it.
  function onFullscreenChange() {
    if (!document.fullscreenElement) exitPresent();
  }
  document.addEventListener('fullscreenchange', onFullscreenChange);
  screen.addEventListener('click', () => {
    if (presenting) exitPresent();
  });

  // ------------------------------------------------------------ drawing

  function colorMap(): Map<string, string> | null {
    if (!state.base || !state.colors) return null;
    const ma = majorColors(state.base.palette), mb = majorColors(state.colors.palette);
    if (!ma.length || !mb.length) return null;
    return colorMapOf(ma, mb);
  }

  function transformOf(l: Layer) {
    const r = (n: number) => Math.round(n * 100) / 100;
    return `translate(${r(l.x)} ${r(l.y)}) scale(${r(l.s)}) translate(${r(-l.from[0])} ${r(-l.from[1])})`;
  }

  /** Everything except the selection outline, at the base's own shape. A base that isn't a rectangle (Nepal) cuts everything to its outline. */
  function content(): { defs: string; body: string; viewBox: string; shaped: boolean } {
    const base = state.base!;
    const map = colorMap();
    const recolor = map ? recolorer(map) : (s: string) => s;
    const codes = new Set(state.layers.map((l) => l.code));
    let defs = recolor(base.defs);
    for (const c of codes) if (c !== base.code) defs += flags.get(c)!.defs;
    const field = base.leaves.filter((l) => l.g < 0).map((l) => recolor(l.m)).join('');
    const layers = state.layers
      .map((l) => {
        const f = flags.get(l.code)!;
        const markup = f.groups[l.group].leaves.filter((i) => !(hideNames && f.leaves[i].t)).map((i) => f.leaves[i].m).join('');
        return `<g data-layer="${l.id}" transform="${transformOf(l)}">${l.code === base.code ? recolor(markup) : markup}</g>`;
      })
      .join('');
    const under = `<rect width="${flagW(base)}" height="${H}" fill="#fff"/>`; // white behind see-through bits
    const frame = shapeFrame(base);
    if (!frame) return { defs, body: clipToFlag(under + field + layers, flagW(base)), viewBox: `0 0 ${flagW(base)} ${H}`, shaped: false };
    return { defs: defs + frame.mask, body: frame.wrap(under + field + layers), viewBox: frame.viewBox, shaped: true };
  }

  function render() {
    if (!state.base) {
      svg.innerHTML = '';
      return;
    }
    const { defs, body, viewBox, shaped } = content();
    svg.setAttribute('viewBox', viewBox);
    svg.toggleAttribute('data-shaped', shaped); // no white box behind it (style.css)
    svg.innerHTML = `<defs>${defs}</defs>${body}<g class="overlay"></g>`;
    drawOverlay();
    renderLayers();
    renderSummary();
  }

  /** "Your flag": what's chosen for each step, always visible above the flag. */
  function renderSummary() {
    if (!state.base) return;
    const added = addedBatches();
    const thumb = (code: string) => `<img src="${flagUrl(code)}" alt="">`;
    summary.innerHTML = `
      <button class="pick" data-tab="base">
        <small>Base flag</small>
        <span class="val">${thumb(state.base.code)}<b>${esc(state.base.name)}</b></span>
      </button>
      <button class="pick" data-tab="colors">
        <small>Colours</small>
        <span class="val">${state.colors ? `${thumb(state.colors.code)}<b>${esc(state.colors.name)}</b>` : '<i>Original colours</i>'}</span>
      </button>
      <button class="pick" data-tab="emblems">
        <small>Added emblems</small>
        <span class="val">${
          added.length
            ? added.map((l) => thumb(l.code)).join('') + `<b>${added.length === 1 ? esc(byCode.get(added[0].code)!.name) : `${added.length} added`}</b>`
            : '<i>None added</i>'
        }</span>
      </button>`;
    summary.querySelectorAll<HTMLButtonElement>('.pick').forEach((b) => (b.onclick = () => openTab(b.dataset.tab as typeof tab)));
    // Tab labels show the current pick too.
    const label = (t: string, text: string) => (screen.querySelector(`.tabs [data-tab="${t}"] .tab-pick`)!.textContent = text);
    label('base', state.base.name);
    label('colors', state.colors ? state.colors.name : 'Original');
    label('emblems', added.length ? `${added.length} added` : 'None yet');
  }

  function resetFlag() {
    state.colors = null;
    state.layers = [];
    state.selected = -1;
    render();
    refreshTab();
  }

  function drawOverlay() {
    const ov = svg.querySelector('.overlay');
    if (!ov) return;
    const l = state.layers.find((x) => x.id === state.selected);
    if (!l) {
      ov.innerHTML = '';
      return;
    }
    const w = l.from[2] * l.s, h = l.from[3] * l.s;
    ov.innerHTML =
      `<rect x="${l.x}" y="${l.y}" width="${w}" height="${h}" fill="none" stroke="#fff" stroke-width="5" pointer-events="none"/>` +
      `<rect x="${l.x}" y="${l.y}" width="${w}" height="${h}" fill="none" stroke="#f5b83d" stroke-width="2.5" stroke-dasharray="10 6" pointer-events="none"/>` +
      `<rect x="${l.x + w - HANDLE / 2}" y="${l.y + h - HANDLE / 2}" width="${HANDLE}" height="${HANDLE}" rx="5" fill="#f5b83d" stroke="#1a1405" stroke-width="2" pointer-events="none"/>`;
  }

  /** Where the selected emblem's resize handle is (its bottom-right corner). */
  const handleOf = (l: Layer): [number, number] => [l.x + l.from[2] * l.s, l.y + l.from[3] * l.s];
  /** The emblems whose outline box (plus some room for fingers) is under a point, top one first. */
  const layersAt = (x: number, y: number) =>
    state.layers.filter((l) => x >= l.x - TOUCH_PAD && x <= l.x + l.from[2] * l.s + TOUCH_PAD && y >= l.y - TOUCH_PAD && y <= l.y + l.from[3] * l.s + TOUCH_PAD).reverse();

  function updateLayerDom(l: Layer) {
    svg.querySelector(`[data-layer="${l.id}"]`)?.setAttribute('transform', transformOf(l));
    drawOverlay();
  }

  function renderLayers() {
    layersBox.innerHTML = state.layers.length
      ? '<h3>Emblems on the flag <small class="muted">click one to select it</small></h3>'
      : '<h3>Emblems on the flag</h3><p class="muted">None yet. Add some in step 3 (Emblems).</p>';
    for (const l of [...state.layers].reverse()) {
      const m = byCode.get(l.code)!;
      const row = el(`
        <div class="layer-row${l.id === state.selected ? ' selected' : ''}">
          <img src="${flagUrl(l.code)}" alt="">
          <span>${esc(m.name)} <small class="muted">${partLabel(l)}</small></span>
          <em class="sel-badge">Selected</em>
          <button class="reset" title="Back to its original spot and size">Snap back</button>
          <button class="remove" title="Remove">&times;</button>
        </div>`);
      row.onclick = () => select(l.id);
      row.querySelector<HTMLButtonElement>('.reset')!.onclick = (e) => {
        e.stopPropagation();
        Object.assign(l, { x: l.from[0], y: l.from[1], s: 1 });
        select(l.id);
        updateLayerDom(l);
      };
      row.querySelector<HTMLButtonElement>('.remove')!.onclick = (e) => {
        e.stopPropagation();
        removeLayer(l.id);
      };
      layersBox.append(row);
    }
  }

  /** "part 1 of 2" when a flag's emblems came as several pieces. */
  function partLabel(l: Layer): string {
    const same = state.layers.filter((x) => (x.batch ?? x.id) === (l.batch ?? l.id));
    return same.length > 1 ? `part ${same.indexOf(l) + 1} of ${same.length}` : '';
  }

  function select(id: number) {
    state.selected = id;
    drawOverlay();
    layersBox.querySelectorAll('.layer-row').forEach((r, i, all) => {
      const l = state.layers[all.length - 1 - i];
      r.classList.toggle('selected', l?.id === id);
    });
  }

  function removeLayer(id: number) {
    state.layers = state.layers.filter((l) => l.id !== id);
    if (state.selected === id) state.selected = -1;
    render();
    if (tab === 'emblems') fillGrid();
  }

  // ------------------------------------------------------------ actions

  async function setBase(code: string) {
    const base = await get(code);
    const was = state.base ? flagW(state.base) : flagW(base);
    state.base = base;
    // Just the base, without its own emblems (add them from the Emblems tab); added emblems stay, at
    // the same place relative to the flag if it's a different width (centres move, sizes don't).
    for (const l of state.layers) {
      const w = l.from[2] * l.s;
      l.x = ((l.x + w / 2) / was) * flagW(base) - w / 2;
    }
    // On a base that isn't a rectangle (Nepal) they'd be cut off outside it: move them onto it.
    if (flagArea(base))
      for (const l of state.layers) Object.assign(l, keepOnFlag(flags.get(l.code)!, l.group, { x: l.x, y: l.y, s: l.s }, flagBox(base)));
    state.selected = -1;
    render();
    refreshTab();
  }

  async function setColors(code: string | null) {
    state.colors = code ? await get(code) : null;
    render();
    refreshTab();
  }

  /** Adds all of a flag's emblems (Kiribati: bird and sun), each one movable on its own. */
  async function addEmblem(code: string, center?: [number, number]) {
    const f = await get(code);
    // With names hidden, a part that is only a name (Mayotte's MAYOTTE) isn't added.
    const groups = emblemGroups(f).filter((gi) => !hideNames || f.groups[gi].leaves.some((i) => !f.leaves[i].t));
    if (!groups.length) return;
    // Dropped somewhere: keep the emblems' layout, centred on the drop point.
    let dx = 0, dy = 0;
    if (center) {
      const bs = groups.map((gi) => f.groups[gi].b);
      const x0 = Math.min(...bs.map((b) => b[0])), x1 = Math.max(...bs.map((b) => b[0] + b[2]));
      const y0 = Math.min(...bs.map((b) => b[1])), y1 = Math.max(...bs.map((b) => b[1] + b[3]));
      dx = center[0] - (x0 + x1) / 2;
      dy = center[1] - (y0 + y1) / 2;
    }
    const batch = nextId++;
    // On a base that isn't a rectangle (Nepal), their own spot is often off it (cut away): fit them
    // into the base's emblem spot instead, as the party game does.
    const fitted = !center && state.base && flagArea(state.base) ? defaultPlacements(state.base, f) : null;
    // Its own spot: the same place relative to the flag (flags can be different widths), its own size.
    const all = emblemsBox(f);
    const own = ownSpot(all, flagW(f), flagW(state.base ?? f));
    const k = own[2] / all[2];
    const added = groups.map((gi, n): Layer => {
      const b = f.groups[gi].b;
      const p = fitted?.[n];
      if (p) return { id: nextId++, code, group: gi, from: b, x: p.x, y: p.y, s: p.s, batch };
      if (center) return { id: nextId++, code, group: gi, from: b, x: b[0] + dx, y: b[1] + dy, s: 1, batch };
      return { id: nextId++, code, group: gi, from: b, x: own[0] + (b[0] - all[0]) * k, y: own[1] + (b[1] - all[1]) * k, s: k, batch };
    });
    state.layers.push(...added);
    state.selected = added[0].id;
    render();
    if (tab === 'emblems') fillGrid();
  }

  /** Added emblems, one entry per time a flag's emblems were added. */
  function addedBatches(): Layer[] {
    const seen = new Map<number, Layer>();
    for (const l of state.layers) if (!seen.has(l.batch ?? l.id)) seen.set(l.batch ?? l.id, l);
    return [...seen.values()];
  }

  // ------------------------------------------------------------ pointer: move / resize

  const toSvg = (e: { clientX: number; clientY: number }): [number, number] => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };

  // Emblems are picked by their outline box, so thin or tiny ones are easy to hit. The selected one
  // stays picked while it's under the pointer (so it can be dragged out from under another); a click
  // on it without dragging, where others overlap it, picks the next one down. Two fingers pinch the
  // selected emblem to resize it.
  let drag: { mode: 'move' | 'resize'; layer: Layer; start: [number, number]; x: number; y: number; s: number; moved: boolean; under: Layer[]; wasSel: boolean } | null = null;
  const fingers = new Map<number, [number, number]>(); // pointers down (screen px)
  let pinch: { d0: number; layer: Layer; x: number; y: number; s: number } | null = null;
  let blankTap = false;

  svg.addEventListener('pointerdown', (e) => {
    if (presenting) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    svg.setPointerCapture(e.pointerId);
    const sel = state.layers.find((l) => l.id === state.selected);
    if (fingers.size === 2) {
      drag = null;
      blankTap = false;
      if (sel) {
        const [a, b] = [...fingers.values()];
        pinch = { d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, layer: sel, x: sel.x, y: sel.y, s: sel.s };
      }
      e.preventDefault();
      return;
    }
    if (fingers.size > 2) return;
    blankTap = false;
    const [x, y] = toSvg(e);
    const under = layersAt(x, y);
    const wasSel = !!sel && under.includes(sel);
    if (sel && Math.hypot(x - handleOf(sel)[0], y - handleOf(sel)[1]) <= HANDLE_TOUCH) {
      drag = { mode: 'resize', layer: sel, start: [x, y], x: sel.x, y: sel.y, s: sel.s, moved: false, under, wasSel };
    } else {
      if (!under.length) {
        blankTap = true; // deselect when it's let go (unless a second finger makes it a pinch)
        return;
      }
      const l = wasSel ? sel! : under[0];
      if (!wasSel) select(l.id);
      drag = { mode: 'move', layer: l, start: [x, y], x: l.x, y: l.y, s: l.s, moved: false, under, wasSel };
    }
    e.preventDefault();
  });

  svg.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch) {
      if (fingers.size >= 2) {
        // resize around its centre
        const [a, b] = [...fingers.values()];
        const p = pinch, l = p.layer;
        const [cx, cy] = [p.x + (l.from[2] * p.s) / 2, p.y + (l.from[3] * p.s) / 2];
        l.s = Math.max(MIN_W / l.from[2], p.s * (Math.hypot(a[0] - b[0], a[1] - b[1]) / p.d0));
        l.x = cx - (l.from[2] * l.s) / 2;
        l.y = cy - (l.from[3] * l.s) / 2;
        updateLayerDom(l);
      }
      return;
    }
    if (!drag) return;
    const [px, py] = toSvg(e);
    if (!drag.moved && Math.hypot(px - drag.start[0], py - drag.start[1]) < TAP_SLOP) return; // still a click
    drag.moved = true;
    const l = drag.layer;
    if (drag.mode === 'move') {
      l.x = drag.x + px - drag.start[0];
      l.y = drag.y + py - drag.start[1];
      // Snap to its original spot, the base flag's main emblem spot, the four corners, or the middle lines.
      const w = l.from[2] * l.s, h = l.from[3] * l.s;
      const cx = l.x + w / 2, cy = l.y + h / 2;
      const base = state.base!;
      const own = ownSpot(l.from, flagW(flags.get(l.code)!), flagW(base)); // its own spot, on this base
      const spots: [number, number][] = [[own[0] + own[2] / 2, own[1] + own[3] / 2]];
      if (base.primary >= 0) {
        const b = base.groups[base.primary].b;
        spots.push([b[0] + b[2] / 2, b[1] + b[3] / 2]);
      }
      const spot = snapping ? spots.find(([sx, sy]) => Math.hypot(cx - sx, cy - sy) < SNAP) : undefined;
      // corners only on a rectangular base (Nepal's outline has no corners there)
      const corner = snapping && !flagArea(base) ? snapToCorner(l.x, l.y, w, h, SNAP, flagW(base)) : null;
      if (spot) {
        l.x = spot[0] - w / 2;
        l.y = spot[1] - h / 2;
      } else if (corner) {
        [l.x, l.y] = corner;
      } else if (snapping) {
        // The flag's vertical and horizontal middle lines, each on its own (Nepal's own middle).
        const [mx, my] = shapeFrame(base)?.middle ?? [flagW(base) / 2, H / 2];
        if (Math.abs(cx - mx) < SNAP) l.x = mx - w / 2;
        if (Math.abs(cy - my) < SNAP) l.y = my - h / 2;
      }
    } else {
      const w = Math.max(MIN_W, drag.s * l.from[2] + (px - drag.start[0]));
      l.s = w / l.from[2];
    }
    updateLayerDom(l);
  });

  const endDrag = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
    if (pinch) {
      if (!fingers.size) pinch = null; // lifting one of two fingers doesn't start a drag
      return;
    }
    if (drag && !drag.moved && drag.mode === 'move' && drag.wasSel && drag.under.length > 1 && e.type === 'pointerup')
      select(drag.under[(drag.under.indexOf(drag.layer) + 1) % drag.under.length].id);
    if (blankTap && e.type === 'pointerup') select(-1);
    blankTap = false;
    drag = null;
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  // Drop an emblem from the list straight onto the flag.
  svg.addEventListener('dragover', (e) => e.preventDefault());
  svg.addEventListener('drop', (e) => {
    e.preventDefault();
    const code = e.dataTransfer?.getData('text/flag');
    if (code) addEmblem(code, toSvg(e));
  });

  function onKey(e: KeyboardEvent) {
    if (presenting) {
      if (e.key === 'Escape') exitPresent();
      return;
    }
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const l = state.layers.find((x) => x.id === state.selected);
    if (!l) return;
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'Delete' || e.key === 'Backspace') removeLayer(l.id);
    else if (e.key === 'ArrowLeft') l.x -= step;
    else if (e.key === 'ArrowRight') l.x += step;
    else if (e.key === 'ArrowUp') l.y -= step;
    else if (e.key === 'ArrowDown') l.y += step;
    else if (e.key === '+' || e.key === '=') l.s *= 1.05;
    else if (e.key === '-') l.s = Math.max(MIN_W / l.from[2], l.s / 1.05);
    else return;
    e.preventDefault();
    if (state.layers.includes(l)) updateLayerDom(l);
  }
  document.addEventListener('keydown', onKey);

  // ------------------------------------------------------------ side panel

  let tab: 'base' | 'colors' | 'emblems' = 'base';
  // Which kinds of flag the lists show. Remembered between visits.
  const SETS_KEY = 'ff-build-sets';
  const sets: SetChoice = { countries: true, territories: true, regions: true, orgs: true, war: true, ...JSON.parse(localStorage.getItem(SETS_KEY) ?? '{}') };
  let query = '';
  function openTab(t: typeof tab) {
    tab = t;
    screen.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === t));
    summary.querySelectorAll<HTMLButtonElement>('.pick').forEach((x) => x.classList.toggle('active', x.dataset.tab === t));
    query = '';
    refreshTab();
    scrollToPick();
  }

  /** Scrolls the flag list so the current pick (base, colours, or the latest added emblem) is in view. */
  function scrollToPick() {
    const code = tab === 'base' ? state.base?.code : tab === 'colors' ? state.colors?.code : addedBatches().at(-1)?.code;
    const grid = tabBody.querySelector<HTMLElement>('.flag-grid');
    const item = code ? grid?.querySelector<HTMLElement>(`[data-code="${code}"]`) : null;
    if (!grid || !item) return;
    grid.scrollTop = item.offsetTop - grid.clientHeight / 2 + item.clientHeight / 2;
    item.classList.remove('flash');
    void item.offsetWidth; // restart the animation
    item.classList.add('flash');
  }
  screen.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => {
    b.onclick = () => openTab(b.dataset.tab as typeof tab);
  });

  function refreshTab() {
    const info =
      tab === 'base'
        ? `<p class="muted">The flag everything goes on, without its emblems. Add any emblem, its own too, in step 3.</p>
           <p class="current">Now using <b>${esc(state.base?.name ?? '')}</b>.</p>`
        : tab === 'colors'
          ? `<p class="muted">Paint the base flag in another flag's colours.</p>
             <p class="current">${state.colors ? `Now using the colours of <b>${esc(state.colors.name)}</b> <button class="clear-colors">Back to original colours</button>` : 'Now using the <b>original colours</b>.'}</p>`
          : `<p class="muted">Click an emblem to add it at its original spot, or drag it onto the flag.</p>`;
    const counts = { country: 0, territory: 0, region: 0, org: 0, war: 0 } as Record<string, number>;
    index.forEach((m) => (counts[flagSet(m.code)] = (counts[flagSet(m.code)] ?? 0) + 1));
    const groupCounts: Record<string, number> = {};
    index.forEach((m) => {
      const g = regionGroup(m.code);
      if (g) groupCounts[g] = (groupCounts[g] ?? 0) + 1;
    });
    // Rebuilding the panel would jump the page (and the list) back to the top: keep both where they were.
    const pageY = window.scrollY;
    const listY = tabBody.querySelector<HTMLElement>('.flag-grid')?.scrollTop ?? 0;
    tabBody.innerHTML = `${info}
      <div class="set-filter">
        <span class="muted">Show:</span>
        <label><input type="checkbox" data-set="countries"${sets.countries ? ' checked' : ''}> Countries <small>${counts.country}</small></label>
        <label><input type="checkbox" data-set="territories"${sets.territories ? ' checked' : ''}> Territories <small>${counts.territory}</small></label>
        <label><input type="checkbox" data-set="regions"${sets.regions ? ' checked' : ''}> Regions <small>${counts.region}</small></label>
        <label><input type="checkbox" data-set="orgs"${sets.orgs ? ' checked' : ''}> Organisations <small>${counts.org}</small></label>
        <label><input type="checkbox" data-set="war"${sets.war ? ' checked' : ''}> Navy flags <small>${counts.war}</small></label>
      </div>
      ${
        sets.regions
          ? `<div class="set-filter region-filter"><span class="muted">Regions:</span>${REGION_GROUPS.map(
              (g) => `<label><input type="checkbox" data-group="${g}"${sets.regionGroupsOff?.includes(g) ? '' : ' checked'}> ${REGION_GROUP_NAME[g]} <small>${groupCounts[g] ?? 0}</small></label>`,
            ).join('')}</div>`
          : ''
      }
      <input class="search" placeholder="Search flags" value="${esc(query)}"><div class="flag-grid"></div>`;
    tabBody.querySelectorAll<HTMLInputElement>('.region-filter input').forEach((c) => {
      c.onchange = () => {
        const g = c.dataset.group as RegionGroup;
        sets.regionGroupsOff = REGION_GROUPS.filter((k) => (k === g ? !c.checked : sets.regionGroupsOff?.includes(k)));
        localStorage.setItem(SETS_KEY, JSON.stringify(sets));
        fillGrid();
      };
    });
    tabBody.querySelectorAll<HTMLInputElement>('.set-filter input[data-set]').forEach((c) => {
      c.onchange = () => {
        sets[c.dataset.set as 'countries' | 'territories' | 'regions' | 'orgs' | 'war'] = c.checked;
        localStorage.setItem(SETS_KEY, JSON.stringify(sets));
        if (c.dataset.set === 'regions') refreshTab(); // shows or hides the region group row
        else fillGrid();
      };
    });
    tabBody.querySelector<HTMLButtonElement>('.clear-colors')?.addEventListener('click', () => setColors(null));
    const input = tabBody.querySelector<HTMLInputElement>('.search')!;
    input.oninput = () => {
      query = input.value;
      fillGrid();
    };
    fillGrid();
    tabBody.querySelector<HTMLElement>('.flag-grid')!.scrollTop = listY;
    window.scrollTo({ top: pageY });
  }

  function fillGrid() {
    const grid = tabBody.querySelector('.flag-grid')!;
    const q = query.trim().toLowerCase();
    const list = index.filter(
      (m) =>
        setAllowed(m.code, sets) &&
        (!q || m.name.toLowerCase().includes(q) || m.code === q) &&
        (tab !== 'emblems' || m.emblem) &&
        (tab !== 'colors' || majorColors(m.palette).length > 0),
    );
    grid.innerHTML = '';
    const addedCount = (code: string) => addedBatches().filter((l) => l.code === code).length;
    for (const m of list) {
      const active = (tab === 'base' && state.base?.code === m.code) || (tab === 'colors' && state.colors?.code === m.code);
      const n = tab === 'emblems' ? addedCount(m.code) : 0;
      const badge = active ? '<em class="badge">✓ Selected</em>' : n ? `<em class="badge">✓ Added${n > 1 ? ` ×${n}` : ''}</em>` : '';
      const item = el(`
        <button class="flag-item${active || n ? ' active' : ''}" data-code="${m.code}" ${tab === 'emblems' ? 'draggable="true"' : ''} title="${esc(m.name)}">
          ${badge}
          <img src="${flagUrl(m.code)}" alt="" loading="lazy" draggable="false">
          <span>${esc(m.name)}</span>
        </button>`);
      item.onclick = () => (tab === 'base' ? setBase(m.code) : tab === 'colors' ? setColors(m.code) : addEmblem(m.code));
      if (tab === 'emblems') {
        item.addEventListener('dragstart', (e) => {
          e.dataTransfer!.setData('text/flag', m.code);
          get(m.code); // start loading so the drop is instant
        });
      }
      grid.append(item);
    }
    if (!list.length) grid.innerHTML = '<p class="muted">No flags match.</p>';
  }

  // ------------------------------------------------------------ save

  async function savePng() {
    if (!state.base) return;
    const { defs, body, viewBox } = content();
    const fw = flagW(state.base);
    const doc = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${fw * 2}" height="${H * 2}"><defs>${defs}</defs>${body}</svg>`;
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(doc);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = fw * 2;
    canvas.height = H * 2;
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `flag-fusion-${state.base!.code}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
  }

  // ------------------------------------------------------------ start

  const starters = index.filter((m) => m.fieldColors >= 2);
  setBase(starters[Math.floor(Math.random() * starters.length)].code);
}
