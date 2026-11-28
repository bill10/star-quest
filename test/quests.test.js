// Quests (server/quests.js): card states, dispatch into worktrees, the per-repo
// cap, finish and Review, close and archive, a cron schedule, persistence; then
// the tools and the page's adapter on the real server. Workers are
// test/fake-worker.js and repos are throwaway git repos in temp dirs: no Claude
// usage, nothing of the user's touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { createQuests, scheduleHold, checksOf, workerPrompt, slug } from '../server/quests.js';
import { handleMcpMessage } from '../server/mcp.js';
import { describeCron } from '../server/cron.js';
import { startServer } from '../server/index.js';
import { connect, badges, quests as shape } from '../public/billion.js';
import { fakeWorker, fakeRepo, git as sh, NO_SKILLS } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};

// quests.js on a fresh config dir with a fake repo, a stub Vega, a clock to move, and /mcp
// served the way server/index.js serves it (a worker's token gets its own card's tools)
async function setup({ maxPerRepo, gh, review = () => 'pr', t = new Date(2026, 10, 8, 8, 59).getTime() } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-quests-'))), repo = fakeRepo();
  const told = [], clock = { t };
  const billion = { running: true, send: text => { told.push(text); return true; } };
  let url;
  const q = createQuests({ configDir: dir, billion: () => billion, mcpUrl: () => url, worker: { command: fakeWorker }, now: () => clock.t, maxPerRepo, gh, review });
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const worker = q.workerOf(String(req.headers.authorization).replace(/^Bearer /, ''));
    if (!worker) { res.statusCode = 401; return res.end(); }
    res.end(JSON.stringify(await handleMcpMessage(JSON.parse(body), null, null, { quests: q, worker })));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${srv.address().port}/mcp`;
  q.addRepo(repo.dir);
  return {
    dir, repo: repo.dir, q, told, clock,
    card: id => q.read(id),
    async cleanup() { q.stop(); await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
}

test('cards: a post lands in To do; bad posts are refused; list, read, run_at', async () => {
  const s = await setup();
  try {
    const bad = a => s.q.post({ title: 'x', ...a }).error;
    assert.match(s.q.post({ title: ' ' }).error, /title/);
    assert.match(bad({ agent: 'codex' }), /claude/);
    assert.match(bad({ schedule: 'every day' }), /five fields/);
    assert.match(bad({ schedule: '@daily', runAt: '2026-11-20T10:00' }), /not both/);
    assert.match(bad({ runAt: '2026-11-01T10:00' }), /gone by/);
    assert.match(bad({ model: 'opus --dangerously' }), /model/);
    assert.match(bad({ repo: 'nowhere' }), /No repo called nowhere/);
    assert.match(s.q.addRepo('relative/path').error, /absolute/);
    assert.match(s.q.addRepo(s.dir).error, /not a git repository|Star Quest/);
    assert.equal(s.q.addRepo(s.repo).added, false, 'adding twice does nothing');
    const later = s.q.post({ title: 'Renew the car insurance', runAt: '2026-11-30T09:00', detail: 'FAKE:wait' }).card;
    assert.equal(later.state, 'todo');
    assert.equal(later.requiresPr, true, 'a one-time quest ends in a PR unless it says not');
    await s.q.dispatch();
    assert.equal(s.card(later.id).state, 'todo', 'waits for its date');
    assert.deepEqual(s.q.list().cards.map(c => c.id), [later.id]);
    assert.match(s.q.list({ state: 'later' }).error, /state/);
    assert.equal(slug('Fix the login bug!'), 'fix-the-login-bug');
    assert.match(workerPrompt(later, 'Kestrel'), /^Quest: Renew the car insurance\n\nFAKE:wait\n\n---\n\nYou are Kestrel/);
    assert.match(workerPrompt({ ...later, requiresPr: false }, 'Kestrel'), /needs no pull request/);
  } finally { await s.cleanup(); }
});

test('dispatch: a worker in its own worktree and branch, its steps, finish_job to Review, and Billion is told', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Write the done file', detail: 'Write done.txt.', requiresPr: false });
    await until(() => s.card(card.id).state === 'review');
    const c = s.card(card.id);
    assert.equal(c.worker, 'Kestrel');
    assert.equal(c.branch, 'quest/write-the-done-file');
    assert.ok(c.worktree.startsWith(join(s.dir, 'worktrees', `${card.id}-`)), 'under Star Quest\'s config dir');
    assert.equal(c.steps, 2, 'two set_step calls');
    assert.equal(c.summary, 'Wrote done.txt and committed it.');
    assert.match(sh(s.repo, 'log', '--oneline', c.branch), /Do the quest/, 'the work is on the quest\'s branch');
    assert.equal(sh(s.repo, 'status', '--porcelain'), '', 'the user\'s checkout is untouched');
    assert.match(s.told.at(-1), /^\[Job board\] "Write the done file" \(quest q[0-9a-f]{8}, sample\) is in Review\.\nSummary: Wrote done\.txt/);
    assert.ok(s.q.workers.has(card.id), 'its worker idles until the quest is closed');
    const v = s.q.view();
    assert.equal(v.cards[0].state, 'review');
    assert.ok(!JSON.stringify(v).includes(s.dir), 'the page gets repo names, not paths');
  } finally { await s.cleanup(); }
});

test("Billion's wake pace: busy while a worker prints, not once it is quiet; a quest reaching Review counts once", async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Wait', detail: 'FAKE:wait', requiresPr: false });
    await until(() => s.card(card.id)?.steps >= 1);
    const since = s.clock.t;
    assert.equal(s.q.busy(since), true, 'a worker that just printed is running');
    s.clock.t += 4 * 60_000;
    assert.equal(s.q.busy(since), false, 'quiet for 3 minutes: stalled, not running');
    await s.q.finish(s.card(card.id), { summary: 'Waited.' });
    assert.equal(s.q.busy(since), true, 'it reached Review since the last cycle');
    assert.equal(s.q.busy(s.clock.t), false, 'and only until the next one');
    const { card: gone } = s.q.post({ title: 'Leave', detail: 'FAKE:exit', requiresPr: false });
    await until(() => s.card(gone.id)?.gone);
    assert.equal(s.q.busy(s.clock.t), false, 'a stopped worker does not count');
  } finally { await s.cleanup(); }
});

test('the cap: at most maxPerRepo workers in a repo; a stopped worker frees its slot and Billion is told', async () => {
  const s = await setup({ maxPerRepo: 2 });
  try {
    const ids = ['One', 'Two', 'Three'].map(t => s.q.post({ title: t, detail: 'FAKE:wait' }).card.id);
    await until(() => ids.filter(id => s.card(id).step).length === 2);
    await s.q.dispatch();
    assert.deepEqual(ids.map(id => s.card(id).state), ['in-progress', 'in-progress', 'todo']);
    assert.deepEqual(ids.slice(0, 2).map(id => s.card(id).worker), ['Kestrel', 'Viper']);
    assert.match((await s.q.close(ids[0], { accept: true })).error, /still working/);
    s.q.workers.get(ids[0]).pty.kill();
    await until(() => s.card(ids[2]).state === 'in-progress');
    assert.equal(s.card(ids[0]).gone, true);
    assert.match(s.told.find(t => t.includes('stopped')), /^\[Job board\] Kestrel stopped before finishing "One"/);
    assert.equal(s.card(ids[2]).worker, 'Moth', 'a stopped worker\'s quest keeps its name until it is closed');
  } finally { await s.cleanup(); }
});

test('Review with a pull request: checks when known; a merged PR files the quest away and removes the worktree', async () => {
  let pr = { state: 'OPEN', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS' }] };
  const asked = [];
  const s = await setup({ gh: async args => { asked.push(args); return JSON.stringify(pr); } });
  try {
    const { card } = s.q.post({ title: 'Dark mode for settings' });
    await until(() => s.card(card.id).state === 'review');
    await until(() => s.card(card.id).checks);
    assert.equal(s.card(card.id).prNumber, 7);
    assert.deepEqual(asked[0], ['pr', 'view', 'https://github.com/example/sample/pull/7', '--json', 'state,statusCheckRollup']);
    assert.deepEqual(s.card(card.id).checks, { total: 3, passed: 2, failed: 0, pending: 1 });
    assert.match(s.told.at(-1), /Pull request: https:\/\/github.com\/example\/sample\/pull\/7/);
    // Value: protects=CI finishing on a Review PR earns Vega's short wake pace (checksDoneAt, quests.busy); fails_when=the stamp is dropped, set while checks pend, or missed when a re-run finishes between polls; why_new=busy was tested only for a running worker and reaching Review; seam=none; no_claim=real gh output (fake gh)
    const since = s.clock.t;
    s.clock.t += 1000;
    assert.equal(s.q.busy(since), false, 'CI still running is not news');
    pr = { state: 'OPEN', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'SUCCESS' }, { conclusion: 'SUCCESS' }] };
    await s.q.pollPrs(true);
    const doneAt = s.card(card.id).checksDoneAt;
    assert.equal(doneAt, new Date(s.clock.t).toISOString(), 'CI finished: stamped');
    assert.equal(s.q.busy(since), true, 'and the next cycle comes on the short pace');
    s.clock.t += 1000;
    pr = { state: 'OPEN', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'SUCCESS' }, { conclusion: 'FAILURE' }] };
    await s.q.pollPrs(true);
    assert.notEqual(s.card(card.id).checksDoneAt, doneAt, 'a re-run that finished between two polls is a new finish too');
    const again = s.card(card.id).checksDoneAt;
    await s.q.pollPrs(true);
    assert.equal(s.card(card.id).checksDoneAt, again, 'the same checks again are not');
    const worktreeOf = s.card(card.id).worktree;
    pr = { state: 'MERGED', statusCheckRollup: [] };
    await s.q.pollPrs(true);
    const c = s.card(card.id);
    assert.equal(c.state, 'done');
    assert.equal(c.reason, 'Merged, PR #7');
    assert.ok(!existsSync(worktreeOf), 'the worktree is gone');
    assert.match(sh(s.repo, 'branch'), /quest\/dark-mode-for-settings/, 'the branch is kept');
    assert.ok(!s.q.workers.has(card.id), 'and its worker');
    assert.equal(s.q.view().finished[0].id, card.id);
    assert.equal(checksOf([]), null);
  } finally { await s.cleanup(); }
});

test('finish_job checks: a PR quest wants a PR URL, a no-PR quest a summary', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Wait here', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    const c = s.card(card.id);
    assert.match((await s.q.finish(c, { summary: 'done' })).error, /needs a pull request/);
    assert.match((await s.q.finish(c, { prUrl: 'https://example.com/pr/1' })).error, /not a GitHub pull request/);
    c.requiresPr = false;
    assert.match((await s.q.finish(c, {})).error, /summary/);
    assert.equal((await s.q.finish(c, { summary: 'Looked; nothing to change.' })).card.state, 'review');
    assert.match(s.q.setStep(c, 'more').error, /Review/);
  } finally { await s.cleanup(); }
});

test('close: accept files a Review quest away, accept: false sends it back with the note, a To do quest is dropped', async () => {
  const s = await setup();
  try {
    const a = s.q.post({ title: 'Accept me', requiresPr: false }).card;
    const b = s.q.post({ title: 'Send me back', requiresPr: false }).card;
    await until(() => s.card(a.id).state === 'review' && s.card(b.id).state === 'review');
    const aTree = s.card(a.id).worktree;
    const ok = await s.q.close(a.id, { accept: true });
    assert.equal(ok.card.state, 'done');
    assert.equal(ok.card.reason, 'Accepted');
    assert.ok(!existsSync(aTree));
    assert.match((await s.q.close(b.id, { accept: false })).error, /note/);
    const back = (await s.q.close(b.id, { accept: false, note: 'Use tabs, not spaces.' })).card;
    assert.equal(back.state, 'todo');
    assert.match(back.detail, /Sent back by Vega: Use tabs, not spaces\.$/);
    assert.equal(back.worker, undefined);
    assert.ok(back.holdUntil, 'held a moment before a new worker takes it');
    const later = s.q.post({ title: 'Not needed', runAt: '2026-12-01T10:00' }).card;
    assert.match((await s.q.close(later.id, { accept: true })).error, /why/);
    assert.equal((await s.q.close(later.id, { accept: true, note: 'The plan moved past it.' })).card.reason, 'The plan moved past it.');
    assert.deepEqual(s.q.list({ state: 'done' }).cards.map(c => c.id).sort(), [a.id, later.id].sort());
    assert.match((await s.q.close(a.id, { accept: true })).error, /finished already/);
  } finally { await s.cleanup(); }
});

test('send back after a stop: uncommitted work in the old worktree is kept, and a new worker starts in a fresh one', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: '-starts with a dash', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    const old = s.card(card.id).worktree;
    writeFileSync(join(old, 'unsaved.txt'), 'half done\n');
    s.q.workers.get(card.id).pty.kill();
    await until(() => s.card(card.id).gone);
    const back = (await s.q.close(card.id, { accept: false, note: 'Start over.' })).card;
    assert.equal(back.state, 'todo');
    s.clock.t += 61_000;
    await s.q.dispatch();
    await until(() => s.card(card.id).state === 'in-progress' && s.card(card.id).step);
    assert.notEqual(s.card(card.id).worktree, old);
    assert.equal(readFileSync(join(old, 'unsaved.txt'), 'utf8'), 'half done\n', 'the old work is still there');
    assert.match(workerPrompt(card, 'Kestrel'), /^Quest: -starts/, 'a title is never an option');
  } finally { await s.cleanup(); }
});

test('describeCron: every shape in one short 24-hour style, days first, for the Schedules strip', () => {
  const cases = {
    '0 20 * * *': 'Daily 20:00',
    '@daily': 'Daily 00:00',
    '5 9 * * 0-6': 'Daily 09:05',
    '0 9 * * 1': 'Mon 09:00',
    '0 9 * * 7': 'Sun 09:00',
    '0 9 * * 1,3,5': 'Mon, Wed, Fri 09:00',
    '30 7 * * 1-5': 'Weekdays 07:30',
    '0 10 * * 0,6': 'Weekends 10:00',
    '0 9 28 * *': 'Monthly, 28th 09:00',
    '0 9 1 * *': 'Monthly, 1st 09:00',
    '0 18 22 * *': 'Monthly, 22nd 18:00',
    '0 8 13 * *': 'Monthly, 13th 08:00',
    '@monthly': 'Monthly, 1st 00:00',
    '* * * * *': 'Every minute',
    '*/15 * * * *': 'Every 15 min',
    '0 * * * *': 'Hourly',
    '30 * * * *': 'Hourly at :30',
    '0 */2 * * *': 'Every 2 hours',
    '15 */3 * * *': 'Every 3 hours at :15',
  };
  for (const [cron, words] of Object.entries(cases)) assert.equal(describeCron(cron), words, cron);
  for (const [cron, words] of Object.entries(cases)) assert.ok(words.length <= 22, `${cron} stays short: ${words}`);
  // shapes with no short words: the page shows the cron itself
  for (const cron of ['@yearly', '0 9 1,15 * *', '0 9 * 6 *', '0 9 1 * 1', 'nonsense']) assert.equal(describeCron(cron), null, cron);
});

test('a cron schedule posts run quests when due, one unfinished run at a time', async () => {
  const s = await setup();
  try {
    const sched = s.q.post({ title: 'Nightly picks', detail: 'FAKE:wait', schedule: '0 9 * * *' }).card;
    assert.equal(sched.requiresPr, false, 'a schedule\'s runs report a summary by default');
    assert.equal(sched.nextRunAt, new Date(2026, 10, 8, 9, 0).toISOString());
    await s.q.dispatch();
    assert.equal(s.q.view().cards.length, 0, 'not due yet; a schedule is never a column card');
    assert.equal(s.q.view().schedules[0].every, 'Daily 09:00');
    s.clock.t = new Date(2026, 10, 8, 9, 0).getTime();
    await s.q.dispatch();
    const run = s.q.view().cards[0];
    assert.equal(run.scheduleId, sched.id);
    await until(() => s.card(run.id).state === 'in-progress' && s.card(run.id).step);
    assert.equal(s.card(sched.id).runCount, 1);
    assert.equal(s.card(sched.id).nextRunAt, new Date(2026, 10, 9, 9, 0).toISOString());
    s.clock.t = new Date(2026, 10, 9, 9, 0).getTime();
    await s.q.dispatch();
    assert.equal(s.q.view().cards.length, 1, 'held: the last run is still going');
    assert.equal(s.card(sched.id).lastSkip, 'the last run is still going');
    assert.equal(scheduleHold(sched, [{ scheduleId: sched.id, state: 'review', requiresPr: false }]), null, 'a no-PR run in Review does not hold');
  } finally { await s.cleanup(); }
});

// Value: protects=the Bulletin's summary for a new user: Vega's Daily routine runs as Vega's own steps; fails_when=a run goes to a worker (no bulletin tools), the routine needs a repo, or a run is lost silently; why_new=First run now posts the routine before any repo; seam=fireSchedules with a stub Vega
test('the Daily routine: posted with no repo, each run is a [Daily routine] line to Vega, not a worker\'s quest', async () => {
  const s = await setup();
  try {
    const sched = s.q.post({ title: 'Daily routine', detail: 'list_bulletin, drop_item the moot ones, rank_questions, release_bulletin with a brief.', schedule: '0 8,15,20 * * *', requiresPr: false }).card;
    assert.equal(sched.repo, join(s.dir, 'billion'), 'no repo needed: filed under Vega\'s folder');
    assert.equal(s.q.view().schedules[0].repo, 'Vega', 'shown as Vega\'s, not as a project called billion');
    assert.equal(sched.nextRunAt, new Date(2026, 10, 8, 15, 0).toISOString());
    s.clock.t = new Date(2026, 10, 8, 15, 0).getTime();
    await s.q.dispatch();
    assert.equal(s.q.view().cards.length, 0, 'no run quest for a worker');
    const line = s.told.find(x => x.startsWith('[Daily routine]'));
    assert.match(line, new RegExp(`schedule ${sched.id}`));
    assert.match(line, /rank_questions, release_bulletin with a brief/);
    assert.equal(s.card(sched.id).runCount, 1);
    assert.equal(s.card(sched.id).nextRunAt, new Date(2026, 10, 8, 20, 0).toISOString());
    // A routine that ends in a PR, or a user's schedule that only mentions the words, is an ordinary schedule
    assert.equal(s.q.post({ title: 'Daily routine', detail: 'FAKE:wait', schedule: '@daily', requiresPr: true }).card.repo, s.repo);
    assert.equal(s.q.post({ title: 'Daily routine dependency check', detail: 'FAKE:wait', schedule: '@daily' }).card.repo, s.repo);
  } finally { await s.cleanup(); }
});

test('persistence: quests.json keeps the cards; after a restart an In progress quest waits to be resumed (test/worker-status.test.js)', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Long one', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    s.q.stop();
    const again = createQuests({ configDir: s.dir, worker: { command: fakeWorker } });
    assert.equal(again.read(card.id).state, 'in-progress');
    assert.equal(again.read(card.id).gone, undefined, 'its worktree and conversation are there: resume() brings it back');
    assert.equal(again.view().cards.find(c => c.id === card.id).status, 'running');
    again.stop();
    assert.equal(JSON.parse(readFileSync(join(s.dir, 'quests.json'), 'utf8')).repos[0], s.repo);
  } finally { await s.cleanup(); }
});

test('the real server: Billion\'s board tools, a worker\'s token, quests-state on the page and its badge', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-server-'))), repo = fakeRepo('finnamon');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: ({ mcpConfig }) => ({ file: process.execPath, args: ['-e', 'setInterval(()=>{},1e9)', '--', mcpConfig] }) }, quests: { worker: { command: fakeWorker }, gh: async () => { throw new Error('no gh in tests'); } } });
  const engine = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { headers: { origin: `http://127.0.0.1:${app.port}`, cookie: app.cookie } }) });
  try {
    await until(() => app.billion?.token);
    const mcp = (token, name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json()).then(r => r.result ?? r.error);
    assert.match((await mcp(app.billion.token, 'post_job', { title: 'x' })).content[0].text, /No repos yet/);
    assert.match((await mcp(app.billion.token, 'add_repo', { path: repo.dir })).content[0].text, /^Added .*finnamon/);
    const posted = (await mcp(app.billion.token, 'post_job', { title: 'Share a list by link', requires_pr: false, model: 'haiku' })).content[0].text;
    const id = posted.match(/as (q[0-9a-f]{8})/)[1];
    await until(() => engine.state.quests?.cards.some(c => c.id === id && c.state === 'review'));
    const v = shape(engine.state);
    assert.equal(v.review.length, 1);
    assert.equal(v.badge, 0, 'the menu\'s Quests badge counts in progress, not review');
    assert.equal(v.review[0].repo, 'finnamon');
    assert.match((await mcp(app.billion.token, 'list_jobs', {})).content[0].text, new RegExp(`^${id} \\[Review\\] finnamon: Share a list by link`));
    assert.match((await mcp(app.billion.token, 'read_job', { id })).content[0].text, /Model: haiku[^]*Summary:\nWrote done\.txt/);
    // A worker's token gets its own tools only, and stops working with it
    const w = app.quests.workers.get(id);
    assert.equal((await mcp(w.token, 'post_job', { title: 'sneaky' })).message, 'Unknown tool: post_job');
    assert.match((await mcp(app.billion.token, 'close_job', { id, accept: true })).content[0].text, /is finished: Accepted/);
    const denied = await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${w.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 401);
    await until(() => shape(engine.state).finishedCount === 1);
    assert.equal(shape(engine.state).badge, 0);
  } finally {
    engine.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    repo.cleanup();
  }
});

test('the menu\'s Quests badge counts quests in progress, not in review', () => {
  const card = (id, state) => ({ id, state });
  const v = shape({ quests: { cards: [card('a', 'in-progress'), card('b', 'in-progress'), card('c', 'review'), card('d', 'todo')] } });
  assert.equal(v.badge, 2);
  assert.equal(shape({ quests: { cards: [card('c', 'review')] } }).badge, 0);
  const c = { dataset: {}, hidden: false, innerHTML: '' };
  badges({ quests: { cards: [card('a', 'in-progress')] } }, { querySelector: sel => sel.includes('quests') ? c : null });
  assert.equal(c.innerHTML, '1<span class="vh"> in progress</span>');
});
