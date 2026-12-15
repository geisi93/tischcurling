// Feuerwerk + goldenes Konfetti auf einem Canvas (für die Siegerehrung).
const COLORS = ['#ffd84a', '#fff3b0', '#f2761a', '#f4c81c', '#ff4d6d', '#7cf', '#b388ff', '#7dffa1'];

export class Fireworks {
  constructor(canvas, confettiCanvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.cc = confettiCanvas;
    this.cctx = confettiCanvas.getContext('2d');
    this.parts = [];
    this.rockets = [];
    this.confetti = [];
    this.running = false;
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = this.c.clientWidth; this.h = this.c.clientHeight;
    this.c.width = this.w * dpr; this.c.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cc.width = this.w * dpr; this.cc.height = this.h * dpr;
    this.cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.t0 = performance.now();
    this.last = this.t0;
    this.nextRocket = 0;
    // Startsalve
    for (let i = 0; i < 4; i++) setTimeout(() => this.running && this.burst(this.w * (0.2 + 0.6 * Math.random()), this.h * (0.15 + 0.3 * Math.random())), 250 + i * 220);
    for (let i = 0; i < 140; i++) this.addConfetti(true);
    const loop = now => {
      if (!this.running) return;
      this.step(Math.min(0.05, (now - this.last) / 1000), now);
      this.last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    window.removeEventListener('resize', this.onResize);
    this.parts = []; this.rockets = []; this.confetti = [];
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.cctx.clearRect(0, 0, this.w, this.h);
  }

  addConfetti(initial) {
    this.confetti.push({
      x: Math.random() * this.w, y: initial ? -Math.random() * this.h : -10,
      vy: 40 + Math.random() * 70, vx: (Math.random() - 0.5) * 30,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 8,
      s: 4 + Math.random() * 6, c: Math.random() < 0.7 ? COLORS[Math.floor(Math.random() * 2)] : COLORS[2 + Math.floor(Math.random() * 6)],
    });
  }

  launch() {
    const x = this.w * (0.1 + 0.8 * Math.random());
    this.rockets.push({ x, y: this.h, vx: (Math.random() - 0.5) * 60, vy: -(this.h * (0.9 + Math.random() * 0.45)), ty: this.h * (0.12 + 0.35 * Math.random()) });
  }

  burst(x, y) {
    const c1 = COLORS[Math.floor(Math.random() * COLORS.length)];
    const c2 = Math.random() < 0.5 ? '#ffd84a' : c1;
    const n = 70 + Math.floor(Math.random() * 50);
    const sp = 140 + Math.random() * 160;
    const ring = Math.random() < 0.3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.1;
      const v = ring ? sp : sp * (0.3 + Math.random() * 0.7);
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.45 + Math.random() * 0.5, c: i % 2 ? c1 : c2, px: x, py: y });
    }
  }

  step(dt, now) {
    const { ctx } = this;
    // Nachleuchten: Hintergrund nur teilweise löschen
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';

    if (now > this.nextRocket) {
      this.launch();
      if (Math.random() < 0.35) this.launch();
      this.nextRocket = now + 380 + Math.random() * 520;
    }

    for (const r of this.rockets) {
      r.px = r.x; r.py = r.y;
      r.vy += 380 * dt;
      r.x += r.vx * dt; r.y += r.vy * dt;
      ctx.strokeStyle = '#ffe9a0'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(r.px, r.py); ctx.lineTo(r.x, r.y); ctx.stroke();
      if (r.y <= r.ty || r.vy >= 0) { r.dead = true; this.burst(r.x, r.y); }
    }
    this.rockets = this.rockets.filter(r => !r.dead);

    for (const p of this.parts) {
      p.px = p.x; p.py = p.y;
      p.vx *= 1 - 1.6 * dt; p.vy *= 1 - 1.6 * dt;
      p.vy += 90 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.life -= p.decay * dt;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.strokeStyle = p.c; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(p.px, p.py); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    this.parts = this.parts.filter(p => p.life > 0);
    ctx.globalAlpha = 1;

    // Konfetti auf eigenem Canvas ohne Nachleuchten
    const cx = this.cctx;
    cx.clearRect(0, 0, this.w, this.h);
    if (this.confetti.length < 160) this.addConfetti(false);
    for (const k of this.confetti) {
      k.y += k.vy * dt; k.x += k.vx * dt + Math.sin(now / 400 + k.r) * 0.4; k.r += k.vr * dt;
      cx.save(); cx.translate(k.x, k.y); cx.rotate(k.r);
      cx.fillStyle = k.c; cx.fillRect(-k.s / 2, -k.s / 4, k.s, k.s / 2 * Math.abs(Math.cos(k.r * 2)) + 1);
      cx.restore();
    }
    this.confetti = this.confetti.filter(k => k.y < this.h + 20);
  }
}
