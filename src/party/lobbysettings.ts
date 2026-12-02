// Game settings in the lobby. The host screen shows them all; phones show the ones anyone can change
// (PLAYER_SETTINGS in protocol.ts). Each control names its setting in data-setting.

import { type ClientMsg, type Settings, type View, VOTE_POINT, WINNER_POINTS } from './protocol';

// Controls marked guess-only are hidden in Flag art mode (nobody guesses), art-only ones in the normal game.

/** Game mode: Guess the flag or Flag art (host). */
export const modeSetting = () => `
  <div class="setting">
    <div><b>Game mode</b><small class="guess-only">Take turns making a flag; everyone else guesses the countries.</small><small class="art-only">Everyone makes a flag at the same time, just to look cool. Then everyone votes.</small></div>
    <div class="seg" data-setting="mode"><button data-v="guess">🕵️ Guess the flag</button><button data-v="art">🎨 Flag art</button></div>
  </div>
  <div class="setting art-only">
    <div><b>Hand size</b><small>Flags to pick from for each part (base, colours, emblems).</small></div>
    <div class="stepper" data-setting="artHand"><button data-d="-1">−</button><span></span><button data-d="1">+</button></div>
  </div>`;

export const roundSteppers = () => `
  <div class="setting">
    <div><b>Rounds</b><small>Everyone makes one flag per round.<span class="guess-only"> Players pick hard options for themselves.</span></small></div>
    <div class="stepper" data-setting="rounds"><button data-d="-1">−</button><span></span><button data-d="1">+</button></div>
  </div>`;

export const transformsToggle = () => `
  <label class="toggle"><input type="checkbox" data-setting="emblemTransforms"><span><b>Mirror, rotate and stretch emblems</b>
    <small>Makers get buttons to flip, turn and stretch the emblem.</small></span></label>`;

export const extraFlagToggles = () => `
  <label class="toggle"><input type="checkbox" data-setting="territories"><span><b>Territories</b><small>Greenland, Puerto Rico, Hong Kong, Bermuda…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="regions"><span><b>Regions</b><small>England, Scotland, Wales, Catalonia, Basque Country…</small></span></label>
  <label class="toggle"><input type="checkbox" data-setting="orgs"><span><b>Organisations</b><small>EU, UN, ASEAN, Arab League…</small></span></label>`;

export const voteToggles = () => `
  <label class="toggle guess-only"><input type="checkbox" data-setting="bestFlagVote"><span><b>Coolest flag vote</b>
    <small>At the end everyone votes for their favourite flags. Each vote gives the flag's maker +${VOTE_POINT}, and the flag with the most votes gets +${WINNER_POINTS} more (split if it's a tie). Off: the flags are still shown, with no vote.</small></span></label>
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
        const k = st.dataset.setting as 'rounds' | 'artHand';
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
}

/** Shows the current settings in the controls inside `box` (whoever changed them). */
export function refreshSettings(box: Element, v: View) {
  const s = v.settings;
  box.querySelectorAll<HTMLElement>('.seg[data-setting]').forEach((seg) => {
    const val = String(s[seg.dataset.setting as keyof Settings]);
    seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.v === val));
  });
  box.querySelectorAll<HTMLElement>('.stepper[data-setting]').forEach((st) => {
    st.querySelector('span')!.textContent = String(s[st.dataset.setting as 'rounds' | 'artHand']);
  });
  box.querySelectorAll<HTMLInputElement>('input[type=checkbox][data-setting]').forEach((c) => (c.checked = !!s[c.dataset.setting as keyof Settings]));
  box.querySelectorAll<HTMLSelectElement>('select[data-setting]').forEach((sel) => (sel.value = String(s[sel.dataset.setting as keyof Settings])));
  const art = s.mode === 'art';
  box.querySelectorAll<HTMLElement>('.sub-toggle').forEach((t) => (t.hidden = !s.bestFlagVote && !art)); // Flag art always votes
  box.querySelectorAll<HTMLElement>('.guess-only').forEach((t) => (t.hidden = art));
  box.querySelectorAll<HTMLElement>('.art-only').forEach((t) => (t.hidden = !art));
}
