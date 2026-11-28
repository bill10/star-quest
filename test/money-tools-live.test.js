// The money tools reach a running Vega without a restart: Vega's notification stream (GET /mcp, server/mcp.js's
// createToolStreams) carries notifications/tools/list_changed when Finance is installed or uninstalled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createToolStreams, handleMcpMessage, LIST_CHANGED, WORKER_TOOLS } from '../server/mcp.js';
import { createMoneyTools } from '../server/money/tools.js';
import { startServer } from '../server/index.js';
import { TOOLS_FILE } from '../server/billion.js';
import { fakeBillion, fakeRepo, fakeWorker } from './demo.js';
import { fakeSkillsHome } from './fake-skills.js';

const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 25)); } };
const NOTICE = `data: ${JSON.stringify(LIST_CHANGED)}`;
const notices = text => text.split('\n').filter(l => l === NOTICE).length;

async function server() {
  const h = await fakeSkillsHome(), configDir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-live-')));
  const app = await startServer({ configDir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } }, skills: { home: h.home, claudeDir: h.claude, run: async () => ({ code: 0, out: '' }) }, money: { tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`, own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1', 'Content-Type': 'application/json' };
  const call = async (path, body) => { const r = await fetch(`${base}${path}`, { method: 'POST', headers: own, body: JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const settled = () => until(async () => (await (await fetch(`${base}/api/skills`, { headers: own })).json()).job?.state !== 'running');
  const rpc = (token, method, params) => fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then(r => r.json());
  // Opens the stream as Claude Code does (Accept: text/event-stream); text() is all read so far
  const stream = async (token, headers = {}) => {
    const ac = new AbortController();
    const r = await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream', ...headers }, signal: ac.signal });
    let text = '';
    if (r.status === 200) (async () => { const dec = new TextDecoder(); try { for await (const c of r.body) text += dec.decode(c); } catch {} })();
    else await r.body?.cancel();
    return { status: r.status, type: r.headers.get('content-type'), text: () => text, close: () => ac.abort() };
  };
  return { app, configDir, call, settled, rpc, stream, close: async () => { await app.close(); h.cleanup(); rmSync(configDir, { recursive: true, force: true }); } };
}

// Value: protects=the quest's done-when (install Finance while Vega runs and its session hears the list changed, and again on uninstall); fails_when=no notice is sent on install or uninstall, one is sent with nothing changed, or Vega's list does not follow; why_new=money tools only reached Vega at a restart; seam=the real server's /api/skills routes and GET /mcp, a scripted Vega; no_claim=Claude Code acting on the notice (verified by hand against claude 2.1.332, see the PR)
test('installing and uninstalling Finance tells a running Vega its tool list changed, once each (and once as the stream opens)', async () => {
  const s = await server();
  try {
    await until(() => s.app.billion?.token);
    const token = s.app.billion.token;
    assert.equal((await s.rpc(token, 'initialize', { protocolVersion: '2025-11-25' })).result.capabilities.tools.listChanged, true, 'Vega is told its list can change');
    const st = await s.stream(token);
    assert.equal(st.status, 200);
    assert.match(st.type, /text\/event-stream/);
    await until(() => notices(st.text()) === 1); // one as it opens: a change made before it connected is not missed
    assert.ok(!(await s.rpc(token, 'tools/list')).result.tools.some(t => t.name.startsWith('money_')), 'no money tools before the install');

    assert.equal((await s.call('/api/skills/install', { id: 'finance' })).status, 200);
    await s.settled();
    await until(() => notices(st.text()) === 2);
    assert.ok((await s.rpc(token, 'tools/list')).result.tools.some(t => t.name === 'money_purse'), 'the list Vega fetches on the notice has them');
    assert.ok(JSON.parse(readFileSync(join(s.configDir, TOOLS_FILE), 'utf8')).tools.includes('money_purse'), 'its next start does not announce them as new');

    assert.equal((await s.call('/api/skills/uninstall', { id: 'finance', keepData: true })).status, 200);
    await s.settled();
    await until(() => notices(st.text()) === 3);
    assert.ok(!(await s.rpc(token, 'tools/list')).result.tools.some(t => t.name.startsWith('money_')), 'gone again after the uninstall');
    st.close();
  } finally { await s.close(); }
});

// Value: protects=the worker ban on money tools with the stream in place; fails_when=a worker's token opens a stream, is told its list can change, or sees or calls a money tool after Finance is installed; why_new=the stream is new; seam=the real server, a scripted worker; no_claim=none
test('a worker\'s token gets no stream, no listChanged and never a money tool, Finance installed or not', async () => {
  const s = await server();
  const repo = fakeRepo('ledger');
  try {
    await until(() => s.app.billion?.token);
    s.app.quests.addRepo(repo.dir);
    const { card } = s.app.quests.post({ title: 'Tidy the README', repo: 'ledger' });
    await until(() => s.app.quests.workers.get(card.id));
    const token = s.app.quests.workers.get(card.id).token;
    assert.equal((await s.rpc(token, 'initialize', { protocolVersion: '2025-11-25' })).result.capabilities.tools.listChanged, false);
    assert.equal((await s.stream(token)).status, 405, 'a worker gets no stream');
    assert.equal((await s.stream('not-a-token')).status, 405);
    assert.equal((await s.stream(s.app.billion.token, { origin: 'http://evil.example' })).status, 405, 'never from a browser');
    assert.equal((await s.call('/api/skills/install', { id: 'finance' })).status, 200);
    await s.settled();
    assert.deepEqual((await s.rpc(token, 'tools/list')).result.tools.map(t => t.name), WORKER_TOOLS.map(t => t.name));
    assert.equal((await s.rpc(token, 'tools/call', { name: 'money_purse', arguments: {} })).error?.code, -32602);
    assert.ok((await s.rpc(s.app.billion.token, 'tools/list')).result.tools.some(t => t.name === 'money_purse'), 'while Vega has them');
  } finally { await s.close(); repo.cleanup(); }
});

// A stand-in for an http.ServerResponse
const fakeRes = () => { const r = { head: null, out: '', ended: false, on() {}, writeHead(c, h) { r.head = [c, h]; }, write(t) { r.out += t; }, end() { r.ended = true; } }; return r; };

// Value: protects=a stream outliving its Vega, a change made before the stream connected, and the next start's notice; fails_when=a restarted Vega's old stream (old token) is still written to, a notice goes out with nothing changed, a stream opened after a change hears nothing, told() misses what Vega now has, or close() leaves one open; why_new=new; seam=createToolStreams with fake responses; no_claim=none
test('createToolStreams: a notice on open and on each change, only to the current Vega; close ends them all', () => {
  let names = [], token = 'a';
  const saved = [];
  const ts = createToolStreams({ names: () => names, current: () => token, told: l => saved.push(l.join(',')) });
  const a = fakeRes(), old = fakeRes();
  ts.open(old, 'gone');
  ts.open(a, 'a');
  assert.equal(a.head[0], 200);
  assert.equal(notices(a.out), 1, 'one as it opens');
  assert.ok(old.ended, 'opening a stream for the current Vega ends the old Vega\'s');
  assert.equal(ts.changed(), 0, 'nothing changed: no notice');
  assert.equal(notices(a.out), 1);
  names = ['money_purse'];
  assert.equal(ts.changed(), 1);
  assert.equal(notices(a.out), 2);
  assert.equal(saved.at(-1), 'money_purse', 'told what Vega has now');
  assert.equal(ts.changed(), 0);
  token = null; names = [];
  assert.equal(ts.changed(), 0, 'no Vega running: nobody hears it');
  assert.ok(a.ended);
  token = 'b'; names = ['money_purse']; // changed while no stream was open
  assert.equal(ts.changed(), 0);
  const b = fakeRes(); ts.open(b, 'b');
  assert.equal(notices(b.out), 1, 'the stream that opens after it still hears it');
  ts.close();
  assert.ok(b.ended && ts.size === 0);
  const bad = createToolStreams({ names: () => { throw new Error('x'); }, current: () => null });
  assert.equal(bad.changed(), 0, 'a list that cannot be read is logged, never thrown');
  bad.close();
});

// Value: protects=the words a stale call gets; fails_when=money tools called before an install still promise a restart; why_new=the restart is no longer needed; seam=handleMcpMessage; no_claim=none
test('a money tool called without Finance no longer promises a restart', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-live-')));
  try {
    const r = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'money_purse', arguments: {} } }, null, null, { money: createMoneyTools({ configDir: dir }) });
    assert.doesNotMatch(r.result.content[0].text, /restart after/);
    assert.match(r.result.content[0].text, /as soon as it is installed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
