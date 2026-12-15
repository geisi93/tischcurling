import { TableScene } from './scene.js';
import { PushController } from './input.js';
import { OnlineTransport, LocalTransport, PracticeTransport } from './net.js';
import { START_POS, PHYS } from '/shared/config.js';
import { bottlePoints, scoreBottles } from '/shared/geometry.js';
import { DIFFICULTY } from '/shared/ai.js';
import qrcode from '/vendor/qrcode/qrcode.mjs';
import { Fireworks } from './fireworks.js';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RPS_EMOJI = { rock: '✊', paper: '✋', scissors: '✌️' };
const COLOR_NAME = { yellow: 'Gelb', orange: 'Orange' };

const scene = new TableScene($('c'));
const app = {
  transport: null, mode: null, seat: null, code: null,
  state: null, queue: [], busy: false,
  turnKey: null, camOverride: null, display: [], handPos: { ...START_POS },
  lastDrag: 0,
  // Turnier
  tcode: null, tour: null, tme: null, autoJoined: new Set(), gen: 0, celebrated: false,
};

// ---------- Hilfen ----------
const S = () => app.state;
const seatOfColor = c => (S().colors.A === c ? 'A' : 'B');
const nameOfSeat = seat => S().players[seat]?.name || '?';
const nameOfColor = c => nameOfSeat(seatOfColor(c));
function canControl(color) {
  if (app.mode === 'online') return S().colors[app.seat] === color;
  if (app.mode === 'ai') return seatOfColor(color) === 'A';
  if (app.mode === 'practice') return true;
  return true;
}
function controlSeat(color) {
  return app.mode === 'online' ? app.seat : seatOfColor(color);
}

function show(id) {
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('hidden', el.id !== id);
}
let toastTimer;
function toast(text, kind = '', ms = 2200) {
  const t = $('toast');
  t.textContent = text;
  t.className = kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
let hintShown = 0;
function hint(text) {
  // Nach ein paar Zügen reicht ein kurzer Hinweis
  if (text && text.startsWith('Flasche greifen') && ++hintShown > 2) text = 'Du bist dran – anschieben!';
  $('hint').textContent = text || '';
  $('hint').classList.toggle('hidden', !text);
}
function tempo(speed) {
  $('tempo').classList.toggle('hidden', speed == null);
  if (speed != null) $('tempofill').style.height = Math.min(100, speed / PHYS.maxReleaseSpeed * 100) + '%';
}
function autoCam(mode) {
  app.autoCamMode = mode;
  if (!app.camOverride) scene.setCamera(mode);
}

// ---------- Anschieben ----------
const push = new PushController(scene, $('c'), {
  onMove(m) {
    const color = S().round.turn;
    scene.setHand(color, m.x, m.y, m.tilt, m.tx, m.ty);
    app.handPos = { x: m.x, y: m.y };
    tempo(m.speed);
    if (app.mode === 'online' && performance.now() - app.lastDrag > 33) {
      app.lastDrag = performance.now();
      app.transport.send({ t: 'drag', x: +m.x.toFixed(4), y: +m.y.toFixed(4), tilt: +m.tilt.toFixed(2), tx: +m.tx.toFixed(2), ty: +m.ty.toFixed(2) });
    }
  },
  onRelease(r) {
    hint(''); tempo(null);
    const color = S().round.turn;
    app.transport.send({ t: 'throw', seat: controlSeat(color), input: { kind: 'release', ...r } });
  },
  onFoul(reason, info) {
    hint(''); tempo(null);
    app.foulDir = { dx: -info.dx, dy: -info.dy };
    const color = S().round.turn;
    app.transport.send({ t: 'throw', seat: controlSeat(color), input: { kind: 'foul', reason } });
  },
});

// ---------- Nachrichten ----------
function onMessage(m) {
  switch (m.t) {
    case 'conn':
      if (app.mode === 'online') $('conn').classList.toggle('hidden', m.ok);
      break;
    case 'joined':
      app.seat = m.seat;
      if (m.spectator) toast('👀 Das Spiel ist voll – du schaust zu.', '', 3500);
      if (m.code) {
        if (app.awaitJoin === m.code) app.awaitJoin = null;
        app.code = m.code;
        if (!app.tcode) history.replaceState(null, '', '?spiel=' + m.code);
      }
      break;
    case 'tjoined':
      app.tcode = m.code;
      app.tme = m.me;
      history.replaceState(null, '', '?turnier=' + m.code);
      if (m.viewer) toast('👀 Das Turnier läuft schon – du schaust zu.', '', 3500);
      break;
    case 'tstate':
      onTourState(m.tour, m.me);
      break;
    case 'tremoved':
      toast('Du wurdest aus dem Turnier entfernt.', 'bad', 4000);
      setTimeout(() => { location.href = '/'; }, 1500);
      break;
    case 'drag':
      if (app.tcode && (!app.code || app.awaitJoin)) break;
      if (!app.busy && S()?.phase === 'playing' && !canControl(S().round.turn)) {
        scene.setHand(S().round.turn, m.x, m.y, m.tilt, m.tx, m.ty);
        app.handPos = { x: m.x, y: m.y };
      }
      break;
    case 'error':
      toast(m.msg, 'bad');
      if (app.tcode && app.tour && app.awaitJoin) { leaveRoom(); break; }
      if (!app.state && app.mode === 'online' && (!app.tcode || !app.tour)) {
        show('s-menu');
        history.replaceState(null, '', '/');
        app.transport.dead = true; app.transport.ws?.close();
        app.transport = null; app.mode = null;
      }
      break;
    case 'kicked':
      toast('Das Spiel wurde in einem anderen Fenster geöffnet.', 'bad', 5000);
      break;
    case 'state': case 'rpsResult': case 'throwResult':
      // Turnier: Nachrichten aus einem verlassenen Raum ignorieren
      if (app.tcode && (!app.code || app.awaitJoin)) break;
      app.queue.push(m);
      pump();
      break;
  }
}

async function pump() {
  if (app.busy) return;
  app.busy = true;
  const gen = app.gen; // Raumwechsel im Turnier: alte Abläufe nicht weiterführen
  while (app.queue.length && gen === app.gen) {
    const m = app.queue.shift();
    try {
      if (m.t === 'state') applyState(m.state);
      else if (m.t === 'rpsResult') await showRpsResult(m.entry);
      else if (m.t === 'throwResult') await playThrowResult(m.result, gen);
    } catch (e) { console.error(e); }
  }
  if (gen !== app.gen) return;
  app.busy = false;
  app.transport?.idle?.();
}

// ---------- Zustand anzeigen ----------
function applyState(s) {
  app.state = s;
  switch (s.phase) {
    case 'waiting': renderWait(); break;
    case 'rps': renderRps(); break;
    case 'color': renderColor(); break;
    case 'playing': renderPlaying(); break;
    case 'over': renderOver(); break;
  }
}

function setHud(visible) {
  for (const id of ['hud', 'tools']) $(id).classList.toggle('hidden', !visible);
  scene.insetVisible = visible;
  if (!visible) { $('turnbanner').classList.add('hidden'); hint(''); tempo(null); }
}

function showConnecting(text) {
  setHud(false);
  $('wait-title').textContent = text;
  $('wait-invite').classList.add('hidden');
  show('s-wait');
}

function renderWait() {
  setHud(false);
  $('wait-title').textContent = 'Warte auf Gegner …';
  $('wait-invite').classList.remove('hidden');
  show('s-wait');
  const link = `${location.origin}/?spiel=${app.code}`;
  $('wait-code').textContent = app.code;
  $('wait-link').value = link;
  fillInvite($('wait-qr'), link);
  $('btn-share').classList.toggle('hidden', !navigator.share);
}

function renderRps() {
  setHud(false);
  scene.syncBottles([]); scene.setHand(null);
  show('s-rps');
  const s = S();
  $('rps-a').textContent = nameOfSeat('A');
  $('rps-b').textContent = nameOfSeat('B');
  $('rps-wins').textContent = `${s.rps.wins.A} : ${s.rps.wins.B}`;
  let pickSeat = null, prompt;
  if (app.seat === 'S') {
    prompt = '👀 Du schaust zu – die beiden spielen Schere-Stein-Papier.';
  } else if (app.mode === 'online') {
    if (!s.rps.picked[app.seat]) { pickSeat = app.seat; prompt = 'Wähle!'; }
    else prompt = `Warte auf ${nameOfSeat(app.seat === 'A' ? 'B' : 'A')} …`;
  } else if (app.mode === 'ai') {
    pickSeat = 'A'; prompt = 'Wähle!';
  } else {
    pickSeat = s.rps.picked.A ? 'B' : 'A';
    prompt = `${nameOfSeat(pickSeat)} wählt – ${nameOfSeat(pickSeat === 'A' ? 'B' : 'A')} schaut weg! 🙈`;
  }
  app.rpsSeat = pickSeat;
  $('rps-prompt').textContent = prompt;
  $('rps-buttons').classList.toggle('disabled', !pickSeat);
}

async function showRpsResult(e) {
  const s = S();
  const res = e.winner ? `${nameOfSeat(e.winner)} gewinnt die Runde` : 'Unentschieden – nochmal!';
  $('rps-reveal').innerHTML = `<span>${RPS_EMOJI[e.A]}</span><span class="vs">vs</span><span>${RPS_EMOJI[e.B]}</span>`;
  $('rps-prompt').textContent = res;
  $('rps-buttons').classList.add('disabled');
  if (e.winner && s) $('rps-wins').textContent = `${s.rps.wins.A + (e.winner === 'A')} : ${s.rps.wins.B + (e.winner === 'B')}`;
  await sleep(750);
}

function renderColor() {
  setHud(false);
  show('s-color');
  const s = S();
  const chooser = s.chooser;
  const can = app.mode === 'online' ? chooser === app.seat : app.mode === 'ai' ? chooser === 'A' : true;
  $('color-title').textContent = can && app.mode !== 'local' ? 'Du hast gewonnen! Wähle deine Flasche' : app.mode === 'local' ? `${nameOfSeat(chooser)}, wähle deine Flasche` : `${nameOfSeat(chooser)} hat gewonnen und wählt`;
  $('color-buttons').classList.toggle('disabled', !can);
  $('color-wait').textContent = can ? '' : 'Warte auf die Wahl …';
}

function turnKeyOf(s) {
  const r = s.round;
  return `${r.kind}${r.number}-${r.thrown.yellow}-${r.thrown.orange}`;
}

function renderPlaying() {
  const s = S();
  show(null);
  setHud(true);
  updateHud();
  $('tools').classList.toggle('practice', app.mode === 'practice');
  const key = app.mode === 'practice' ? turnKeyOf(s) + s.round.turn + s.bottles.length : turnKeyOf(s);
  if (key === app.turnKey) return; // nur Status-Update (z. B. Verbindung)
  app.turnKey = key;
  scene.syncBottles(s.bottles);
  app.display = s.bottles;
  const color = s.round.turn;
  app.handPos = { ...START_POS };
  scene.setHand(color, START_POS.x, START_POS.y);
  autoCam('aim');
  const mine = canControl(color);
  const tb = $('turnbanner');
  tb.className = color;
  tb.textContent = app.mode === 'practice' ? `🎯 Training – ${color === 'yellow' ? 'Zitrone' : 'Pfirsich'}` : app.seat === 'S' ? `👀 ${nameOfColor(color)} ist dran` : mine && app.mode !== 'local' ? 'Du bist dran!' : `${nameOfColor(color)} ist dran`;
  if (mine) {
    push.enable(color);
    hint('Flasche greifen, quer positionieren, anschieben – und vor der roten Linie loslassen!');
  } else {
    push.disable();
    hint(app.mode === 'ai' ? 'Der Computer überlegt …' : '');
  }
}

function updateHud() {
  const s = S();
  if (!s.round) return;
  const sc = scoreBottles(app.display).score;
  for (const c of ['yellow', 'orange']) {
    const card = $('pc-' + c);
    const seat = seatOfColor(c);
    const p = s.players[seat];
    card.querySelector('.pname').innerHTML = `${escapeHtml(p?.name || '?')}${app.mode === 'online' && p && !p.connected ? ' <span class="off">(offline)</span>' : ''}`;
    card.querySelector('.pscore').textContent = sc[c];
    const used = s.round.thrown[c];
    if (app.mode === 'practice') { card.querySelector('.throws').innerHTML = ''; card.classList.toggle('active', s.round.turn === c); continue; }
    card.querySelector('.throws').innerHTML = Array.from({ length: s.round.perPlayer }, (_, i) => `<i class="${i < used ? 'used' : ''}"></i>`).join('');
    card.classList.toggle('active', s.phase === 'playing' && s.round.turn === c);
  }
  $('roundlabel').textContent = app.mode === 'practice'
    ? `Schusstraining · ${s.round.thrown.yellow + s.round.thrown.orange} Würfe`
    : s.round.kind === 'main' ? 'Hauptrunde' : `Stechen ${s.round.number}`;
}

function escapeHtml(t) {
  return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const REASONS = {
  line: 'Ungültig – nicht vor der roten Linie losgelassen!',
  pushTip: 'Umgefallen beim Anschieben – Zug verloren!',
  short: 'Nicht über die Gültigkeitslinie – Flasche kommt weg!',
};

async function playThrowResult(r, gen = app.gen) {
  push.disable();
  hint(''); tempo(null);
  $('turnbanner').classList.add('hidden');
  scene.allowFollow = !app.camOverride;

  if (r.sim) {
    await new Promise(res => scene.playThrow(r.id, r.color, r.sim.frames, r.sim.events, res));
  } else {
    const d = r.reason === 'pushTip' ? (canControl(r.color) && app.foulDir ? app.foulDir : { dx: 0, dy: -1 }) : null;
    if (d) await scene.tipHand(app.handPos, d.dx, d.dy);
    else { await scene.flashHand(); }
  }

  if (r.valid) {
    const mine = r.state.bottles.find(b => b.id === r.id);
    const pts = mine ? bottlePoints(mine) : 0;
    let text = pts ? `${COLOR_NAME[r.color]}: Flasche steht – ${pts} ${pts === 1 ? 'Punkt' : 'Punkte'}` : 'Flasche steht';
    if (r.traded && r.knockedOut.length) text = `💥 Abtausch! ${r.knockedOut.length > 1 ? r.knockedOut.length + ' Flaschen' : '1 Flasche'} und die eigene sind raus`;
    else if (r.traded) text = 'Eigene Flasche ist raus – der Tisch bleibt, wie er ist';
    else if (r.out) text = 'Über das Spielfeld hinaus – kein Punkt';
    else if (r.knockedOut.length) text = `💥 ${r.knockedOut.length} Flasche${r.knockedOut.length > 1 ? 'n' : ''} rausgeschossen! ` + (pts ? `(+${pts})` : '');
    toast(text, r.out ? '' : 'good');
    app.display = r.state.round?.kind && !r.roundEnd ? r.state.bottles : (r.roundEnd ? r.roundEnd.bottles : r.state.bottles);
    scene.syncBottles(app.display);
  } else {
    toast(REASONS[r.reason] || 'Ungültig!', 'bad', 2400);
    app.display = r.roundEnd ? r.roundEnd.bottles : r.state.bottles;
    if (r.sim) {
      await sleep(1100);
      scene.syncBottles(app.display); // geschossene Flasche verschwindet
    }
  }
  app.state = r.state;
  updateHud();
  await sleep(1300);

  if (gen !== app.gen) return;
  if (r.roundEnd) {
    await showRoundEnd(r.roundEnd);
  }
  if (gen !== app.gen) return;
  app.turnKey = null;
  applyState(r.state);
}

async function showRoundEnd(e) {
  scene.syncBottles(e.bottles);
  app.display = e.bottles;
  autoCam('house');
  updateHud();
  const nameY = nameOfColor('yellow'), nameO = nameOfColor('orange');
  $('round-title').textContent = e.tie ? 'Unentschieden!' : `${e.winner === 'yellow' ? nameY : nameO} gewinnt ${e.kind === 'main' ? 'das Spiel' : 'das Stechen'}!`;
  $('round-y').textContent = e.score.yellow;
  $('round-o').textContent = e.score.orange;
  $('round-detail').innerHTML = e.detail.filter(d => d.points > 0).map(d => `<li class="${d.color}">${COLOR_NAME[d.color]} +${d.points}</li>`).join('') || '<li>Keine Punkte</li>';
  $('round-note').textContent = e.tie ? `Stechen: Tisch wird abgeräumt, 1 Zug gegen 1 Zug. ${COLOR_NAME[e.nextStarter]} beginnt.` : '';
  show('s-round');
  $('turnbanner').classList.add('hidden');
  await new Promise(res => { app.roundWait = res; $('btn-round-next').onclick = res; });
  app.roundWait = null;
  show(null);
}

function renderOver() {
  const s = S();
  setHud(true);
  updateHud();
  show('s-over');
  const winSeat = seatOfColor(s.winner);
  const meWon = app.seat === 'S' ? null : app.mode === 'online' ? winSeat === app.seat : app.mode === 'ai' ? winSeat === 'A' : null;
  $('over-title').textContent = meWon === true ? '🏆 Du hast gewonnen!' : meWon === false ? `😬 ${nameOfSeat(winSeat)} gewinnt` : `🏆 ${nameOfSeat(winSeat)} gewinnt!`;
  $('over-history').innerHTML = s.history.map(h =>
    `<div>${h.kind === 'main' ? 'Hauptrunde' : 'Stechen ' + h.number}: <span class="yellow">${h.score.yellow}</span> : <span class="orange">${h.score.orange}</span></div>`).join('');
  const waiting = app.mode === 'online' && s.rematch[app.seat];
  const other = app.mode === 'online' && s.rematch[app.seat === 'A' ? 'B' : 'A'];
  $('over-wait').textContent = waiting ? 'Warte auf deinen Gegner …' : other ? `${nameOfSeat(app.seat === 'A' ? 'B' : 'A')} will eine Revanche!` : '';
  $('btn-rematch').disabled = !!waiting;
  $('btn-rematch').classList.toggle('hidden', app.seat === 'S' || !!s.tournament);
  $('btn-over-tour').classList.toggle('hidden', !app.tcode);
  if (app.tcode) updateOverTourBtn();
  $('btn-over-menu').classList.toggle('hidden', !!app.tcode);
  if (s.tournament) setTimeout(maybeCelebrate, 600);
  if (s.tournament) $('over-history').insertAdjacentHTML('afterbegin', `<div class="sub">🏆 Turnier · ${esc(s.tournament.round)}</div>`);
  app.turnKey = null;
}

// ---------- Punkte-Schilder über den Flaschen ----------
const labelPool = [];
scene.onFrame = () => {
  const show = S() && (S().phase === 'playing' || S().phase === 'over') && !scene.anims.length;
  const list = show ? app.display.map(b => ({ b, p: bottlePoints(b) })).filter(q => q.p > 0) : [];
  while (labelPool.length < list.length) { const d = document.createElement('div'); $('labels').appendChild(d); labelPool.push(d); }
  labelPool.forEach((d, i) => {
    const q = list[i];
    if (!q) { d.style.display = 'none'; return; }
    const pos = scene.project(q.b.x, q.b.y, 0.245);
    d.style.display = pos.visible ? 'block' : 'none';
    d.className = q.b.color;
    d.textContent = '+' + q.p;
    d.style.left = pos.x + 'px';
    d.style.top = pos.y + 'px';
  });
};

// ---------- Menü ----------
const nameInput = $('in-name');
nameInput.value = localStorage.getItem('tc_name') || '';
nameInput.addEventListener('change', () => localStorage.setItem('tc_name', nameInput.value.trim()));
const myName = () => nameInput.value.trim() || 'Spieler';

function startOnline() {
  app.mode = 'online';
  if (!app.transport) app.transport = new OnlineTransport(onMessage);
}
function startLocal(ai) {
  app.mode = ai ? 'ai' : 'local';
  const names = ai ? [myName(), `Computer (${DIFFICULTY[ai].label})`] : [nameInput.value.trim() || 'Spieler 1', 'Spieler 2'];
  if (!ai && names[0] === names[1]) names[1] = 'Spieler 2 ';
  app.transport = new LocalTransport(onMessage, { names, ai });
}

$('btn-create').onclick = () => { showConnecting('Spiel wird erstellt …'); startOnline(); app.transport.send({ t: 'create', name: myName() }); };
$('btn-join').onclick = () => {
  const code = $('in-code').value.trim().toUpperCase();
  if (code.length < 4) return toast('Bitte den Spielcode eingeben', 'bad');
  if (code[0] === 'T') {
    if (!nameInput.value.trim()) { nameInput.focus(); return toast('Bitte zuerst deinen Namen eingeben', 'bad'); }
    return startTour({ t: 'tjoin', code, name: myName() });
  }
  showConnecting('Trete Spiel bei …'); startOnline(); app.transport.send({ t: 'join', code, name: myName() });
};
$('btn-ai').onclick = () => startLocal($('sel-diff').value);
$('btn-local').onclick = () => startLocal(null);
$('btn-practice').onclick = () => { app.mode = 'practice'; app.transport = new PracticeTransport(onMessage); };
$('btn-swap').onclick = () => { if (!app.busy && !push.dragging) app.transport.send({ t: 'practiceColor' }); };
$('btn-clear').onclick = () => { if (!app.busy && !push.dragging) { app.transport.send({ t: 'practiceClear' }); toast('Tisch abgeräumt', '', 1000); } };
$('btn-rules').onclick = $('btn-rules2').onclick = () => { app.rulesBack = document.querySelector('.screen:not(.hidden)')?.id || null; show('s-rules'); };
$('btn-rules-close').onclick = () => show(app.rulesBack);

// ---------- Turnier ----------
const tName = id => app.tour?.players.find(p => p.id === id)?.name || '?';
const tRound = () => app.tour?.rounds[app.tour.rounds.length - 1] || null;
const tMyMatch = () => (app.tme && tRound()?.matches.find(m => m.a === app.tme || m.b === app.tme)) || null;
const onTourScreen = () => !$('s-tour').classList.contains('hidden');

function fillInvite(qrEl, link) {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    qrEl.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  } catch (e) { console.error(e); qrEl.innerHTML = ''; }
}

/** Raumzustand zurücksetzen (Wechsel zwischen Turnierspielen ohne Neuladen). */
function resetRoom() {
  app.gen++;
  app.queue = [];
  app.busy = false;
  app.roundWait?.();
  app.state = null; app.turnKey = null; app.seat = null; app.code = null; app.display = [];
  app.awaitJoin = null;
  push.disable();
  scene.syncBottles([]); scene.setHand(null);
  setHud(false);
}

function enterRoom(code, own) {
  resetRoom();
  app.code = code;
  app.awaitJoin = code;
  showConnecting(own ? 'Dein Turnierspiel wird geladen …' : 'Zuschauen …');
  const tok = own ? (app.transport.tourToken || undefined) : undefined;
  app.transport.send({ t: 'join', code, token: tok, tokens: [], name: myName() });
}

function leaveRoom() {
  if (app.code) app.transport.send({ t: 'leaveRoom' });
  resetRoom();
  showTour();
}

/**
 * Neues eigenes Spiel: automatisch hin, wenn ich gerade in keinem Spiel bin (Übersicht)
 * oder nur zuschaue. Vom Spielende-Bildschirm geht es per Knopf weiter.
 */
function maybeAutoJoin(prev = app.tour) {
  const mm = tMyMatch();
  if (!mm || mm.winner || !mm.room || app.autoJoined.has(mm.room)) return false;
  if (app.code && app.seat !== 'S') return false;
  app.autoJoined.add(mm.room);
  if (prev && prev.phase === 'running' && tRound().number > 1) toast(`🏆 ${tRound().label}! Los geht's.`, 'good', 2500);
  enterRoom(mm.room, true);
  return true;
}

function updateOverTourBtn() {
  const mm = tMyMatch();
  const next = mm && !mm.winner && mm.room && mm.room !== app.code;
  $('btn-over-tour').textContent = next ? '▶️ Weiter zum nächsten Spiel' : '🏆 Zurück zum Turnier';
}

function showTour() {
  if (maybeAutoJoin()) return;
  show('s-tour');
  renderTour();
  maybeCelebrate();
}

// Siegerehrung einmal automatisch, sobald man nicht mehr mitten in einer Animation steckt
function maybeCelebrate() {
  if (app.tour?.phase !== 'done' || app.celebrated) return;
  if (app.code && S() && S().phase !== 'over') return;
  app.celebrated = true;
  celebrate();
}

function onTourState(tour, me) {
  const prev = app.tour;
  app.tour = tour;
  app.tme = me;
  const mm = tMyMatch();
  // Kampflos entschieden, während ich noch im Spiel bin
  if (mm && mm.winner && mm.walkover && app.code === mm.room && S()?.phase !== 'over') {
    toast(mm.winner === me ? '✅ Dein Gegner ist nicht mehr da – du bist kampflos weiter!' : '❌ Du warst zu lange weg – Spiel kampflos verloren.', mm.winner === me ? 'good' : 'bad', 4000);
    leaveRoom();
  }
  if (maybeAutoJoin(prev)) return;
  updateOverTourBtn();
  if (!app.code) {
    const other = document.querySelector('.screen:not(.hidden)')?.id;
    if (other === 's-board' || other === 's-rules') renderTour(); else showTour();
  }
  maybeCelebrate();
}

function renderTour() {
  const t = app.tour;
  if (!t) return;
  const me = app.tme;
  const isHost = me && me === t.hostId;
  const round = tRound();
  const mm = tMyMatch();
  $('tour-title').textContent = t.phase === 'lobby' ? '🏆 Turnier – Anmeldung' : t.phase === 'done' ? '🏆 Turnier beendet' : `🏆 Turnier – ${round.label}`;
  let status;
  if (t.phase === 'lobby') {
    status = isHost ? `Du leitest das Turnier. Starte, sobald alle da sind (mindestens 4 Spieler).` : 'Du bist dabei! Warte, bis der Turnierleiter startet …';
    if (!me) status = 'Du schaust zu.';
  } else if (t.phase === 'done') {
    status = `🥇 ${tName(t.champion)} hat das Turnier gewonnen!`;
  } else if (!me) {
    status = '👀 Du schaust zu.';
  } else if (t.players.find(p => p.id === me)?.out) {
    status = 'Ausgeschieden – du kannst die anderen Spiele anschauen.';
  } else if (round.bye === me) {
    status = '🎟️ Freilos! Du bist direkt in der nächsten Runde. Schau solange zu.';
  } else if (mm && !mm.winner) {
    status = `Dein Spiel: gegen ${tName(mm.a === me ? mm.b : mm.a)}`;
  } else {
    status = '✅ Gewonnen! Warte, bis die anderen Spiele fertig sind …';
  }
  $('tour-status').textContent = status;
  $('btn-tour-play').classList.toggle('hidden', !(t.phase === 'running' && mm && !mm.winner));

  // Einladung nur in der Anmeldung
  $('tour-invite').classList.toggle('hidden', t.phase !== 'lobby');
  if (t.phase === 'lobby') {
    const link = `${location.origin}/?turnier=${t.code}`;
    if ($('tour-link').value !== link) {
      $('tour-link').value = link;
      $('tour-code').textContent = t.code;
      fillInvite($('tour-qr'), link);
      $('btn-tshare').classList.toggle('hidden', !navigator.share);
    }
  }

  $('tour-players-title').textContent = `Spieler (${t.players.length})`;
  $('tour-players').innerHTML = t.players.map(p => {
    const cls = [p.id === me ? 'me' : '', p.out ? 'out' : '', !p.connected ? 'off' : ''].join(' ');
    const kick = isHost && t.phase === 'lobby' && p.id !== me ? `<button data-kick="${p.id}" title="Entfernen">×</button>` : '';
    return `<li class="${cls}">${p.id === t.champion ? '🥇 ' : p.id === t.hostId ? '👑 ' : ''}${esc(p.name)}${kick}</li>`;
  }).join('');
  for (const b of $('tour-players').querySelectorAll('[data-kick]')) b.onclick = () => app.transport.send({ t: 'tkick', id: Number(b.dataset.kick) });

  const start = $('btn-tour-start');
  start.classList.toggle('hidden', !(isHost && t.phase === 'lobby'));
  start.disabled = t.players.length < 4;
  start.textContent = t.players.length < 4 ? `Noch ${4 - t.players.length} Spieler nötig` : `🚀 Turnier starten (${t.players.length} Spieler)`;

  $('tour-rounds').innerHTML = [...t.rounds].reverse().map(r => {
    const rows = r.matches.map(m => {
      const side = id => `<span class="${m.winner ? (m.winner === id ? 'win' : 'lose') : ''}">${m.winner === id ? '🏆 ' : ''}${esc(tName(id))}</span>`;
      const mine = m.a === me || m.b === me;
      let act = '';
      if (m.winner) act = m.walkover ? '<small>kampflos</small>' : '';
      else if (r === tRound() && !mine && m.room) act = `<button data-watch="${m.room}">👀</button>`;
      else if (!m.winner) act = '<small>läuft</small>';
      return `<div class="tour-match${mine ? ' mine' : ''}">${side(m.a)}<span class="vs">vs</span>${side(m.b)}${act}</div>`;
    }).join('');
    const bye = r.bye ? `<div class="tour-bye">🎟️ Freilos: ${esc(tName(r.bye))}</div>` : '';
    return `<div class="tour-round"><h4>${esc(r.label)}</h4>${rows}${bye}</div>`;
  }).join('');
  for (const b of $('tour-rounds').querySelectorAll('[data-watch]')) b.onclick = () => enterRoom(b.dataset.watch, false);
  $('btn-tour-champ').classList.toggle('hidden', t.phase !== 'done');
}

// ---------- Siegerehrung ----------
const fireworks = new Fireworks($('fireworks'), $('confetti'));
function celebrate() {
  const t = app.tour;
  if (!t || !t.champion) return;
  $('champ-name').textContent = tName(t.champion);
  $('champ-me').textContent = t.champion === app.tme ? '🎉 Das bist DU! 🎉' : '';
  const el = $('celebrate');
  // Animationen neu starten
  el.classList.add('hidden'); void el.offsetWidth;
  el.classList.remove('hidden');
  fireworks.start();
}
$('btn-celebrate-close').onclick = () => { $('celebrate').classList.add('hidden'); fireworks.stop(); };
$('btn-tour-champ').onclick = celebrate;

function startTour(msg) {
  app.mode = 'online';
  if (!app.transport) app.transport = new OnlineTransport(onMessage);
  showConnecting(msg.t === 'tcreate' ? 'Turnier wird erstellt …' : 'Trete Turnier bei …');
  app.transport.send(msg);
}
$('btn-tcreate').onclick = () => {
  if (!nameInput.value.trim()) { nameInput.focus(); return toast('Bitte zuerst deinen Namen eingeben', 'bad'); }
  startTour({ t: 'tcreate', name: myName() });
};
$('btn-tour-start').onclick = () => app.transport.send({ t: 'tstart' });
$('btn-tour-play').onclick = () => { const mm = tMyMatch(); if (mm?.room) enterRoom(mm.room, true); };
$('btn-over-tour').onclick = () => { if (S()?.phase === 'over') leaveRoom(); }; // nicht, wenn schon ins nächste Spiel gewechselt wurde
$('btn-tour-leave').onclick = () => {
  const running = app.tour?.phase === 'running' && app.tme && !app.tour.players.find(p => p.id === app.tme)?.out;
  if (!running || confirm('Turnier verlassen? Wer länger als 2 Minuten weg ist, verliert sein Spiel kampflos.')) location.href = '/';
};
$('btn-tour-board').onclick = () => showBoard();
$('btn-tcopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('tour-link').value); toast('Link kopiert!', 'good', 1200); }
  catch { $('tour-link').select(); }
};
$('btn-tshare').onclick = () => navigator.share?.({ title: 'Tischcurling-Turnier', text: `Mach mit beim Tischcurling-Turnier! Code: ${app.tour?.code}`, url: $('tour-link').value }).catch(() => {});

// ---------- Rangliste ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtWhen = iso => new Date(iso).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const BOARD = {
  top: {
    url: '/api/leaderboard',
    sub: 'Top 10: die meisten Punkte in der Hauptrunde eines Online-Spiels.',
    render: list => `<table><thead><tr><th>#</th><th>Name</th><th>Punkte</th><th>Wann</th></tr></thead><tbody>${list.map((e, i) =>
      `<tr><td>${i + 1}</td><td>${esc(e.name)}</td><td class="pts">${e.points}</td><td class="when">${fmtWhen(e.at)}</td></tr>`).join('')}</tbody></table>`,
  },
  champions: {
    url: '/api/champions',
    sub: 'Die meisten Turniersiege (Online-Turniere).',
    render: list => `<table><thead><tr><th>#</th><th>Name</th><th>Siege</th><th>Zuletzt</th></tr></thead><tbody>${list.map((e, i) =>
      `<tr><td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td><td>${esc(e.name)}</td><td class="pts">${e.wins}</td><td class="when">${fmtWhen(e.lastAt)}</td></tr>`).join('')}</tbody></table>`,
  },
  games: {
    url: '/api/games',
    sub: 'Die letzten Online-Spiele, Mensch gegen Mensch.',
    render: list => `<ul class="games">${list.map(g => {
      const y = g.players.find(p => p.color === 'yellow') || {}, o = g.players.find(p => p.color === 'orange') || {};
      const pl = (p, c) => `<span class="${c}${g.winnerColor === c ? ' win' : ''}">${g.winnerColor === c ? '🏆 ' : ''}${esc(p.name ?? '?')}</span>`;
      const tb = g.tiebreaks?.length ? `<small>Stechen ${g.tiebreaks.map(t => `${t.yellow}:${t.orange}`).join(', ')}</small>` : '';
      return `<li><div class="when">${fmtWhen(g.at)}</div><div class="match">${pl(y, 'yellow')}<b>${y.points ?? 0} : ${o.points ?? 0}</b>${pl(o, 'orange')}</div>${tb}</li>`;
    }).join('')}</ul>`,
  },
};
async function loadBoard(tab) {
  app.boardTab = tab;
  for (const b of document.querySelectorAll('#board-tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  const cfg = BOARD[tab], box = $('board-list');
  $('board-sub').textContent = cfg.sub;
  box.textContent = 'Lade …';
  try {
    const res = await fetch(cfg.url, { cache: 'no-store' });
    if (!res.ok) throw new Error();
    const list = await res.json();
    if (app.boardTab !== tab) return;
    box.innerHTML = list.length ? cfg.render(list) : `<p>Noch keine Einträge – ${tab === 'champions' ? 'gewinn ein Online-Turnier' : 'spiel ein Online-Spiel'}!</p>`;
  } catch { if (app.boardTab === tab) box.textContent = 'Gerade nicht erreichbar.'; }
}
function showBoard() {
  app.boardBack = document.querySelector('.screen:not(.hidden)')?.id || 's-menu';
  show('s-board');
  loadBoard(app.boardTab || 'top');
}
for (const b of document.querySelectorAll('#board-tabs button')) b.onclick = () => loadBoard(b.dataset.tab);
$('btn-board').onclick = $('btn-over-board').onclick = showBoard;
$('btn-board-close').onclick = () => show(app.boardBack);
$('btn-menu').onclick = $('btn-over-menu').onclick = () => {
  if (app.tcode) {
    const playing = S() && S().phase !== 'over' && app.seat && app.seat !== 'S';
    if (!app.code) return showTour();
    if (!playing || confirm('Zur Turnierübersicht? Dein Spiel bleibt offen – du kannst über „Zu meinem Spiel" zurück.')) leaveRoom();
    return;
  }
  if (S()?.phase === 'over' || confirm('Spiel verlassen und zurück ins Hauptmenü?')) location.href = '/';
};
for (const b of document.querySelectorAll('.leave')) b.onclick = () => { location.href = '/'; };
$('btn-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('wait-link').value); toast('Link kopiert!', 'good', 1200); }
  catch { $('wait-link').select(); }
};
$('btn-share').onclick = () => navigator.share?.({ title: 'Tischcurling', text: `Spiel mit mir Tischcurling! Code: ${app.code}`, url: $('wait-link').value }).catch(() => {});
for (const b of document.querySelectorAll('#rps-buttons button')) {
  b.onclick = () => {
    if (!app.rpsSeat) return;
    $('rps-buttons').classList.add('disabled');
    app.transport.send({ t: 'rps', seat: app.rpsSeat, pick: b.dataset.pick });
  };
}
for (const b of document.querySelectorAll('#color-buttons button')) {
  b.onclick = () => app.transport.send({ t: 'color', seat: S().chooser, color: b.dataset.color });
}
$('btn-rematch').onclick = () => app.transport.send({ t: 'rematch', seat: app.seat || 'A' });

const CAMS = [null, 'top', 'house', 'aim'];
const CAM_NAMES = { null: 'Kamera: automatisch', top: 'Kamera: Übersicht', house: 'Kamera: Zielbereich', aim: 'Kamera: Abwurf' };
$('btn-cam').onclick = () => {
  app.camOverride = CAMS[(CAMS.indexOf(app.camOverride) + 1) % CAMS.length];
  scene.setCamera(app.camOverride || app.autoCamMode || 'aim');
  scene.allowFollow = !app.camOverride;
  toast(CAM_NAMES[app.camOverride], '', 1000);
};

// Einladungslink
const inviteCode = new URLSearchParams(location.search).get('spiel');
const tourCode = new URLSearchParams(location.search).get('turnier');
if (tourCode) {
  const code = tourCode.toUpperCase();
  let known = null;
  try { known = localStorage.getItem('tc_ttoken_' + code); } catch {}
  if (known || nameInput.value.trim()) startTour({ t: 'tjoin', code, name: myName() });
  else {
    // Für die Turnier-Rangliste braucht es einen echten Namen
    show('s-menu');
    $('in-code').value = code;
    nameInput.focus();
    toast('Name eingeben und „Beitreten" drücken', '', 4000);
  }
} else if (inviteCode) {
  // Einladungslink: direkt beitreten (Name von früher oder "Gast")
  $('in-code').value = inviteCode.toUpperCase();
  showConnecting('Trete Spiel ' + inviteCode.toUpperCase() + ' bei …');
  startOnline();
  app.transport.send({ t: 'join', code: inviteCode, name: nameInput.value.trim() || 'Gast' });
} else {
  show('s-menu');
}

// Testumgebung kennzeichnen
if (/(^|\.)test\.|-test-|localhost/.test(location.hostname)) {
  const b = document.createElement('div');
  b.id = 'envbadge';
  b.textContent = location.hostname.includes('localhost') ? 'LOKAL' : 'TEST';
  document.body.appendChild(b);
}
window.__tc = { scene, app }; // für Tests/Debugging
