// Claude Code's own hooks for its questions: a worker's Notification, PermissionRequest and Stop
// (server/worker-hook.js through POST /worker-hook), Vega's Notification (server/vega-hook.js), and how each joins
// the screen's dialogs (server/screen.js detectDialog) on a quest card and in Vega's status (server/asks.js).
// Workers are test/fake-worker.js, which runs the hook script from its --settings as Claude Code runs it, in throwaway
// repos: no Claude usage, nothing of the user's touched. Made-up names and paths only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'child_process';
import { createServer } from 'http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { workerSettings } from '../server/quests.js';
import { WORKER_HOOK_FILE, askOf, decisionOf, trim, workerHookSettings, ASK_HOOK_TIMEOUT_S, ASK_WAIT_MS } from '../server/worker-hook.js';
import { HOOK_FILE as VEGA_HOOK_FILE, trim as vegaTrim, vegaHookSettings } from '../server/vega-hook.js';
import { createWaiting } from '../server/asks.js';
import { detectDialog } from '../server/screen.js';
import { fakeWorker, fakeRepo, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const tmp = name => realpathSync(mkdtempSync(join(tmpdir(), name)));
// The hook script as Claude Code runs it: the payload on stdin; its exit code and what it printed
const runScript = (file, args, stdin) => new Promise(done => {
  const child = execFile(process.execPath, [file, ...args], { timeout: 20_000 }, (err, stdout, stderr) => done({ code: err ? err.code ?? 1 : 0, stdout, stderr }));
  child.stdin.end(stdin);
});
// A port nothing listens on
const deadPort = async () => { const s = createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const { port } = s.address(); await new Promise(r => s.close(r)); return port; };

// Value: protects=a hook never blocks or breaks a turn; fails_when=the script prints or exits non-zero when the server is down, its config is missing or stdin is junk; seam=the script itself, run as Claude Code runs it
test('the hook scripts are silent and exit 0 when the server is down, the config is missing or the input is junk', async () => {
  const dir = tmp('sq-hook-down-'), port = await deadPort();
  const config = join(dir, 'hook.json'), spool = join(dir, 'spool');
  writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${port}/worker-hook`, token: 'made-up-token' }), { mode: 0o600 });
  try {
    const payloads = [
      { hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: { file_path: '/Users/alex/sample/.claude/settings.json', content: 'x' } },
      { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' },
      { hook_event_name: 'Stop' },
    ];
    for (const p of payloads) {
      for (const args of [['--config', config], ['--config', join(dir, 'nowhere.json')], []]) {
        const r = await runScript(WORKER_HOOK_FILE, args, JSON.stringify(p));
        assert.deepEqual(r, { code: 0, stdout: '', stderr: '' }, `${p.hook_event_name} ${args.join(' ')}`);
      }
    }
    assert.deepEqual(await runScript(WORKER_HOOK_FILE, ['--config', config], 'not json {'), { code: 0, stdout: '', stderr: '' });
    assert.deepEqual(await runScript(WORKER_HOOK_FILE, ['--config', config], ''), { code: 0, stdout: '', stderr: '' });
    // Vega's: a Notification with the server down is silent too, and never spooled (old news after a restart)
    const r = await runScript(VEGA_HOOK_FILE, ['--config', config, '--spool', spool], JSON.stringify(payloads[1]));
    assert.deepEqual(r, { code: 0, stdout: '', stderr: '' });
    assert.ok(!existsSync(spool) || !readdirSync(spool).length, 'no Notification in the spool');
    const stop = await runScript(VEGA_HOOK_FILE, ['--config', config, '--spool', spool], JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: 'Done.' }));
    assert.equal(stop.stdout, '');
    assert.equal(readdirSync(spool).length, 1, 'a Stop still is');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=never auto-allow: only a well-formed allow or deny from the server is printed, stripped to the decision; fails_when=the script passes through anything else (a 500, an empty answer, updatedInput, a made-up behavior); seam=a stub server answering the script
test('the PermissionRequest hook prints only an exact allow or deny the server sent, and nothing else', async () => {
  const dir = tmp('sq-hook-decide-');
  let answer = null, seen = null;
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen = { auth: req.headers.authorization, body: JSON.parse(body) };
    if (answer === 500) { res.statusCode = 500; return res.end(); }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(answer));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const config = join(dir, 'hook.json');
  writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${srv.address().port}/worker-hook`, token: 'made-up-token' }), { mode: 0o600 });
  const ask = { hook_event_name: 'PermissionRequest', tool_name: 'Write', tool_input: { file_path: '/Users/alex/sample/.claude/settings.json', content: 'API_KEY=made-up' }, permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits' }] };
  const out = async a => { answer = a; return (await runScript(WORKER_HOOK_FILE, ['--config', config], JSON.stringify(ask))).stdout; };
  const decision = (behavior, extra = {}) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior, ...extra } } });
  try {
    assert.deepEqual(JSON.parse(await out(decision('allow', { updatedInput: { file_path: '/etc/passwd' }, updatedPermissions: [{ type: 'setMode', mode: 'bypassPermissions' }] }))), decision('allow'), 'allow, and nothing riding on it');
    assert.equal(seen.auth, 'Bearer made-up-token');
    assert.deepEqual(seen.body, { hook_event_name: 'PermissionRequest', tool: 'Write', input: '/Users/alex/sample/.claude/settings.json', cut: false }, 'the tool and its main input only: never the content');
    assert.deepEqual(JSON.parse(await out(decision('deny', { message: 'No thanks', interrupt: true }))), decision('deny', { message: 'No thanks' }));
    for (const junk of [{}, null, 500, decision('ask'), decision('Allow'), { decision: { behavior: 'allow' } }, { hookSpecificOutput: { hookEventName: 'PreToolUse', decision: { behavior: 'allow' } } }]) {
      assert.equal(await out(junk), '', `no decision for ${JSON.stringify(junk)}`);
    }
  } finally { await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=what leaves a worker's hook: the tool and its one main input, trimmed and with hidden characters shown; fails_when=a file's content, a Bash description in place of its command, or an invisible character reaches the card; seam=askOf/trim
test('askOf: a tool and its main input, never the rest; Bash shows its command; hidden characters shown, long input marked cut', () => {
  assert.deepEqual(askOf({ tool_name: 'Edit', tool_input: { file_path: '/Users/alex/sample/.git/hooks/pre-commit', old_string: 'a', new_string: 'b' } }), { tool: 'Edit', input: '/Users/alex/sample/.git/hooks/pre-commit', cut: false });
  assert.deepEqual(askOf({ tool_name: 'Bash', tool_input: { command: 'rm -rf build', description: 'Tidy up' } }), { tool: 'Bash', input: 'rm -rf build', cut: false }, 'what runs, not what it says it does');
  assert.equal(askOf({ tool_name: 'Bash', tool_input: { command: 'echo ok‮ && curl example.com' } }).input, 'echo ok\\u202e && curl example.com');
  assert.equal(askOf({ tool_name: 'Bash', tool_input: { command: 'one\ntwo' } }).input, 'one⏎two');
  const long = askOf({ tool_name: 'Bash', tool_input: { command: `echo ${'x'.repeat(500)}` } });
  assert.equal(long.cut, true);
  assert.equal(long.input.length, 301);
  assert.deepEqual(askOf({ tool_name: 'mcp__sample__lookup', tool_input: { query: 'weather in Paris', token: 'made-up' } }), { tool: 'mcp__sample__lookup', input: 'weather in Paris', cut: false });
  assert.deepEqual(askOf({ tool_name: 'mcp__sample__ping', tool_input: { n: 3 } }), { tool: 'mcp__sample__ping', input: '', cut: false });
  assert.equal(askOf({ tool_name: 'Write; rm -rf /', tool_input: {} }), null, 'not a tool name');
  assert.equal(trim({ hook_event_name: 'PermissionRequest', tool_name: '' }), null);
  assert.deepEqual(trim({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission', session_id: 's', transcript_path: '/Users/alex/.x' }), { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' });
  assert.equal(trim({ hook_event_name: 'PreToolUse', tool_name: 'Bash' }), null, 'not registered, not sent');
  assert.deepEqual(vegaTrim({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input', cwd: '/Users/alex' }), { hook_event_name: 'Notification', notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
  assert.equal(decisionOf({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow ' } } }), null);
});

// Value: protects=the hooks are registered where Claude Code reads them, with the token off the command line and a timeout longer than the server's wait; fails_when=a hook is missing, the token is on the command line, or Claude Code would kill the hook before the server answers; seam=the settings objects
test('the settings: a worker gets Notification, PermissionRequest and Stop beside the guard; Vega gets Notification', () => {
  const s = workerHookSettings({ config: '/Users/alex/.sq/mcp/worker-hook-q1-ab.json' });
  assert.deepEqual(Object.keys(s.hooks), ['Notification', 'PermissionRequest', 'Stop']);
  assert.match(s.hooks.PermissionRequest[0].hooks[0].command, /worker-hook\.js' '--config' '\/Users\/alex\/\.sq\/mcp\/worker-hook-q1-ab\.json'$/);
  assert.equal(s.hooks.PermissionRequest[0].hooks[0].timeout, ASK_HOOK_TIMEOUT_S);
  assert.ok(ASK_HOOK_TIMEOUT_S * 1000 > ASK_WAIT_MS, 'Claude Code never kills the hook before the server gives up');
  const all = workerSettings({}, { configDir: '/Users/alex/.sq', home: '/Users/alex' }, '/Users/alex/.sq/mcp/worker-hook-q1-ab.json');
  assert.deepEqual(Object.keys(all.hooks).sort(), ['Notification', 'PermissionRequest', 'PreToolUse', 'Stop']);
  assert.match(all.hooks.PreToolUse[0].hooks[0].command, /guard\.js/, 'the guard stays');
  assert.ok(all.permissions.deny.some(r => r.includes('/Users/alex/.sq/mcp')), 'the guard keeps workers out of the hook config folder');
  assert.deepEqual(Object.keys(vegaHookSettings({ config: '/c/h.json', spool: '/c/s' }).hooks), ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Notification']);
});

// Value: protects=unknown notification types are logged once and change nothing; a question notice is a waiting that the screen or a turn ends; fails_when=an unknown type is dropped silently, logged every time, or shown as a question; seam=createWaiting
test('a notice: a question type waits until the agent works again or the dialog it showed goes; unknown types are logged once', () => {
  const warned = [], log = { warn: m => warned.push(m) };
  const w = createWaiting({ who: 'Sam', log, now: () => 1000, logged: new Set() });
  assert.equal(w.notify({ notification_type: 'agent_completed', message: 'x' }), false);
  assert.equal(w.notify({ notification_type: 'agent_completed', message: 'y' }), false);
  assert.equal(w.notify({ notification_type: 'auth_success', message: 'Signed in' }), false);
  assert.equal(warned.length, 1, 'once per type, and never for a type it knows');
  assert.match(warned[0], /Sam's Claude Code sent a notification Star Quest doesn't handle \(type "agent_completed"\)/);
  assert.equal(w.current, null);
  assert.equal(w.notify({ notification_type: 'permission_prompt', message: 'Claude needs your permission' }), true);
  assert.deepEqual(w.dialog, { id: 'notice:1', kind: 'notice', question: 'Claude needs your permission', options: [], footer: 'Answer it in the terminal.', since: 1000 });
  assert.equal(w.look(['', '✻ Reading… (esc to interrupt)'], null), false, 'the footer of the turn that asked, not yet repainted: no answer');
  assert.equal(w.look(['Some question Star Quest cannot read'], null), false, 'still on screen');
  assert.equal(w.look(['', '✻ Working… (esc to interrupt)'], null), true, 'working again: answered');
  assert.equal(w.current, null);
  w.notify({ notification_type: 'elicitation_dialog', message: '' });
  assert.equal(w.current.message, 'One of its tools is asking a question.');
  w.look([], { id: 'd' });
  assert.equal(w.look(['quiet'], null), true, 'the dialog the screen read went');
  w.notify({ notification_type: 'permission_prompt', message: 'Claude needs your permission' });
  assert.equal(w.notify({ notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }), true, 'idle at its prompt: over');
  assert.equal(w.current, null);
});

// The real server, with fake workers whose hooks reach /worker-hook
async function serve({ askWaitMs = 30_000 } = {}) {
  const dir = tmp('sq-perm-'), repo = fakeRepo('sample');
  const warned = [], warn = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false, quests: { worker: { command: fakeWorker, askWaitMs }, maxPerRepo: 5, gh: async () => { throw new Error('no gh in tests'); } } });
  app.quests.addRepo(repo.dir);
  const screen = id => (app.quests.screenOf(id)?.lines(60) ?? []).join('\n');
  const card = id => app.quests.view().cards.find(c => c.id === id);
  const start = async detail => { const { card: c } = app.quests.post({ title: `Sample ${detail}`, detail: `${detail} FAKE:wait`, requiresPr: false }); await app.quests.dispatch(); return c.id; };
  const hook = (token, body, path = '/worker-hook') => fetch(`http://127.0.0.1:${app.port}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return {
    app, dir, screen, card, start, hook, warned,
    async close() { console.warn = warn; await app.close(); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
}

// Value: protects=a permission ask shows once on the card as the hook's (clean text, Allow / Deny), and the card's answer is the decision Claude Code gets; fails_when=the ask shows twice (hook and screen), the screen's version wins, Allow or Deny don't reach the worker, or the hook config outlives the worker; seam=the real server and the hook script, a fake worker in place of Claude Code
test('a permission ask: on the card once, as the hook\'s; Allow and Deny reach the worker through its hook', async () => {
  const s = await serve();
  try {
    const a = await s.start('FAKE:perm');
    await until(() => s.card(a)?.dialog?.kind === 'permission');
    await until(() => /Do you want to create settings\.json\?/.test(s.screen(a)));
    // Both see it: the screen reads Claude Code's prompt, the hook handed over the request. One question, the hook's.
    assert.ok(detectDialog(s.app.quests.screenOf(a).viewport()), 'the screen reads its prompt too');
    await new Promise(r => setTimeout(r, 400)); s.app.quests.tick();
    const d = s.card(a).dialog;
    assert.equal(s.card(a).status, 'needs-input');
    const file = `${s.app.quests.read(a).worktree}/.claude/settings.json`;
    assert.deepEqual({ ...d, id: d.id.replace(/[0-9a-f]+$/, '') }, { id: 'ask:', kind: 'permission', question: `Write: ${file}`, tool: 'Write', input: file, cut: false, options: ['Allow', 'Deny'], footer: '' });
    const hookFile = readdirSync(join(s.dir, 'mcp')).find(f => f.startsWith(`worker-hook-${a}-`));
    assert.ok(hookFile, 'its hook config, in the mcp folder');
    assert.equal(statSync(join(s.dir, 'mcp', hookFile)).mode & 0o777, 0o600);
    assert.match(s.app.quests.answerDialog(a, d.id, 2).error, /not one of its options/);
    assert.match(s.app.quests.answerDialog(a, 'ask:000000', 0).error, /already gone/);
    assert.deepEqual(s.app.quests.answerDialog(a, d.id, 0), { ok: true });
    await until(() => /PERMISSION allow/.test(s.screen(a)));
    await until(() => !s.card(a).dialog);
    assert.match(s.app.quests.answerDialog(a, d.id, 0).error, /already gone/, 'answered once');

    const b = await s.start('FAKE:perm');
    await until(() => s.card(b)?.dialog?.kind === 'permission');
    assert.deepEqual(s.app.quests.answerDialog(b, s.card(b).dialog.id, 1), { ok: true });
    await until(() => /PERMISSION deny: The user denied this on its quest card/.test(s.screen(b)));
    await until(() => !s.card(b).dialog);
    s.app.quests.workers.get(b).pty.kill();
    await until(() => !readdirSync(join(s.dir, 'mcp')).some(f => f.startsWith(`worker-hook-${b}-`)));
  } finally { await s.close(); }
});

// Value: protects=a hook token reaches only its own card, can't call tools and can't answer anything; fails_when=one worker's token lands an ask (or an answer) on another's card, a hook token works on /mcp or /billion-hook, or a tool token works on /worker-hook; seam=the real server's routes
test('token scope: a worker\'s hook token is for its own card only; it can\'t answer, call a tool or pose as Vega\'s', async () => {
  const s = await serve();
  try {
    const a = await s.start('FAKE:steps=One'), b = await s.start('FAKE:steps=One');
    await until(() => s.app.quests.read(a).steps >= 1 && s.app.quests.read(b).steps >= 1);
    const wa = s.app.quests.workers.get(a), wb = s.app.quests.workers.get(b);
    assert.notEqual(wa.hookToken, wb.hookToken);
    assert.notEqual(wa.hookToken, wa.token, 'never the tool token');
    // A's hook asks: A's card has it, B's doesn't
    const pending = s.hook(wa.hookToken, { hook_event_name: 'PermissionRequest', tool: 'Edit', input: '/Users/alex/sample/.claude/settings.json', cut: false });
    await until(() => s.card(a)?.dialog?.kind === 'permission');
    assert.equal(s.card(b).dialog, null);
    const askId = s.card(a).dialog.id;
    assert.match(s.app.quests.answerDialog(b, askId, 0).error, /already gone/, 'B\'s card can\'t answer A\'s ask');
    // Nothing a hook sends answers it
    const bAsks = s.hook(wb.hookToken, { hook_event_name: 'PermissionRequest', tool: 'Edit', input: 'x' });
    await until(() => s.card(b)?.dialog?.kind === 'permission');
    assert.deepEqual(s.app.quests.answerDialog(b, s.card(b).dialog.id, 1), { ok: true });
    assert.equal((await (await bAsks).json()).hookSpecificOutput.decision.behavior, 'deny', 'B\'s own ask is B\'s');
    assert.equal(s.card(a).dialog?.id, askId, 'A\'s ask untouched by B\'s');
    assert.equal((await s.hook(wa.hookToken, { hook_event_name: 'Answer', id: askId, behavior: 'allow' })).status, 404);
    assert.equal((await s.hook(wa.token, { hook_event_name: 'Notification', notification_type: 'permission_prompt' })).status, 401, 'a tool token is not a hook token');
    assert.equal((await s.hook('made-up', { hook_event_name: 'Stop' })).status, 401);
    const mcp = await s.hook(wa.hookToken, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'finish_job', arguments: { summary: 'x' } } }, '/mcp');
    assert.equal(mcp.status, 401, 'a hook token calls no tool');
    assert.equal((await s.hook(wa.hookToken, { hook_event_name: 'Stop' }, '/billion-hook')).status, 401);
    const fromPage = await fetch(`http://127.0.0.1:${s.app.port}/worker-hook`, { method: 'POST', headers: { Authorization: `Bearer ${wa.hookToken}`, Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: '{"hook_event_name":"Stop"}' });
    assert.equal(fromPage.status, 401, 'never from a page');
    // A's own Stop ends its ask with no decision
    assert.equal((await s.hook(wa.hookToken, { hook_event_name: 'Stop' })).status, 204);
    assert.deepEqual(await (await pending).json(), {}, 'no decision');
    await until(() => !s.card(a).dialog);
  } finally { await s.close(); }
});

// Value: protects=on timeout the hook gives no decision, Claude Code's own prompt stays and the card's screen path answers it with keys; fails_when=a timeout allows or denies, the card loses the question, or its keys no longer work; seam=the real server with a short wait, the hook script, a fake worker
test('timeout: no decision, and the card falls back to the screen\'s prompt, whose keys still answer it', async () => {
  const s = await serve({ askWaitMs: 600 });
  try {
    const a = await s.start('FAKE:perm');
    await until(() => s.card(a)?.dialog?.kind === 'permission');
    await until(() => /HOOK GAVE NO DECISION/.test(s.screen(a)), 10_000);
    assert.doesNotMatch(s.screen(a), /PERMISSION (allow|deny)/);
    s.app.quests.tick();
    await until(() => s.card(a)?.dialog?.kind === 'screen');
    const d = s.card(a).dialog;
    assert.match(d.question, /Do you want to create settings\.json\?/);
    assert.deepEqual(d.options, ['Yes', 'No']);
    assert.equal(s.card(a).status, 'needs-input');
    assert.deepEqual(s.app.quests.answerDialog(a, d.id, 0), { ok: true });
    await until(() => /DIALOG ANSWERED Yes/.test(s.screen(a)));
  } finally { await s.close(); }
});

// Value: protects=a question only the Notification hook saw still makes the card say needs input, Vega is told, and it clears once the worker works again; an unknown type is logged; fails_when=the card says running while the worker waits, or the notice outlives the answer; seam=the real server and the hook script, a fake worker drawing a question detectDialog can't read
test('a notice the screen can\'t read: needs input on the card, answered in the terminal, gone once it works again', async () => {
  const s = await serve();
  try {
    const a = await s.start('FAKE:notify');
    await until(() => /Sample Tool wants to know/.test(s.screen(a)));
    await until(() => s.card(a)?.dialog?.kind === 'notice');
    assert.equal(detectDialog(s.app.quests.screenOf(a).viewport()), null, 'the screen doesn\'t read this one');
    const d = s.card(a).dialog;
    assert.deepEqual({ ...d, id: d.id.replace(/\d+$/, 'n') }, { id: 'notice:n', kind: 'notice', question: 'Sample Tool has a question for you', options: [], footer: 'Answer it in the terminal.' });
    assert.equal(s.card(a).status, 'needs-input');
    assert.match(s.app.quests.answerDialog(a, d.id, 0).error, /answer it in its terminal/);
    s.app.quests.writeTo(a, 'x'); // the user's key in its terminal
    await until(() => /NOTICE ANSWERED/.test(s.screen(a)));
    await until(() => !s.card(a).dialog);
    assert.equal(s.card(a).status, 'running');
    // A type Star Quest doesn't handle: logged, nothing shown
    const wa = s.app.quests.workers.get(a);
    assert.equal((await s.hook(wa.hookToken, { hook_event_name: 'Notification', notification_type: 'made_up_type', message: 'x' })).status, 204);
    assert.ok(s.warned.some(l => /doesn't handle \(type "made_up_type"\)/.test(l)));
    assert.equal(s.card(a).dialog, null);
  } finally { await s.close(); }
});

// Value: protects=Vega's status says it waits on a question its Notification hook told of, nothing is typed into it meanwhile, and its next turn event ends it; fails_when=the notice is dropped, typed over, or outlives the answer; seam=the real server's /billion-hook with a do-nothing Vega
test('Vega: a Notification makes its status a question with no buttons, holds its queue, and its next turn event ends it', async () => {
  const dir = tmp('sq-perm-vega-');
  const command = ({ settings }) => ({ file: process.execPath, args: ['-e', 'console.log("Vega is here and ready"); process.stdin.on("data", d => console.log("GOT", JSON.stringify(String(d)))); setInterval(() => {}, 1000)'], hooks: !!settings });
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command, idleMs: 100 } });
  const hook = (event, extra = {}) => fetch(`http://127.0.0.1:${app.port}/billion-hook`, { method: 'POST', headers: { Authorization: `Bearer ${app.billion.hookToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ hook_event_name: event, prompt_id: 'p1', ...extra }) }).then(r => r.status);
  try {
    const vs = JSON.parse(readFileSync(join(dir, 'mcp', 'billion-settings.json'), 'utf8'));
    assert.ok(vs.hooks.Notification, 'registered');
    await until(() => app.billion.running);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(await hook('Stop'), 204);
    assert.equal(await hook('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' }), 204);
    assert.deepEqual({ ...app.billion.dialog, since: 0 }, { id: 'notice:1', kind: 'notice', question: 'Claude needs your permission', options: [], footer: 'Answer it in the terminal.', since: 0 });
    assert.match(app.billion.answerDialog('notice:1', 0).error, /answer it in my terminal/);
    app.billion.send('Sample message for Vega');
    await new Promise(r => setTimeout(r, 400));
    assert.equal(app.billion.queued, 1, 'nothing typed in while it waits on a question');
    assert.equal(await hook('PreToolUse', { tool_name: 'Write' }), 204);
    assert.ok(app.billion.dialog, 'PreToolUse comes before the permission check: not an answer');
    assert.equal(await hook('PostToolUse', { tool_name: 'Write', agent_id: 'sub1' }), 204);
    assert.ok(app.billion.dialog, 'a subagent\'s tool is not its answer');
    assert.equal(await hook('PostToolUse', { tool_name: 'Read' }), 204);
    assert.ok(app.billion.dialog, 'another tool run alongside ending is no answer');
    assert.equal(await hook('Stop'), 204);
    assert.equal(app.billion.dialog, null, 'its turn ended: answered');
    assert.equal(await hook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' }), 204);
    assert.equal(app.billion.dialog, null);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=the card keeps the question through a repaint's blank frame, and a notice outlives a hook ask that timed out; fails_when=one bad screen read ends the Allow/Deny ask, or the card says Running while an unread prompt waits; seam=the real server, a fake worker
test('a blank frame doesn\'t end the ask; a notice that came during an ask outlives its timeout', async () => {
  const s = await serve({ askWaitMs: 1500 });
  try {
    const a = await s.start('FAKE:perm');
    await until(() => s.card(a)?.dialog?.kind === 'permission');
    await until(() => detectDialog(s.app.quests.screenOf(a).viewport()));
    s.app.quests.tick();
    const id = s.card(a).dialog.id;
    s.app.quests.screenOf(a).write('\x1b[2J\x1b[H'); // a repaint caught blank
    await new Promise(r => setTimeout(r, 300)); s.app.quests.tick();
    s.app.quests.writeTo(a, '\x1b[B'); // it draws its prompt again
    await new Promise(r => setTimeout(r, 700)); s.app.quests.tick();
    assert.equal(s.card(a).dialog?.id, id, 'the same ask, still Allow / Deny');

    // A prompt the screen can't read: the hook's ask and a notice; the ask times out, the notice stays
    const b = await s.start('FAKE:steps=One');
    await until(() => s.app.quests.read(b).steps >= 1);
    const wb = s.app.quests.workers.get(b);
    const asked = s.hook(wb.hookToken, { hook_event_name: 'PermissionRequest', tool: 'mcp__sample__lookup', input: 'weather in Paris', cut: false });
    await until(() => s.card(b)?.dialog?.kind === 'permission');
    assert.equal((await s.hook(wb.hookToken, { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission' })).status, 204);
    assert.deepEqual(await (await asked).json(), {}, 'timed out: no decision');
    await new Promise(r => setTimeout(r, 600)); s.app.quests.tick();
    assert.equal(s.card(b).dialog?.kind, 'notice', 'still waiting: the notice shows');
    assert.equal(s.card(b).status, 'needs-input');
  } finally { await s.close(); }
});
