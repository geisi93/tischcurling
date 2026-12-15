import { LINE1_Y, THROWS_MAIN, THROWS_TIEBREAK, RPS_WINS_NEEDED } from './config.js';
import { onTable, behindLine2, scoreBottles } from './geometry.js';
import { simulate } from './physics.js';

export const SEATS = ['A', 'B'];
export const other = s => (s === 'A' ? 'B' : 'A');
export const otherColor = c => (c === 'yellow' ? 'orange' : 'yellow');
const RPS_BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

/**
 * Spiellogik ohne Netzwerk. Wird vom Server und vom lokalen Modus benutzt.
 * Alle Methoden werfen Error mit deutscher Meldung bei ungültigen Aktionen.
 */
export class Game {
  constructor() {
    this.picks = { A: null, B: null }; // geheime Schere-Stein-Papier-Wahl
    this.s = {
      phase: 'waiting',
      players: { A: null, B: null },
      rps: { wins: { A: 0, B: 0 }, picked: { A: false, B: false }, history: [] },
      chooser: null,
      colors: null,
      round: null,
      bottles: [],
      nextId: 1,
      history: [],
      lastScore: null,
      winner: null,
      rematch: { A: false, B: false },
      tiebreaks: 0,
    };
  }

  get state() { return this.s; }

  setPlayer(seat, name) {
    this.s.players[seat] = { name: String(name || (seat === 'A' ? 'Spieler 1' : 'Spieler 2')).slice(0, 20), connected: true };
    if (this.s.phase === 'waiting' && this.s.players.A && this.s.players.B) this.s.phase = 'rps';
  }

  setConnected(seat, connected) {
    if (this.s.players[seat]) this.s.players[seat].connected = connected;
  }

  seatOfColor(color) {
    return this.s.colors.A === color ? 'A' : 'B';
  }

  rpsPick(seat, pick) {
    if (this.s.phase !== 'rps') throw new Error('Gerade wird nicht Schere-Stein-Papier gespielt.');
    if (!RPS_BEATS[pick]) throw new Error('Ungültige Wahl.');
    if (this.picks[seat]) throw new Error('Du hast schon gewählt.');
    this.picks[seat] = pick;
    this.s.rps.picked[seat] = true;
    if (!this.picks.A || !this.picks.B) return null;

    const a = this.picks.A, b = this.picks.B;
    const winner = a === b ? null : RPS_BEATS[a] === b ? 'A' : 'B';
    const entry = { A: a, B: b, winner };
    this.s.rps.history.push(entry);
    if (winner) this.s.rps.wins[winner]++;
    this.picks = { A: null, B: null };
    this.s.rps.picked = { A: false, B: false };
    if (winner && this.s.rps.wins[winner] >= RPS_WINS_NEEDED) {
      this.s.phase = 'color';
      this.s.chooser = winner;
    }
    return entry;
  }

  /** Ohne Schere-Stein-Papier direkt zur Farbwahl (lokal zu zweit an einem Gerät). */
  skipRps(chooser = 'A') {
    if (this.s.phase !== 'rps') return;
    this.s.phase = 'color';
    this.s.chooser = chooser;
  }

  chooseColor(seat, color) {
    if (this.s.phase !== 'color') throw new Error('Gerade wird keine Farbe gewählt.');
    if (seat !== this.s.chooser) throw new Error('Der Gewinner von Schere-Stein-Papier wählt.');
    if (color !== 'yellow' && color !== 'orange') throw new Error('Ungültige Farbe.');
    this.s.colors = { [seat]: color, [other(seat)]: otherColor(color) };
    this.s.history = [];
    this.s.tiebreaks = 0;
    this.s.winner = null;
    this.startRound('main', 'yellow');
  }

  startRound(kind, starter) {
    const per = kind === 'main' ? THROWS_MAIN : THROWS_TIEBREAK;
    this.s.phase = 'playing';
    this.s.bottles = [];
    this.s.lastScore = null;
    this.s.round = { kind, number: kind === 'main' ? 0 : this.s.tiebreaks, perPlayer: per, starter, turn: starter, thrown: { yellow: 0, orange: 0 } };
  }

  /**
   * input: { kind:'release', x, y, vx, vy } oder { kind:'foul', reason:'line'|'pushTip' }
   */
  throw(seat, input) {
    const s = this.s;
    if (s.phase !== 'playing') throw new Error('Es wird gerade nicht gespielt.');
    const color = s.colors[seat];
    if (s.round.turn !== color) throw new Error('Du bist nicht dran.');

    const id = s.nextId++;
    const before = s.bottles.map(b => ({ ...b }));
    const result = { seat, color, id, valid: false, reason: null, sim: null, before, knockedOut: [], roundEnd: null };

    let release = null;
    if (input && input.kind === 'release') {
      const x = Number(input.x), y = Number(input.y), vx = Number(input.vx), vy = Number(input.vy);
      if (![x, y, vx, vy].every(Number.isFinite)) throw new Error('Ungültiger Wurf.');
      if (y > LINE1_Y || !onTable(x, y)) result.reason = 'line';
      else release = { id, color, x, y, vx, vy };
    } else {
      result.reason = input && input.reason === 'pushTip' ? 'pushTip' : 'line';
    }

    if (release) {
      const sim = simulate(before, release);
      result.sim = sim;
      const mine = sim.final.find(b => b.id === id);
      const alive = new Set(sim.final.map(b => b.id));
      const knockedOut = before.filter(b => !alive.has(b.id)).map(b => b.id);
      // Eigene Flasche durch eine Kollision umgefallen/vom Tisch: gültig, der Tisch bleibt wie er ist.
      const traded = !mine && sim.thrownHit;
      // Ohne Treffer weg = über das Spielfeld hinaus: gültiger Zug, einfach kein Punkt.
      const out = !mine && !sim.thrownHit;
      if (mine && !behindLine2(mine.y)) result.reason = 'short';
      else {
        result.valid = true;
        result.traded = traded;
        result.out = out;
        result.knockedOut = knockedOut;
        s.bottles = sim.final;
      }
      // Ungültig: nur die geschossene Flasche kommt weg, der Rest bleibt, wie er ist.
      if (!result.valid) s.bottles = sim.final.filter(b => b.id !== id);
    }
    // Ohne Simulation (zu spät losgelassen, beim Anschieben umgefallen) ändert sich am Tisch nichts.

    s.round.thrown[color]++;
    const per = s.round.perPlayer;
    if (s.round.thrown.yellow >= per && s.round.thrown.orange >= per) {
      result.roundEnd = this.endRound();
    } else {
      const next = otherColor(color);
      s.round.turn = s.round.thrown[next] < per ? next : color;
    }
    result.state = s;
    return result;
  }

  endRound() {
    const s = this.s;
    const sc = scoreBottles(s.bottles);
    const { yellow, orange } = sc.score;
    const entry = { kind: s.round.kind, number: s.round.number, score: sc.score, detail: sc.detail, bottles: s.bottles.map(b => ({ ...b })) };
    s.history.push(entry);
    s.lastScore = entry;
    if (yellow === orange) {
      // Stechen: erst beginnt Orange, danach abwechselnd.
      s.tiebreaks++;
      const starter = s.tiebreaks % 2 === 1 ? 'orange' : 'yellow';
      const lastScore = entry;
      this.startRound('tiebreak', starter);
      s.lastScore = lastScore;
      return { ...entry, tie: true, nextStarter: starter };
    }
    s.winner = yellow > orange ? 'yellow' : 'orange';
    s.phase = 'over';
    s.rematch = { A: false, B: false };
    return { ...entry, tie: false, winner: s.winner };
  }

  requestRematch(seat) {
    if (this.s.phase !== 'over') throw new Error('Das Spiel läuft noch.');
    this.s.rematch[seat] = true;
    if (this.s.rematch.A && this.s.rematch.B) {
      const players = this.s.players;
      const g = new Game();
      this.s = g.s;
      this.picks = g.picks;
      this.s.players = players;
      this.s.phase = 'rps';
      return true;
    }
    return false;
  }
}
