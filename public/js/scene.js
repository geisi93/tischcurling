import * as THREE from 'three';
import { TABLES, TABLE_W, TOTAL_L, LINE1_Y, VALID_Y, LINE2_Y, BAND_W, BIG_CIRCLE, SMALL_CIRCLES, BOTTLE_R, START_POS } from '/shared/config.js';
import { createBottle, setBottleOpacity } from './bottle.js';

export const H = 0.76; // Tischhöhe
export const toV3 = (x, y, h = H) => new THREE.Vector3(x, h, -y);

function canvasTex(w, h, draw, repeat) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  t.anisotropy = 8;
  return t;
}

function noise(g, w, h, n, alpha, light) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(${light ? '255,255,255' : '0,0,0'},${Math.random() * alpha})`;
    g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
}

export class TableScene {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdfe6ea);
    this.fogObj = new THREE.Fog(0xdfe6ea, 6, 14);
    this.scene.fog = this.fogObj;

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.02, 40);
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.camGoalPos = new THREE.Vector3();
    this.camGoalLook = new THREE.Vector3();
    this.camMode = 'aim';
    this.camFollow = null;
    this.setCamera('aim', true);

    this.bottles = new Map(); // id -> mesh
    this.anims = [];
    this.tableTop = new THREE.Plane(new THREE.Vector3(0, 1, 0), -H);
    this.raycaster = new THREE.Raycaster();

    this.buildRoom();
    this.buildTables();
    this.buildMarkings();
    this.buildLights();

    // Draufsicht auf den Zielbereich (Bild-im-Bild)
    const ix0 = -0.37, ix1 = 0.37, iy0 = VALID_Y - 0.04, iy1 = TOTAL_L + 0.02;
    this.insetAspect = (ix1 - ix0) / (iy1 - iy0);
    this.insetCam = new THREE.OrthographicCamera(ix0, ix1, (iy1 - iy0) / 2, -(iy1 - iy0) / 2, 0.1, 5);
    this.insetCam.position.set(0, H + 2, -(iy0 + iy1) / 2);
    this.insetCam.up.set(0, 0, -1);
    this.insetCam.lookAt(0, H, -(iy0 + iy1) / 2);
    this.insetVisible = false;
    this.insetFrame = document.getElementById('inset');
    if (this.insetFrame) this.insetFrame.style.aspectRatio = String(this.insetAspect);

    this.onFrame = null;
    this.last = performance.now();
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.tick());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Hochformat: breiteres Sichtfeld, damit der Tisch reinpasst
    this.camera.fov = w / h < 0.8 ? 68 : w / h < 1.2 ? 58 : 48;
    this.camera.updateProjectionMatrix();
  }

  buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9a88a, 1.1));
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
    sun.position.set(2.2, 4.5, 1.0);
    sun.target.position.set(0, H, -TOTAL_L / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = sun.shadow.camera;
    s.left = -2.3; s.right = 2.3; s.top = 2.3; s.bottom = -2.3; s.near = 1; s.far = 9;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.01;
    this.scene.add(sun, sun.target);
    const fill = new THREE.DirectionalLight(0xdde8ff, 0.5);
    fill.position.set(-3, 3, -4);
    this.scene.add(fill);
  }

  buildRoom() {
    // Linoleumboden
    const floorTex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#b9a27d'; g.fillRect(0, 0, w, h);
      noise(g, w, h, 9000, 0.09, false);
      noise(g, w, h, 4000, 0.08, true);
      g.strokeStyle = 'rgba(80,60,30,0.25)'; g.lineWidth = 2;
      for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(0, i * 128); g.lineTo(w, i * 128); g.stroke(); g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, h); g.stroke(); }
    }, [8, 8]);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.75 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -1.35);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Rückwand mit Tafel
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 4), new THREE.MeshStandardMaterial({ color: 0xf1ece0, roughness: 0.95 }));
    wall.position.set(0, 2, -5.2);
    this.scene.add(wall);
    const board = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.15, 0.04), new THREE.MeshStandardMaterial({
      map: canvasTex(1024, 368, (g, w, h) => {
        g.fillStyle = '#2f4a3a'; g.fillRect(0, 0, w, h);
        noise(g, w, h, 6000, 0.05, true);
        g.fillStyle = 'rgba(255,255,255,0.85)';
        g.font = '64px "Comic Sans MS", "Segoe Print", cursive';
        g.fillText('Tischcurling', 60, 110);
        g.font = '36px "Comic Sans MS", "Segoe Print", cursive';
        g.fillText('Gelb vs. Orange · 3 Züge · ▬ 2  ⊙ 5  ○ 10', 60, 190);
        g.fillText('Hausübung: keine 😎', 60, 260);
      }),
      roughness: 0.9,
    }));
    board.position.set(0, 1.55, -5.15);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1.25, 0.03), new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.7 }));
    frame.position.set(0, 1.55, -5.18);
    this.scene.add(frame, board);
    // Sockelleiste
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(16, 0.08, 0.02), new THREE.MeshStandardMaterial({ color: 0x6c5a42 }));
    skirt.position.set(0, 0.04, -5.19);
    this.scene.add(skirt);

    // Ein paar Sessel an der Seite für Atmosphäre
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x3b6ea8, roughness: 0.6 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.7, roughness: 0.35 });
    const chair = (x, z, rot) => {
      const c = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.4), chairMat); seat.position.y = 0.45;
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.025), chairMat); back.position.set(0, 0.72, -0.19);
      c.add(seat, back);
      for (const [lx, lz] of [[-0.18, -0.17], [0.18, -0.17], [-0.18, 0.17], [0.18, 0.17]]) {
        const l = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.45), steel); l.position.set(lx, 0.225, lz); c.add(l);
      }
      c.traverse(o => { o.castShadow = true; });
      c.position.set(x, 0, z); c.rotation.y = rot;
      this.scene.add(c);
    };
    chair(-0.85, -0.6, Math.PI / 2 + 0.2);
    chair(0.9, -1.9, -Math.PI / 2 - 0.1);
    chair(-0.9, -2.6, Math.PI / 2 - 0.15);
  }

  buildTables() {
    const topTex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#d9d3c3'; g.fillRect(0, 0, w, h);
      noise(g, w, h, 14000, 0.05, false);
      noise(g, w, h, 6000, 0.06, true);
      // ein paar Kritzeleien und Kratzer
      g.strokeStyle = 'rgba(40,40,90,0.18)'; g.lineWidth = 2;
      for (let i = 0; i < 6; i++) { g.beginPath(); const x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 80, y + (Math.random() - 0.5) * 30); g.stroke(); }
    });
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0x8d6b48, roughness: 0.6 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0x4c5560, metalness: 0.6, roughness: 0.4 });
    TABLES.forEach((t, i) => {
      const w = t.x1 - t.x0, l = t.y1 - t.y0;
      const cx = (t.x0 + t.x1) / 2, cy = (t.y0 + t.y1) / 2;
      const tex = topTex.clone(); tex.needsUpdate = true; tex.rotation = i * 1.3; tex.center.set(0.5, 0.5);
      const topMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
      const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.022, l), [edgeMat, edgeMat, topMat, edgeMat, edgeMat, edgeMat]);
      top.position.set(cx, H - 0.011, -cy);
      top.receiveShadow = true; top.castShadow = true;
      this.scene.add(top);
      // Zarge und Beine
      const apron = new THREE.Mesh(new THREE.BoxGeometry(w - 0.08, 0.06, l - 0.08), legMat);
      apron.position.set(cx, H - 0.06, -cy);
      apron.castShadow = true;
      this.scene.add(apron);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, H - 0.03, 0.03), legMat);
        leg.position.set(cx + dx * (w / 2 - 0.05), (H - 0.03) / 2, -(cy + dy * (l / 2 - 0.05)));
        leg.castShadow = true;
        this.scene.add(leg);
      }
    });
  }

  buildMarkings() {
    const red = new THREE.MeshStandardMaterial({ color: 0xd8141c, roughness: 0.6 });
    const tape = (y, t, w = 0.018) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(t.x1 - t.x0, 0.0012, w), red);
      m.position.set((t.x0 + t.x1) / 2, H + 0.0006, -(y + w / 2));
      m.receiveShadow = true;
      this.scene.add(m);
    };
    tape(LINE1_Y, TABLES[0]);
    tape(VALID_Y, TABLES[2]);
    // 2-Punkte-Band: rote Randlinien, dazwischen schraffiert
    const t2 = TABLES[2];
    tape(LINE2_Y, t2, 0.008);
    tape(LINE2_Y + BAND_W - 0.008, t2, 0.008);
    // Kreuzschraffur (symmetrisch, damit das Band nicht optisch schief wirkt);
    // Canvas im Seitenverhältnis des Bands, damit die Linien echte 45° haben.
    const bw = t2.x1 - t2.x0, bh = BAND_W - 0.016;
    const hatch = canvasTex(1024, Math.round(1024 * bh / bw), (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.strokeStyle = '#d8141c';
      g.lineWidth = 3.5;
      for (let x = -h; x < w + h; x += 26) {
        g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke();
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke();
      }
    });
    const band = new THREE.Mesh(new THREE.PlaneGeometry(t2.x1 - t2.x0, BAND_W - 0.016),
      new THREE.MeshStandardMaterial({ map: hatch, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }));
    band.rotation.x = -Math.PI / 2;
    band.position.set((t2.x0 + t2.x1) / 2, H + 0.0007, -(LINE2_Y + BAND_W / 2));
    band.receiveShadow = true;
    this.scene.add(band);
    const marker = new THREE.MeshStandardMaterial({ color: 0xcc1a20, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const c of [BIG_CIRCLE, ...SMALL_CIRCLES]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(c.r - 0.004, c.r + 0.004, 64), marker);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(c.x, H + 0.0007, -c.y);
      ring.receiveShadow = true;
      this.scene.add(ring);
    }
    // dezente Markierung der Startposition
    const dot = new THREE.Mesh(new THREE.RingGeometry(BOTTLE_R + 0.002, BOTTLE_R + 0.005, 40),
      new THREE.MeshBasicMaterial({ color: 0x777777, transparent: true, opacity: 0.35 }));
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(START_POS.x, H + 0.0005, -START_POS.y);
    this.scene.add(dot);
  }

  // ---------- Kamera ----------
  setCamera(mode, instant = false, follow = null) {
    this.camMode = mode;
    this.camFollow = follow;
    this.updateCamGoal();
    if (instant) { this.camPos.copy(this.camGoalPos); this.camLook.copy(this.camGoalLook); }
  }

  updateCamGoal() {
    const portrait = this.camera.aspect < 0.8;
    switch (this.camMode) {
      case 'aim':
        this.camGoalPos.set(0, H + (portrait ? 1.05 : 0.82), portrait ? 0.95 : 0.52);
        this.camGoalLook.set(0, H, -TOTAL_L * (portrait ? 0.46 : 0.54));
        break;
      case 'follow': {
        const f = this.camFollow?.position;
        const z = f ? f.z : -1;
        const zc = Math.max(-(TOTAL_L - 0.65), Math.min(-0.2, z));
        this.camGoalPos.set(0, H + 0.62, zc + (portrait ? 1.0 : 0.8));
        this.camGoalLook.set(0, H, zc - 0.6);
        break;
      }
      case 'house':
        this.camGoalPos.set(0, H + (portrait ? 1.25 : 0.85), -TOTAL_L + (portrait ? 1.35 : 1.15));
        this.camGoalLook.set(0, H, -TOTAL_L + 0.3);
        break;
      case 'top':
        this.camGoalPos.set(0, H + (portrait ? 3.5 : 2.2), -TOTAL_L / 2 + 0.01);
        this.camGoalLook.set(0, H, -TOTAL_L / 2);
        break;
    }
  }

  // Zeiger -> Punkt auf der Tischplatte (in Spielkoordinaten)
  pointerToTable(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.tableTop, p)) return null;
    return { x: p.x, y: -p.z };
  }

  project(x, y, h) {
    const v = toV3(x, y, H + h).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: (v.x + 1) / 2 * r.width + r.left, y: (1 - v.y) / 2 * r.height + r.top, visible: v.z < 1 };
  }

  // ---------- Flaschen ----------
  addBottle(id, color, x, y) {
    let m = this.bottles.get(id);
    if (!m) {
      m = createBottle(color);
      m.userData.color = color;
      this.scene.add(m);
      this.bottles.set(id, m);
    }
    m.position.copy(toV3(x, y));
    m.quaternion.identity();
    setBottleOpacity(m, 1);
    m.visible = true;
    return m;
  }

  removeBottle(id) {
    const m = this.bottles.get(id);
    if (!m) return;
    this.scene.remove(m);
    this.bottles.delete(id);
  }

  // Tisch exakt auf eine Liste stehender Flaschen setzen
  syncBottles(list) {
    const keep = new Set(list.map(b => b.id));
    for (const id of [...this.bottles.keys()]) if (!keep.has(id) && id !== 'hand') this.removeBottle(id);
    for (const b of list) this.addBottle(b.id, b.color, b.x, b.y);
  }

  // Flasche zum Anschieben (id 'hand')
  setHand(color, x, y, tilt = 0, tx = 0, ty = 1) {
    let m = this.bottles.get('hand');
    if (m && m.userData.color !== color) { this.removeBottle('hand'); m = null; }
    if (!color) { if (m) this.removeBottle('hand'); return null; }
    m = this.addBottle('hand', color, x, y);
    if (tilt > 0.001) {
      // Neigung gegen die Beschleunigungsrichtung (Trägheit)
      // Kopf neigt sich entgegen der Beschleunigung (tx,ty); in three: -(tx,0,-ty)
      const lean = new THREE.Vector3(-tx, 0, ty);
      if (lean.lengthSq() < 1e-9) lean.set(0, 0, 1);
      const axis = new THREE.Vector3(0, 1, 0).cross(lean.normalize()).normalize();
      const ang = Math.min(1, tilt) * 0.32;
      m.quaternion.setFromAxisAngle(axis, ang);
    }
    return m;
  }

  /**
   * Spielt einen simulierten Wurf ab.
   * frames: [[t, [[id,x,y],...]],...], events: tip/fall
   */
  playThrow(thrownId, color, frames, events, onDone) {
    const hand = this.bottles.get('hand');
    if (hand) { this.bottles.delete('hand'); this.bottles.set(thrownId, hand); hand.userData.color = color; }
    else {
      const p = frames[0][1].find(q => q[0] === thrownId) || [thrownId, 0, 0.1];
      this.addBottle(thrownId, color, p[1], p[2]);
    }
    const thrownMesh = this.bottles.get(thrownId);
    if (this.allowFollow !== false) this.setCamera('follow', false, thrownMesh);

    const evById = new Map(events.map(e => [e.id, e]));
    const duration = frames[frames.length - 1][0];
    const fallTail = events.length ? Math.max(...events.map(e => e.t)) + 1.3 : 0;
    const total = Math.max(duration, fallTail) + 0.25;
    let fi = 0;
    const anim = {
      t: 0,
      step: dt => {
        anim.t += dt;
        const t = anim.t;
        while (fi < frames.length - 2 && frames[fi + 1][0] <= t) fi++;
        const f0 = frames[fi], f1 = frames[Math.min(fi + 1, frames.length - 1)];
        const span = f1[0] - f0[0];
        const a = span > 0 ? Math.min(1, Math.max(0, (t - f0[0]) / span)) : 1;
        const p1 = new Map(f1[1].map(p => [p[0], p]));
        for (const [id, x0, y0] of f0[1]) {
          const ev = evById.get(id);
          if (ev && t >= ev.t) continue;
          const q = p1.get(id);
          const x = q ? x0 + (q[1] - x0) * a : x0, y = q ? y0 + (q[2] - y0) * a : y0;
          const m = this.bottles.get(id);
          if (m) { m.position.copy(toV3(x, y)); m.quaternion.identity(); }
        }
        for (const ev of events) if (t >= ev.t) this.animateDown(ev, t - ev.t);
        if (this.camMode === 'follow' && thrownMesh && !(evById.get(thrownId) && t > evById.get(thrownId).t + 0.6)) this.camFollow = thrownMesh;
        if (t >= total) {
          for (const ev of events) this.removeBottle(ev.id);
          this.camFollow = null;
          onDone && onDone();
          return false;
        }
        return true;
      },
    };
    this.anims.push(anim);
  }

  // Umfallen bzw. vom Tisch fallen, tau = Sekunden seit dem Ereignis
  animateDown(ev, tau) {
    const m = this.bottles.get(ev.id);
    if (!m) return;
    const dir = new THREE.Vector3(ev.dx, 0, -ev.dy);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    const axis = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const v = Math.hypot(ev.vx, ev.vy);
    // Weiterrutschen mit Abbremsen
    const slideT = Math.min(tau, v / 1.8);
    const slide = v * slideT - 0.9 * slideT * slideT;
    const vdir = v > 0 ? new THREE.Vector3(ev.vx / v, 0, -ev.vy / v) : dir;
    const base = toV3(ev.x, ev.y).addScaledVector(vdir, slide);
    let drop = 0;
    let ang;
    if (ev.type === 'tip') {
      ang = Math.min(Math.PI / 2, 0.6 * tau + 9 * tau * tau);
    } else {
      ang = Math.min(Math.PI * 1.4, 7 * tau * tau + 3 * tau);
      drop = Math.min(H, 4.9 * tau * tau);
    }
    const q = new THREE.Quaternion().setFromAxisAngle(axis, ang);
    // Drehung um die Bodenkante in Kipprichtung
    const pivot = base.clone().addScaledVector(dir, BOTTLE_R);
    const off = base.clone().sub(pivot).applyQuaternion(q);
    m.position.copy(pivot).add(off);
    m.position.y -= drop;
    if (ang >= Math.PI / 2 - 0.01 && ev.type === 'tip') m.position.y = Math.max(m.position.y, H + BOTTLE_R * 0.9);
    m.quaternion.copy(q);
    setBottleOpacity(m, Math.max(0, 1 - Math.max(0, tau - 0.7) / 0.6));
  }

  // Flasche kippt beim Anschieben um
  tipHand(pos, dx, dy) {
    const m = this.bottles.get('hand');
    if (!m) return Promise.resolve();
    this.bottles.delete('hand');
    const id = 'tipped' + Math.random();
    this.bottles.set(id, m);
    const ev = { id, type: 'tip', x: pos.x, y: pos.y, vx: 0, vy: 0, dx, dy };
    return new Promise(res => {
      const a = { t: 0, step: dt => {
        a.t += dt;
        this.animateDown(ev, a.t);
        if (a.t > 1.4) { this.removeBottle(id); res(); return false; }
        return true;
      } };
      this.anims.push(a);
    });
  }

  // Übertreten: Flasche blinkt rot und verschwindet
  flashHand() {
    const m = this.bottles.get('hand');
    if (!m) return Promise.resolve();
    return new Promise(res => {
      const a = { t: 0, step: dt => {
        a.t += dt;
        setBottleOpacity(m, Math.floor(a.t * 8) % 2 ? 0.25 : 1);
        if (a.t > 1.0) { this.removeBottle('hand'); res(); return false; }
        return true;
      } };
      this.anims.push(a);
    });
  }

  tick() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.anims = this.anims.filter(a => a.step(dt));
    this.updateCamGoal();
    const k = 1 - Math.pow(0.02, dt);
    this.camPos.lerp(this.camGoalPos, k);
    this.camLook.lerp(this.camGoalLook, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.onFrame && this.onFrame(dt);
    this.renderer.render(this.scene, this.camera);
    this.renderInset();
  }

  renderInset() {
    const show = this.insetVisible && this.camMode !== 'house' && this.camMode !== 'top';
    if (this.insetFrame) this.insetFrame.classList.toggle('hidden', !show);
    if (!show) return;
    const r = this.insetFrame.getBoundingClientRect();
    const cw = this.renderer.domElement.clientHeight;
    const w = r.width - 6, h = w / this.insetAspect;
    const x = r.left + 3, y = cw - (r.top + 3) - h;
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(x, y, w, h);
    this.renderer.setScissor(x, y, w, h);
    this.scene.fog = null;
    this.renderer.render(this.scene, this.insetCam);
    this.scene.fog = this.fogObj;
    this.renderer.setScissorTest(false);
    const W = this.renderer.domElement.clientWidth;
    this.renderer.setViewport(0, 0, W, cw);
  }
}
