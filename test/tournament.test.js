import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Tournament } from '../server/tournament.js';

function seeded(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
}

function play(t) {
  // jedes Spiel gewinnt Spieler a
  for (const m of t.round.matches) t.setWinner(m.id, m.a);
}

test('Turnier: mindestens 4 Spieler, eindeutige Namen, Host', () => {
  const t = new Tournament('TABC');
  t.addPlayer('Anna', 't1'); t.addPlayer('anna', 't2'); t.addPlayer('Bert', 't3');
  assert.equal(t.players[1].name, 'anna 2');
  assert.equal(t.hostId, t.players[0].id);
  assert.throws(() => t.start(), /Mindestens 4/);
  t.addPlayer('Carla', 't4');
  t.start();
  assert.throws(() => t.addPlayer('Dora', 't5'));
  assert.equal(t.round.matches.length, 2);
  assert.equal(t.round.label, 'Halbfinale');
});

for (const n of [4, 5, 6, 7, 9, 13]) {
  test(`Turnier mit ${n} Spielern endet mit genau einem Sieger, Freilose fair`, () => {
    const t = new Tournament('TX', seeded(n * 7 + 1));
    for (let i = 0; i < n; i++) t.addPlayer('P' + i, 'tok' + i);
    t.start();
    let guard = 0;
    while (t.phase === 'running' && guard++ < 20) {
      const r = t.round;
      const ids = r.matches.flatMap(m => [m.a, m.b]).concat(r.bye ? [r.bye] : []);
      assert.equal(new Set(ids).size, ids.length, 'niemand doppelt in einer Runde');
      assert.equal(ids.length, t.players.filter(p => !p.out).length, 'alle Übrigen sind eingeteilt');
      play(t);
    }
    assert.equal(t.phase, 'done');
    assert.equal(t.players.filter(p => !p.out).length, 1);
    assert.equal(t.champion, t.players.find(p => !p.out).id);
    assert.ok(t.players.every(p => p.byes <= 1), 'niemand zwei Freilose (bei diesen Größen möglich)');
    assert.equal(t.rounds[t.rounds.length - 1].label, 'Finale');
  });
}

test('Turnier: Ergebnis doppelt eintragen ändert nichts, neue Runde erst wenn alle fertig', () => {
  const t = new Tournament('TY', seeded(3));
  for (let i = 0; i < 4; i++) t.addPlayer('P' + i, 'tok' + i);
  t.start();
  const [m1, m2] = t.round.matches;
  assert.equal(t.setWinner(m1.id, m1.b, true).newRound, undefined);
  assert.equal(t.setWinner(m1.id, m1.a).newRound, undefined);
  assert.equal(m1.winner, m1.b);
  assert.equal(m1.walkover, true);
  const { newRound } = t.setWinner(m2.id, m2.a);
  assert.equal(newRound.label, 'Finale');
  assert.deepEqual([newRound.matches[0].a, newRound.matches[0].b].sort(), [m1.b, m2.a].sort());
  const f = newRound.matches[0];
  assert.equal(t.setWinner(f.id, f.b).newRound, null);
  assert.equal(t.champion, f.b);
  assert.equal(JSON.stringify(t.view()).includes('tok'), false, 'keine Tokens in der Ansicht');
});
