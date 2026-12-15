import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, other } from '../shared/game.js';
import { createLeaderboard } from './leaderboard.js';
import { Tournament } from './tournament.js';

// Wer im Turnier so lange nicht verbunden ist, verliert sein laufendes Spiel kampflos.
const WALKOVER_MS = Number(process.env.WALKOVER_MS) || 120 * 1000;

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
  if (p === '/api/leaderboard' || p === '/api/games' || p === '/api/champions') {
    (p === '/api/games' ? leaderboard.recent() : p === '/api/champions' ? leaderboard.champions() : leaderboard.top()).then(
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

/** code -> { t: Tournament, conns: Map<playerId, ws>, viewers: Set<ws>, lastSeen: Map<playerId, ms>, touched } */
const tournaments = new Map();

// Spielcodes beginnen nie mit T, Turniercodes immer (T + 4 Zeichen).
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (c[0] !== 'T' && !rooms.has(c)) return c;
  }
}
function newTourCode() {
  for (;;) {
    let c = 'T';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!tournaments.has(c)) return c;
  }
}

const isOpen = ws => ws && ws.readyState === 1;

function tourView(tr) {
  return tr.t.view(p => isOpen(tr.conns.get(p.id)));
}
function pushTour(tr) {
  const view = tourView(tr);
  for (const [pid, ws] of tr.conns) send(ws, { t: 'tstate', tour: view, me: pid });
  for (const ws of tr.viewers) send(ws, { t: 'tstate', tour: view, me: null });
}

/** Für jedes Spiel der aktuellen Runde einen normalen Spielraum anlegen. */
function openRoundRooms(tr) {
  const r = tr.t.round;
  if (!r) return;
  for (const m of r.matches) {
    if (m.room) continue;
    const code = newCode();
    const game = new Game();
    const pa = tr.t.player(m.a), pb = tr.t.player(m.b);
    game.setPlayer('A', pa.name);
    game.setPlayer('B', pb.name);
    game.setConnected('A', false);
    game.setConnected('B', false);
    game.s.tournament = { code: tr.t.code, round: r.label };
    rooms.set(code, {
      code, game, spectators: new Set(), touched: Date.now(),
      seats: { A: { token: pa.token, ws: null }, B: { token: pb.token, ws: null } },
      tour: tr.t.code, matchId: m.id,
    });
    m.room = code;
  }
  tr.roundStart = Date.now(); // Abwesenheit zählt erst ab Rundenbeginn
}

/** Ergebnis eines Turnierspiels eintragen, ggf. nächste Runde starten. */
function tourResult(tr, matchId, winnerId, walkover) {
  const { newRound } = tr.t.setWinner(matchId, winnerId, walkover);
  tr.touched = Date.now();
  if (newRound) openRoundRooms(tr);
  if (newRound === null && tr.t.champion) {
    leaderboard.recordTournament(tr.t.player(tr.t.champion).name).catch(e => console.error('Turnier speichern:', e.message));
  }
  pushTour(tr);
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
  let tour = null; // Turnier dieser Verbindung
  let tpid = null; // Spieler-Id im Turnier (null = Zuschauer)

  // Aus dem bisherigen Spielraum austreten (Turnier: nächstes Spiel, zurück zur Übersicht)
  const detach = () => {
    if (!room) return;
    if (seat === 'S') room.spectators.delete(ws);
    else if (room.seats[seat]?.ws === ws) {
      room.seats[seat].ws = null;
      room.game.setConnected(seat, false);
      pushState(room);
    }
    room = null; seat = null;
  };

  const attach = (r, s, token) => {
    if (room && room !== r) detach();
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
            if (room && room !== r) detach();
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
        case 'tcreate': {
          const code = newTourCode();
          const tr = { t: new Tournament(code), conns: new Map(), viewers: new Set(), lastSeen: new Map(), touched: Date.now() };
          tournaments.set(code, tr);
          const token = crypto.randomUUID();
          const p = tr.t.addPlayer(m.name, token);
          tour = tr; tpid = p.id;
          tr.conns.set(p.id, ws);
          send(ws, { t: 'tjoined', code, token, me: p.id });
          pushTour(tr);
          break;
        }
        case 'tjoin': {
          const code = String(m.code || '').toUpperCase().trim();
          const tr = tournaments.get(code);
          if (!tr) throw new Error('Kein Turnier mit diesem Code gefunden.');
          tr.touched = Date.now();
          let p = tr.t.byToken(m.token);
          if (!p && tr.t.phase === 'lobby') p = tr.t.addPlayer(m.name, crypto.randomUUID());
          if (tour && tour !== tr) { if (tpid) tour.conns.delete(tpid); tour.viewers.delete(ws); }
          tour = tr;
          if (p) {
            const old = tr.conns.get(p.id);
            if (old && old !== ws) send(old, { t: 'kicked' });
            tr.conns.set(p.id, ws);
            tr.viewers.delete(ws);
            tpid = p.id;
            send(ws, { t: 'tjoined', code, token: p.token, me: p.id });
          } else {
            tpid = null;
            tr.viewers.add(ws);
            send(ws, { t: 'tjoined', code, me: null, viewer: true });
          }
          pushTour(tr);
          break;
        }
        case 'tstart': case 'tkick': {
          if (!tour || !tpid || tpid !== tour.t.hostId) throw new Error('Nur der Turnierleiter darf das.');
          if (m.t === 'tstart') { tour.t.start(); openRoundRooms(tour); }
          else {
            const id = Number(m.id);
            const kicked = tour.conns.get(id);
            tour.t.removePlayer(id);
            tour.conns.delete(id);
            if (kicked) { send(kicked, { t: 'tremoved' }); }
          }
          tour.touched = Date.now();
          pushTour(tour);
          break;
        }
        case 'leaveRoom': {
          detach();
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
              const tr = room.tour && tournaments.get(room.tour);
              if (tr) {
                const match = tr.t.round?.matches.find(x => x.id === room.matchId);
                if (match) tourResult(tr, match.id, g.seatOfColor(g.state.winner) === 'A' ? match.a : match.b, false);
              }
            }
          } else if (m.t === 'rematch') {
            if (room.tour) throw new Error('Im Turnier gibt es keine Revanche.');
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
    if (tour) {
      if (tpid && tour.conns.get(tpid) === ws) {
        tour.conns.delete(tpid);
        tour.lastSeen.set(tpid, Date.now());
        pushTour(tour);
      }
      tour.viewers.delete(ws);
    }
    if (room && seat === 'S') { room.spectators.delete(ws); return; }
    if (!room || room.seats[seat]?.ws !== ws) return;
    room.seats[seat].ws = null;
    room.game.setConnected(seat, false);
    pushState(room);
  });
});

// Turnier: wer zu lange weg ist, verliert sein laufendes Spiel kampflos.
setInterval(() => {
  const now = Date.now();
  for (const tr of tournaments.values()) {
    if (tr.t.phase !== 'running') continue;
    for (const m of tr.t.round.matches) {
      if (m.winner) continue;
      const room = rooms.get(m.room);
      if (room && room.game.state.phase === 'over') continue;
      const gone = id => !isOpen(tr.conns.get(id)) && now - Math.max(tr.lastSeen.get(id) || 0, tr.roundStart || 0) > WALKOVER_MS;
      const ga = gone(m.a), gb = gone(m.b);
      if (!ga && !gb) continue;
      // Beide weg: wer länger weg ist, verliert
      const loser = ga && gb ? ((tr.lastSeen.get(m.a) || 0) <= (tr.lastSeen.get(m.b) || 0) ? m.a : m.b) : ga ? m.a : m.b;
      tourResult(tr, m.id, loser === m.a ? m.b : m.a, true);
    }
  }
}, Math.min(5000, WALKOVER_MS / 2)).unref();

// Verwaiste Räume nach 3 h Inaktivität aufräumen.
setInterval(() => {
  const cutoff = Date.now() - 3 * 3600 * 1000;
  for (const [code, r] of rooms) {
    const anyone = ['A', 'B'].some(s => r.seats[s]?.ws);
    if (!anyone && r.touched < cutoff) rooms.delete(code);
  }
  for (const [code, tr] of tournaments) {
    if (!tr.conns.size && !tr.viewers.size && tr.touched < cutoff) tournaments.delete(code);
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Tischcurling läuft auf http://localhost:${PORT}`));
