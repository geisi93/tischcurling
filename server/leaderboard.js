// Rangliste und Spielhistorie beendeter Online-Spiele (Mensch gegen Mensch), dauerhaft gespeichert.
// LEADERBOARD_COLLECTION gesetzt -> Firestore (Cloud Run, Collections <name> und <name>-games),
// sonst JSON-Dateien (lokal / Tests).
import fs from 'node:fs';
import path from 'node:path';

const TOP = 20;
const RECENT = 30;

// Mehr Punkte zuerst, bei Gleichstand wer es früher geschafft hat.
const byPoints = (a, b) => b.points - a.points || String(a.at).localeCompare(String(b.at));
const byNewest = (a, b) => String(b.at).localeCompare(String(a.at));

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
      const { Firestore } = await import('@google-cloud/firestore');
      const db = new Firestore({ ignoreUndefinedProperties: true });
      return { scores: firestoreStore(db, coll), games: firestoreStore(db, coll + '-games') };
    }
    const file = process.env.LEADERBOARD_FILE || path.join(root, 'data', 'leaderboard.json');
    return { scores: fileStore(file), games: fileStore(file.replace(/\.json$/, '') + '-games.json') };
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
