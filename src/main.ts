import './style.css';
import { showBuild } from './build';
import { loadIndex } from './data';
import { el } from './dom';
import { addHomeButton } from './home';
import { showSolo } from './solo';
import type { FlagMeta } from './types';

const app = document.getElementById('app')!;
let allFlags: FlagMeta[] = [];
let leave: (() => void) | null = null; // clean-up for the screen being left (build mode)

const home = addHomeButton(() => showMenu());

async function init() {
  home.hidden = true;
  app.innerHTML = '<div class="loading">Loading flags…</div>';
  allFlags = await loadIndex();
  showMenu();
}

function showMenu() {
  leave?.();
  leave = null;
  home.hidden = true;
  app.innerHTML = '';
  const menu = el(`
    <div class="menu">
      <h1>Flag <span>Fusion</span></h1>
      <p class="tag">Fuse 3 flags into one.</p>
      <div class="main-choices">
        <a class="big choice" href="host.html">Host</a>
        <a class="big choice" href="party.html">Join</a>
      </div>
      <div class="side-choices">
        <button class="big solo secondary">Solo<small>Practise on your own</small></button>
        <button class="big build secondary">Build<small>Make your own flag</small></button>
      </div>
      <p class="extras">
        <a class="review-link" href="review.html">Review flag parts</a>
        &middot; <a class="review-link" href="flags.html">View flags</a>
      </p>
      <p class="stats">${allFlags.length} flags</p>
    </div>`);
  menu.querySelector<HTMLButtonElement>('.solo')!.onclick = () => {
    home.hidden = false;
    showSolo(app, allFlags);
  };
  menu.querySelector<HTMLButtonElement>('.build')!.onclick = () => {
    home.hidden = false;
    showBuild(app, allFlags, (cleanup) => (leave = cleanup));
  };
  app.append(menu);
}

init();
