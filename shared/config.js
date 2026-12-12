// Spielfeld-Geometrie und Physik-Parameter. Einheiten: Meter, Sekunden.
// Koordinaten: x = quer (0 = Tischmitte), y = längs (0 = Spielerende, wächst Richtung Ziel).

export const TABLE_W = 0.70;
export const TABLE_L = 0.90;

// Drei Schultische, exakt der Länge nach aneinandergereiht.
export const TABLES = [0, 1, 2].map(i => ({ x0: -TABLE_W / 2, x1: TABLE_W / 2, y0: i * TABLE_L, y1: (i + 1) * TABLE_L }));
export const TOTAL_L = 3 * TABLE_L;

// Erste rote Linie (Abwurflinie) und zweite rote Linie (Ziellinie).
export const LINE1_Y = 0.60;
export const LINE2_Y = 2.00;

// Kreise im Zielbereich.
export const BIG_CIRCLE = { x: 0, y: 2.39, r: 0.12, points: 5 };
export const SMALL_CIRCLES = [
  { x: -0.245, y: 2.59, r: 0.058, points: 10 },
  { x: 0.245, y: 2.59, r: 0.058, points: 10 },
];

// Flasche (0,5 l PET): Bodenradius und Höhe.
export const BOTTLE_R = 0.0325;
export const BOTTLE_H = 0.215;

// Startposition der Flasche.
export const START_POS = { x: 0, y: 0.10 };

export const PHYS = {
  dt: 1 / 240,
  frameEvery: 4,          // jeden 4. Schritt aufzeichnen -> 60 fps
  friction: 1.55,         // Gleitreibung als Verzögerung m/s²
  linearDrag: 0.08,       // zusätzliche geschwindigkeitsabhängige Dämpfung 1/s
  stopSpeed: 0.012,       // darunter steht die Flasche
  maxTime: 12,
  restitution: 0.72,      // Flasche-gegen-Flasche
  tipStruck: 1.5,         // relative Stoßgeschwindigkeit, ab der eine getroffene Flasche umfällt
  tipStriker: 2.3,        // ... ab der die stoßende Flasche selbst umfällt
  maxReleaseSpeed: 4.2,   // schneller kann man nicht schieben (wird gekappt)
};

// Anschieben: ab dieser (geglätteten) Beschleunigung der Hand kippt die Flasche um.
export const PUSH = {
  tipAccel: 72,           // m/s² (geglättet über ~70 ms)
  // Wurfhilfe: Tempo wird um den Idealwert herum gedämpft (1 = keine Hilfe)
  assistCenter: 2.52,
  assistFactor: 0.6,
  minThrowSpeed: 0.08,    // darunter gilt Loslassen nur als Hinstellen
};

export const THROWS_MAIN = 3;
export const THROWS_TIEBREAK = 1;
export const RPS_WINS_NEEDED = 2; // 2 aus 3
