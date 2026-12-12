import { simulate } from './physics.js';
import { scoreBottles, behindLine2 } from './geometry.js';
import { BIG_CIRCLE, SMALL_CIRCLES, LINE2_Y, PHYS, TABLES } from './config.js';

export const DIFFICULTY = {
  easy:   { label: 'Leicht', speedSigma: 0.042, angleSigma: 0.03, think: 1 },
  medium: { label: 'Mittel', speedSigma: 0.028, angleSigma: 0.016, think: 2 },
  hard:   { label: 'Schwer', speedSigma: 0.011, angleSigma: 0.006, think: 3 },
};

// Gauß-verteilte Zufallszahl
function gauss(rand) {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Geschwindigkeit, mit der eine Flasche nach Strecke d mit Restgeschwindigkeit vEnd ankommt (Näherung)
function speedFor(d, vEnd = 0) {
  const a = PHYS.friction + PHYS.linearDrag * 1.2;
  return Math.sqrt(vEnd * vEnd + 2 * a * d);
}

function evaluate(bottles, color, thrownId, sim) {
  const mine = sim.final.find(b => b.id === thrownId);
  const knocked = sim.final.length < bottles.length + (mine ? 1 : 0);
  const valid = mine ? behindLine2(mine.y) : knocked;
  const list = valid ? sim.final : bottles;
  const { score } = scoreBottles(list);
  const opp = color === 'yellow' ? 'orange' : 'yellow';
  return score[color] - score[opp] - (valid ? 0 : 0.5);
}

/**
 * Wählt einen Wurf für den Computer.
 * @returns {{x,y,vx,vy}}
 */
export function chooseThrow(bottles, color, level = 'medium', rand = Math.random) {
  const D = DIFFICULTY[level] || DIFFICULTY.medium;
  const id = -1;
  const y0 = 0.24;
  const targets = [];
  for (const c of SMALL_CIRCLES) targets.push({ x: c.x, y: c.y, vEnd: 0 });
  targets.push({ x: BIG_CIRCLE.x, y: BIG_CIRCLE.y, vEnd: 0 });
  targets.push({ x: 0, y: (LINE2_Y + TABLES[2].y1) / 2 + 0.05, vEnd: 0 });
  // Gegnerische Flaschen rausschießen oder eigene verbessern
  for (const b of bottles) {
    targets.push({ x: b.x, y: b.y, vEnd: b.color === color ? 0.5 : 1.7, hit: true });
    targets.push({ x: b.x, y: b.y, vEnd: 1.0, hit: true });
  }

  const cands = [];
  for (const t of targets) {
    for (const x0 of [-0.27, -0.16, -0.08, 0, 0.08, 0.16, 0.27]) {
      const dx = t.x - x0, dy = t.y - y0;
      const d = Math.hypot(dx, dy);
      const base = speedFor(t.hit ? d - 0.065 : d, t.vEnd);
      for (const f of [0.97, 0.99, 1.0, 1.01, 1.03]) {
        const v = base * f;
        cands.push({ x: x0, y: y0, vx: dx / d * v, vy: dy / d * v });
      }
    }
  }

  const run = c => evaluate(bottles, color, id, simulate(bottles, { id, color, ...c }));
  for (const c of cands) c.value = run(c);
  cands.sort((a, b) => b.value - a.value);

  // Die besten Kandidaten auf Robustheit gegen eigene Ungenauigkeit prüfen
  const top = cands.slice(0, 4 + 4 * D.think);
  const samples = 3 + D.think * 2;
  let best = top[0], bestVal = -Infinity;
  for (const c of top) {
    let sum = 0;
    for (let i = 0; i < samples; i++) sum += run(perturb(c, D, rand));
    const val = sum / samples;
    if (val > bestVal) { bestVal = val; best = c; }
  }
  return perturb(best, D, rand);
}

function perturb(c, D, rand) {
  const v = Math.hypot(c.vx, c.vy) * (1 + gauss(rand) * D.speedSigma);
  const ang = Math.atan2(c.vy, c.vx) + gauss(rand) * D.angleSigma;
  return { x: c.x, y: c.y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v };
}
