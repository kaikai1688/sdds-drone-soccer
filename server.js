// Drone Soccer 5v5 server: runs the match and relays phones <-> big screen.
// Start with:  npm start      (then open http://localhost:8080/host)

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, cleanName } from './shared/sim.js';
import { PHASE } from './shared/field.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8080;
const PIN = String(process.env.HOST_PIN || '1812');
const START = Date.now();
const now = () => Date.now() - START;

const game = new Game();

// ---------- static files ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
};
const PAGES = { '/': 'public/index.html', '/play': 'public/index.html', '/host': 'public/host.html', '/demo': 'public/demo.html' };
const PROD = process.env.NODE_ENV === 'production';
const cache = new Map();   // file -> { data, gz, etag }

// Files are sent gzipped when the browser accepts it (the 3D engine shrinks
// from 600 KB to 150 KB), with an ETag so a reload only re-checks them.
async function load(full) {
  let f = cache.get(full);
  if (f) return f;
  const data = await readFile(full);
  const ext = path.extname(full);
  const gz = /\.(js|mjs|css|html|svg|json|txt)$/.test(ext) && data.length > 1024 ? gzipSync(data, { level: 9 }) : null;
  f = { data, gz, etag: '"' + createHash('sha1').update(data).digest('base64url').slice(0, 20) + '"' };
  if (PROD) cache.set(full, f);
  return f;
}

const server = http.createServer(async (req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400); res.end('Bad request'); return; }
  if (p === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('ok'); return; }
  let rel = PAGES[p];
  if (!rel && /^\/(js|fonts|img|css)\//.test(p)) rel = 'public' + p;
  if (!rel && p.startsWith('/shared/')) rel = p.slice(1);
  if (!rel || rel.includes('..') || rel.includes('\0')) { res.writeHead(404); res.end('Not found'); return; }
  const full = path.join(ROOT, rel);
  try {
    const f = await load(full);
    const ext = path.extname(full);
    const head = {
      'content-type': MIME[ext] || 'application/octet-stream',
      // fonts and the 3D engine rarely change; everything else is re-checked on each visit
      'cache-control': ext === '.woff2' || p.startsWith('/js/vendor/') ? 'public, max-age=86400' : 'no-cache',
      etag: f.etag,
      vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, head); res.end(); return; }
    const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (gz) head['content-encoding'] = 'gzip';
    head['content-length'] = (gz ? f.gz : f.data).length;
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : gz ? f.gz : f.data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
});

// ---------- realtime ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const clients = new Set();
const byPid = new Map();          // player id -> client
const dropTimers = new Map();     // player id -> timeout (grace period after a disconnect)

function send(c, obj) {
  if (c.ws.readyState === 1) c.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
}
function broadcast(obj, skipBusy = false) {
  const msg = JSON.stringify(obj);
  for (const c of clients) {
    if (c.ws.readyState !== 1) continue;
    if (skipBusy && c.ws.bufferedAmount > 128 * 1024) continue;   // slow phone: skip a frame
    c.ws.send(msg);
  }
}
// b: the drone's BOOST counter, so a phone that reloaded (its counter back at 0) or took
// over someone else's drone carries on from it instead of having its presses ignored
function droneMsg(d) { return { t: 'joined', id: d.id, tm: d.team, n: d.name, b: d.bseq }; }
// changes every time the server starts, so pages can tell it restarted (Render redeploys, wake-ups)
const BOOT = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

wss.on('connection', (ws) => {
  const c = { ws, pid: null, role: 'player', admin: false, alive: true, n: 0, win: Date.now() };
  clients.add(c);
  ws.on('pong', () => { c.alive = true; });
  // A broken or oversized frame from one phone (or a flaky mobile network) ends only that
  // connection. Without this handler the error would bring the whole server down.
  ws.on('error', (err) => { logOnce('ws', `connection error: ${err.code || err.message}`); });
  ws.on('message', (buf) => {
    // basic flood protection: at most 80 messages a second per connection
    const t = Date.now();
    if (t - c.win > 1000) { c.win = t; c.n = 0; }
    if (++c.n > 80) return;
    let m;
    try { m = JSON.parse(buf.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { handle(c, m); } catch (err) { console.error('message error', err); }
  });
  ws.on('close', () => {
    clients.delete(c);
    if (c.pid && byPid.get(c.pid) === c) {
      byPid.delete(c.pid);
      const pid = c.pid;
      game.idleInput(pid);
      // keep the drone for 20 s in case the phone just went to sleep
      dropTimers.set(pid, setTimeout(() => { dropTimers.delete(pid); game.removeHuman(pid); }, 20000));
    }
  });
  send(c, { t: 'hi', boot: BOOT });
  send(c, game.roster());
  send(c, game.meta());
});

function handle(c, m) {
  switch (m.t) {
    case 'hello': {
      if (m.role === 'host') {
        c.role = 'host';
        c.admin = String(m.pin || '') === PIN;
        send(c, { t: 'admin', ok: c.admin });
        return;
      }
      const pid = typeof m.pid === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(m.pid) ? m.pid : null;
      if (!pid) return;
      const old = byPid.get(pid);
      if (old && old !== c) { old.pid = null; try { old.ws.close(); } catch {} }
      c.pid = pid;
      byPid.set(pid, c);
      if (dropTimers.has(pid)) { clearTimeout(dropTimers.get(pid)); dropTimers.delete(pid); }
      const d = game.byPid(pid);
      if (d) send(c, droneMsg(d));
      return;
    }
    case 'join': {
      if (!c.pid) return;
      const team = m.tm === 1 ? 1 : m.tm === 0 ? 0 : -1;
      const r = game.addHuman(c.pid, cleanName(m.n), team);
      if (r.ok) send(c, droneMsg(r.drone));
      else send(c, { t: 'deny', why: r.reason, tm: team });
      return;
    }
    case 'in':
      if (c.pid) game.setInput(c.pid, m.x, m.y, m.z, m.h, m.b);
      return;
    case 'leave':
      if (c.pid) { game.removeHuman(c.pid); send(c, { t: 'left' }); }
      return;
    case 'err': {
      // a phone or the big screen hit a script error: log it (a few per connection) to help fix real devices
      if ((c.errs = (c.errs || 0) + 1) > 5) return;
      const clean = (v, n) => String(v == null ? '' : v).replace(/[^\x20-\x7E]/g, '?').slice(0, n);
      console.warn(`[${c.role} error] ${clean(m.m, 300)} | ${clean(m.at, 200)} | ${clean(m.ua, 160)}`);
      return;
    }
    case 'ping':
      send(c, { t: 'pong', c: m.c, k: now() });
      return;
    case 'a':
      if (c.admin) admin(m);
      return;
  }
}

function admin(m) {
  switch (m.cmd) {
    case 'start': game.startMatch(); break;
    case 'pause': game.setPaused(!game.paused); break;
    case 'end': if (game.phase !== PHASE.LOBBY && game.phase !== PHASE.END) game.endMatch(); break;
    case 'lobby': game.toLobby(false); break;
    case 'next': {
      const pids = game.toLobby(true);
      for (const pid of pids) { const c = byPid.get(pid); if (c) send(c, { t: 'kicked' }); }
      break;
    }
    case 'set': {
      if ([60, 120, 180, 240, 300].includes(m.dur)) { game.duration = m.dur; if (game.phase === PHASE.LOBBY) game.timeLeft = m.dur; }
      if (typeof m.bots === 'boolean') game.botsOn = m.bots;
      if (typeof m.gold === 'boolean') game.goldenOn = m.gold;
      if (Array.isArray(m.names)) {
        game.teamNames = [0, 1].map((i) => cleanName(m.names[i]).toUpperCase() || ['GREEN', 'RED'][i]);
      }
      game.metaDirty = true;
      break;
    }
    case 'clearResults': game.results = []; game.metaDirty = true; break;
  }
}

// print a repeated problem only now and then, so the log stays readable
const logged = new Map();
function logOnce(key, msg) {
  const t = Date.now();
  if (t - (logged.get(key) || 0) < 10000) return;
  logged.set(key, t);
  console.warn(msg);
}

// ---------- game loop: 60 steps a second, 30 snapshots a second ----------
const STEP = 1 / 60;
let last = performance.now(), acc = 0, nextSnap = 0, lastMeta = 0;
setInterval(() => {
  try { tick(); } catch (err) { logOnce('tick', `game loop error: ${err && err.stack}`); }   // never let one bad step stop the game
}, 8);
function tick() {
  const t = performance.now();
  acc += Math.min(0.25, (t - last) / 1000);
  last = t;
  let n = 0;
  while (acc >= STEP && n < 8) { game.step(STEP); acc -= STEP; n++; }
  if (clients.size === 0) { game.drainEvents(); return; }
  const ev = game.drainEvents();
  if (game.rosterDirty) { game.rosterDirty = false; broadcast(game.roster()); }
  if (game.metaDirty || t - lastMeta > 2000) { game.metaDirty = false; lastMeta = t; broadcast(game.meta()); }
  if (ev.length) broadcast({ t: 'e', l: ev });
  if (t >= nextSnap) { nextSnap = Math.max(nextSnap + 1000 / 30, t - 10); broadcast(game.snapshot(now()), true); }
}

// drop dead connections
setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { try { c.ws.terminate(); } catch {} continue; }
    c.alive = false;
    try { c.ws.ping(); } catch {}
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`Drone Soccer running on http://localhost:${PORT}`);
  console.log(`Big screen:  http://localhost:${PORT}/host   (host PIN: ${PIN})`);
});
