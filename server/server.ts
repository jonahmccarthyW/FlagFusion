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
import { randomBytes, randomInt } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { type ClientMsg, PLAYER_SETTINGS, type ServerMsg, type Settings } from '../src/party/protocol';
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

/**
 * The address a request came from, for the per-address limits. On Render, Render's proxy puts the
 * player's address first in X-Forwarded-For. Elsewhere it's the socket's own address.
 */
function clientIp(req: http.IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (HOSTED && typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket.remoteAddress ?? '';
}

/** What players need: the phone page, join links, its scripts and styles, flag data and pictures. */
const isPlayerPath = (p: string) =>
  p === '/party.html' || /^\/j\/[A-Za-z]{5}\/?$/.test(p) || p.startsWith('/assets/') || p.startsWith('/data/') || p.startsWith('/flags/') || p.startsWith('/g/') || p === '/favicon.ico';

// ---------------------------------------------------------------- rooms

interface Conn {
  ws: WebSocket;
  online: boolean; // came in through the tunnel: may play, never host
  ip: string;
  room: Room | null;
  host: boolean;
  playerId: string | null;
  budget: number; // messages it may still send right now (see MSG_RATE)
  refilled: number;
}

interface Room {
  game: PartyGame;
  hostToken: string;
  ip: string; // who made it, for MAX_ROOMS_PER_IP
  conns: Set<Conn>;
  timer: NodeJS.Timeout | null;
  lastSeen: number;
}

// ---------------------------------------------------------------- limits
// On Render anyone on the internet can reach the server, so nobody may use up all its memory or
// time. Normal games stay far below every one of these.

const MAX_ROOMS = 500; // about 60 KB each
const MAX_ROOMS_PER_IP = 5; // rooms made from one address that still exist
const MAX_CONNS = 2000;
const MAX_CONNS_PER_IP = 60; // a whole party on one Wi-Fi shares an address
const MAX_CONNS_PER_ROOM = 40; // 12 players and the host, with room for phones that reconnect
const MSG_RATE = 20; // messages a second per connection, after a burst of MSG_BURST
const MSG_BURST = 40;
const DEAL_GAP_MS = 1000; // start and skip deal new flags: one a second per address

const rooms = new Map<string, Room>();
const connsPerIp = new Map<string, number>();
const lastDeal = new Map<string, number>();
const token = () => randomBytes(16).toString('base64url');

function newCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O
  for (;;) {
    const c = Array.from({ length: 5 }, () => letters[randomInt(letters.length)]).join('');
    if (!rooms.has(c)) return c;
  }
}

/** Room for one more? When full, the room nobody has been in for longest makes way, if there is one. */
function makeRoomSpace(): boolean {
  if (rooms.size < MAX_ROOMS) return true;
  let oldest: Room | null = null;
  for (const r of rooms.values()) if (r.conns.size === 0 && (!oldest || r.lastSeen < oldest.lastSeen)) oldest = r;
  if (!oldest) return false;
  dropRoom(oldest);
  return true;
}

function dropRoom(room: Room) {
  if (room.timer) clearTimeout(room.timer);
  rooms.delete(room.game.code);
}

/** Takes a connection out of its room: it's hosting or joining another one, or it closed. */
function leaveRoom(conn: Conn) {
  const r = conn.room;
  if (!r) return;
  const id = conn.playerId;
  r.conns.delete(conn);
  Object.assign(conn, { room: null, host: false, playerId: null });
  if (id && ![...r.conns].some((c) => c.playerId === id)) r.game.setConnected(id, false);
  broadcast(r);
}

/** Starting and skipping deal new flags, which takes real work: at most one a second per address. */
function dealAllowed(conn: Conn) {
  const now = Date.now();
  if (now - (lastDeal.get(conn.ip) ?? 0) < DEAL_GAP_MS) throw new GameError('Too fast, try again in a moment.');
  lastDeal.set(conn.ip, now);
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
      try {
        g.tick();
      } catch (e) {
        console.error(e); // a timer must never take the whole server (every room) down
      }
      broadcast(room);
    }, Math.max(0, deadline - Date.now()) + 50);
  }
}

// Forget rooms nobody has touched for 6 hours.
setInterval(() => {
  for (const room of rooms.values()) if (room.conns.size === 0 && Date.now() - room.lastSeen > 6 * 3600_000) dropRoom(room);
  for (const [ip, t] of lastDeal) if (Date.now() - t > DEAL_GAP_MS) lastDeal.delete(ip);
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
      const old = conn.room;
      leaveRoom(conn);
      // A host making a new room leaves the old one empty if nobody joined it: no need to keep it.
      if (old && old.conns.size === 0 && old.game.players.length === 0) dropRoom(old);
      if (HOSTED && [...rooms.values()].filter((x) => x.ip === conn.ip).length >= MAX_ROOMS_PER_IP)
        throw new GameError('Too many games open from here. Try again later.');
      if (!makeRoomSpace()) throw new GameError('The server is full right now. Try again in a few minutes.');
      const r: Room = { game: new PartyGame(newCode(), { index, loadFlag }), hostToken: token(), ip: conn.ip, conns: new Set([conn]), timer: null, lastSeen: Date.now() };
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
      if (conn.room !== r) {
        if (r.conns.size >= MAX_CONNS_PER_ROOM) throw new GameError('This game has too many connections.');
        leaveRoom(conn);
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
      if (conn.room !== r) {
        if (r.conns.size >= MAX_CONNS_PER_ROOM) throw new GameError('This game has too many connections.');
        leaveRoom(conn);
      }
      const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : undefined);
      const before = conn.host ? null : conn.playerId; // set only when joining the same room again
      const p = r.game.join(String(msg.name ?? ''), str(msg.token), str(msg.device));
      if (before && before !== p.id && ![...r.conns].some((c) => c !== conn && c.playerId === before)) r.game.setConnected(before, false);
      r.conns.add(conn);
      Object.assign(conn, { room: r, host: false, playerId: p.id });
      send(conn.ws, { t: 'joined', code: r.game.code, id: p.id, token: p.token });
      send(conn.ws, { t: 'chat', messages: r.game.chat, history: true });
      broadcast(r);
      return;
    }
    case 'host-code': {
      const r = needHost();
      if (r.game.stage !== 'lobby') throw new GameError('The room code can only change before the game starts.');
      const next = String(msg.code ?? '').toUpperCase().trim();
      if (!/^[A-Z]{5}$/.test(next)) throw new GameError('A room code is 5 letters.');
      if (next === r.game.code) return;
      if (rooms.has(next)) throw new GameError('That code is taken. Try another.');
      console.log(`Room ${r.game.code} is now ${next}`);
      rooms.delete(r.game.code);
      r.game.code = next;
      rooms.set(next, r);
      const hosting = await hostingMsg(r);
      // Players already in stay in, and their phones save the new code (to rejoin with it).
      for (const c of r.conns) {
        if (c.host) send(c.ws, hosting);
        else {
          const p = c.playerId ? r.game.players.find((x) => x.id === c.playerId) : undefined;
          if (p) send(c.ws, { t: 'joined', code: next, id: p.id, token: p.token });
        }
      }
      broadcast(r);
      return;
    }
    case 'settings': {
      const asked = msg.settings && typeof msg.settings === 'object' ? msg.settings : {};
      if (conn.host) g!.updateSettings(asked);
      else {
        // Players may change some settings too (PLAYER_SETTINGS), the rest only the host.
        needPlayer();
        const allowed = Object.fromEntries(PLAYER_SETTINGS.filter((k) => k in asked).map((k) => [k, asked[k]])) as Partial<Settings>;
        if (Object.keys(allowed).length < Object.keys(asked).length) throw new GameError('Only the host can change that.');
        g!.updateSettings(allowed);
      }
      break;
    }
    case 'start':
      needHost();
      dealAllowed(conn);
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
    case 'hint':
      g!.setHint(needPlayer(), msg.role, msg.on === true);
      break;
    case 'hints-all':
      needHost();
      g!.setAllHints(String(msg.id), msg.on === true);
      break;
    case 'look-alike':
      if (!room || (!conn.host && !conn.playerId)) throw new GameError('Join a game first.');
      g!.setLookAlike(String(msg.id), msg.on === true, conn.host ? null : conn.playerId);
      break;
    case 'fewer':
      if (!room || (!conn.host && !conn.playerId)) throw new GameError('Join a game first.');
      g!.setFewer(String(msg.id), msg.on === true, conn.host ? null : conn.playerId);
      break;
    case 'hard':
      if (!room || (!conn.host && !conn.playerId)) throw new GameError('Join a game first.');
      g!.setHard(String(msg.id), msg.on === true, conn.host ? null : conn.playerId, msg.level);
      break;
    case 'show-flag':
      g!.showFlag(needPlayer());
      break;
    case 'peek':
      g!.peek(needPlayer());
      break;
    case 'skip':
      needHost();
      dealAllowed(conn);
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
      g!.make(needPlayer(), { base: String(msg.base), colors: String(msg.colors), emblem: Array.isArray(msg.emblem) ? msg.emblem.map(String) : String(msg.emblem) }, msg.places, msg.title);
      break;
    case 'guess':
      g!.guess(needPlayer(), msg.picks, msg.typed);
      break;
    case 'draft':
      g!.draft(needPlayer(), msg.picks, msg.typed);
      return; // nothing visible changes, no need to send everyone an update
    case 'make-draft':
      g!.setMakeDraft(needPlayer(), msg);
      return; // nothing visible changes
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
  const join = p.match(/^\/j\/([A-Za-z]{5})\/?$/);
  if (join) {
    res.writeHead(302, { Location: `/party.html?room=${join[1].toUpperCase()}` });
    res.end();
    return;
  }
  // A flag from a game's gallery: /g/ROOM/ID.svg
  const shot = p.match(/^\/g\/([A-Z]{5})\/([a-z0-9]+)\.svg$/);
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
  const ip = clientIp(req);
  const fromIp = connsPerIp.get(ip) ?? 0;
  if (wss.clients.size > MAX_CONNS || (HOSTED && fromIp >= MAX_CONNS_PER_IP)) {
    ws.close(1013, 'Too many connections');
    return;
  }
  connsPerIp.set(ip, fromIp + 1);
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));
  const conn: Conn = { ws, online: fromInternet(req), ip, room: null, host: false, playerId: null, budget: MSG_BURST, refilled: Date.now() };
  ws.on('message', async (data) => {
    // Too many messages too fast: the extra ones are dropped.
    const now = Date.now();
    conn.budget = Math.min(MSG_BURST, conn.budget + ((now - conn.refilled) / 1000) * MSG_RATE);
    conn.refilled = now;
    if (conn.budget < 1) return;
    conn.budget--;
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
    const left = (connsPerIp.get(ip) ?? 1) - 1;
    if (left > 0) connsPerIp.set(ip, left);
    else connsPerIp.delete(ip);
    leaveRoom(conn);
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
