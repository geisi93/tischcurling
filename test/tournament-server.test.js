import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 18556;
function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', d => {
    const m = JSON.parse(d);
    if (m.t === 'tstate') c.tour = m.tour;
    const w = waiters.findIndex(x => x.pred(m));
    if (w >= 0) waiters.splice(w, 1)[0].res(m); else inbox.push(m);
  });
  const c = {
    ws, tour: null, open: new Promise(r => ws.on('open', r)),
    send: m => ws.send(JSON.stringify(m)),
    clear: () => { inbox.length = 0; },
    wait: (pred, ms = 5000) => {
      const i = inbox.findIndex(pred);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((res, rej) => {
        const w = { pred, res: v => { clearTimeout(to); res(v); } };
        const to = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error('Timeout: ' + pred.toString())); }, ms);
        waiters.push(w);
      });
    },
  };
  return c;
}

// Ein Turnierspiel durchspielen: Gelb trifft, Orange foult -> Gelb gewinnt.
async function playMatch(pa, pb) {
  for (let i = 0; i < 2; i++) {
    pa.send({ t: 'rps', pick: 'rock' }); pb.send({ t: 'rps', pick: 'scissors' });
    await pa.wait(m => m.t === 'rpsResult');
  }
  await pa.wait(m => m.t === 'state' && m.state.phase === 'color');
  pa.send({ t: 'color', color: 'yellow' });
  for (let i = 0; i < 3; i++) {
    pa.send({ t: 'throw', input: { kind: 'release', x: 0, y: 0.37, vx: 0, vy: 2.97 } });
    await pb.wait(m => m.t === 'throwResult' && m.result.seat === 'A');
    pb.send({ t: 'throw', input: { kind: 'foul' } });
    await pa.wait(m => m.t === 'throwResult' && m.result.seat === 'B');
  }
}

test('Turnier online: 5 Spieler, Freilos, Revanche gesperrt, Kampflos, Sieger in der Turnier-Rangliste', async () => {
  const lbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tc-')), 'lb.json');
  const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT, LEADERBOARD_FILE: lbFile, LEADERBOARD_COLLECTION: '', WALKOVER_MS: '1500' } });
  await new Promise(r => srv.stdout.once('data', r));
  const all = [];
  try {
    const host = client(); all.push(host); await host.open;
    host.send({ t: 'tcreate', name: 'Anna' });
    const hj = await host.wait(m => m.t === 'tjoined');
    assert.match(hj.code, /^T[A-Z0-9]{4}$/);
    const names = ['Bert', 'Cleo', 'Dora', 'Emil'];
    const ps = [{ c: host, j: hj, name: 'Anna' }];
    for (const n of names) {
      const c = client(); all.push(c); await c.open;
      if (n === 'Dora') { // zu früh starten geht nicht
        host.send({ t: 'tstart' });
        assert.match((await host.wait(m => m.t === 'error')).msg, /Mindestens 4/);
      }
      c.send({ t: 'tjoin', code: hj.code.toLowerCase(), name: n });
      ps.push({ c, j: await c.wait(m => m.t === 'tjoined'), name: n });
    }
    ps[1].c.send({ t: 'tstart' });
    assert.match((await ps[1].c.wait(m => m.t === 'error')).msg, /Turnierleiter/);
    host.send({ t: 'tstart' });
    const st = await host.wait(m => m.t === 'tstate' && m.tour.phase === 'running');
    let tour = st.tour;
    assert.equal(tour.rounds[0].matches.length, 2);
    assert.ok(tour.rounds[0].bye);
    // Zuschauer nach Start
    const late = client(); all.push(late); await late.open;
    late.send({ t: 'tjoin', code: hj.code, name: 'Spät' });
    assert.equal((await late.wait(m => m.t === 'tjoined')).viewer, true);

    const byId = id => ps.find(p => p.j.me === id);
    const enter = async (p, room) => {
      p.c.clear(); // Reste aus dem vorigen Spiel verwerfen
      p.c.send({ t: 'join', code: room, token: p.j.token, name: p.name });
      return p.c.wait(m => m.t === 'joined' && m.code === room);
    };

    // Runde 1, Spiel 1 normal
    const [m1, m2] = tour.rounds[0].matches;
    const a1 = byId(m1.a), b1 = byId(m1.b);
    assert.equal((await enter(a1, m1.room)).seat, 'A');
    assert.equal((await enter(b1, m1.room)).seat, 'B');
    await playMatch(a1.c, b1.c);
    a1.c.send({ t: 'rematch' });
    assert.match((await a1.c.wait(m => m.t === 'error')).msg, /keine Revanche/);
    tour = (await late.wait(m => m.t === 'tstate' && m.tour.rounds[0]?.matches[0].winner)).tour;
    assert.equal(tour.rounds[0].matches[0].winner, m1.a);
    assert.equal(tour.rounds[0].matches[0].walkover, false);

    // Runde 1, Spiel 2: b verschwindet -> a gewinnt kampflos
    const a2 = byId(m2.a), b2 = byId(m2.b);
    await enter(a2, m2.room);
    b2.c.ws.close();
    const tw = (await late.wait(m => m.t === 'tstate' && m.tour.rounds.length === 2, 8000)).tour;
    assert.equal(tw.rounds[0].matches[1].winner, m2.a);
    assert.equal(tw.rounds[0].matches[1].walkover, true);
    assert.equal(tw.players.filter(p => !p.out).length, 3);

    // Weiter bis zum Sieger, immer normal gespielt
    tour = tw;
    while (tour.phase === 'running') {
      const r = tour.rounds[tour.rounds.length - 1];
      for (const m of r.matches) {
        if (m.winner) continue;
        const pa = byId(m.a), pb = byId(m.b);
        await enter(pa, m.room); await enter(pb, m.room);
        await playMatch(pa.c, pb.c);
      }
      const n = tour.rounds.length;
      tour = (await late.wait(m => m.t === 'tstate' && (m.tour.rounds.length > n || m.tour.phase === 'done'))).tour;
    }
    assert.equal(tour.phase, 'done');
    assert.equal(tour.rounds[tour.rounds.length - 1].label, 'Finale');
    const champ = tour.players.find(p => p.id === tour.champion);
    await new Promise(r => setTimeout(r, 300));
    const lb = await (await fetch(`http://localhost:${PORT}/api/champions`)).json();
    assert.deepEqual(lb.map(x => [x.name, x.wins]), [[champ.name, 1]]);
  } finally {
    for (const c of all) c.ws.close();
    srv.kill();
  }
});
