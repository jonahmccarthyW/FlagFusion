// Join problems against a running party server: the connection dies right after sending Join
// (the reply never arrives), then the phone tries again.
//   PORT=8099 npx tsx server/server.ts   (in another terminal)
//   npx tsx scripts/jointest.ts [port]

import WebSocket from 'ws';
import type { ServerMsg } from '../src/party/protocol';

const port = Number(process.argv[2] ?? 8099);
const url = `ws://localhost:${port}/ws`;
const open = (ws: WebSocket) => new Promise<void>((r) => ws.once('open', () => r()));
const next = (ws: WebSocket, t: string) =>
  new Promise<ServerMsg>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${t}`)), 3000);
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as ServerMsg;
      if (m.t === t || m.t === 'error') {
        clearTimeout(timer);
        resolve(m);
      }
    });
  });

async function main() {
  const host = new WebSocket(url);
  await open(host);
  host.send(JSON.stringify({ t: 'host-create' }));
  const code = ((await next(host, 'hosting')) as Extract<ServerMsg, { t: 'hosting' }>).code;

  // 1. Join, and the socket dies before the reply is read.
  const a = new WebSocket(url);
  await open(a);
  a.send(JSON.stringify({ t: 'join', code, name: 'Jonah', device: 'phone-A' }));
  await new Promise((r) => setTimeout(r, 50));
  a.terminate();

  // 2. Same phone tries again straight away (server may not have noticed the drop yet).
  const b = new WebSocket(url);
  await open(b);
  b.send(JSON.stringify({ t: 'join', code, name: 'Jonah', device: 'phone-A' }));
  const r1 = await next(b, 'joined');
  console.log('retry from same phone:', r1.t === 'joined' ? 'joined OK' : `FAILED (${(r1 as { message: string }).message})`);

  // 3. A different phone can't take a name that's in use...
  const c = new WebSocket(url);
  await open(c);
  c.send(JSON.stringify({ t: 'join', code, name: 'jonah', device: 'phone-B' }));
  const r2 = await next(c, 'joined');
  console.log('other phone, same name while connected:', r2.t === 'error' ? `refused OK (${(r2 as { message: string }).message})` : 'FAILED (was let in)');

  // 4. ...but a second player joins fine, and only one Jonah exists.
  c.send(JSON.stringify({ t: 'join', code, name: 'Sam', device: 'phone-B' }));
  const r3 = await next(c, 'joined');
  host.send(JSON.stringify({ t: 'settings', settings: {} }));
  const st = await next(host, 'state');
  const players = (st as Extract<ServerMsg, { t: 'state' }>).view.players.map((p) => p.name);
  console.log('second player:', r3.t === 'joined' ? 'joined OK' : 'FAILED', '| players:', players.join(', '));
  process.exit(players.length === 2 && r1.t === 'joined' && r2.t === 'error' ? 0 : 1);
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
