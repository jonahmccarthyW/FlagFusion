// Game settings in the lobby. The host screen shows them all; phones show the ones anyone can change
// (PLAYER_SETTINGS in protocol.ts). Each control names its setting in data-setting.

import { type ClientMsg, type Settings, type View, VOTE_POINT, WINNER_POINTS } from './protocol';

export const roundSteppers = () => `
  <div class="setting">
    <div><b>Easy rounds</b><small>Everyone makes one flag per round. Random alternative options.</small></div>
    <div class="stepper" data-setting="easyRounds"><button data-d="-1">−</button><span></span><button data-d="1">+</button></div>
  </div>
  <div class="setting">
    <div><b>Hard rounds</b><small>Look-alike alternative options. Played after the easy rounds.</small></div>
    <div class="stepper" data-setting="hardRounds"><button data-d="-1">−</button><span></span><button data-d="1">+</button></div>
  </div>`;

export const transformsToggle = () => `
  <label class="toggle"><input type="checkbox" data-setting="emblemTransforms"><span><b>Mirror, rotate and stretch emblems</b>
    <small>Makers get buttons to flip, turn and stretch the emblem.</small></span></label>`;

export const extraFlagToggles = () => `
  <label class="toggle"><input type="checkbox" data-setting="territories"><span><b>Territories</b><small>Greenland, Puerto Rico, Hong Kong, Bermuda…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="regions"><span><b>Regions</b><small>England, Scotland, Wales, Catalonia, Basque Country…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="orgs"><span><b>Organisations</b><small>EU, UN, ASEAN, Arab League…</small></span></label>`;

export const voteToggles = () => `
  <label class="toggle"><input type="checkbox" data-setting="bestFlagVote"><span><b>Coolest flag vote</b>
    <small>At the end everyone votes for their favourite flags. Each vote gives the flag's maker +${VOTE_POINT}, and the flag with the most votes gets +${WINNER_POINTS} more (split if it's a tie). Off: the flags are still shown, with no vote.</small></span></label>
  <label class="toggle sub-toggle"><input type="checkbox" data-setting="voteOwnFlag"><span><b>Can vote for your own flag</b>
    <small>On: you can vote for flags you made too. Off: only other people's flags.</small></span></label>`;

/** Makes the controls inside `box` send their setting when changed. */
export function wireSettings(box: Element, view: () => View | null, send: (m: ClientMsg) => void) {
  const set = (s: Partial<Settings>) => send({ t: 'settings', settings: s });
  box.querySelectorAll<HTMLElement>('.seg[data-setting]').forEach((seg) => {
    seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => set({ [seg.dataset.setting!]: b.dataset.v === 'true' } as Partial<Settings>);
    });
  });
  box.querySelectorAll<HTMLElement>('.stepper[data-setting]').forEach((st) => {
    st.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => {
        const v = view();
        const k = st.dataset.setting as 'easyRounds' | 'hardRounds';
        if (v) set({ [k]: v.settings[k] + Number(b.dataset.d) });
      };
    });
  });
  box.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-setting]').forEach((c) => {
    c.onchange = () => set({ [c.dataset.setting!]: c.checked } as Partial<Settings>);
  });
  box.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((s) => {
    s.onchange = () => set({ [s.dataset.setting!]: Number(s.value) } as Partial<Settings>);
  });
  // Seconds typed in a box (2.5 or 2,5): sent when you leave the box or press Enter; anything that isn't a number goes back.
  box.querySelectorAll<HTMLInputElement>('input.seconds-input[data-setting]').forEach((inp) => {
    const send = () => {
      const k = inp.dataset.setting as keyof Settings;
      const n = Number(inp.value.trim().replace(',', '.').replace(/\s*s$/i, ''));
      const v = view();
      if (inp.value.trim() && Number.isFinite(n)) set({ [k]: n } as Partial<Settings>);
      else if (v) inp.value = String(v.settings[k]);
    };
    inp.onchange = send;
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') inp.blur();
    };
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
    st.querySelector('span')!.textContent = String(s[st.dataset.setting as 'easyRounds' | 'hardRounds']);
  });
  box.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-setting]').forEach((c) => (c.checked = !!s[c.dataset.setting as keyof Settings]));
  box.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((sel) => (sel.value = String(s[sel.dataset.setting as keyof Settings])));
  // not while it's being typed in
  box.querySelectorAll<HTMLInputElement>('input.seconds-input[data-setting]').forEach((inp) => {
    if (document.activeElement !== inp) inp.value = String(s[inp.dataset.setting as keyof Settings]);
  });
  box.querySelectorAll<HTMLElement>('.sub-toggle').forEach((t) => (t.hidden = !s.bestFlagVote));
}
