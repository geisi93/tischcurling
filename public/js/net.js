import { Game, other } from '/shared/game.js';
import { chooseThrow } from '/shared/ai.js';
import { START_POS } from '/shared/config.js';

const clone = o => JSON.parse(JSON.stringify(o));

/** Tokens, die dieser Browser für ein Spiel schon bekommen hat (überlebt Fenster schließen). */
function knownTokens(code) {
  try { return JSON.parse(localStorage.getItem('tc_tokens_' + code) || '[]').filter(t => typeof t === 'string'); }
  catch { return []; }
}

/** Online über WebSocket, mit automatischem Wiederverbinden. */
export class OnlineTransport {
  constructor(handler) {
    this.handler = handler;
    this.queue = [];
    this.retry = 0;
    this.code = null;
    this.token = null;
    this.name = null;
    this.joined = false; // erst nach erfolgreichem Beitritt beim Wiederverbinden erneut beitreten
    this.open();
    setInterval(() => this.send({ t: 'ping' }), 25000);
  }

  open() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      this.retry = 0;
      this.handler({ t: 'conn', ok: true });
      if (this.tourCode) {
        this.ws.send(JSON.stringify({ t: 'tjoin', code: this.tourCode, token: this.tourToken, name: this.name }));
        this.queue = this.queue.filter(m => m.t !== 'tjoin' && m.t !== 'tcreate');
      }
      if (this.joined && this.code) {
        this.ws.send(JSON.stringify({ t: 'join', code: this.code, token: this.token, name: this.name }));
        this.queue = this.queue.filter(m => m.t !== 'join' && m.t !== 'create');
      }
      for (const m of this.queue) this.ws.send(JSON.stringify(m));
      this.queue = [];
    };
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'joined') {
        this.code = m.code; this.token = m.token; this.joined = true;
        // pro Tab speichern: zwei Tabs im selben Browser bleiben zwei Spieler
        // zusätzlich im Browser merken: Fenster zu und Link wieder auf -> gleicher Platz
        try {
          if (m.token) {
            sessionStorage.setItem('tc_token_' + m.code, m.token);
            const list = knownTokens(m.code).filter(t => t !== m.token);
            list.unshift(m.token);
            localStorage.setItem('tc_tokens_' + m.code, JSON.stringify(list.slice(0, 4)));
          }
        } catch {}
      }
      if (m.t === 'tjoined') {
        this.tourCode = m.code;
        if (m.token) {
          this.tourToken = m.token;
          try { localStorage.setItem('tc_ttoken_' + m.code, m.token); } catch {}
        }
      }
      if (m.t === 'kicked') this.dead = true;
      this.handler(m);
    };
    this.ws.onclose = () => {
      if (this.dead) return;
      this.handler({ t: 'conn', ok: false });
      const wait = Math.min(8000, 500 * 2 ** this.retry++);
      setTimeout(() => this.open(), wait);
    };
  }

  send(m) {
    if (m.t === 'create' || m.t === 'join' || m.t === 'tcreate' || m.t === 'tjoin') this.name = m.name;
    if (m.t === 'tjoin') {
      this.tourCode = String(m.code).toUpperCase();
      try { m.token = m.token || localStorage.getItem('tc_ttoken_' + this.tourCode) || undefined; } catch {}
      this.tourToken = m.token;
    }
    if (m.t === 'leaveRoom') { this.joined = false; this.code = null; this.token = null; }
    if (m.t === 'join') {
      this.code = String(m.code).toUpperCase();
      try { m.token = m.token || sessionStorage.getItem('tc_token_' + this.code) || undefined; } catch {}
      this.token = m.token;
      m.tokens = knownTokens(this.code);
    }
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'ping' && m.t !== 'drag') this.queue.push(m);
  }
}

/**
 * Lokales Spiel: zwei Menschen an einem Gerät oder Mensch gegen Computer (Sitz B).
 */
export class LocalTransport {
  constructor(handler, { names, ai = null }) {
    this.handler = handler;
    this.ai = ai; // null | 'easy' | 'medium' | 'hard'
    this.game = new Game();
    this.game.setPlayer('A', names[0]);
    this.game.setPlayer('B', names[1]);
    if (!ai) this.game.skipRps('A'); // zu zweit an einem Gerät: Spieler 1 wählt die Flasche direkt
    this.aiBusy = false;
    setTimeout(() => {
      this.emit({ t: 'joined', seat: 'A', local: true });
      this.pushState();
    });
  }

  emit(m) { this.handler(clone(m)); }
  pushState() { this.emit({ t: 'state', state: this.game.state }); }

  send(m) {
    const seat = m.seat || 'A';
    const g = this.game;
    try {
      if (m.t === 'rps') {
        const entry = g.rpsPick(seat, m.pick);
        if (entry) this.emit({ t: 'rpsResult', entry });
        this.pushState();
        if (this.ai && seat === 'A' && !entry) {
          const e2 = g.rpsPick('B', ['rock', 'paper', 'scissors'][Math.floor(Math.random() * 3)]);
          if (e2) this.emit({ t: 'rpsResult', entry: e2 });
          this.pushState();
        }
      } else if (m.t === 'color') {
        g.chooseColor(seat, m.color);
        this.pushState();
      } else if (m.t === 'throw') {
        this.emit({ t: 'throwResult', result: g.throw(seat, m.input) });
      } else if (m.t === 'rematch') {
        g.requestRematch('A');
        g.requestRematch('B');
        if (!this.ai) g.skipRps('A');
        this.pushState();
      }
    } catch (e) {
      this.emit({ t: 'error', msg: e.message });
    }
  }

  /** Vom Client aufgerufen, wenn alle Animationen fertig sind. */
  idle() {
    if (!this.ai || this.aiBusy) return;
    const s = this.game.state;
    if (s.phase === 'color' && s.chooser === 'B') {
      this.aiBusy = true;
      setTimeout(() => { this.aiBusy = false; this.send({ t: 'color', seat: 'B', color: 'orange' }); }, 900);
    } else if (s.phase === 'playing' && s.colors.B === s.round.turn) {
      this.aiBusy = true;
      this.aiThrow(s);
    }
  }

  aiThrow(s) {
    const color = s.round.turn;
    const t0 = performance.now();
    const shot = chooseThrow(s.bottles, color, this.ai);
    // Anschieben vorspielen
    const think = Math.max(0, 900 - (performance.now() - t0));
    setTimeout(() => {
      const dur = 650;
      const start = performance.now();
      const step = () => {
        const k = Math.min(1, (performance.now() - start) / dur);
        const e = k * k; // beschleunigen
        const back = { x: shot.x - shot.vx * 0.09, y: Math.max(0.06, shot.y - shot.vy * 0.09) };
        const from = k < 0.35 ? START_POS : back;
        const kk = k < 0.35 ? k / 0.35 : (k - 0.35) / 0.65;
        const to = k < 0.35 ? back : shot;
        const ee = k < 0.35 ? kk * (2 - kk) : kk * kk;
        this.emit({ t: 'drag', x: from.x + (to.x - from.x) * ee, y: from.y + (to.y - from.y) * ee, tilt: k > 0.35 ? 0.35 * e : 0, tx: shot.vx, ty: shot.vy });
        if (k < 1) requestAnimationFrame(step);
        else {
          this.aiBusy = false;
          this.send({ t: 'throw', seat: 'B', input: { kind: 'release', ...shot } });
        }
      };
      step();
    }, think);
  }
}

export { other };

/** Schusstraining: beliebig viele Würfe, Farbe frei wählbar, Tisch abräumen. */
export class PracticeTransport {
  constructor(handler) {
    this.handler = handler;
    this.color = 'yellow';
    this.game = new Game();
    this.game.setPlayer('A', 'Zitrone');
    this.game.setPlayer('B', 'Pfirsich');
    const s = this.game.state;
    s.colors = { A: 'yellow', B: 'orange' };
    this.game.startRound('main', 'yellow');
    s.round.perPlayer = 1e9;
    setTimeout(() => { this.emit({ t: 'joined', seat: 'A', local: true }); this.pushState(); });
  }

  emit(m) { this.handler(clone(m)); }
  pushState() { this.emit({ t: 'state', state: this.game.state }); }

  send(m) {
    const s = this.game.state;
    try {
      if (m.t === 'throw') {
        const r = this.game.throw(this.game.seatOfColor(this.color), m.input);
        s.round.turn = this.color;
        this.emit({ t: 'throwResult', result: r });
      } else if (m.t === 'practiceColor') {
        this.color = this.color === 'yellow' ? 'orange' : 'yellow';
        s.round.turn = this.color;
        this.pushState();
      } else if (m.t === 'practiceClear') {
        s.bottles = [];
        this.pushState();
      }
    } catch (e) {
      this.emit({ t: 'error', msg: e.message });
    }
  }
}
