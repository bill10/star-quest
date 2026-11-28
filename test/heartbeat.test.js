// A dead connection is noticed, and a send on it is never lost or doubled: the server's ping (server/index.js),
// the page's dead-man timer and send timeout (public/billion.js), against the real server and the scripted
// Vega. A link is made half-dead by a proxy that stops passing bytes without closing anything, as a Mac's
// sleep or a Wi-Fi change leaves it. No Claude usage.
// protects: a socket that stops answering being cut by the server and reconnected by the page; a send on a
//   dead link coming back { error, dropped } instead of hanging at "Sending"; the same send again, with its
//   nonce, taken exactly once whether or not the first copy reached the server
// fails_when: the server never pings, the page waits only for onclose, or say() resolves only on chat-sent
// seam=heartbeatMs (startServer) and pingMs / deadMs / sendMs (connect) shorten the timers
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import WebSocket from 'ws';
import { connect } from '../public/billion.js';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { proxy } from './dead-link.js';

let app, dir;
before(async () => {
  dir = seededDir();
  app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, heartbeatMs: 200, billion: { command: fakeBillion, idleMs: 300 } });
});
after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });

// Through the proxy, as the page's own origin: the server checks Origin against Host
const via = p => () => new WebSocket(`ws://127.0.0.1:${p.port}/`, { origin: `http://127.0.0.1:${p.port}`, headers: { cookie: app.cookie } });
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 20)); } };

test('the server cuts a socket that stops answering its ping, and keeps one that answers', async () => {
  const opts = { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } };
  const deaf = new WebSocket(`ws://127.0.0.1:${app.port}/`, { ...opts, autoPong: false }); // a page gone to sleep
  const live = new WebSocket(`ws://127.0.0.1:${app.port}/`, opts);
  let deafClosed = false, liveClosed = false;
  deaf.on('close', () => { deafClosed = true; });
  live.on('close', () => { liveClosed = true; });
  await until(() => deaf.readyState === 1 && live.readyState === 1);
  await until(() => deafClosed, 2000); // two heartbeats: pinged, then cut
  await new Promise(r => setTimeout(r, 600));
  assert.equal(liveClosed, false, 'a socket that answers is kept');
  live.close();
});

test('the server answers the page\'s ping', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } });
  const got = [];
  ws.on('message', d => got.push(JSON.parse(d).type));
  await until(() => ws.readyState === 1);
  ws.send(JSON.stringify({ type: 'ping' }));
  await until(() => got.includes('pong'));
  ws.close();
});

test('the page notices a link that stopped answering and reconnects', async () => {
  const p = await proxy(app.port);
  const client = connect({ open: via(p), retryMs: 50, pingMs: 100, deadMs: 250 });
  try {
    await until(() => client.state.connected === true && client.state.loaded);
    p.freeze(); // half-dead: open on both ends, nothing gets through
    await until(() => client.state.connected === false, 2000);
    await until(() => client.state.connected === true, 2000);
    assert.equal(p.links.length, 2, 'a new socket');
    // and it is a working one: a send goes through
    assert.deepEqual(await client.say('Still there?'), { ok: true });
  } finally { client.close(); await p.close(); }
});

// freeze: which directions stop passing bytes
for (const [name, freeze] of [
  ['the send reached the server, its answer did not', { toServer: false, toClient: true }],
  ['nothing reached the server', { toServer: true, toClient: true }],
]) {
  test(`a send on a dead link rejects, and sent again on reconnect is taken once: ${name}`, async () => {
    const p = await proxy(app.port);
    // pingMs long: here it is the send's own timeout that notices
    const client = connect({ open: via(p), retryMs: 50, pingMs: 60_000, deadMs: 60_000, sendMs: 300 });
    const nonce = Math.random().toString(36).slice(2, 12), text = `Dead-link send ${nonce}`;
    const mine = () => app.chat.messages().filter(m => m.utterance === `chat-${nonce}`);
    try {
      await until(() => client.state.connected === true && client.state.loaded);
      p.freeze(freeze);
      const t0 = Date.now();
      const r = await client.say(text, { nonce });
      assert.equal(r.dropped, true, JSON.stringify(r));
      assert.match(r.error, /dropped/);
      assert.ok(Date.now() - t0 < 2000, 'rejected in sendMs, not left at "Sending"');
      assert.equal(mine().length, freeze.toServer ? 0 : 1, freeze.toServer ? 'it never arrived' : 'the server has it already');
      await until(() => client.state.connected === true, 2000);
      assert.deepEqual(await client.say(text, { nonce }), { ok: true }, 'sent once more, with its nonce');
      assert.equal(mine().length, 1, 'in the thread exactly once');
    } finally { client.close(); await p.close(); }
  });
}
