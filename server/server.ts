// Flag Fusion Party server. Serves the built game (dist/) and runs party rooms over WebSockets.
//
//   npm run party            (builds, then starts on port 8080)
//
// The laptop opens /host to make a room; phones on the same Wi-Fi scan the QR code or go to /j/CODE.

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

/** This computer's address on the local network, so phones can reach it. */
function lanAddress(): string {
  const all = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal) as os.NetworkInterfaceInfo[];
  const score = (ip: string) => (ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : 0);
  all.sort((a, b) => score(b.address) - score(a.address));
  return all[0]?.address ?? 'localhost';
}
const BASE_URL = `http://${lanAddress()}:${PORT}`;

// ---------------------------------------------------------------- rooms

interface Conn {
  ws: WebSocket;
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
  const joinUrl = `${BASE_URL}/j/${room.game.code}`;
  const qrSvg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } });
  return { t: 'hosting', code: room.game.code, token: room.hostToken, joinUrl, qrSvg };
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
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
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

wss.on('connection', (ws) => {
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  const conn: Conn = { ws, room: null, host: false, playerId: null };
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
  console.log('\n  Flag Fusion Party is running.\n');
  console.log(`  On this laptop, open:  http://localhost:${PORT}/host`);
  console.log(`  Phones join at:        ${BASE_URL}/j/<code>  (or scan the QR code on the host screen)\n`);
  console.log('  Everyone must be on the same Wi-Fi. If Windows asks, allow Node.js on private networks.');
  console.log('  Press Ctrl+C to stop.\n');
});
