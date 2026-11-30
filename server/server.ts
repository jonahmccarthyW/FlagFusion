// Flag Fusion Party server. Serves the built game (dist/) and runs party rooms over WebSockets.
//
//   npm run party            (builds, then starts on port 8080)
//   npm run party -- --public-url=https://some-words.trycloudflare.com    (online, see README)
//
// The laptop opens /host to make a room; phones on the same Wi-Fi scan the QR code or go to /j/CODE.
// With a public URL (a Cloudflare tunnel), the QR code and join link use it so players anywhere can
// join. Anything that comes in through the tunnel can only reach the player pages, never hosting.
//
// On Render (see README "Host it on Render") the server is on the internet itself: anyone can host,
// and the join link is the site's own address.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMsg, ServerMsg } from '../src/party/protocol';
import type { FlagData, FlagMeta } from '../src/types';
import { GameError, PartyGame } from './game';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'public/data');
const PORT = Number(process.env.PORT ?? 8080);

if (!fs.existsSync(path.join(DIST, 'party.html'))) {
  console.error('dist/ is missing or old. Run "npm run party" (it builds first).');
  process.exit(1);
}

const index: FlagMeta[] = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
const flagCache = new Map<string, FlagData>();
function loadFlag(code: string): FlagData {
  if (!/^[a-z-]+$/.test(code)) throw new GameError('Unknown flag.');
  let f = flagCache.get(code);
  if (!f) {
    f = JSON.parse(fs.readFileSync(path.join(DATA, 'flags', `${code}.json`), 'utf8')) as FlagData;
    flagCache.set(code, f);
  }
  return f;
}

// ---------------------------------------------------------------- addresses

/**
 * This computer's address on the local network, so phones can reach it. `--lan-ip=` (or LAN_IP)
 * wins. On Android (Termux) Node is often not allowed to list network interfaces, so then the
 * addresses come from the `ifconfig` / `ip` commands instead.
 */
function lanAddress(): string {
  const given = process.argv.find((a) => a.startsWith('--lan-ip='))?.slice('--lan-ip='.length) ?? process.env.LAN_IP;
  if (given?.trim()) return given.trim();
  let ips: string[] = [];
  try {
    ips = (Object.values(os.networkInterfaces()).flat() as os.NetworkInterfaceInfo[]).filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  } catch {
    // not allowed here (Android): try the commands below
  }
  if (!ips.length)
    for (const cmd of ['ifconfig', 'ip -4 addr']) {
      try {
        const out = execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
        ips = [...out.matchAll(/inet (?:addr:)?(\d+\.\d+\.\d+\.\d+)/g)].map((m) => m[1]).filter((ip) => !ip.startsWith('127.'));
        if (ips.length) break;
      } catch {
        // command missing or not allowed
      }
    }
  const score = (ip: string) => (ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : 0);
  ips.sort((a, b) => score(b) - score(a));
  return ips[0] ?? 'localhost';
}
const BASE_URL = `http://${lanAddress()}:${PORT}`;

// ---------------------------------------------------------------- online play (Cloudflare tunnel)

/** Running on Render, which sets RENDER_EXTERNAL_URL (e.g. https://flag-fusion.onrender.com). */
const HOSTED = !!process.env.RENDER_EXTERNAL_URL;

/** The public address: the tunnel's from --public-url=... or PUBLIC_URL, or Render's. */
const PUBLIC_URL = (
  process.argv.find((a) => a.startsWith('--public-url='))?.slice('--public-url='.length) ??
  process.env.PUBLIC_URL ??
  process.env.RENDER_EXTERNAL_URL ??
  ''
)
  .trim()
  .replace(/\/+$/, '');
if (PUBLIC_URL && !/^https?:\/\/[^/\s]+$/.test(PUBLIC_URL)) {
  console.error(`The public URL should look like https://some-words.trycloudflare.com (got "${PUBLIC_URL}").`);
  process.exit(1);
}

// Headers a proxy adds. Cloudflare Tunnel always sends the Cf- ones.
const PROXY_HEADERS = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-forwarded-host', 'forwarded'];

function isPrivateIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(v4) || /^172\.(1[6-9]|2\d|3[01])\./.test(v4)) return true;
  const v6 = ip.toLowerCase();
  return v6 === '::1' || v6.startsWith('fe80:') || /^f[cd]/.test(v6);
}

/**
 * True for a request from the internet rather than this computer or the Wi-Fi: it came through a
 * proxy such as the tunnel (which runs on this computer, so it would otherwise look local), or
 * from a public address.
 */
function fromInternet(req: http.IncomingMessage): boolean {
  if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) return true;
  return !isPrivateIp(req.socket.remoteAddress ?? '');
}

/** What players need: the phone page, join links, its scripts and styles, flag data and pictures. */
const isPlayerPath = (p: string) =>
  p === '/party.html' || /^\/j\/[A-Za-z]{4}\/?$/.test(p) || p.startsWith('/assets/') || p.startsWith('/data/') || p.startsWith('/flags/') || p.startsWith('/g/') || p === '/favicon.ico';

// ---------------------------------------------------------------- rooms

interface Conn {
  ws: WebSocket;
  online: boolean; // came in through the tunnel: may play, never host
  room: Room | null;
  host: boolean;
  playerId: string | null;
}

interface Room {
  game: PartyGame;
  hostToken: string;
  conns: Set<Conn>;
  timer: NodeJS.Timeout | null;
  lastSeen: number;
}

const rooms = new Map<string, Room>();
const token = () => Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

function newCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
  for (;;) {
    const c = Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
    if (!rooms.has(c)) return c;
  }
}

function send(ws: WebSocket, msg: ServerMsg) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room: Room) {
  room.lastSeen = Date.now();
  for (const c of room.conns) send(c.ws, { t: 'state', view: room.game.viewFor(c.host ? null : c.playerId) });
  // Guess and vote timers: move on right when they run out.
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
  const g = room.game;
  const deadline = g.deadline;
  if (deadline !== null) {
    room.timer = setTimeout(() => {
      g.tick();
      broadcast(room);
    }, Math.max(0, deadline - Date.now()) + 50);
  }
}

// Forget rooms nobody has touched for 6 hours.
setInterval(() => {
  for (const [code, room] of rooms)
    if (room.conns.size === 0 && Date.now() - room.lastSeen > 6 * 3600_000) {
      if (room.timer) clearTimeout(room.timer);
      rooms.delete(code);
    }
}, 600_000).unref();

async function hostingMsg(room: Room): Promise<ServerMsg> {
  const lanUrl = `${BASE_URL}/j/${room.game.code}`;
  // Online: the QR code and link are the tunnel's, so they work from anywhere (the Wi-Fi too).
  const joinUrl = PUBLIC_URL ? `${PUBLIC_URL}/j/${room.game.code}` : lanUrl;
  const qrSvg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
  return { t: 'hosting', code: room.game.code, token: room.hostToken, joinUrl, qrSvg, ...(PUBLIC_URL && !HOSTED ? { lanUrl } : {}) };
}

async function handle(conn: Conn, msg: ClientMsg) {
  const room = conn.room;
  const g = room?.game;
  const needHost = () => {
    if (!room || !conn.host) throw new GameError('Only the host can do that.');
    return room;
  };
  const needPlayer = () => {
    if (!room || !conn.playerId) throw new GameError('Join a game first.');
    return conn.playerId;
  };

  // Through the tunnel nobody can host: only from the computer running the game (or its Wi-Fi).
  if (conn.online && !HOSTED && (msg.t === 'host-create' || msg.t === 'host-resume')) {
    // Not fatal: the host page answers a fatal error by making a new room, which would loop.
    send(conn.ws, { t: 'error', message: 'Hosting only works on the computer running the game.' });
    return;
  }

  switch (msg.t) {
    case 'host-create': {
      const r: Room = { game: new PartyGame(newCode(), { index, loadFlag }), hostToken: token(), conns: new Set([conn]), timer: null, lastSeen: Date.now() };
      rooms.set(r.game.code, r);
      Object.assign(conn, { room: r, host: true, playerId: null });
      send(conn.ws, await hostingMsg(r));
      broadcast(r);
      console.log(`Room ${r.game.code} created`);
      return;
    }
    case 'host-resume': {
      const r = rooms.get(String(msg.code).toUpperCase());
      if (!r || r.hostToken !== msg.token) {
        send(conn.ws, { t: 'error', message: 'That room has gone.', fatal: true });
        return;
      }
      r.conns.add(conn);
      Object.assign(conn, { room: r, host: true, playerId: null });
      send(conn.ws, await hostingMsg(r));
      send(conn.ws, { t: 'chat', messages: r.game.chat, history: true });
      broadcast(r);
      return;
    }
    case 'join': {
      const r = rooms.get(String(msg.code ?? '').toUpperCase().trim());
      if (!r) {
        // fatal, so a player rejoining a game that's gone (e.g. after a server restart) gets the join form back
        send(conn.ws, { t: 'error', message: 'No game with that code. Check the code on the host screen.', fatal: true });
        return;
      }
      const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : undefined);
      const p = r.game.join(String(msg.name ?? ''), str(msg.token), str(msg.device));
      r.conns.add(conn);
      Object.assign(conn, { room: r, host: false, playerId: p.id });
      send(conn.ws, { t: 'joined', code: r.game.code, id: p.id, token: p.token });
      send(conn.ws, { t: 'chat', messages: r.game.chat, history: true });
      broadcast(r);
      return;
    }
    case 'settings':
      needHost();
      g!.updateSettings(msg.settings ?? {});
      break;
    case 'start':
      needHost();
      g!.start();
      break;
    case 'continent':
      if (!conn.host) needPlayer(); // the host or any player in the game
      g!.setContinent(msg.continent, msg.on);
      break;
    case 'kick': {
      const r = needHost();
      g!.remove(String(msg.id));
      for (const c of r.conns)
        if (c.playerId === msg.id) {
          send(c.ws, { t: 'error', message: 'The host removed you from the game.', fatal: true });
          r.conns.delete(c);
          c.room = null;
          c.playerId = null;
        }
      break;
    }
    case 'half':
      needHost();
      g!.setHalf(String(msg.id), msg.on === true);
      break;
    case 'skip':
      needHost();
      g!.skip();
      break;
    case 'end':
      needHost();
      g!.finish();
      break;
    case 'again':
      if (!conn.host && !conn.playerId) throw new GameError('Join a game first.');
      g!.playAgain();
      break;
    case 'make':
      g!.make(needPlayer(), { base: String(msg.base), colors: String(msg.colors), emblem: String(msg.emblem) }, msg.places, msg.title);
      break;
    case 'guess':
      g!.guess(needPlayer(), msg.picks, msg.typed);
      break;
    case 'draft':
      g!.draft(needPlayer(), msg.picks, msg.typed);
      return; // nothing visible changes, no need to send everyone an update
    case 'next':
      if (!conn.host) needPlayer();
      g!.next(conn.playerId);
      break;
    case 'vote':
      g!.vote(needPlayer(), msg.ids);
      break;
    case 'vote-done':
      g!.doneVoting(needPlayer());
      break;
    case 'end-vote':
      needHost();
      if (g!.stage === 'vote') g!.finish();
      break;
    case 'react': {
      if (!room || (!conn.host && !conn.playerId)) throw new GameError('Join a game first.');
      const name = room.game.react(conn.host ? null : conn.playerId, msg.emoji);
      if (name === null) return; // dropped quietly: too fast, or not a time for reactions
      for (const c of room.conns) send(c.ws, { t: 'reaction', emoji: String(msg.emoji), name, id: conn.host ? null : conn.playerId });
      return; // nothing in the game changed
    }
    case 'chat': {
      if (!room || (!conn.host && !conn.playerId)) throw new GameError('Join a game first.');
      const m = room.game.say(conn.host ? null : conn.playerId, msg.text);
      for (const c of room.conns) send(c.ws, { t: 'chat', messages: [m] });
      return; // the game screens don't change
    }
    case 'leave': {
      const id = needPlayer();
      g!.remove(id);
      room!.conns.delete(conn);
      conn.room = null;
      conn.playerId = null;
      broadcast(room!);
      return;
    }
    default:
      throw new GameError('Unknown message.');
  }
  broadcast(room!);
}

// ---------------------------------------------------------------- http (static files)

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let p: string;
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Bad request');
    return;
  }
  // No "..", backslashes or null bytes once decoded (e.g. /assets/%2e%2e%2fhost.html), so the
  // path checks below see the file that would really be served.
  if (/(^|\/)\.\.(\/|$)/.test(p) || p.includes('\\') || p.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('Bad request');
    return;
  }
  if (!HOSTED && fromInternet(req) && !isPlayerPath(p)) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta name="viewport" content="width=device-width"><title>Flag Fusion</title><p>This page isn\'t available online. To play, open the join link the host sent you.</p>');
    return;
  }
  const join = p.match(/^\/j\/([A-Za-z]{4})\/?$/);
  if (join) {
    res.writeHead(302, { Location: `/party.html?room=${join[1].toUpperCase()}` });
    res.end();
    return;
  }
  // A flag from a game's gallery: /g/ROOM/ID.svg
  const shot = p.match(/^\/g\/([A-Z]{4})\/([a-z0-9]+)\.svg$/);
  if (shot) {
    const svg = rooms.get(shot[1])?.game.gallerySvg(shot[2]);
    if (!svg) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=86400' });
    res.end(svg);
    return;
  }
  if (p === '/host') p = '/host.html';
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(DIST, p));
  if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Cache-Control': p.startsWith('/assets/') ? 'max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
});

// ---------------------------------------------------------------- websockets

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

// Heartbeat: phones often vanish without closing the connection (screen off, Wi-Fi switch).
// Anything that doesn't answer a ping within 10 s is closed, so the player shows as away.
const alive = new WeakMap<WebSocket, boolean>();
setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, 10_000).unref();

wss.on('connection', (ws, req) => {
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  const conn: Conn = { ws, online: fromInternet(req), room: null, host: false, playerId: null };
  ws.on('message', async (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    try {
      await handle(conn, msg);
    } catch (e) {
      const message = e instanceof GameError ? e.message : 'Something went wrong.';
      if (!(e instanceof GameError)) console.error(e);
      send(ws, { t: 'error', message });
    }
  });
  ws.on('close', () => {
    const r = conn.room;
    if (!r) return;
    r.conns.delete(conn);
    if (conn.playerId && ![...r.conns].some((c) => c.playerId === conn.playerId)) r.game.setConnected(conn.playerId, false);
    broadcast(r);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  if (HOSTED) {
    console.log(`Flag Fusion Party is running online. Host a game at ${PUBLIC_URL}/host`);
    return;
  }
  console.log('\n  Flag Fusion Party is running.\n');
  console.log(`  On this laptop, open:  http://localhost:${PORT}/host`);
  console.log(`  Phones join at:        ${BASE_URL}/j/<code>  (or scan the QR code on the host screen)`);
  if (PUBLIC_URL) console.log(`  Online, anyone joins:  ${PUBLIC_URL}/j/<code>  (the QR code uses this)`);
  if (BASE_URL.includes('localhost'))
    console.log(
      "\n  Couldn't find this device's Wi-Fi/hotspot address, so phones can't join yet. Start again with\n" +
        '  --lan-ip=<address> (e.g. npm run party -- --lan-ip=192.168.43.1), or use --public-url (see README).',
    );
  console.log(
    PUBLIC_URL
      ? '\n  Keep the cloudflared window open while you play.'
      : '\n  Everyone must be on the same Wi-Fi (or see README: Play online). If Windows asks, allow Node.js on private networks.',
  );
  console.log('  Press Ctrl+C to stop.\n');
});
