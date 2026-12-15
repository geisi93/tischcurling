import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, other } from '../shared/game.js';
import { createLeaderboard } from './leaderboard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const leaderboard = createLeaderboard({ root: ROOT });
const PORT = Number(process.env.PORT) || 8080;

// Statische Dateien: /public, /shared und three.js aus node_modules.
const MOUNTS = [
  ['/shared/', path.join(ROOT, 'shared')],
  ['/vendor/three/', path.join(ROOT, 'node_modules', 'three')],
  ['/vendor/qrcode/', path.join(ROOT, 'node_modules', 'qrcode-generator', 'dist')],
  ['/', path.join(ROOT, 'public')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  if (p === '/api/leaderboard' || p === '/api/games') {
    (p === '/api/games' ? leaderboard.recent() : leaderboard.top()).then(
      list => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' }); res.end(JSON.stringify(list)); },
      e => { console.error('Rangliste:', e.message); res.writeHead(503, { 'content-type': 'application/json' }); res.end('[]'); });
    return;
  }
  if (p === '/') p = '/index.html';
  for (const [prefix, dir] of MOUNTS) {
    if (!p.startsWith(prefix)) continue;
    const file = path.join(dir, p.slice(prefix.length));
    if (!file.startsWith(dir)) break;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Nicht gefunden'); return; }
      const ext = path.extname(file);
      res.writeHead(200, {
        'content-type': TYPES[ext] || 'application/octet-stream',
        'cache-control': prefix === '/vendor/three/' ? 'public, max-age=86400' : 'no-cache',
      });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end();
}

const server = http.createServer(serveStatic);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

/** code -> { game, seats: {A:{token, ws}, B:{...}}, touched } */
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}
function broadcast(room, msg) {
  for (const seat of ['A', 'B']) send(room.seats[seat]?.ws, msg);
  for (const ws of room.spectators) send(ws, msg);
}
function pushState(room) {
  broadcast(room, { t: 'state', state: room.game.state });
}

wss.on('connection', ws => {
  let room = null;
  let seat = null;

  const attach = (r, s, token) => {
    const old = r.seats[s]?.ws;
    if (old && old !== ws) { send(old, { t: 'kicked' }); old.close(); }
    r.seats[s] = { token, ws };
    room = r; seat = s;
    r.game.setConnected(s, true);
    r.touched = Date.now();
  };

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    try {
      switch (m.t) {
        case 'create': {
          const code = newCode();
          const r = { code, game: new Game(), seats: {}, spectators: new Set(), touched: Date.now() };
          rooms.set(code, r);
          const token = crypto.randomUUID();
          attach(r, 'A', token);
          r.game.setPlayer('A', m.name);
          send(ws, { t: 'joined', code, seat: 'A', token });
          pushState(r);
          break;
        }
        case 'join': {
          const code = String(m.code || '').toUpperCase().trim();
          const r = rooms.get(code);
          if (!r) throw new Error('Kein Spiel mit diesem Code gefunden.');
          // Doppelte Beitrittsanfrage derselben Verbindung: einfach bestätigen
          if (room === r && seat) {
            send(ws, { t: 'joined', code, seat, token: seat === 'S' ? undefined : r.seats[seat]?.token, spectator: seat === 'S' });
            send(ws, { t: 'state', state: r.game.state });
            break;
          }
          // Wiederverbinden mit Token?
          // 1) Token dieses Tabs (Neuladen), 2) früheres Token dieses Browsers für einen
          // gerade freien Platz (Fenster geschlossen und Link neu geöffnet)
          const known = Array.isArray(m.tokens) ? m.tokens.filter(t => typeof t === 'string').slice(0, 10) : [];
          const seatOf = t => ['A', 'B'].find(s => t && r.seats[s]?.token === t);
          const isFree = s => !r.seats[s]?.ws || r.seats[s].ws.readyState !== 1;
          let back = seatOf(m.token);
          if (!back) back = known.map(seatOf).find(s => s && isFree(s));
          // 3) Spiel voll, aber dieser Browser hatte einen Platz (alte Verbindung hängt noch)
          if (!back && r.game.state.players.B) back = known.map(seatOf).find(Boolean);
          if (back) {
            const token = r.seats[back].token;
            attach(r, back, token);
            send(ws, { t: 'joined', code, seat: back, token });
            pushState(r);
            break;
          }
          if (r.game.state.players.B) {
            // Spiel voll -> zuschauen
            room = r; seat = 'S';
            r.spectators.add(ws);
            send(ws, { t: 'joined', code, seat: 'S', spectator: true });
            send(ws, { t: 'state', state: r.game.state });
            break;
          }
          const token = crypto.randomUUID();
          attach(r, 'B', token);
          r.game.setPlayer('B', m.name);
          send(ws, { t: 'joined', code, seat: 'B', token });
          pushState(r);
          break;
        }
        default: {
          if (!room) throw new Error('Du bist in keinem Spiel.');
          if (seat === 'S') { if (m.t === 'ping') send(ws, { t: 'pong' }); break; }
          room.touched = Date.now();
          const g = room.game;
          if (m.t === 'rps') {
            const entry = g.rpsPick(seat, m.pick);
            if (entry) broadcast(room, { t: 'rpsResult', entry });
            pushState(room);
          } else if (m.t === 'color') {
            g.chooseColor(seat, m.color);
            pushState(room);
          } else if (m.t === 'drag') {
            const d = { t: 'drag', x: +m.x, y: +m.y, tilt: +m.tilt || 0, tx: +m.tx || 0, ty: +m.ty || 0 };
            send(room.seats[other(seat)]?.ws, d);
            for (const w of room.spectators) send(w, d);
          } else if (m.t === 'throw') {
            const result = g.throw(seat, m.input);
            broadcast(room, { t: 'throwResult', result });
            if (result.roundEnd && g.state.phase === 'over') {
              leaderboard.recordGame(g.state).catch(e => console.error('Rangliste speichern:', e.message));
            }
          } else if (m.t === 'rematch') {
            g.requestRematch(seat);
            pushState(room);
          } else if (m.t === 'ping') {
            send(ws, { t: 'pong' });
          }
        }
      }
    } catch (e) {
      send(ws, { t: 'error', msg: e.message });
    }
  });

  ws.on('close', () => {
    if (room && seat === 'S') { room.spectators.delete(ws); return; }
    if (!room || room.seats[seat]?.ws !== ws) return;
    room.seats[seat].ws = null;
    room.game.setConnected(seat, false);
    pushState(room);
  });
});

// Verwaiste Räume nach 3 h Inaktivität aufräumen.
setInterval(() => {
  const cutoff = Date.now() - 3 * 3600 * 1000;
  for (const [code, r] of rooms) {
    const anyone = ['A', 'B'].some(s => r.seats[s]?.ws);
    if (!anyone && r.touched < cutoff) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Tischcurling läuft auf http://localhost:${PORT}`));
