import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLeaderboard, gameRecord, scoreEntries } from '../server/leaderboard.js';

const state = (a, b, sy, so, extra = []) => ({
  players: { A: { name: a }, B: { name: b } },
  colors: { A: 'orange', B: 'yellow' },
  history: [{ kind: 'main', score: { yellow: sy, orange: so } }, ...extra],
  winner: null,
});

test('Rangliste und Spielhistorie: aus Spielende, sortiert, dauerhaft in Datei', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tc-')), 'lb.json');
  process.env.LEADERBOARD_FILE = file;
  delete process.env.LEADERBOARD_COLLECTION;

  const s1 = { ...state('Anna', 'Bert', 12, 7), winner: 'yellow' };
  const g1 = gameRecord(s1, new Date('2026-12-12T18:30:00Z'));
  assert.deepEqual(g1.players, [{ name: 'Anna', color: 'orange', points: 7 }, { name: 'Bert', color: 'yellow', points: 12 }]);
  assert.equal(g1.winner, 'Bert');
  assert.deepEqual(scoreEntries(g1).map(x => [x.name, x.points]), [['Anna', 7], ['Bert', 12]]);
  assert.equal(gameRecord({ ...s1, winner: null }), null); // nicht fertig -> nichts

  const lb = createLeaderboard({ root: '.' });
  await lb.recordGame(s1, new Date('2026-12-12T18:30:00Z'));
  // Stechen: Hauptrunde 5:5, Stechen 2:0 für Orange (Cleo)
  const s2 = { ...state('Cleo', 'Dora', 5, 5, [{ kind: 'tiebreak', number: 1, score: { yellow: 0, orange: 2 } }]), winner: 'orange' };
  await lb.recordGame(s2, new Date('2026-12-13T10:00:00Z'));

  const top = await lb.top();
  assert.deepEqual(top.map(x => [x.name, x.points]), [['Bert', 12], ['Anna', 7], ['Cleo', 5], ['Dora', 5]]);
  const recent = await lb.recent();
  assert.deepEqual(recent.map(g => g.winner), ['Cleo', 'Bert']); // neueste zuerst
  assert.deepEqual(recent[0].tiebreaks, [{ yellow: 0, orange: 2 }]);
  // neue Instanz liest dieselben Dateien
  assert.equal((await createLeaderboard({ root: '.' }).recent()).length, 2);
});

test('Turnier-Rangliste: Siege je Name zählen, Top 10', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tc-')), 'lb.json');
  process.env.LEADERBOARD_FILE = file;
  delete process.env.LEADERBOARD_COLLECTION;
  const lb = createLeaderboard({ root: '.' });
  await lb.recordTournament('Anna', new Date('2026-12-14T10:00:00Z'));
  await lb.recordTournament('Bert', new Date('2026-12-14T11:00:00Z'));
  await lb.recordTournament('anna', new Date('2026-12-14T12:00:00Z'));
  await lb.recordTournament('Cleo', new Date('2026-12-14T09:00:00Z'));
  const c = await lb.champions();
  assert.deepEqual(c.map(x => [x.name, x.wins]), [['anna', 2], ['Cleo', 1], ['Bert', 1]]);
  for (let i = 0; i < 12; i++) await lb.recordGame({ ...state('P' + i, 'Q' + i, i, 0), winner: 'yellow' });
  assert.equal((await lb.top()).length, 10);
});
