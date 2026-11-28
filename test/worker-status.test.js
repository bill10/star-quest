// A worker's real status (server/quests.js statusOf): running, needs input (a Claude Code dialog on its screen,
// answered from its card), stalled (ten minutes with no screen change and no step), gone; Vega's [Job board]
// lines for each; a restart that resumes each worker's conversation (--resume), once; the "continue" a transient
// API error gets typed into a worker. Workers are test/fake-worker.js in throwaway repos: no Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createQuests, claudeWorker, STATUS_STALLED_MS } from '../server/quests.js';
import { handleMcpMessage } from '../server/mcp.js';
import { createWatcher, CONTINUE_DELAYS_MS } from '../server/agent-watch.js';
import { fakeWorker, fakeRepo } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const screenOf = (q, id) => (q.screenOf(id)?.lines(60) ?? []).join('\n');

// quests.js on a config dir (fresh, or one a "previous server" left), a stub Vega, a clock to move, and /mcp
async function setup({ dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-status-'))), repo = fakeRepo(), command = fakeWorker, clock = { t: Date.now() } } = {}) {
  const told = [];
  const billion = { running: true, send: text => { told.push(text); return true; } };
  let url, q;
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const worker = q.workerOf(String(req.headers.authorization).replace(/^Bearer /, ''));
    if (!worker) { res.statusCode = 401; return res.end(); }
    res.end(JSON.stringify(await handleMcpMessage(JSON.parse(body), null, null, { quests: q, worker })));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${srv.address().port}/mcp`;
  q = createQuests({ configDir: dir, billion: () => billion, mcpUrl: () => url, worker: { command }, now: () => clock.t });
  q.addRepo(repo.dir);
  return {
    dir, repo, q, told, clock, card: id => q.read(id),
    async stop() { q.stop(); await new Promise(r => srv.close(r)); },
    async cleanup() { await this.stop(); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
}

test('claudeWorker: a fresh worker names its conversation, a resumed one picks it back up', () => {
  const fresh = claudeWorker({ prompt: 'Quest: x', mcpConfig: '/m.json', sessionId: 'abc' }).args;
  assert.deepEqual(fresh.slice(-3), ['--session-id', 'abc', 'Quest: x']);
  const again = claudeWorker({ prompt: 'Carry on', mcpConfig: '/m.json', sessionId: 'abc', resume: true }).args;
  assert.deepEqual(again.slice(-3), ['--resume', 'abc', 'Carry on']);
  assert.equal(again[0], '--mcp-config', 'the config flag stays first');
});

test('needs input: a dialog on the worker\'s screen shows on its card, Billion is told once, and the card\'s answer presses the keys', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Clean the build', detail: 'FAKE:dialog', requiresPr: false });
    await s.q.dispatch();
    await until(() => s.q.statusOf(s.card(card.id)) === 'needs-input');
    const v = s.q.view().cards.find(c => c.id === card.id);
    assert.equal(v.status, 'needs-input');
    assert.match(v.dialog.question, /Do you want to proceed\?/);
    assert.deepEqual(v.dialog.options, ['Yes', 'Yes, and don\'t ask again for rm commands', 'No, and tell Claude what to do differently (esc)']);
    await until(() => s.told.some(t => /stopped on a Claude Code question/.test(t)));
    const line = s.told.find(t => /stopped on a Claude Code question/.test(t));
    assert.match(line, /^\[Job board\] \w+ on "Clean the build" \(quest q[0-9a-f]+\)/);
    assert.match(line, /answered: "Do you want to proceed\?" \(Yes \/ Yes, and don't ask again for rm commands \/ No, and tell Claude what to do differently \(esc\)\)\. The user answers it/);
    assert.ok(!line.includes('\n'), 'one line: never the dialog\'s own shape, which Vega\'s echo of it would read as a dialog');
    s.q.tick();
    assert.equal(s.told.filter(t => /Claude Code question/.test(t)).length, 1, 'told once per dialog');
    assert.match(s.q.answerDialog(card.id, 'not this one', 0).error, /already gone/);
    assert.match(s.q.answerDialog(card.id, v.dialog.id, 9).error, /not one of its options/);
    assert.deepEqual(s.q.answerDialog(card.id, v.dialog.id, 1), { ok: true });
    await until(() => /DIALOG ANSWERED Yes, and don't ask again/.test(screenOf(s.q, card.id)));
    await until(() => s.card(card.id).state === 'review', 10_000); // it went on and finished
    assert.equal(s.q.view().cards.find(c => c.id === card.id).dialog, null);
  } finally { await s.cleanup(); }
});

test('stalled after ten minutes with no screen change and no step; running again on a step; gone when it exits', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Think hard', detail: 'FAKE:wait', requiresPr: false });
    await s.q.dispatch();
    await until(() => s.card(card.id).steps === 1);
    await new Promise(r => setTimeout(r, 300)); // its screen settles
    s.q.tick();
    assert.equal(s.q.statusOf(s.card(card.id)), 'running');
    s.clock.t += STATUS_STALLED_MS - 60_000;
    s.q.tick();
    assert.equal(s.q.statusOf(s.card(card.id)), 'running', 'nine minutes is not stalled');
    s.clock.t += 60_000;
    s.q.tick();
    assert.equal(s.q.statusOf(s.card(card.id)), 'stalled');
    assert.equal(s.q.view().cards[0].status, 'stalled');
    assert.match(s.told.at(-1), /^\[Job board\] \w+ on "Think hard" .* has stalled: nothing new on its screen and no step for 10 minutes\. read_agent_screen/);
    s.q.tick();
    assert.equal(s.told.filter(t => /stalled/.test(t)).length, 1, 'told once');
    assert.equal(s.q.list().cards.filter(c => c.state === 'in-progress' && !c.gone).length, 1, 'a stalled worker keeps its place under the cap');
    s.q.setStep(s.card(card.id), 'Still here');
    assert.equal(s.q.statusOf(s.card(card.id)), 'running', 'a step is news');
    s.q.workers.get(card.id).pty.kill();
    await until(() => s.card(card.id).gone);
    assert.equal(s.q.statusOf(s.card(card.id)), 'gone');
    assert.match(s.told.at(-1), /stopped before finishing "Think hard"/);
  } finally { await s.cleanup(); }
});

test('resume: after a restart an In progress quest\'s worker comes back in its worktree, in its own conversation, and Billion hears of it', async () => {
  const first = await setup();
  const { card } = first.q.post({ title: 'Long job', detail: 'FAKE:wait', requiresPr: false });
  await first.q.dispatch();
  await until(() => first.card(card.id).steps === 1);
  const { sessionId, worktree, worker } = first.card(card.id);
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  assert.match(screenOf(first.q, card.id), new RegExp(`session ${sessionId}`));
  await first.stop(); // the server goes down; the card stays In progress on disk
  const s = await setup({ dir: first.dir, repo: first.repo });
  try {
    assert.equal(s.card(card.id).gone, undefined, 'not gone: it is to be resumed');
    assert.equal(s.q.statusOf(s.card(card.id)), 'running');
    s.q.resume();
    await until(() => new RegExp(`resumed ${sessionId}`).test(screenOf(s.q, card.id)));
    assert.equal(s.card(card.id).worker, worker, 'the same worker');
    assert.equal(s.card(card.id).worktree, worktree, 'in its own worktree');
    assert.match(s.told[0], /^\[Job board\] Star Quest restarted\.\nResumed, each in its own conversation and worktree: "Long job" \(\w+, quest q/);
    // The resume prompt has no FAKE: marker, so the fake does its default: steps, commits and finishes
    await until(() => s.card(card.id).state === 'review', 10_000);
  } finally { await s.cleanup(); }
});

test('resume: a worker that can\'t come back (or stops again) sends the quest back to To do with a note, once', async () => {
  const first = await setup();
  const { card } = first.q.post({ title: 'Fragile job', detail: 'FAKE:wait', requiresPr: false });
  const { card: old } = first.q.post({ title: 'Old job', detail: 'FAKE:wait', requiresPr: false });
  await first.q.dispatch();
  await until(() => first.card(card.id).steps === 1 && first.card(old.id).steps === 1);
  await first.stop();
  // A server from before session ids: that card has none to resume
  const saved = JSON.parse((await import('fs')).readFileSync(join(first.dir, 'quests.json'), 'utf8'));
  delete saved.cards.find(c => c.id === old.id).sessionId;
  (await import('fs')).writeFileSync(join(first.dir, 'quests.json'), JSON.stringify(saved));
  // claude --resume with a conversation it can't find prints an error and exits
  const failing = o => (o.resume ? { file: '/bin/sh', args: ['-c', 'echo "No conversation found with session ID"; exit 1'] } : fakeWorker(o));
  const s = await setup({ dir: first.dir, repo: first.repo, command: failing });
  try {
    assert.equal(s.card(old.id).gone, true, 'nothing to resume: gone, for Vega to decide');
    s.q.resume();
    assert.match(s.told[0], /Resumed.*"Fragile job"/);
    assert.match(s.told[0], /Stopped and not resumable .*"Old job"/);
    await until(() => s.card(card.id).state === 'todo');
    const c = s.card(card.id);
    assert.match(c.detail, /resumed after Star Quest restarted, and stopped again before finishing, so this is a fresh start\. Its branch quest\/fragile-job has the work so far\./);
    assert.equal(c.sessionId, undefined, 'the next worker starts a conversation of its own');
    assert.match(s.told.at(-1), /back in To do/);
  } finally { await s.cleanup(); }
});

test('auto-continue: a worker stopped on an overloaded API error gets "continue" typed after 30 s of quiet', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Busy API', detail: 'FAKE:error', requiresPr: false });
    await s.q.dispatch();
    await until(() => /API Error: 529/.test(screenOf(s.q, card.id)));
    const w = createWatcher({ now: () => s.clock.t, log: () => {} });
    w.tick(s.q.agents());
    assert.doesNotMatch(screenOf(s.q, card.id), /GOT INPUT/, 'not straight away');
    s.clock.t += CONTINUE_DELAYS_MS[0];
    w.tick(s.q.agents());
    await until(() => /GOT INPUT "\\u001b\[200~continue\\u001b\[201~"/.test(screenOf(s.q, card.id)) && /GOT INPUT "\\r"/.test(screenOf(s.q, card.id)));
  } finally { await s.cleanup(); }
});

test('the real server: a usage limit on a worker pauses the dispatch and the wake, Home is told; a logout posts a blocking notice; a card\'s dialog answer reaches its worker', async () => {
  const { startServer } = await import('../server/index.js');
  const { connect, view } = await import('../public/billion.js');
  const WebSocket = (await import('ws')).default;
  const { NO_SKILLS } = await import('./demo.js');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-status-server-'))), repo = fakeRepo('finnamon'), clock = { t: Date.now() };
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, clock: () => clock.t, billion: false, quests: { worker: { command: fakeWorker }, maxPerRepo: 5, gh: async () => { throw new Error('no gh in tests'); } } });
  const engine = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  try {
    app.quests.addRepo(repo.dir);
    const { card: ask } = app.quests.post({ title: 'Ask first', detail: 'FAKE:dialog FAKE:wait', requiresPr: false }); // waits on after the answer: nothing paints over it
    await until(() => engine.state.quests?.cards.find(c => c.id === ask.id)?.status === 'needs-input');
    const d = engine.state.quests.cards.find(c => c.id === ask.id).dialog;
    assert.match(d.question, /Do you want to proceed/);
    engine.answerDialog(d.id, 0, ask.id);
    await until(() => /DIALOG ANSWERED Yes\r?$/m.test(screenOf(app.quests, ask.id)));
    engine.answerDialog(d.id, 0, ask.id); // a stale button
    await until(() => engine.state.error?.id === `dialog:${ask.id}`);
    assert.match(engine.state.error.text, /already gone/);

    const { card: lim } = app.quests.post({ title: 'Hit the limit', detail: 'FAKE:limit', requiresPr: false });
    await until(() => /session limit/.test(screenOf(app.quests, lim.id)));
    app.watchAgents();
    assert.equal(app.watcher.holding(), true);
    await until(() => view(engine.state).held?.until > clock.t);
    assert.match(view(engine.state).held.line, /resets 3pm/);
    const { card: next } = app.quests.post({ title: 'Wait for it', detail: 'FAKE:wait', requiresPr: false });
    await app.quests.dispatch();
    assert.equal(app.quests.read(next.id).state, 'todo', 'no worker starts during the pause');
    assert.equal(app.quests.list().cards.filter(c => c.state === 'in-progress').length, 2, 'with room under the cap');
    assert.equal(app.wake.tick(), false);

    // Signed out: the paused worker's screen now says to log in again
    app.quests.workers.get(lim.id).pty.write('x'); // nudge its screen: it echoes GOT INPUT
    app.quests.screenOf(lim.id).write('\r\n  ⎿  API Error: 401 {"type":"error","error":{"type":"authentication_error"}} · Please run /login\r\n');
    await new Promise(r => setTimeout(r, 200));
    app.watchAgents();
    await until(() => view(engine.state).held?.signedOut);
    const notice = app.chat.messages().findLast(m => m.q && /signed out/.test(m.text));
    assert.equal(notice.q.status, 'open', 'posted at once, as a blocking question is');
    assert.match(notice.text, /type \/login/);
    assert.match(screenOf(app.quests, lim.id), /GOT INPUT "x"/);
    assert.doesNotMatch(screenOf(app.quests, lim.id), /continue/, 'nothing typed');
  } finally {
    engine.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    repo.cleanup();
  }
});
