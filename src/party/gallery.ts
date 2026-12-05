// The end-of-game gallery: every flag made this game, as cards (with votes after the best-flag
// vote), and saving them as PNG files on the host laptop.

import { type GalleryItem, ROLES, tiePoints, type VoteResult, VOTE_PER_FLAG, votePoint, WINNER_PER_FLAG, winnerPoints } from './protocol';
import { esc } from './socket';

/** Gallery items in show order: most votes first after a vote, otherwise the order they were made. */
export function galleryOrder(items: GalleryItem[]): GalleryItem[] {
  return [...items].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One card. Before the vote ends there's no maker or votes on it (so nobody votes for a friend). */
export function galleryCard(item: GalleryItem, i: number, opts: { button?: boolean; save?: boolean } = {}): string {
  const tag = opts.button ? 'button' : 'div';
  // Flag art: every emblem flag used (any number) after the base and colours.
  const refs = item.parts ? (item.emblems ? [item.parts.base, item.parts.colors, ...item.emblems] : ROLES.map((r) => item.parts![r])) : [];
  const parts = item.parts
    ? `<div class="g-parts">${refs.filter((f) => f.code).map((f) => `<img src="flags/${f.code}.svg" alt="" title="${esc(f.name)}">`).join('')}</div>`
    : '';
  return `
    <${tag} class="g-card${item.winner ? ' winner' : ''}${item.yours ? ' yours' : ''}" data-id="${item.id}" style="--i:${i}">
      ${item.winner ? '<span class="crown">👑</span>' : ''}
      <img class="g-flag" src="${item.img}" alt="">
      <b class="g-title">${esc(item.title)}</b>
      ${item.maker ? `<span class="g-maker">by ${esc(item.maker)}</span>` : item.yours ? '<span class="g-maker">Your flag</span>' : ''}
      ${parts}
      ${item.votes !== undefined ? `<span class="g-votes">${item.votes ? `❤️ ${plural(item.votes, 'vote')}` : 'no votes'}</span>` : ''}
      <span class="g-check">✓</span>
      ${opts.save ? '<span class="g-save" role="button" tabindex="0" title="Save this flag as a picture">💾 Save</span>' : ''}
    </${tag}>`;
}

/** "Coolest flag" line under the final scores. */
/** What votes are worth, in plain words (phones and the host screen, while voting). */
export function voteRules(tieBreak: boolean, flags: number): string {
  return tieBreak
    ? `<div class="vote-rules"><span>👑 The flag that wins this tie-break: <b>+${winnerPoints(flags)}</b> to its maker</span><span class="muted">Still tied: +${tiePoints(flags)} each. Tie-break votes don't give the +${votePoint(flags)}.</span></div>`
    : `<div class="vote-rules"><span>🗳️ Every vote a flag gets: <b>+${votePoint(flags)}</b> to its maker</span><span>👑 The flag with the most votes: <b>+${winnerPoints(flags)}</b> more <small class="muted">(${flags} flags: +${VOTE_PER_FLAG} and +${WINNER_PER_FLAG} per flag)</small></span></div>`;
}

export function voteSummary(items: GalleryItem[], result: VoteResult | null | undefined): string {
  if (!result) return '';
  const won = items.filter((g) => result.winners.includes(g.id));
  if (!won.length) return 'Nobody voted for a coolest flag.';
  const pts = result.winnerPoints;
  const tb = result.tieBreak ? ' after a tie-break' : '';
  const got = (_g: GalleryItem) => `+${pts}`; // vote points are never halved
  if (won.length === 1) return `👑 Coolest flag${tb}: <b>${esc(won[0].title)}</b> by ${esc(won[0].maker ?? '')} (${got(won[0])} bonus)`;
  return `👑 ${result.tieBreak ? 'Still a tie after the tie-break!' : "It's a tie for coolest flag!"} ${won.map((g) => `<b>${esc(g.title)}</b> by ${esc(g.maker ?? '')} ${got(g)}`).join(', ')}: +${pts} each`;
}

// ---------------------------------------------------------------- saving

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

function saveCanvas(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('Could not make the picture.'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      resolve();
    }, 'image/png');
  });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'flag';
const today = () => new Date().toISOString().slice(0, 10);

/** Cuts text to fit a width, with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t}…`;
}

/** One flag as a PNG, full size at its own shape (480 high, as wide as its base flag). */
export async function saveFlag(item: GalleryItem) {
  const img = await loadImage(item.img);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || 640;
  c.height = img.naturalHeight || 480;
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  await saveCanvas(c, `${slug(item.title)}.png`);
}

/** Every flag on one PNG: flag, name, maker and votes; the winner(s) get a crown. */
export async function saveGallery(items: GalleryItem[]) {
  const list = galleryOrder(items);
  const imgs = await Promise.all(list.map((g) => loadImage(g.img)));
  const cols = Math.min(4, list.length);
  const rows = Math.ceil(list.length / cols);
  const cw = 480, fh = 360, th = 96, pad = 32, head = 110;
  const c = document.createElement('canvas');
  c.width = pad + cols * (cw + pad);
  c.height = head + rows * (fh + th + pad) + pad / 2;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#12151c';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#e8ebf1';
  ctx.font = '800 48px system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('Flag ', pad, 34);
  const w = ctx.measureText('Flag ').width;
  ctx.fillStyle = '#f5b83d';
  ctx.fillText('Fusion', pad + w, 34);
  ctx.fillStyle = '#8f98a8';
  ctx.font = '24px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(today(), c.width - pad, 50);
  ctx.textAlign = 'left';

  list.forEach((g, i) => {
    const x = pad + (i % cols) * (cw + pad);
    const y = head + Math.floor(i / cols) * (fh + th + pad);
    // its own shape, centred in its cell
    const im = imgs[i];
    const k = Math.min(cw / (im.naturalWidth || 640), fh / (im.naturalHeight || 480));
    const [dw, dh] = [(im.naturalWidth || 640) * k, (im.naturalHeight || 480) * k];
    ctx.drawImage(im, x + (cw - dw) / 2, y + (fh - dh) / 2, dw, dh);
    if (g.winner) {
      ctx.font = '56px system-ui, sans-serif';
      ctx.fillText('👑', x + cw - 52, y - 30);
    }
    ctx.fillStyle = g.winner ? '#f5b83d' : '#e8ebf1';
    ctx.font = '700 28px system-ui, sans-serif';
    ctx.fillText(fit(ctx, g.title, cw), x, y + fh + 18);
    ctx.fillStyle = '#8f98a8';
    ctx.font = '22px system-ui, sans-serif';
    const votes = g.votes === undefined ? '' : ` · ${g.votes ? `❤️ ${plural(g.votes, 'vote')}` : 'no votes'}`;
    ctx.fillText(fit(ctx, `by ${g.maker ?? '?'}${votes}`, cw), x, y + fh + 56);
  });
  await saveCanvas(c, `flag-fusion-gallery-${today()}.png`);
}
