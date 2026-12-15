// Rangliste und Spielhistorie beendeter Online-Spiele (Mensch gegen Mensch), dauerhaft gespeichert.
// LEADERBOARD_COLLECTION gesetzt -> Firestore (Cloud Run, Collections <name> und <name>-games),
// sonst JSON-Dateien (lokal / Tests).
import fs from 'node:fs';
import path from 'node:path';

const TOP = 10;
const RECENT = 30;

// Mehr Punkte zuerst, bei Gleichstand wer es früher geschafft hat.
const byPoints = (a, b) => b.points - a.points || String(a.at).localeCompare(String(b.at));
const byNewest = (a, b) => String(b.at).localeCompare(String(a.at));
// Meiste Turniersiege zuerst, bei Gleichstand wer die Zahl früher erreicht hat.
const byWins = (a, b) => b.wins - a.wins || String(a.lastAt).localeCompare(String(b.lastAt));
const nameKey = name => 'n_' + encodeURIComponent(String(name).trim().toLowerCase());

/** Turniersiege je Name als Zähler (ein Eintrag pro Name). */
function fileWins(file) {
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return {
    async win(name, at) {
      const all = load();
      const k = nameKey(name);
      all[k] = { name, wins: (all[k]?.wins || 0) + 1, lastAt: at };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(all));
    },
    async top(n) { return Object.values(load()).sort(byWins).slice(0, n); },
  };
}

function firestoreWins(db, FieldValue, name) {
  const col = db.collection(name);
  return {
    async win(player, at) {
      await col.doc(nameKey(player)).set({ name: player, wins: FieldValue.increment(1), lastAt: at }, { merge: true });
    },
    async top(n) {
      const snap = await col.orderBy('wins', 'desc').limit(n * 3).get();
      return snap.docs.map(d => d.data()).sort(byWins).slice(0, n);
    },
  };
}

function fileStore(file) {
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; } };
  return {
    async add(e) {
      const all = load();
      all.push(e);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(all));
    },
    async list(field, n, cmp) { return load().sort(cmp).slice(0, n); },
  };
}

function firestoreStore(db, name) {
  const col = db.collection(name);
  return {
    async add(e) { await col.add(e); },
    // etwas mehr holen, damit die Feinsortierung bei Gleichstand stimmt
    async list(field, n, cmp) {
      const snap = await col.orderBy(field, 'desc').limit(n * 3).get();
      return snap.docs.map(d => d.data()).sort(cmp).slice(0, n);
    },
  };
}

export function createLeaderboard({ root }) {
  const coll = process.env.LEADERBOARD_COLLECTION;
  const stores = (async () => {
    if (coll) {
      const { Firestore, FieldValue } = await import('@google-cloud/firestore');
      const db = new Firestore({ ignoreUndefinedProperties: true });
      return { scores: firestoreStore(db, coll), games: firestoreStore(db, coll + '-games'), wins: firestoreWins(db, FieldValue, coll + '-tournaments') };
    }
    const file = process.env.LEADERBOARD_FILE || path.join(root, 'data', 'leaderboard.json');
    const base = file.replace(/\.json$/, '');
    return { scores: fileStore(file), games: fileStore(base + '-games.json'), wins: fileWins(base + '-tournaments.json') };
  })();

  // Cache, der bei jedem neuen Spiel verworfen wird. Ein Lesevorgang, der vor dem Speichern
  // gestartet wurde, darf danach nicht als aktueller Stand im Cache bleiben.
  let cache = {};
  const cached = (key, load) => {
    if (!cache[key]) {
      const c = cache;
      c[key] = load().catch(e => { if (c === cache) delete c[key]; throw e; });
    }
    return cache[key];
  };

  return {
    top: () => cached('top', async () => (await stores).scores.list('points', TOP, byPoints)),
    recent: () => cached('recent', async () => (await stores).games.list('at', RECENT, byNewest)),
    champions: () => cached('champions', async () => (await stores).wins.top(TOP)),
    async recordTournament(winner, at = new Date()) {
      const s = await stores;
      cache = {};
      try { await s.wins.win(String(winner), at.toISOString()); } finally { cache = {}; }
    },
    async recordGame(state, at = new Date()) {
      const s = await stores;
      const game = gameRecord(state, at);
      if (!game) return;
      cache = {};
      try {
        await s.games.add(game);
        for (const e of scoreEntries(game)) await s.scores.add(e);
      } finally { cache = {}; }
    },
  };
}

/** Ein beendetes Spiel als Historien-Eintrag. */
export function gameRecord(state, at = new Date()) {
  const main = state.history.find(h => h.kind === 'main');
  if (!main || !state.colors || !state.winner) return null;
  const players = ['A', 'B'].filter(s => state.players[s]).map(s => ({
    name: state.players[s].name,
    color: state.colors[s],
    points: main.score[state.colors[s]],
  }));
  return {
    at: at.toISOString(),
    players,
    tiebreaks: state.history.filter(h => h.kind === 'tiebreak').map(h => ({ yellow: h.score.yellow, orange: h.score.orange })),
    winnerColor: state.winner,
    winner: players.find(p => p.color === state.winner)?.name,
  };
}

/** Ranglisten-Einträge: je Spieler die Punkte der Hauptrunde. */
export function scoreEntries(game) {
  return game.players.map(p => ({ name: p.name, points: p.points, at: game.at }));
}
