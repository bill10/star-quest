// A pull request never reaches Review without its review's fixes. /ship (Claude Code 2.1.332's ship-local) reviews the
// PR in the worker's session, fixes what it finds in the worktree and says "I don't commit, push, or comment", so five
// workers on 11/25 (PRs #181-#184 and before) stopped with the fixes uncommitted until Vega messaged each by hand.
// finish_job now refuses a PR quest whose worktree has uncommitted changes to tracked files or unpushed commits, and a
// worker left idle after /ship in that state gets FIX_PROMPT typed once. Workers are test/fake-worker.js; repos are
// throwaway git repos with a bare repo in a temp dir as origin. No Claude usage, nothing of the user's touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { execFileSync } from 'child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { createQuests, worktreeState, unshipped, workerPrompt, FIX_PROMPT } from '../server/quests.js';
import { handleMcpMessage } from '../server/mcp.js';
import { fakeWorker, fakeRepo, git } from './demo.js';

const until = async (f, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const screenOf = (q, id) => (q.screenOf(id)?.lines(80) ?? []).join('\n');
const count = (text, re) => text.split('\n').filter(l => re.test(l)).length;

// A fake repo with a bare repo beside it as origin, main pushed
function originRepo() {
  const r = fakeRepo(), bare = join(dirname(r.dir), 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', bare]);
  git(r.dir, 'remote', 'add', 'origin', bare);
  git(r.dir, 'push', '-q', 'origin', 'main');
  return r;
}

async function setup({ remote = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-fixes-'))), repo = remote ? originRepo() : fakeRepo(), told = [];
  const billion = { running: true, send: text => { told.push(text); return true; } };
  let q;
  const srv = createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const worker = q.workerOf(String(req.headers.authorization).replace(/^Bearer /, ''));
    if (!worker) { res.statusCode = 401; return res.end(); }
    res.end(JSON.stringify(await handleMcpMessage(JSON.parse(body), null, null, { quests: q, worker })));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/mcp`;
  const gh = async () => JSON.stringify({ state: 'OPEN', statusCheckRollup: [] }); // the Review card's PR, never the real gh
  q = createQuests({ configDir: dir, billion: () => billion, mcpUrl: () => url, gh, review: () => 'pr', worker: { command: fakeWorker, shipQuietMs: 200, fixIdleMs: 400 } });
  q.addRepo(repo.dir);
  const ticker = setInterval(() => q.tick(), 100); // the server ticks every 10 s; here, often
  return {
    q, told, repo: repo.dir, card: id => q.read(id),
    async run(detail) { const { card } = q.post({ title: 'Fix the thing', detail, requiresPr: true }); await q.dispatch(); return card.id; },
    async cleanup() { clearInterval(ticker); q.stop(); await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
}

test('worktreeState and unshipped: tracked changes, never pushed, ahead; untracked files don\'t count', async () => {
  const r = originRepo();
  try {
    git(r.dir, 'checkout', '-q', '-b', 'quest/x', 'origin/main'); // as Star Quest makes a worktree: it tracks origin/main
    const st = () => worktreeState(r.dir);
    writeFileSync(join(r.dir, 'work.txt'), 'the quest\n');
    git(r.dir, 'add', 'work.txt');
    git(r.dir, 'commit', '-q', '-m', 'work');
    assert.match(git(r.dir, 'status', '-sb'), /\.\.\.origin\/main \[ahead 1\]/);
    assert.equal((await st()).pushedTo, null, 'ahead of main is the quest, not the PR branch');
    assert.match(unshipped(await st()), /quest\/x is not pushed\. Push it with git push -u origin HEAD/);
    git(r.dir, 'push', '-q', 'origin', 'HEAD'); // pushed without -u: origin/quest/x counts
    assert.equal(unshipped(await st()), null);
    writeFileSync(join(r.dir, 'scratch.png'), 'x');
    assert.equal(unshipped(await st()), null, 'an untracked file is not a fix');
    writeFileSync(join(r.dir, 'README.md'), '# changed\n');
    assert.deepEqual((await st()).dirty, ['README.md']);
    assert.match(unshipped(await st()), /not committed \(README\.md\)/);
    git(r.dir, 'commit', '-q', '-am', 'fix');
    assert.match(unshipped(await st()), /1 commit not pushed to origin\/quest\/x\. Push it with git push -u origin HEAD/, 'never a bare git push: the upstream is still origin/main');
    git(r.dir, 'push', '-q', '-u', 'origin', 'HEAD');
    assert.equal(unshipped(await st()), null);
    git(r.dir, 'mv', 'work.txt', 'my work.txt');
    assert.deepEqual((await st()).dirty, ['my work.txt'], 'a rename is its new path, unquoted');
    git(r.dir, 'commit', '-q', '-m', 'rename');
    git(r.dir, 'push', '-q');
    git(r.dir, 'push', '-q', 'origin', '--delete', 'quest/x'); // deleted on the remote: the upstream is [gone]
    git(r.dir, 'fetch', '-q', '--prune', 'origin');
    assert.match(unshipped(await st()), /is not pushed/);
    git(r.dir, 'push', '-q', '-u', 'origin', 'HEAD');
    git(r.dir, 'checkout', '-q', '--detach');
    assert.match(unshipped(await st()), /not on your branch/);
    git(r.dir, 'checkout', '-q', 'main');
    git(r.dir, 'branch', '-q', '-D', 'quest/x'); // a new quest reusing the name: origin/quest/x is the old one's
    git(r.dir, 'checkout', '-q', '-b', 'quest/x', 'origin/main');
    assert.match(unshipped(await st()), /not what origin\/quest\/x holds/);
    assert.equal(await worktreeState(join(r.dir, 'nowhere')), null);
  } finally { r.cleanup(); }
});

test('finish_job is refused with a dirty or unpushed worktree, and accepted once it is clean and pushed', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:wait');
    await until(() => s.card(id).worktree && s.q.screenOf(id));
    const wt = s.card(id).worktree, pr = { prUrl: 'https://github.com/example/sample/pull/7' };
    writeFileSync(join(wt, 'README.md'), '# review fix\n');
    const dirty = await s.q.finish(s.card(id), pr);
    assert.match(dirty.error, /^Not moved to Review: your worktree has changes that are not committed \(README\.md\).*commit them.*push.*Never merge/s);
    assert.equal(s.card(id).state, 'in-progress');
    git(wt, 'commit', '-q', '-am', 'Review fix');
    assert.match((await s.q.finish(s.card(id), pr)).error, /is not pushed\. Push it with git push -u origin HEAD/);
    git(wt, 'push', '-q', '-u', 'origin', 'HEAD');
    writeFileSync(join(wt, 'README.md'), '# second fix\n');
    git(wt, 'commit', '-q', '-am', 'Another fix');
    assert.match((await s.q.finish(s.card(id), pr)).error, /1 commit not pushed/);
    git(wt, 'push', '-q');
    writeFileSync(join(wt, 'shot.png'), 'untracked');
    const ok = await s.q.finish(s.card(id), pr);
    assert.equal(ok.card?.state, 'review', ok.error);
    assert.ok(s.told.some(t => /is in Review/.test(t)));
  } finally { await s.cleanup(); }
});

test('the same refusal reaches the worker over /mcp: its finish_job after the review is refused, then the nudge gets the fixes pushed', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship FAKE:review FAKE:review-finish');
    await until(() => /Not moved to Review/.test(screenOf(s.q, id)));
    assert.equal(s.card(id).state, 'in-progress', 'no Review without the fixes');
    await until(() => s.card(id).state === 'review');
    assert.equal(count(screenOf(s.q, id), /NUDGE RECEIVED/), 1);
    const st = await worktreeState(s.card(id).worktree);
    assert.deepEqual([st.dirty, st.ahead], [[], 0], 'the fixes are committed and pushed');
    assert.match(git(s.repo, '--git-dir', join(dirname(s.repo), 'origin.git'), 'log', '-1', '--format=%s', s.card(id).branch), /Review fixes/);
  } finally { await s.cleanup(); }
});

test('a worker idle after /ship\'s review with its fixes uncommitted is told once, and not again', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:ship FAKE:review FAKE:ignore-nudge');
    await until(() => /NUDGE RECEIVED/.test(screenOf(s.q, id)));
    await sleep(2500); // many idle periods and ticks, still dirty
    assert.equal(count(screenOf(s.q, id), /NUDGE RECEIVED/), 1, 'typed once');
    assert.equal(s.card(id).state, 'in-progress');
  } finally { await s.cleanup(); }
});

test('no nudge before /ship: a worker that pushed as it worked and stopped with work uncommitted has no review to commit', async () => {
  const s = await setup();
  try {
    const id = await s.run('FAKE:pushed-idle');
    await until(() => /PUSHED AND IDLE/.test(screenOf(s.q, id)));
    await until(async () => (await worktreeState(s.card(id).worktree))?.dirty.length);
    await sleep(2000);
    assert.doesNotMatch(screenOf(s.q, id), /GOT PASTE/);
    assert.ok(!s.card(id).shipped);
  } finally { await s.cleanup(); }
});

test('nothing is typed into a worker still mid-turn after its review, or one already in Review', async () => {
  const s = await setup();
  try {
    const busy = await s.run('FAKE:ship FAKE:review FAKE:review-busy');
    await until(() => /NOT committed/.test(screenOf(s.q, busy)));
    const done = await s.run('FAKE:dirty-after');
    await until(() => s.card(done).state === 'review');
    await until(async () => (await worktreeState(s.card(done).worktree))?.dirty.length);
    await sleep(2000);
    assert.doesNotMatch(screenOf(s.q, busy), /NUDGE RECEIVED/, 'never into a turn');
    assert.doesNotMatch(screenOf(s.q, done), /GOT PASTE/, 'never into a worker in Review');
  } finally { await s.cleanup(); }
});

test('the worker\'s prompt says the review\'s fixes are its to commit and push before finish_job; the nudge says the same', () => {
  const p = workerPrompt({ title: 'Fix the thing', detail: '', requiresPr: true }, 'Kestrel');
  assert.match(p, /after its review, you commit the fixes with their tests, push them to the PR's branch \(`git push -u origin HEAD`\), re-run the fast tests, and retake any screenshots the fixes changed; only then call `finish_job`/);
  assert.match(p, /finish_job refuses while anything is uncommitted or unpushed/);
  assert.match(p, /Never merge the PR/);
  assert.doesNotMatch(workerPrompt({ title: 'Look', detail: '', requiresPr: false }, 'Kestrel'), /\/ship's review/);
  assert.match(FIX_PROMPT, /commit the fixes with their tests, push them.*finish_job.*Never merge/);
});
