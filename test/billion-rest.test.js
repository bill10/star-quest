// Vega's rest: a message is typed in only when Claude Code's hooks say its turn ended, not
// when it has gone quiet. The scripted Vega (test/fake-billion.js) runs the hooks Star Quest
// gives it, as Claude Code does, and goes quiet mid-turn as a long tool call does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { connect, view } from '../public/billion.js';
import { startServer } from '../server/index.js';
import { createChat } from '../server/chat.js';
import { hookSettings, claudeCommand } from '../server/billion.js';
import { fakeBillion, NO_SKILLS } from './demo.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Value: protects=messages sent while Vega works stay queued (chips) through a quiet stretch of its turn, and reach it as their own turn once it ends; fails_when=rest is read off a quiet screen again, the hooks aren't wired, or a reply about something else answers a message Vega never got; why_new=the 11/15 bug (four messages typed in mid-turn and lost); seam=the scripted Vega running the hooks in a pty; no_claim=Claude Code's own hook firing
test('a Billion quiet for 5 s mid-turn gets nothing typed in until its turn ends; the message shows queued meanwhile, then goes at once', async () => {
  const was = { FAKE_STEP_MS: process.env.FAKE_STEP_MS, FAKE_STEPS: process.env.FAKE_STEPS, FAKE_QUIET_MS: process.env.FAKE_QUIET_MS };
  Object.assign(process.env, { FAKE_STEP_MS: '400', FAKE_STEPS: 'Running the tests', FAKE_QUIET_MS: '5000' });
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-rest-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const client = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } }) });
  const until = (ok, ms = 12000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error(`timed out; view: ${JSON.stringify(view(client.state))}`)); }, ms);
    const off = client.on(s => { const v = view(s); if (ok(v)) { clearTimeout(t); queueMicrotask(() => off()); resolve(v); } });
  });
  const screen = () => app.billion.screen.lines(200).join('\n');
  const msg = text => app.chat.messages().find(m => m.from === 'owner' && m.text === text);
  try {
    assert.equal(app.billion.hooks, true, 'the fake runs the hooks it is given');
    await until(v => v.loaded && client.state.connected && !v.working);
    assert.deepEqual(await client.say('First'), { ok: true });
    await until(v => v.working && v.pinned?.text === 'First');
    await sleep(400 / 2 + 1500); // into its quiet stretch: nothing printed for a second or more, over three times idleMs
    assert.ok(app.billion.quietFor > 3 * 300, `quiet mid-turn (${app.billion.quietFor} ms)`);
    await client.say('Second');
    const queued = await until(v => v.queue.length === 1);
    assert.equal(queued.queue[0].text, 'Second', 'a chip in the queue area');
    // Deep in the quiet stretch, still nothing typed in
    await sleep(2000);
    assert.equal(msg('Second').queued, true, 'still queued, deep in the quiet stretch');
    assert.equal(app.billion.queued, 1);
    assert.equal(app.billion.working, true, 'quiet is not rest');
    const r = await until(v => v.said?.replyTo === msg('First').id && /First/.test(v.said.text));
    assert.equal(msg('First').awaitsReply, false);
    // The turn ended: Second goes straight away, as a turn of its own
    const next = await until(v => v.working && v.pinned?.text === 'Second', 3000);
    assert.deepEqual(next.queue, []);
    assert.ok(Date.parse(msg('Second').deliveredAt) >= Date.parse(r.said.at) - 50, 'typed in only after the turn ended');
    assert.equal(msg('Second').awaitsReply, true, 'not answered by the reply to First');
    await until(v => !v.working && v.said?.replyTo === msg('Second').id);
    assert.doesNotMatch(screen(), /MID-TURN INPUT/, 'nothing was typed into a running turn');
  } finally {
    client.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=the hooks' wiring: Claude Code is given them, only their token reaches /billion-hook, and the settings and the token's file go with Vega; fails_when=--settings is dropped, a hook is missing, the token rides on the command line, the endpoint takes any caller, or a file outlives the process; seam=a do-nothing command (no fake); no_claim=Claude Code reading --settings
test('the hooks: claude is started with them; /billion-hook wants their own token; the settings go with Billion', async () => {
  const s = hookSettings({ config: '/c/billion-hook.json', spool: '/c/hook-spool' });
  assert.deepEqual(Object.keys(s.hooks), ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Notification']);
  assert.match(s.hooks.Stop[0].hooks[0].command, /vega-hook\.js' '--config' '\/c\/billion-hook\.json' '--spool' '\/c\/hook-spool'/);
  assert.equal(s.hooks.PreToolUse[0].matcher, '*');
  const cmd = claudeCommand({ dir: '/nonexistent/billion', mcpConfig: '/m.json', settings: '/s.json', created: true });
  assert.deepEqual(cmd.args.slice(0, 4), ['--mcp-config', '/m.json', '--settings', '/s.json']);
  assert.equal(cmd.hooks, true);

  const dir = mkdtempSync(join(tmpdir(), 'star-quest-hook-'));
  const command = ({ settings }) => ({ file: process.execPath, args: ['-e', 'console.log("Vega is here and ready"); setInterval(() => {}, 1000)'], hooks: !!settings });
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command, idleMs: 100 } });
  const settings = join(dir, 'mcp', 'billion-settings.json'), hookFile = join(dir, 'mcp', 'billion-hook.json');
  const hook = (event, token, extra = {}) => fetch(`http://127.0.0.1:${app.port}/billion-hook`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ hook_event_name: event, prompt_id: 'p1', ...extra }) }).then(r => r.status);
  try {
    assert.ok(existsSync(settings));
    assert.doesNotMatch(readFileSync(settings, 'utf8'), new RegExp(app.billion.hookToken), 'the token is in its own file, not on a command line');
    assert.deepEqual(JSON.parse(readFileSync(hookFile, 'utf8')), { url: `http://127.0.0.1:${app.port}/billion-hook`, token: app.billion.hookToken });
    assert.equal(statSync(hookFile).mode & 0o777, 0o600);
    // The money ban's Vega half: money only through Star Quest's tools; the other secrets are its own to run with
    const vs = JSON.parse(readFileSync(settings, 'utf8'));
    assert.ok(vs.permissions.deny.includes(`Read(/${join(dir, 'money')}/**)`));
    assert.ok(!vs.permissions.deny.some(r => r.includes('/mcp')), 'Vega keeps its own config dir\'s files');
    assert.deepEqual(Object.keys(vs.hooks), ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Notification']);
    assert.equal(vs.hooks.PreToolUse.length, 2, 'the turn hook and the guard');
    assert.match(vs.hooks.PreToolUse[1].hooks[0].command, /guard\.js' '--scope' 'vega'/);
    await sleep(400);
    assert.equal(app.billion.working, true, 'its start prompt is a turn until its Stop');
    assert.equal(await hook('Stop', app.billion.token), 401, 'the tools\' token is not the hooks\'');
    assert.equal(await hook('Stop', app.billion.hookToken), 204);
    assert.equal(app.billion.working, false);
    assert.equal(await hook('UserPromptSubmit', app.billion.hookToken, { prompt: 'Run one operating cycle' }), 204);
    assert.equal(app.billion.working, true);
    assert.equal(await hook('SubagentStop', app.billion.hookToken), 404, 'not registered, not taken');
    assert.equal(await hook('Stop', app.billion.hookToken, { agent_id: 'a1' }), 204);
    assert.equal(app.billion.working, true, 'a subagent\'s Stop never ends Vega\'s turn');
    assert.equal(await hook('nonsense', app.billion.hookToken), 404);
  } finally {
    await app.close();
    assert.ok(!existsSync(settings), 'the settings go with Vega');
    assert.ok(!existsSync(hookFile), 'the hooks\' token goes with Vega');
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=a reply never lands on a message given to Vega during the turn it belongs to; fails_when=tell_user's default target ignores when the turn began; seam=createChat's billion argument
test('tell_user answers only what Billion was given before its current turn began', () => {
  const d = mkdtempSync(join(tmpdir(), 'star-quest-heard-'));
  try {
    const b = { running: true, turnAt: 1, sent: [], send(text, o) { this.sent.push(o); return true; }, cancel: () => false };
    const chat = createChat({ configDir: d, billion: () => b });
    chat.userSays('Typed in mid-turn');
    b.sent[0].onDeliver(); // given to it now: after its turn began at 0
    chat.tellUser('About something else');
    const m = chat.messages().find(x => x.text === 'Typed in mid-turn');
    assert.equal(m.awaitsReply, true, 'not answered by a turn that never read it');
    assert.equal(chat.messages().at(-1).replyTo, undefined);
    b.turnAt = Date.now() + 1; // its next turn, which read it
    chat.tellUser('About that');
    assert.equal(m.awaitsReply, false);
    assert.equal(chat.messages().at(-1).replyTo, m.id);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
