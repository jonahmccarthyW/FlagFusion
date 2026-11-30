// End-to-end check against a running party server: a host and 3 phones play a whole game.
//   PORT=8099 npx tsx server/server.ts   (in another terminal)
//   npx tsx scripts/partytest.ts [port] [typing]

import fs from 'node:fs';
import WebSocket from 'ws';
import { defaultPlacements } from '../src/fusion';
import { ROLES, type ServerMsg, type View } from '../src/party/protocol';
import type { FlagData } from '../src/types';

const flag = (c: string): FlagData => JSON.parse(fs.readFileSync(`public/data/flags/${c}.json`, 'utf8'));

const port = Number(process.argv[2] ?? 8099);
const typing = process.argv[3] === 'typing';
const URL = `ws://localhost:${port}/ws`;

class Client {
  ws: WebSocket;
  view: View | null = null;
  msgs: ServerMsg[] = [];
  errors: string[] = [];
  constructor(public label: string) {
    this.ws = new WebSocket(URL);
    this.ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMsg;
      this.msgs.push(m);
      if (m.t === 'state') this.view = m.view;
      if (m.t === 'error') this.errors.push(m.message);
    });
  }
  open() {
    // it may already be open if we got here late
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise<void>((r) => this.ws.once('open', () => r()));
  }
  send(m: object) {
    this.ws.send(JSON.stringify(m));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, fn: () => boolean, ms = 5000) {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error(`timed out waiting for: ${what}`);
    await sleep(20);
  }
}

async function main() {
  const host = new Client('host');
  await host.open();
  host.send({ t: 'host-create' });
  await until('hosting', () => host.msgs.some((m) => m.t === 'hosting'));
  const hosting = host.msgs.find((m) => m.t === 'hosting') as Extract<ServerMsg, { t: 'hosting' }>;
  console.log('room', hosting.code, hosting.joinUrl, 'qr', hosting.qrSvg.length, 'bytes');

  const phones = ['Ana', 'Ben', 'Cy'].map((n) => new Client(n));
  for (const p of phones) {
    await p.open();
    p.send({ t: 'join', code: hosting.code.toLowerCase(), name: p.label });
  }
  await until('3 players', () => host.view?.players.length === 3);

  // Players can change some settings (rounds, extra flags...), not the host-only ones.
  phones[1].send({ t: 'settings', settings: { hardRounds: 3, orgs: true } });
  await until('player settings', () => host.view?.settings.hardRounds === 3 && host.view.settings.orgs);
  phones[1].send({ t: 'settings', settings: { hardRounds: 2, guessSeconds: 5 } });
  await until('host-only refused', () => phones[1].errors.includes('Only the host can change that.'));
  if (host.view!.settings.hardRounds !== 3 || host.view!.settings.guessSeconds === 5) throw new Error('a player changed a host-only setting');
  phones[1].errors.length = 0;
  host.send({ t: 'settings', settings: { easyRounds: 1, hardRounds: 1, guessSeconds: 0, typing, territories: true, orgs: false } });
  await until('settings', () => host.view?.settings.hardRounds === 1);
  host.send({ t: 'start' });

  let turns = 0;
  for (;;) {
    await until('making or vote', () => host.view?.stage === 'making' || host.view?.stage === 'vote');
    if (host.view!.stage === 'vote') break;
    turns++;
    const makerId = host.view!.makerId!;
    const maker = phones.find((p) => p.view?.you === makerId)!;
    await until('maker hand', () => !!maker.view?.hand);
    const others = phones.filter((p) => p !== maker);
    if (others.some((o) => o.view?.hand)) throw new Error('a guesser can see the hand');
    const hand = maker.view!.hand!;
    const base = hand.base[turns % 3];
    const colors = hand.colors.find((c) => c.colors === base.colors)!; // must match the base's colour count
    const emblem = hand.emblem[turns % 3];
    const pick = { base, colors, emblem };
    const choice = { base: base.code, colors: colors.code, emblem: emblem.code };
    const wrong = hand.colors.find((c) => c.colors !== base.colors);
    if (wrong) {
      maker.send({ t: 'make', ...choice, colors: wrong.code, places: defaultPlacements(flag(base.code), flag(emblem.code)) });
      await until('mismatch refused', () => maker.errors.some((e) => e.includes('colours')));
    }
    maker.send({ t: 'make', ...choice, places: defaultPlacements(flag(base.code), flag(emblem.code)), title: turns === 1 ? 'Test Land' : undefined });
    await until('guessing', () => others.every((o) => o.view?.stage === 'guessing'));
    const v = others[0].view!;
    if (/id="(us|fr|gb)-/.test(v.svg!)) throw new Error('svg leaks a flag code');
    if (typing) {
      others[0].send({ t: 'guess', typed: { base: pick.base.name, colors: pick.colors.name, emblem: 'nope' } });
      others[1].send({ t: 'guess', typed: { base: '', colors: '', emblem: pick.emblem.name } });
    } else {
      const opts = v.options!;
      const idx = (n: string) => opts.indexOf(n);
      const right = { base: idx(pick.base.name), colors: idx(pick.colors.name), emblem: idx(pick.emblem.name) };
      if (Object.values(right).some((i) => i < 0)) throw new Error('answer missing from options');
      others[0].send({ t: 'guess', picks: right });
      const wrong = opts.map((_, i) => i).filter((i) => !Object.values(right).includes(i));
      others[1].send({ t: 'guess', picks: { base: right.base, colors: wrong[0], emblem: wrong[1] } });
    }
    await until('reveal', () => host.view?.stage === 'reveal' && others.every((o) => !!o.view?.reveal));
    const rv = others[0].view!.reveal!;
    if (turns === 1 && rv.title !== 'Test Land') throw new Error('typed flag name not used');
    console.log(
      `turn ${turns} (${host.view!.difficulty}) maker ${maker.label} "${rv.title}": ` +
        ROLES.map((r) => `${r}=${rv.answers[r].name}`).join(', ') +
        ` | ${rv.rows.map((r) => `${r.name}+${r.points}`).join(' ')} maker+${rv.makerPoints}`,
    );
    await sleep(1600); // reveal hold
    others[1].send({ t: 'next' });
    await until('next turn', () => host.view?.stage !== 'reveal');
  }
  // reactions: everyone sees them
  phones[0].send({ t: 'react', emoji: '🔥' });
  await until('reaction', () => phones[2].msgs.some((m) => m.t === 'reaction' && m.emoji === '🔥' && m.name === 'Ana'));
  // chat: everyone, the host too, gets it
  phones[0].send({ t: 'chat', text: 'nice flag' });
  const said = (c: { msgs: ServerMsg[] }) => c.msgs.some((m) => m.t === 'chat' && m.messages.some((x) => x.text === 'nice flag' && x.name === 'Ana'));
  await until('chat', () => said(phones[2]) && said(host));

  // coolest-flag vote: everyone votes for flags that aren't theirs, then Done
  const gallery = host.view!.gallery!;
  if (gallery.length !== turns) throw new Error(`gallery has ${gallery.length} flags, expected ${turns}`);
  if (gallery.some((g) => g.maker)) throw new Error('makers shown during the vote');
  const img = await fetch(`http://localhost:${port}${gallery[0].img}`);
  if (!img.ok || !(await img.text()).includes('<svg')) throw new Error('gallery image not served');
  for (const p of phones) {
    const vv = p.view!;
    const ids = vv.gallery!.filter((g) => !g.yours).slice(0, vv.vote!.votesEach).map((g) => g.id);
    p.send({ t: 'vote', ids });
    p.send({ t: 'vote-done' });
  }
  await until('end or tie-break', () => host.view?.stage === 'end' || !!host.view?.vote?.tieBreak);
  if (host.view!.stage === 'vote') {
    // Tie-break: only the tied flags, one vote each. Everyone picks the first one they can.
    await until('phones see the tie-break', () => phones.every((p) => p.view?.vote?.tieBreak));
    const tied = host.view!.gallery!.length;
    for (const p of phones) {
      const pick = p.view!.gallery!.find((g) => !g.yours);
      if (pick) p.send({ t: 'vote', ids: [pick.id] });
      p.send({ t: 'vote-done' });
    }
    await until('end', () => host.view?.stage === 'end');
    console.log(`tie-break between ${tied} flags`);
  }
  const res = host.view!.voteResult!;
  console.log('vote:', host.view!.gallery!.map((g) => `"${g.title}" by ${g.maker} ${g.votes}`).join(', '), '| winners', res.winners.length, '+' + res.winnerPoints, res.tieBreak ? '(after tie-break)' : '');
  console.log(`game over after ${turns} turns:`, host.view!.players.map((p) => `${p.name} ${p.score}`).join(', '));

  // reconnect: a phone drops and comes back with its token
  const ana = phones[0];
  const joined = ana.msgs.find((m) => m.t === 'joined') as Extract<ServerMsg, { t: 'joined' }>;
  ana.ws.close();
  await until('away', () => host.view!.players.find((p) => p.name === 'Ana')!.connected === false);
  const back = new Client('Ana2');
  await back.open();
  back.send({ t: 'join', code: hosting.code, name: '', token: joined.token });
  await until('back', () => host.view!.players.find((p) => p.name === 'Ana')!.connected === true);
  console.log('reconnect ok, players still', host.view!.players.length);

  await sleep(2100); // Play again only works 2 s after the final scores come up
  host.send({ t: 'again' });
  await until('lobby', () => host.view?.stage === 'lobby');
  console.log('play again ok; errors seen:', [...host.errors, ...phones.flatMap((p) => p.errors)].filter((e) => !e.includes('colours')));
  process.exit(0);
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
