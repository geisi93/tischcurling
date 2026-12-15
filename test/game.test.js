import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../shared/game.js';
import { bottlePoints } from '../shared/geometry.js';
import { simulate } from '../shared/physics.js';
import { chooseThrow } from '../shared/ai.js';
import { BIG_CIRCLE, SMALL_CIRCLES, LINE1_Y, VALID_Y, LINE2_Y, LINE2_END, TOTAL_L, BOTTLE_R } from '../shared/config.js';

const Y0 = LINE1_Y - 0.1; // Abwurfpunkt vor der Linie

// Tempo, mit dem eine Flasche von Y0 aus (ungestört) bei yTarget stehen bleibt
function speedTo(yTarget) {
  let lo = 0.5, hi = 4.2;
  for (let i = 0; i < 40; i++) {
    const v = (lo + hi) / 2;
    const r = simulate([], { id: 1, color: 'yellow', x: 0, y: Y0, vx: 0, vy: v });
    const y = r.final[0] ? r.final[0].y : Infinity;
    if (y < yTarget) lo = v; else hi = v;
  }
  return (lo + hi) / 2;
}
const V_BIG = speedTo(BIG_CIRCLE.y);
const V_BAND = speedTo(LINE2_Y + 0.035);
const rel = v => ({ kind: 'release', x: 0, y: Y0, vx: 0, vy: v });

function started() {
  const g = new Game();
  g.setPlayer('A', 'Anna'); g.setPlayer('B', 'Bert');
  g.rpsPick('A', 'rock'); g.rpsPick('B', 'scissors');
  g.rpsPick('A', 'rock'); g.rpsPick('B', 'rock'); // unentschieden zählt nicht
  g.rpsPick('A', 'paper'); g.rpsPick('B', 'rock');
  return g;
}

test('Schere-Stein-Papier: 2 Siege nötig, Gewinner wählt Farbe', () => {
  const g = started();
  assert.equal(g.state.phase, 'color');
  assert.equal(g.state.chooser, 'A');
  assert.throws(() => g.chooseColor('B', 'yellow'));
  g.chooseColor('A', 'orange');
  assert.deepEqual(g.state.colors, { A: 'orange', B: 'yellow' });
  assert.equal(g.state.round.turn, 'yellow');
});

test('Punkte: 10 / 5 / 2 (Band) / 1 / 0, mehr als halber Boden', () => {
  const s = SMALL_CIRCLES[0];
  assert.equal(bottlePoints({ x: s.x, y: s.y }), 10);
  assert.equal(bottlePoints({ x: BIG_CIRCLE.x, y: BIG_CIRCLE.y }), 5);
  assert.equal(bottlePoints({ x: 0, y: (LINE2_Y + LINE2_END) / 2 }), 2);
  assert.equal(bottlePoints({ x: 0, y: LINE2_END + 0.02 }), 1);
  assert.equal(bottlePoints({ x: 0, y: TOTAL_L - 0.03 }), 1);
  assert.equal(bottlePoints({ x: 0, y: LINE2_Y - 0.01 }), 0);
  // Mittelpunkt genau auf dem Kreisrand -> weniger als die Hälfte drin
  assert.equal(bottlePoints({ x: BIG_CIRCLE.x, y: BIG_CIRCLE.y + BIG_CIRCLE.r }), 1);
  assert.equal(bottlePoints({ x: BIG_CIRCLE.x, y: BIG_CIRCLE.y + BIG_CIRCLE.r - BOTTLE_R * 0.3 }), 5);
});

test('Landung auf dem Band ist gültig und gibt 2 Punkte', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  const r = g.throw('A', rel(V_BAND));
  assert.equal(r.valid, true);
  assert.equal(bottlePoints(g.state.bottles[0]), 2);
});

test('Über die Gültigkeitslinie, vor dem Band: gültig, 0 Punkte', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  const r = g.throw('A', rel(speedTo((VALID_Y + LINE2_Y) / 2)));
  assert.equal(r.valid, true);
  assert.equal(bottlePoints(g.state.bottles[0]), 0);
  const r2 = g.throw('B', rel(speedTo(VALID_Y - 0.05)));
  assert.equal(r2.reason, 'short');
});

test('Ungültige Züge: nur die geschossene Flasche kommt weg, Zug zählt', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  let r = g.throw('A', rel(V_BIG));
  assert.equal(r.valid, true);
  const before = JSON.stringify(g.state.bottles);
  r = g.throw('B', { kind: 'release', x: 0, y: LINE1_Y + 0.05, vx: 0, vy: V_BIG }); // über die Linie
  assert.equal(r.reason, 'line');
  assert.equal(JSON.stringify(g.state.bottles), before);
  r = g.throw('A', rel(1.0)); // zu kurz
  assert.equal(r.reason, 'short');
  r = g.throw('B', { kind: 'foul', reason: 'pushTip' });
  assert.equal(r.reason, 'pushTip');
  assert.equal(JSON.stringify(g.state.bottles), before);
  assert.deepEqual(g.state.round.thrown, { yellow: 2, orange: 2 });
});

test('Abtausch: eigene Flasche fällt beim Rausstoßen mit um -> gültig, beide raus', () => {
  const g = started(); g.chooseColor('A', 'orange'); // B = gelb beginnt
  g.throw('B', rel(V_BIG));
  const target = g.state.bottles[0];
  assert.ok(target, 'Gelb steht');
  const r = g.throw('A', { kind: 'release', x: target.x, y: Y0, vx: 0, vy: 4.2 });
  assert.equal(r.valid, true);
  assert.equal(r.traded, true);
  assert.deepEqual(g.state.bottles, []);
});

test('Eigene Flasche fällt nach Kollision, andere bleibt stehen -> gültig, kein Zurücksetzen', () => {
  let found = 0;
  for (let dx = 0.02; dx <= 0.064; dx += 0.004) {
    for (let v = V_BIG; v <= 4.2; v += 0.15) {
      const g = started(); g.chooseColor('A', 'orange');
      g.throw('B', rel(V_BIG));
      const target = { ...g.state.bottles[0] };
      const r = g.throw('A', { kind: 'release', x: target.x - dx, y: Y0, vx: 0, vy: v });
      const own = r.sim.final.find(b => b.id === r.id);
      const other = r.sim.final.find(b => b.id === target.id);
      if (!own && other && r.sim.thrownHit) {
        found++;
        assert.equal(r.valid, true);
        assert.deepEqual(g.state.bottles.map(b => b.id), [target.id]);
      }
    }
  }
  assert.ok(found > 0, 'Szenario nicht gefunden');
});

test('Eigene Flasche fällt ohne Treffer vom Tisch -> gültig, raus, kein Punkt', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  const r = g.throw('A', rel(4.2));
  assert.equal(r.valid, true);
  assert.equal(r.out, true);
  assert.equal(r.reason, null);
  assert.deepEqual(g.state.bottles, []);
});

test('Falsche Reihenfolge wird abgelehnt', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  assert.throws(() => g.throw('B', { kind: 'foul' }), /nicht dran/);
});

test('Harter Treffer wirft gegnerische Flasche um, stoßende bleibt stehen', () => {
  let ok = false;
  for (let v = V_BIG; v <= 4.2 && !ok; v += 0.05) {
    const r = simulate([{ id: 1, color: 'orange', x: 0, y: BIG_CIRCLE.y }], { id: 2, color: 'yellow', x: 0, y: Y0, vx: 0, vy: v });
    ok = r.final.length === 1 && r.final[0].id === 2 && r.events[0]?.type === 'tip';
  }
  assert.ok(ok);
});

test('Unentschieden führt zum Stechen, Orange beginnt, dann abwechselnd', () => {
  const g = started(); g.chooseColor('A', 'yellow');
  for (let i = 0; i < 6; i++) g.throw(i % 2 ? 'B' : 'A', { kind: 'foul', reason: 'line' });
  assert.equal(g.state.phase, 'playing');
  assert.equal(g.state.round.kind, 'tiebreak');
  assert.equal(g.state.round.turn, 'orange');
  assert.equal(g.state.round.perPlayer, 1);
  g.throw('B', { kind: 'foul' }); g.throw('A', { kind: 'foul' });
  assert.equal(g.state.round.number, 2);
  assert.equal(g.state.round.turn, 'yellow');
  g.throw('A', rel(V_BIG));
  const r = g.throw('B', { kind: 'foul' });
  assert.equal(r.roundEnd.winner, 'yellow');
  assert.equal(g.state.phase, 'over');
  g.requestRematch('A'); g.requestRematch('B');
  assert.equal(g.state.phase, 'rps');
  assert.equal(g.state.players.A.name, 'Anna');
});

test('Computer (schwer) trifft meistens Punkte', () => {
  let pts = 0;
  for (let i = 0; i < 20; i++) {
    const shot = chooseThrow([], 'yellow', 'hard');
    const r = simulate([], { id: 1, color: 'yellow', ...shot });
    if (r.final[0]) pts += bottlePoints(r.final[0]);
  }
  assert.ok(pts >= 50, 'Punkte: ' + pts);
});

test('Lokal zu zweit: ohne Schere-Stein-Papier direkt zur Farbwahl', () => {
  const g = new Game();
  g.setPlayer('A', 'Anna'); g.setPlayer('B', 'Bert');
  g.skipRps('A');
  assert.equal(g.state.phase, 'color');
  assert.equal(g.state.chooser, 'A');
  g.chooseColor('A', 'orange');
  assert.equal(g.state.phase, 'playing');
});
