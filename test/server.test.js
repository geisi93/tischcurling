import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 18555;
function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on('message', d => {
    const m = JSON.parse(d);
    const w = waiters.findIndex(x => x.pred(m));
    if (w >= 0) waiters.splice(w, 1)[0].res(m); else inbox.push(m);
  });
  return {
    ws, open: new Promise(r => ws.on('open', r)),
    send: m => ws.send(JSON.stringify(m)),
    wait: pred => {
      const i = inbox.findIndex(pred);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise(res => waiters.push({ pred, res }));
    },
  };
}

test('Online: erstellen, beitreten, zuschauen, spielen', async () => {
  const lbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tc-')), 'lb.json');
  const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT, LEADERBOARD_FILE: lbFile, LEADERBOARD_COLLECTION: '' } });
  await new Promise(r => srv.stdout.once('data', r));
  try {
    const lb = await fetch(`http://localhost:${PORT}/api/leaderboard`);
    assert.equal(lb.status, 200);
    assert.deepEqual(await lb.json(), []);
    const a = client(), b = client(), c = client();
    await Promise.all([a.open, b.open, c.open]);
    a.send({ t: 'create', name: 'Anna' });
    const { code } = await a.wait(m => m.t === 'joined');
    assert.match(code, /^[A-Z0-9]{5}$/);
    b.send({ t: 'join', code: code.toLowerCase(), name: 'Bert' });
    b.send({ t: 'join', code, name: 'Bert' }); // doppelte Anfrage darf nicht zum Zuschauer machen
    const bj = await b.wait(m => m.t === 'joined');
    assert.equal(bj.seat, 'B');
    assert.equal((await b.wait(m => m.t === 'joined')).seat, 'B');
    c.send({ t: 'join', code, name: 'Carla' });
    const cj = await c.wait(m => m.t === 'joined');
    assert.equal(cj.seat, 'S');
    for (let i = 0; i < 2; i++) {
      a.send({ t: 'rps', pick: 'rock' }); b.send({ t: 'rps', pick: 'scissors' });
      await a.wait(m => m.t === 'rpsResult');
    }
    await a.wait(m => m.t === 'state' && m.state.phase === 'color');
    a.send({ t: 'color', color: 'yellow' });
    await b.wait(m => m.t === 'state' && m.state.phase === 'playing');
    a.send({ t: 'drag', x: 0.1, y: 0.2 });
    assert.equal((await c.wait(m => m.t === 'drag')).x, 0.1);
    a.send({ t: 'throw', input: { kind: 'release', x: 0, y: 0.37, vx: 0, vy: 2.97 } });
    const r = await c.wait(m => m.t === 'throwResult');
    assert.equal(r.result.valid, true);
    assert.ok(r.result.sim.frames.length > 10);
    c.send({ t: 'throw', input: { kind: 'foul' } }); // Zuschauer darf nicht
    b.send({ t: 'throw', input: { kind: 'foul' } });
    const r2 = await a.wait(m => m.t === 'throwResult' && m.result.seat === 'B');
    assert.equal(r2.result.seat, 'B');
    // Wiederverbinden mit Token
    a.ws.close();
    await b.wait(m => m.t === 'state' && m.state.players.A.connected === false);
    // Fenster von B geschlossen, Link neu geöffnet: fremder Gast schaut zu, B bekommt Platz zurück
    b.ws.close();
    await c.wait(m => m.t === 'state' && m.state.players.B.connected === false);
    const g = client(); await g.open;
    g.send({ t: 'join', code, name: 'Gast', tokens: [] });
    assert.equal((await g.wait(m => m.t === 'joined')).seat, 'S');
    const b2 = client(); await b2.open;
    b2.send({ t: 'join', code, name: 'Bert', tokens: ['quatsch', bj.token] });
    const b2j = await b2.wait(m => m.t === 'joined');
    assert.equal(b2j.seat, 'B');
    assert.equal(b2j.token, bj.token);
    await c.wait(m => m.t === 'state' && m.state.players.B.connected === true);
    for (const x of [a, b, c, g, b2]) x.ws.close();
  } finally { srv.kill(); }
});
