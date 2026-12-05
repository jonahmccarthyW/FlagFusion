// Game settings in the lobby. The host screen shows them all; phones show the ones anyone can change
// (PLAYER_SETTINGS in protocol.ts). Each control names its setting in data-setting.

import { REGION_GROUP_NAME, REGION_GROUPS } from '../sets';
import { type ClientMsg, EXTRA_HARD_BONUS, type Settings, TIE_PER_FLAG, type View, VOTE_PER_FLAG, WINNER_PER_FLAG } from './protocol';

// Controls marked guess-only are hidden in Flag art mode (nobody guesses), art-only ones in the normal game.

/** Game mode: Guess the flag or Flag art (host). */
export const modeSetting = () => `
  <div class="setting">
    <div><b>Game mode</b><small class="guess-only">Take turns making a flag; everyone else guesses the countries.</small><small class="art-only">Everyone makes a flag at the same time, just to look cool. Then everyone votes.</small></div>
    <div class="seg" data-setting="mode"><button data-v="guess">🕵️ Guess the flag</button><button data-v="art">🎨 Flag art</button></div>
  </div>
`;

export const roundSteppers = () => `
  <div class="setting">
    <div><b>Rounds</b><small>Everyone makes one flag per round.<span class="guess-only"> Players pick harder multiple choice options for themselves.</span></small></div>
    <div class="stepper" data-setting="rounds"><button data-d="-1">−</button><span></span><button data-d="1">+</button></div>
  </div>`;

/** Extra hard: how long the flag shows at each level (host). Typed, decimals allowed (0.2). */
export const hardSecondsSetting = () => `
  <div class="setting guess-only">
    <div><b>Extra hard times</b><small>How long the flag shows at each level, in seconds (decimals are fine). Shorter levels give a bigger bonus.</small></div>
    <div class="hard-secs-row">${EXTRA_HARD_BONUS.map((b, i) => `<label><input class="hard-secs" data-i="${i}" type="text" inputmode="decimal" size="4" autocomplete="off"><small>s · +${b}</small></label>`).join('')}</div>
  </div>`;

export const transformsToggle = () => `
  <label class="toggle"><input type="checkbox" data-setting="emblemTransforms"><span><b>Mirror, rotate and stretch emblems</b>
    <small>Makers get buttons to flip, turn and stretch the emblem.</small></span></label>`;

/** Which kinds of flag are in play: any mix (at least one). */
export const extraFlagToggles = () => `
  <div class="set-toggles">
  <label class="toggle"><input type="checkbox" data-setting="countries"><span><b>🌍 Countries</b><small>France, Japan, Brazil…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="territories"><span><b>🏝️ Territories</b><small>Greenland, Puerto Rico, Easter Island…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="regions"><span><b>🏰 Regions</b><small>Scotland, Bavaria, Texas, Quebec… Pick the countries below.</small></span></label>
  <div class="region-chips"></div>
  <label class="toggle"><input type="checkbox" data-setting="orgs"><span><b>🤝 Organisations</b><small>EU, UN, African Union, ASEAN…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="war"><span><b>⚓ Navy flags</b><small>Japan's rising sun, Royal Navy, Russia…</small></span></label>
  </div>`;

export const voteToggles = () => `
  <label class="toggle guess-only"><input type="checkbox" data-setting="bestFlagVote"><span><b>Coolest flag vote</b>
    <small>At the end everyone votes for their favourite flags. Each vote gives the flag's maker +${VOTE_PER_FLAG} for every flag made this game (8 flags: +${VOTE_PER_FLAG * 8}), and the flag with the most votes +${WINNER_PER_FLAG} per flag more (8 flags: +${WINNER_PER_FLAG * 8}; still tied after a tie-break: +${TIE_PER_FLAG} per flag each). Off: the flags are still shown, with no vote.</small></span></label>
  <label class="toggle sub-toggle"><input type="checkbox" data-setting="voteOwnFlag"><span><b>Can vote for your own flag</b>
    <small>On: you can vote for flags you made too. Off: only other people's flags.</small></span></label>`;

/** Makes the controls inside `box` send their setting when changed. */
export function wireSettings(box: Element, view: () => View | null, send: (m: ClientMsg) => void) {
  const set = (s: Partial<Settings>) => send({ t: 'settings', settings: s });
  box.querySelectorAll<HTMLElement>('.seg[data-setting]').forEach((seg) => {
    seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      const v = b.dataset.v!;
      b.onclick = () => set({ [seg.dataset.setting!]: v === 'true' ? true : v === 'false' ? false : v } as Partial<Settings>);
    });
  });
  box.querySelectorAll<HTMLElement>('.stepper[data-setting]').forEach((st) => {
    st.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => {
        const v = view();
        const k = st.dataset.setting as 'rounds';
        if (v) set({ [k]: v.settings[k] + Number(b.dataset.d) });
      };
    });
  });
  box.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-setting]').forEach((c) => {
    c.onchange = () => set({ [c.dataset.setting!]: c.checked } as Partial<Settings>);
  });
  // Region groups (one chip per country): one handler on the box, so it survives the chips being redrawn.
  box.querySelectorAll('.region-chips').forEach((chips) =>
    chips.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('.region-chip');
      const v = view();
      if (!b || !v) return;
      const g = b.dataset.g as (typeof REGION_GROUPS)[number];
      const off = new Set(v.settings.regionGroupsOff);
      if (off.has(g)) off.delete(g);
      else off.add(g);
      if (off.size === REGION_GROUPS.length) return; // keep at least one
      set({ regionGroupsOff: REGION_GROUPS.filter((k) => off.has(k)) });
    }),
  );
  box.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((s) => {
    s.onchange = () => set({ [s.dataset.setting!]: Number(s.value) } as Partial<Settings>);
  });
  // Extra hard times: sent when all three are numbers; a bad one goes back to what it was.
  const secs = [...box.querySelectorAll<HTMLInputElement>('.hard-secs')];
  secs.forEach((input) => {
    input.onchange = () => {
      const v = view();
      const vals = secs.map((x) => Number(x.value.replace(',', '.')));
      if (vals.every((x) => Number.isFinite(x) && x > 0)) set({ hardSeconds: vals });
      else if (v) refreshHardSeconds(box, v, true);
    };
  });
}

function refreshHardSeconds(box: Element, v: View, force = false) {
  box.querySelectorAll<HTMLInputElement>('.hard-secs').forEach((x) => {
    if (force || document.activeElement !== x) x.value = String(v.settings.hardSeconds[Number(x.dataset.i)]);
  });
}

/** Shows the current settings in the controls inside `box` (whoever changed them). */
export function refreshSettings(box: Element, v: View) {
  const s = v.settings;
  box.querySelectorAll<HTMLElement>('.seg[data-setting]').forEach((seg) => {
    const val = String(s[seg.dataset.setting as keyof Settings]);
    seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.v === val));
  });
  box.querySelectorAll<HTMLElement>('.stepper[data-setting]').forEach((st) => {
    st.querySelector('span')!.textContent = String(s[st.dataset.setting as 'rounds']);
  });
  box.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-setting]').forEach((c) => (c.checked = !!s[c.dataset.setting as keyof Settings]));
  box.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((sel) => (sel.value = String(s[sel.dataset.setting as keyof Settings])));
  box.querySelectorAll<HTMLElement>('.region-chips').forEach((chips) => {
    chips.hidden = !s.regions;
    chips.innerHTML = REGION_GROUPS.map((g) => {
      const on = !s.regionGroupsOff.includes(g);
      const n = v.regionGroupCounts?.[g];
      return `<button class="cont-chip region-chip${on ? ' on' : ''}" data-g="${g}" aria-pressed="${on}">${on ? '✓ ' : ''}${REGION_GROUP_NAME[g]}${n !== undefined ? ` <small>${n}</small>` : ''}</button>`;
    }).join('');
  });
  const art = s.mode === 'art';
  refreshHardSeconds(box, v);
  box.querySelectorAll<HTMLElement>('.sub-toggle').forEach((t) => (t.hidden = !s.bestFlagVote && !art)); // Flag art always votes
  box.querySelectorAll<HTMLElement>('.guess-only').forEach((t) => (t.hidden = art));
  box.querySelectorAll<HTMLElement>('.art-only').forEach((t) => (t.hidden = !art));
}
