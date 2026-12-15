import { LINE1_Y, PUSH, BOTTLE_R, TABLES, START_POS } from '/shared/config.js';

const T0 = TABLES[0];

/**
 * Anschieben der Flasche mit Maus oder Finger.
 * Callbacks: onMove({x,y,tilt,tx,ty,speed}), onRelease({x,y,vx,vy}), onFoul(reason)
 */
export class PushController {
  constructor(scene, canvas, cb) {
    this.scene = scene;
    this.canvas = canvas;
    this.cb = cb;
    this.enabled = false;
    this.dragging = false;
    this.pos = { ...START_POS };
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    canvas.addEventListener('pointerup', e => this.up(e));
    canvas.addEventListener('pointercancel', e => this.up(e));
  }

  enable(color) {
    this.enabled = true;
    this.color = color;
    this.pos = { ...START_POS };
    this.dragging = false;
  }

  disable() {
    this.enabled = false;
    this.dragging = false;
  }

  reset() {
    this.samples = [];
    this.vels = [];
    this.accel = 0;
    this.accDir = { x: 0, y: 1 };
  }

  down(e) {
    if (!this.enabled || this.dragging) return;
    const p = this.scene.pointerToTable(e.clientX, e.clientY);
    if (!p) return;
    // Greifen: in der Nähe der Flasche (großzügig, v. a. am Handy)
    if (Math.hypot(p.x - this.pos.x, p.y - this.pos.y) > 0.12) return;
    this.dragging = true;
    this.offset = { x: this.pos.x - p.x, y: this.pos.y - p.y };
    this.reset();
    this.addSample(e.timeStamp, this.pos.x, this.pos.y);
    this.canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  move(e) {
    if (!this.dragging) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const p = this.scene.pointerToTable(ev.clientX, ev.clientY);
      if (!p) continue;
      const x = Math.max(T0.x0 + BOTTLE_R, Math.min(T0.x1 - BOTTLE_R, p.x + this.offset.x));
      const y = Math.max(BOTTLE_R, p.y + this.offset.y);
      this.pos = { x, y };
      this.addSample(ev.timeStamp || e.timeStamp, x, y);
      if (!this.dragging) return;
    }
    if (this.pos.y > LINE1_Y) {
      // Mit Schwung über die Linie: die Hand lässt automatisch an der Linie los (nachsichtig).
      // Nur wer langsam drüberschiebt, macht einen Fehler.
      const last = this.samples[this.samples.length - 1];
      const v = this.velocityAt(last.t, 45);
      if (v && v.vy >= PUSH.autoReleaseSpeed) {
        this.pos = { x: this.pos.x, y: LINE1_Y - 0.001 };
        this.dragging = false;
        return this.release(v);
      }
      return this.foul('line');
    }
    this.emitMove();
  }

  addSample(t, x, y) {
    const s = this.samples;
    s.push({ t, x, y });
    while (s.length > 2 && t - s[0].t > 250) s.shift();
    const v = this.velocityAt(t, 45);
    if (!v) return;
    this.vels.push({ t, ...v });
    while (this.vels.length > 2 && t - this.vels[0].t > 250) this.vels.shift();
    // Beschleunigung über ~70 ms
    const old = this.vels.find(q => t - q.t <= 70) || this.vels[0];
    const dt = (t - old.t) / 1000;
    if (dt > 0.02) {
      const ax = (v.vx - old.vx) / dt, ay = (v.vy - old.vy) / dt;
      const a = Math.hypot(ax, ay);
      this.accel = this.accel * 0.6 + a * 0.4;
      if (a > 0.5) this.accDir = { x: ax / a, y: ay / a };
      if (this.accel > PUSH.tipAccel) this.foul('pushTip');
    }
  }

  // Geschwindigkeit aus den Samples der letzten `win` ms
  velocityAt(t, win) {
    const s = this.samples;
    if (s.length < 2) return null;
    const last = s[s.length - 1];
    let first = s[0];
    for (let i = s.length - 1; i >= 0; i--) { first = s[i]; if (last.t - s[i].t >= win) break; }
    const dt = (last.t - first.t) / 1000;
    if (dt <= 0.005) return null;
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }

  emitMove() {
    const v = this.velocityAt(performance.now(), 45) || { vx: 0, vy: 0 };
    this.cb.onMove({
      x: this.pos.x, y: this.pos.y, tilt: this.accel / PUSH.tipAccel,
      tx: this.accDir.x, ty: this.accDir.y, speed: Math.hypot(v.vx, v.vy),
    });
  }

  up(e) {
    if (!this.dragging) return;
    this.dragging = false;
    const last = this.samples[this.samples.length - 1];
    // Hand stand zuletzt still -> nur hingestellt
    const stale = e.timeStamp - last.t > 70;
    const v = stale ? null : this.velocityAt(last.t, 45);
    const speed = v ? Math.hypot(v.vx, v.vy) : 0;
    if (speed < PUSH.minThrowSpeed) {
      this.accel = 0;
      this.emitMove();
      return;
    }
    this.release(v);
  }

  release(v) {
    const speed = Math.hypot(v.vx, v.vy);
    this.enabled = false;
    const eff = Math.max(0.05, PUSH.assistCenter + (speed - PUSH.assistCenter) * PUSH.assistFactor);
    const k = eff / speed;
    this.cb.onRelease({ x: this.pos.x, y: this.pos.y, vx: v.vx * k, vy: v.vy * k });
  }

  foul(reason) {
    if (!this.dragging) return;
    this.dragging = false;
    this.enabled = false;
    this.cb.onFoul(reason, { x: this.pos.x, y: this.pos.y, dx: this.accDir.x, dy: this.accDir.y });
  }
}
