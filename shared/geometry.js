import { TABLES, BOTTLE_R, VALID_Y, LINE2_Y, LINE2_END, BIG_CIRCLE, SMALL_CIRCLES } from './config.js';

// Steht der Schwerpunkt (Mittelpunkt) der Flasche noch auf einem der Tische?
export function onTable(x, y) {
  for (const t of TABLES) {
    if (x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1) return true;
  }
  return false;
}

// Fläche der Überschneidung zweier Kreise (Radien r1, r2, Abstand d).
export function circleOverlapArea(r1, r2, d) {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) {
    const r = Math.min(r1, r2);
    return Math.PI * r * r;
  }
  const a1 = Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1));
  const a2 = Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2));
  const k = 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return r1 * r1 * a1 + r2 * r2 * a2 - k;
}

const BOTTOM_AREA = Math.PI * BOTTLE_R * BOTTLE_R;

// Mehr als die Hälfte des Flaschenbodens im Kreis?
export function mostlyInCircle(x, y, c) {
  const d = Math.hypot(x - c.x, y - c.y);
  return circleOverlapArea(BOTTLE_R, c.r, d) > BOTTOM_AREA / 2;
}

// Gültiger Wurf: mehr als die Hälfte des Bodens hinter der Gültigkeitslinie <=> Mittelpunkt dahinter.
export function behindLine2(y) {
  return y > VALID_Y;
}

// Punkte einer stehenden Flasche: 10, 5, 1 oder 0.
export function bottlePoints(b) {
  if (SMALL_CIRCLES.some(c => mostlyInCircle(b.x, b.y, c))) return 10;
  if (mostlyInCircle(b.x, b.y, BIG_CIRCLE)) return 5;
  // Das Band (7,5 cm) ist breiter als der Flaschenboden (6,5 cm): mehr als die Hälfte
  // liegt genau dann drauf bzw. dahinter, wenn der Mittelpunkt drauf bzw. dahinter liegt.
  if (b.y > LINE2_END) return 1;
  if (b.y > LINE2_Y) return 2;
  return 0;
}

export function scoreBottles(bottles) {
  const score = { yellow: 0, orange: 0 };
  const detail = [];
  for (const b of bottles) {
    const p = bottlePoints(b);
    score[b.color] += p;
    detail.push({ id: b.id, color: b.color, points: p });
  }
  return { score, detail };
}
