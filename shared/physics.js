import { PHYS, BOTTLE_R } from './config.js';
import { onTable } from './geometry.js';

const r4 = v => Math.round(v * 10000) / 10000;

/**
 * Simuliert einen Wurf von oben betrachtet (2D, Kreise mit Gleitreibung).
 * @param {Array<{id,color,x,y}>} standing  stehende Flaschen vor dem Wurf
 * @param {{id,color,x,y,vx,vy}} thrown     die losgelassene Flasche
 * @returns {{frames, events, final, thrownOk}}
 *   frames: Array von [t, [[id,x,y],...]] (60 fps)
 *   events: {t,id,type:'tip'|'fall',x,y,vx,vy,dx,dy}
 *   final:  stehende Flaschen am Ende (Positionen)
 */
export function simulate(standing, thrown) {
  const bodies = standing.map(b => ({ id: b.id, color: b.color, x: b.x, y: b.y, vx: 0, vy: 0, alive: true }));
  const sp = Math.hypot(thrown.vx, thrown.vy);
  const k = sp > PHYS.maxReleaseSpeed ? PHYS.maxReleaseSpeed / sp : 1;
  bodies.push({ id: thrown.id, color: thrown.color, x: thrown.x, y: thrown.y, vx: thrown.vx * k, vy: thrown.vy * k, alive: true });

  const frames = [];
  const events = [];
  const dt = PHYS.dt;
  let t = 0;
  let step = 0;
  let thrownHit = false; // hat die geschossene Flasche eine andere berührt?

  const record = () => {
    frames.push([r4(t), bodies.filter(b => b.alive).map(b => [b.id, r4(b.x), r4(b.y)])]);
  };
  const kill = (b, type, dx, dy) => {
    b.alive = false;
    events.push({ t: r4(t), id: b.id, type, x: r4(b.x), y: r4(b.y), vx: r4(b.vx), vy: r4(b.vy), dx: r4(dx), dy: r4(dy) });
  };

  record();
  while (t < PHYS.maxTime) {
    t += dt;
    step++;

    // Bewegung mit Reibung
    for (const b of bodies) {
      if (!b.alive) continue;
      const s = Math.hypot(b.vx, b.vy);
      if (s === 0) continue;
      const ns = Math.max(0, s - (PHYS.friction + PHYS.linearDrag * s) * dt);
      const f = ns / s;
      b.vx *= f; b.vy *= f;
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (!onTable(b.x, b.y)) {
        const s2 = Math.hypot(b.vx, b.vy) || 1;
        kill(b, 'fall', b.vx / s2, b.vy / s2);
      }
    }

    // Stöße
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        if (!a.alive) continue;
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          if (!b.alive) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d >= 2 * BOTTLE_R || d === 0) continue;
          const nx = dx / d, ny = dy / d;
          // Überlappung auflösen
          const overlap = 2 * BOTTLE_R - d;
          a.x -= nx * overlap / 2; a.y -= ny * overlap / 2;
          b.x += nx * overlap / 2; b.y += ny * overlap / 2;
          const vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (vn <= 0) continue;
          if (a.id === thrown.id || b.id === thrown.id) thrownHit = true;
          const sa = Math.hypot(a.vx, a.vy), sb = Math.hypot(b.vx, b.vy);
          const imp = (1 + PHYS.restitution) * vn / 2;
          a.vx -= imp * nx; a.vy -= imp * ny;
          b.vx += imp * nx; b.vy += imp * ny;
          // Wer war der Stoßende?
          const [striker, struck, sx, sy] = sa >= sb ? [a, b, nx, ny] : [b, a, -nx, -ny];
          if (vn > PHYS.tipStruck) kill(struck, 'tip', sx, sy);
          if (vn > PHYS.tipStriker) kill(striker, 'tip', sx, sy);
        }
      }
    }

    let moving = false;
    for (const b of bodies) {
      if (!b.alive) continue;
      if (Math.hypot(b.vx, b.vy) < PHYS.stopSpeed) { b.vx = 0; b.vy = 0; } else moving = true;
    }
    if (step % PHYS.frameEvery === 0) record();
    if (!moving) break;
  }
  if (frames[frames.length - 1][0] !== r4(t)) record();

  const final = bodies.filter(b => b.alive).map(b => ({ id: b.id, color: b.color, x: r4(b.x), y: r4(b.y) }));
  return { frames, events, final, duration: r4(t), thrownHit };
}
