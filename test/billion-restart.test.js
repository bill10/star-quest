// Vega restarted after its Claude Code exits (server/billion.js startBillion, ported from Agent 007's
// restartSession and billion-start): the same launch with --continue, after a wait that grows with each
// exit; what is sent meanwhile waits and is typed in once it is back; Home's Start now skips the wait.
// And the changed-tools notice (toolsNotice, Agent 007's billion-tools.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { connect, view } from '../public/billion.js';
import { startServer } from '../server/index.js';
import { startBillion, claudeCommand, toolsNotice, TOOLS_FILE } from '../server/billion.js';
import { TOOLS } from '../server/mcp.js';
import { fakeBillion, NO_SKILLS } from './demo.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (ok, ms = 10000, what = 'condition') => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (ok()) return;
  throw new Error(`timed out waiting for ${what}`);
};
const withEnv = async (vars, fn) => {
  const was = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
};
const linesOf = b => (b.screen?.lines(200) || []).join('\n');
const sock = app => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } });

// Value: protects=Vega coming back by itself after its Claude Code exits, resuming its conversation, with what the user sent meanwhile delivered exactly once; fails_when=an exited Vega stays dead until the server restarts, the restart starts a fresh conversation, or a message sent while it was down is lost or typed in twice; why_new=nothing restarted Vega before; seam=the scripted Vega in a pty, exiting on "exit"; no_claim=how a real Claude Code exits
test('the fake exits: down with a restart time, back after the wait with --continue, and the message sent meanwhile delivered once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-restart-'));
  const calls = [];
  // The first run quits on its own after a second, as a crash does, with no message of the user's open
  const command = opts => { calls.push(opts); const c = fakeBillion(opts); return calls.length === 1 ? { ...c, args: [...c.args, '--exit-after', '1000'] } : c; };
  const app = await withEnv({ FAKE_STEP_MS: '200', FAKE_STEPS: 'Reading' }, () =>
    startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command, idleMs: 300, backoffMs: [1500, 5000] } }));
  const client = connect({ open: () => sock(app) });
  const until = (ok, ms = 12000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error(`timed out; view: ${JSON.stringify(view(client.state))} status: ${JSON.stringify(client.state.status)}`)); }, ms);
    const off = client.on(s => { const v = view(s); if (ok(v, s)) { clearTimeout(t); queueMicrotask(() => off()); resolve(v); } });
  });
  try {
    await until(v => v.loaded && client.state.connected && v.running && !v.working);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].restarted, false);
    // Down: Home hears it, and when it comes back
    await until((v, s) => !v.running && s.status.down);
    const down = client.state.status.down;
    assert.equal(down.attempt, 1);
    assert.ok(down.restartAt - down.since >= 1400 && down.restartAt - down.since <= 1600, `the first wait (${down.restartAt - down.since} ms)`);
    assert.ok(!existsSync(join(dir, 'mcp', 'billion.json')), 'the dead run\'s credential is gone');
    // Sent while it is down: kept, queued
    assert.deepEqual(await client.say('Are you back?'), { ok: true });
    const msg = () => app.chat.messages().find(m => m.text === 'Are you back?');
    assert.equal(msg().queued, true);
    assert.equal(app.billion.queued, 1);
    assert.equal(app.billion.running, false);
    // Back, resumed, and the message typed in once its start turn ends
    await waitFor(() => app.billion.running, 4000, 'the restart');
    assert.ok(Date.now() - down.since >= 1400, 'not before the wait was up');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].restarted, true);
    assert.equal(calls[1].created, false);
    await waitFor(() => /continuing its conversation/.test(linesOf(app.billion)), 4000, '--continue');
    await until(v => v.said?.replyTo === msg().id);
    assert.ok(msg().deliveredAt && !msg().queued);
    await sleep(800);
    const replies = app.chat.messages().filter(m => m.from === 'billion' && m.replyTo === msg().id);
    assert.equal(replies.length, 1, 'answered once');
    assert.equal(app.billion.queued, 0, 'left the queue');
    assert.doesNotMatch(linesOf(app.billion), /MID-TURN INPUT/, 'typed in at rest, after its start turn');
    assert.equal(client.state.status.down, null);
  } finally {
    client.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=the restart's backoff (2 s, 10 s, 30 s, then 60 s) and its reset after a long run; fails_when=a Vega that dies at once is restarted in a tight loop, the wait never grows, or never shrinks again after a good long run; why_new=new behaviour; seam=a command that exits at once, scaled-down waits; no_claim=the production numbers beyond RESTART_BACKOFF_MS's values
test('backoff: each exit waits longer, capped at the last; a run that lasted stableMs starts over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-backoff-'));
  const launches = [];
  let life = 0; // ms each run lives
  const command = () => { launches.push(Date.now()); return { file: process.execPath, args: ['-e', `setTimeout(() => {}, ${life})`] }; };
  const b = startBillion({ configDir: dir, mcpUrl: 'http://127.0.0.1:1/mcp', command, idleMs: 300, trust: () => {}, backoffMs: [100, 400, 800], stableMs: 1500 });
  try {
    await waitFor(() => launches.length >= 5, 8000, 'five launches');
    const gaps = launches.slice(1).map((t, i) => t - launches[i]);
    const [a, c, d, e] = gaps;
    assert.ok(a >= 90 && a < c, `grows: ${gaps}`);
    assert.ok(c >= 390 && c < d, `grows: ${gaps}`);
    assert.ok(d >= 790 && e >= 790 && e < 1500, `capped at the last: ${gaps}`);
    // A long run resets the count: the next exit waits the first step again
    life = 1700;
    await waitFor(() => !b.running && b.down, 4000, 'the next exit');
    const before = launches.length;
    await waitFor(() => launches.length > before, 4000, 'the run after it');
    await waitFor(() => !b.running && b.down, 4000, 'the long run\'s exit');
    const long = b.down;
    assert.equal(long.attempt, 1, 'started over');
    assert.ok(long.restartAt - long.since <= 150, `the first wait again (${long.restartAt - long.since} ms)`);
  } finally { b.stop(); rmSync(dir, { recursive: true, force: true }); }
  const n = launches.length;
  await sleep(300);
  assert.equal(launches.length, n, 'nothing restarts a stopped Vega');
});

// Value: protects=Home's Start now (billion-start over the socket's gate); fails_when=the button waits out the backoff, starts a second Vega beside a running one, or a page without the cookie can start it; why_new=new behaviour; seam=the real socket; no_claim=Home's rendering (billion-down.test.js)
test('Start now: billion-start skips the wait; refused while it runs, and from a socket without the cookie', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-startnow-'));
  let launches = 0;
  const command = opts => { const c = fakeBillion(opts); return ++launches === 1 ? { ...c, args: [...c.args, '--exit-after', '300'] } : c; }; // the next run stays up
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command, idleMs: 300, backoffMs: [60_000] } });
  const ws = sock(app);
  const replies = [];
  ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'billion-started') replies.push(m); });
  try {
    await new Promise(r => ws.once('open', r));
    await waitFor(() => app.billion.down, 5000, 'the exit');
    assert.ok(app.billion.down.restartAt - Date.now() > 50_000);
    ws.send(JSON.stringify({ type: 'billion-start' }));
    await waitFor(() => replies.length === 1, 3000, 'the reply');
    assert.deepEqual(replies[0], { type: 'billion-started' });
    assert.equal(app.billion.running, true);
    assert.equal(launches, 2);
    ws.send(JSON.stringify({ type: 'billion-start' }));
    await waitFor(() => replies.length === 2, 3000, 'the second reply');
    assert.match(replies[1].error, /already running/);
    assert.equal(launches, 2, 'no second Vega');
    // No cookie, no socket
    const stranger = new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}` });
    await new Promise(r => { stranger.on('error', r); stranger.on('unexpected-response', r); });
  } finally {
    ws.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=the changed-tools notice's wording and its once-only; fails_when=Vega is never told a tool appeared, is told on every start, or the first start invents a change; why_new=new behaviour; seam=none; no_claim=whether Claude Code reloads the tool list on --continue
test('toolsNotice: nothing on the first start, the added and removed names once when they change, nothing after', () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-tools-'));
  try {
    assert.equal(toolsNotice(dir, ['tell_user', 'set_status']), null, 'no last start to compare with');
    assert.deepEqual(JSON.parse(readFileSync(join(dir, TOOLS_FILE), 'utf8')).tools, ['set_status', 'tell_user']);
    assert.equal(toolsNotice(dir, ['set_status', 'tell_user']), null, 'the same set, any order');
    assert.equal(toolsNotice(dir, ['tell_user', 'set_status', 'release_bulletin']), '[Star Quest] New tools since your last start: release_bulletin. Removed: none.');
    assert.equal(toolsNotice(dir, ['tell_user', 'set_status', 'release_bulletin']), null, 'told once');
    assert.equal(toolsNotice(dir, ['tell_user', 'post_job']), '[Star Quest] New tools since your last start: post_job. Removed: release_bulletin, set_status.');
    writeFileSync(join(dir, TOOLS_FILE), '{broken');
    assert.equal(toolsNotice(dir, ['tell_user']), null, 'a broken file counts as no last start');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=the notice reaching Vega as the first line typed to it, ahead of a queued message, once; fails_when=it is never typed, typed on every restart, or typed after (or into) the user's message; why_new=new behaviour; seam=the real server and the scripted Vega, which echoes a non-user line; no_claim=Claude Code's reading of it
test('the real server: a changed tool list is the first line typed to Billion, once; a restart with the same list says nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-toolsrun-'));
  const names = TOOLS.map(t => t.name);
  writeFileSync(join(dir, TOOLS_FILE), JSON.stringify({ tools: [...names.filter(n => n !== 'give_user_file'), 'old_tool'] }));
  const app = await withEnv({ FAKE_STEP_MS: '200', FAKE_STEPS: 'Reading' }, () =>
    startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300, backoffMs: [300] } }));
  try {
    const r = app.chat.userSays('First thing');
    assert.ok(r.ok);
    await waitFor(() => /GOT LINE \[Star Quest\] New tools since your last start: give_user_file\. Removed: old_tool\./.test(linesOf(app.billion)), 5000, 'the notice');
    await waitFor(() => app.chat.messages().some(m => m.replyTo === r.id), 8000, 'the reply');
    const screen = linesOf(app.billion);
    assert.ok(screen.indexOf('GOT LINE [Star Quest]') < screen.indexOf('Working on it'), 'the notice went first, before the user\'s turn');
    assert.deepEqual(JSON.parse(readFileSync(join(dir, TOOLS_FILE), 'utf8')).tools, [...names].sort(), 'the stored list updated');
    // Exit and come back with the same tools: no notice
    app.chat.userSays('exit');
    await waitFor(() => !app.billion.running, 5000, 'the exit');
    await waitFor(() => app.billion.running && /ready for the user/.test(linesOf(app.billion)), 5000, 'the restart');
    await sleep(1000);
    assert.doesNotMatch(linesOf(app.billion), /\[Star Quest\]/);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=the real command resuming its conversation on a restart; fails_when=a restart starts Vega afresh (no --continue) and it loses the thread; why_new=the restart path passes restarted, not created; seam=a throwaway HOME holding a transcript; no_claim=Claude Code's --continue itself
test('claudeCommand: a restart of a desk with a transcript has --continue, with the same --mcp-config, --settings and --chrome', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'star-quest-home-')));
  const desk = join(home, 'desk');
  mkdirSync(desk);
  const key = realpathSync(desk).replace(/[^a-zA-Z0-9]/g, '-');
  mkdirSync(join(home, '.claude', 'projects', key), { recursive: true });
  writeFileSync(join(home, '.claude', 'projects', key, 'a.jsonl'), '{}\n');
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const { args } = claudeCommand({ dir: desk, mcpConfig: '/m.json', settings: '/s.json', created: false, restarted: true, model: null });
    assert.deepEqual(args.slice(0, 4), ['--mcp-config', '/m.json', '--settings', '/s.json']);
    assert.ok(args.includes('--chrome') && args.includes('--dangerously-skip-permissions') && args.includes('--continue'));
    assert.ok(args.indexOf('--continue') < args.length - 1, 'the prompt stays last');
  } finally { process.env.HOME = was; rmSync(home, { recursive: true, force: true }); }
});
