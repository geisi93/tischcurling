import * as THREE from 'three';
import { BOTTLE_R } from '/shared/config.js';

// Optik angelehnt an 0,5-l-Eistee-Flaschen – ohne Markenlogo.
export const COLORS = {
  yellow: { cap: 0xffd21f, label: '#f6cf1d', label2: '#fff6b0', labelDark: '#d99a0e', ink: '#6b3a00', liquid: 0xd8902a, liquidTint: 0xffdc96, name: 'Zitrone' },
  orange: { cap: 0xff7413, label: '#f5862a', label2: '#ffd6a6', labelDark: '#c9501a', ink: '#6a1e00', liquid: 0xd87a2a, liquidTint: 0xffc894, name: 'Pfirsich' },
};

const R = BOTTLE_R;
// Kurviges Profil wie die klassischen 0,5-l-Eistee-Flaschen: runder Unterbauch mit Zierrillen,
// deutliche Taille fürs Etikett, zweiter Bauch, runde Schulter und breiter Hals für die große Kappe.
const KEYS = [
  [0.000, 0.00], [0.0012, 0.62], [0.004, 0.90], [0.010, 1.00], [0.040, 1.00],
  [0.062, 0.85], [0.088, 0.82], [0.112, 0.85], [0.134, 1.00], [0.147, 1.00],
  [0.167, 0.86], [0.181, 0.66], [0.188, 0.60],
];
function bodyR(h) {
  for (let i = 1; i < KEYS.length; i++) {
    const [h0, r0] = KEYS[i - 1], [h1, r1] = KEYS[i];
    if (h <= h1) {
      const t = (h - h0) / (h1 - h0);
      const k = (1 - Math.cos(Math.PI * t)) / 2; // weiche S-Kurve
      let r = r0 + (r1 - r0) * k;
      // Zierrillen im Unterbauch
      for (const g of [0.019, 0.027, 0.035]) r -= 0.035 * Math.exp(-(((h - g) / 0.0012) ** 2));
      return r * R;
    }
  }
  return KEYS[KEYS.length - 1][1] * R;
}
const NECK_R = 0.60 * R;
const PROFILE = (() => {
  const p = [[0, 0.003]];
  for (let h = 0; h <= 0.188; h += 0.001) p.push([bodyR(h), h]);
  p.push([NECK_R, 0.1885], [NECK_R * 1.12, 0.189], [NECK_R * 1.12, 0.191], [NECK_R, 0.1915], [NECK_R, 0.197], [NECK_R * 0.9, 0.197]);
  return p;
})();
const LABEL_Y0 = 0.064, LABEL_Y1 = 0.112;
const FILL_H = 0.118; // knapp über dem Etikett
const CAP_R = 0.0205, CAP_H = 0.021, CAP_Y = 0.196;

function radiusAt(h) {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r0, h0] = PROFILE[i - 1], [r1, h1] = PROFILE[i];
    if (h >= h0 && h <= h1 && h1 > h0) return r0 + (r1 - r0) * (h - h0) / (h1 - h0);
  }
  return R;
}

const labelCache = {};
function labelTexture(color) {
  if (labelCache[color]) return labelCache[color];
  const c = COLORS[color];
  const W = 1024, Hh = 256;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = Hh;
  const g = cv.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, Hh);
  grd.addColorStop(0, c.label2); grd.addColorStop(0.45, c.label); grd.addColorStop(1, c.labelDark);
  g.fillStyle = grd; g.fillRect(0, 0, W, Hh);

  const leaf = (x, y, s, rot) => {
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = '#2f8a2a';
    g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(0, -s * 0.55, s, 0); g.quadraticCurveTo(0, s * 0.55, -s, 0); g.fill();
    g.strokeStyle = '#a7d98a'; g.lineWidth = 2; g.beginPath(); g.moveTo(-s * 0.9, 0); g.lineTo(s * 0.9, 0); g.stroke();
    g.restore();
  };
  const lemonSlice = (x, y, r) => {
    g.fillStyle = '#f2d21b'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fffbd0'; g.beginPath(); g.arc(x, y, r * 0.86, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffe94d';
    for (let i = 0; i < 8; i++) {
      const a0 = i * Math.PI / 4 + 0.07, a1 = (i + 1) * Math.PI / 4 - 0.07;
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, r * 0.78, a0, a1); g.closePath(); g.fill();
    }
  };
  const peach = (x, y, r) => {
    const pg = g.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
    pg.addColorStop(0, '#ffe0b0'); pg.addColorStop(0.55, '#ff9a4a'); pg.addColorStop(1, '#d9452b');
    g.fillStyle = pg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(160,40,20,0.45)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(x, y - r * 0.95); g.quadraticCurveTo(x - r * 0.35, y, x, y + r * 0.9); g.stroke();
  };

  for (const off of [0, W / 2]) {
    leaf(off + 395, 62, 34, -0.6);
    leaf(off + 445, 56, 26, 0.5);
    if (color === 'yellow') { lemonSlice(off + 420, 150, 54); lemonSlice(off + 368, 200, 30); }
    else peach(off + 420, 152, 58);
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.font = '900 74px "Arial Black", "Trebuchet MS", Arial, sans-serif';
    g.lineWidth = 10; g.strokeStyle = c.ink;
    g.strokeText('EISTEE', off + 180, 118);
    g.fillStyle = '#ffffff'; g.fillText('EISTEE', off + 180, 118);
    g.font = 'italic bold 46px "Trebuchet MS", Arial, sans-serif';
    g.fillStyle = c.ink; g.fillText(c.name, off + 180, 176);
    g.font = '22px Arial, sans-serif';
    g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillText('Schwarztee · 0,5 l', off + 180, 214);
  }
  g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(0, 0, W, 5);
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, Hh - 5, W, 5);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  labelCache[color] = tex;
  return tex;
}

let shared = null;
function sharedParts() {
  if (shared) return shared;
  const shell = new THREE.LatheGeometry(PROFILE.map(([r, h]) => new THREE.Vector2(r, h)), 48);

  const liquidPts = [];
  for (const [r, h] of PROFILE) if (h <= FILL_H) liquidPts.push(new THREE.Vector2(Math.max(0, r - 0.0012), Math.max(0.0025, h)));
  liquidPts.push(new THREE.Vector2(radiusAt(FILL_H) - 0.0012, FILL_H), new THREE.Vector2(0, FILL_H));
  const liquid = new THREE.LatheGeometry(liquidPts, 36);

  // Etikett folgt der Taille; gleichmäßige Höhenschritte für saubere UVs
  const labelPts = [];
  for (let i = 0; i <= 16; i++) {
    const h = LABEL_Y0 + (LABEL_Y1 - LABEL_Y0) * i / 16;
    labelPts.push(new THREE.Vector2(radiusAt(h) + 0.0005, h));
  }
  const label = new THREE.LatheGeometry(labelPts, 48);

  // gerippter Schraubverschluss
  const cap = new THREE.CylinderGeometry(CAP_R, CAP_R * 1.01, CAP_H, 56);
  const pos = cap.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > CAP_R * 0.95) {
      const a = Math.atan2(z, x);
      const k = 1 + 0.025 * (Math.cos(a * 36) > 0 ? 1 : -1);
      pos.setX(i, x * k); pos.setZ(i, z * k);
    }
  }
  cap.computeVertexNormals();
  const capTop = new THREE.CylinderGeometry(CAP_R * 0.93, CAP_R, 0.0016, 56);

  const shellMat = new THREE.MeshPhysicalMaterial({
    color: 0xeaf6ff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.16,
    clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide, depthWrite: false,
  });
  shared = { shell, liquid, label, cap, capTop, shellMat };
  return shared;
}

export function createBottle(color) {
  const p = sharedParts();
  const c = COLORS[color];
  const g = new THREE.Group();

  // Klarer Tee: Licht geht durch und wird bernsteinfarben gefiltert
  const liquid = new THREE.Mesh(p.liquid, new THREE.MeshPhysicalMaterial({
    color: c.liquidTint, roughness: 0.04, metalness: 0, transmission: 0.92, thickness: 0.05, ior: 1.34,
    attenuationColor: new THREE.Color(c.liquid), attenuationDistance: 0.05, transparent: true, opacity: 1,
    specularIntensity: 0.6,
  }));
  liquid.castShadow = true;
  g.add(liquid);

  const label = new THREE.Mesh(p.label, new THREE.MeshStandardMaterial({ map: labelTexture(color), roughness: 0.4, transparent: true }));
  label.castShadow = true;
  g.add(label);

  const shell = new THREE.Mesh(p.shell, p.shellMat.clone());
  shell.renderOrder = 2;
  g.add(shell);

  const capMat = new THREE.MeshStandardMaterial({ color: c.cap, roughness: 0.35 });
  const cap = new THREE.Mesh(p.cap, capMat);
  cap.position.y = CAP_Y + CAP_H / 2;
  cap.castShadow = true;
  g.add(cap);
  const capTop = new THREE.Mesh(p.capTop, capMat);
  capTop.position.y = CAP_Y + CAP_H + 0.0008;
  g.add(capTop);

  g.userData.materials = [liquid.material, label.material, shell.material, capMat];
  g.userData.baseOpacity = g.userData.materials.map(m => m.opacity);
  return g;
}

export function setBottleOpacity(g, f) {
  g.userData.materials.forEach((m, i) => {
    m.transparent = true;
    m.opacity = g.userData.baseOpacity[i] * f;
    m.depthWrite = f > 0.99 && i !== 2;
  });
}
