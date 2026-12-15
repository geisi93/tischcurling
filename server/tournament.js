// Turnier-Logik (K.-o.-System) ohne Netzwerk: zufällige Paarungen je Runde, bei ungerader
// Anzahl bekommt jemand ein Freilos (möglichst niemand zweimal). Der Sieger bleibt im Turnier.

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 32;

export function roundLabel(alive, number) {
  if (alive <= 2) return 'Finale';
  if (alive <= 4) return 'Halbfinale';
  if (alive <= 8) return 'Viertelfinale';
  return `Runde ${number}`;
}

export class Tournament {
  constructor(code, rand = Math.random) {
    this.code = code;
    this.rand = rand;
    this.players = [];   // { id, name, token, byes, out }
    this.hostId = null;
    this.phase = 'lobby'; // lobby | running | done
    this.rounds = [];     // { number, label, bye, matches: [{ id, a, b, room, winner, walkover }] }
    this.champion = null;
    this.nextPid = 1;
    this.nextMid = 1;
  }

  player(id) { return this.players.find(p => p.id === id); }
  byToken(token) { return token ? this.players.find(p => p.token === token) : undefined; }
  get round() { return this.rounds[this.rounds.length - 1] || null; }

  addPlayer(name, token) {
    if (this.phase !== 'lobby') throw new Error('Das Turnier läuft schon – du kannst nur zuschauen.');
    if (this.players.length >= MAX_PLAYERS) throw new Error(`Das Turnier ist voll (max. ${MAX_PLAYERS}).`);
    let base = String(name || 'Spieler').trim().slice(0, 18) || 'Spieler';
    let n = base, i = 2;
    while (this.players.some(p => p.name.toLowerCase() === n.toLowerCase())) n = `${base} ${i++}`;
    const p = { id: this.nextPid++, name: n, token, byes: 0, out: false };
    this.players.push(p);
    if (!this.hostId) this.hostId = p.id;
    return p;
  }

  removePlayer(id) {
    if (this.phase !== 'lobby') throw new Error('Das Turnier läuft schon.');
    if (id === this.hostId) throw new Error('Der Turnierleiter kann nicht entfernt werden.');
    this.players = this.players.filter(p => p.id !== id);
  }

  start() {
    if (this.phase !== 'lobby') throw new Error('Das Turnier läuft schon.');
    if (this.players.length < MIN_PLAYERS) throw new Error(`Mindestens ${MIN_PLAYERS} Spieler nötig.`);
    this.phase = 'running';
    return this.nextRound();
  }

  shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Neue Runde auslosen. Gibt die neue Runde zurück oder null, wenn es einen Sieger gibt. */
  nextRound() {
    const alive = this.players.filter(p => !p.out);
    if (alive.length <= 1) {
      this.phase = 'done';
      this.champion = alive[0]?.id ?? null;
      return null;
    }
    let pool = this.shuffle(alive);
    let bye = null;
    if (pool.length % 2 === 1) {
      // Freilos: jemand, der bisher am wenigsten Freilose hatte (zufällig, da gemischt)
      const min = Math.min(...pool.map(p => p.byes));
      const p = pool.find(q => q.byes === min);
      p.byes++;
      bye = p.id;
      pool = pool.filter(q => q !== p);
    }
    const matches = [];
    for (let i = 0; i < pool.length; i += 2) {
      matches.push({ id: this.nextMid++, a: pool[i].id, b: pool[i + 1].id, room: null, winner: null, walkover: false });
    }
    const number = this.rounds.length + 1;
    const r = { number, label: roundLabel(alive.length, number), bye, matches };
    this.rounds.push(r);
    return r;
  }

  matchOf(playerId) {
    const r = this.round;
    return r ? r.matches.find(m => m.a === playerId || m.b === playerId) : undefined;
  }

  /**
   * Ergebnis eintragen. Gibt { newRound } zurück: die neu ausgeloste Runde, null wenn das
   * Turnier vorbei ist, undefined wenn in der Runde noch Spiele laufen.
   */
  setWinner(matchId, winnerId, walkover = false) {
    const r = this.round;
    const m = r && r.matches.find(x => x.id === matchId);
    if (!m) throw new Error('Spiel nicht in der aktuellen Runde.');
    if (m.winner) return { newRound: undefined };
    if (winnerId !== m.a && winnerId !== m.b) throw new Error('Sieger spielt hier nicht mit.');
    m.winner = winnerId;
    m.walkover = walkover;
    this.player(winnerId === m.a ? m.b : m.a).out = true;
    if (r.matches.some(x => !x.winner)) return { newRound: undefined };
    return { newRound: this.nextRound() };
  }

  /** Öffentliche Sicht (ohne Tokens). */
  view(isConnected = () => false) {
    return {
      code: this.code,
      phase: this.phase,
      hostId: this.hostId,
      champion: this.champion,
      players: this.players.map(p => ({ id: p.id, name: p.name, out: p.out, byes: p.byes, connected: isConnected(p) })),
      rounds: this.rounds.map(r => ({ ...r, matches: r.matches.map(m => ({ ...m })) })),
    };
  }
}
