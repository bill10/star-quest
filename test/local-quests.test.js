// Local quests (server/quests.js reviewMode, finishLocal, merge): a quest that changes code in a repo with no GitHub
// remote, or with gh missing, commits on its branch, finishes with a summary and no PR, and Vega merges it here with
// merge_quest. Throwaway repos with no remote and test/fake-worker.js: no Claude usage, no network, nothing of the
// user's touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createQuests, reviewMode, scheduleHold, workerPrompt } from '../server/quests.js';
import { handleMcpMessage } from '../server/mcp.js';
import { fakeWorker, fakeRepo, git as sh } from './demo.js';

const until = async (f, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 25)); }
};
const NO_GH = async () => { const e = new Error('spawn gh ENOENT'); e.code = 'ENOENT'; throw e; };

// quests.js with the real reviewMode (gh missing unless given), a fake repo with no remote, a stub Vega and /mcp
async function setup({ gh = NO_GH, review } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-local-'))), repo = fakeRepo();
  const told = [];
  const billion = { running: true, send: text => { told.push(text); return true; } };
  let url;
  const q = createQuests({ configDir: dir, billion: () => billion, mcpUrl: () => url, worker: { command: fakeWorker }, gh, ...(review ? { review } : {}) });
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
  // Vega's tools, as Vega's token reaches them
  const vega = async (name, args) => (await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, null, null, { quests: q })).result.content[0].text;
  return {
    dir, repo: repo.dir, q, told, vega,
    card: id => q.read(id),
    async cleanup() { q.stop(); await new Promise(r => srv.close(r)); rmSync(dir, { recursive: true, force: true }); repo.cleanup(); },
  };
}

test('a local quest: dispatched as local, committed on its branch, finished without a PR, read and merged by merge_quest', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Write the done file', detail: 'Write done.txt.' });
    assert.equal(card.requiresPr, true);
    await until(() => s.card(card.id).state === 'review');
    const c = s.card(card.id);
    assert.equal(c.review, 'local', 'no remote: local');
    assert.equal(c.base, 'main');
    assert.equal(c.prUrl, undefined);
    assert.equal(c.summary, 'Wrote done.txt and committed it.');
    assert.match(s.told.at(-1), /is in Review\.\nLocal: no pull request\. Branch quest\/write-the-done-file, 1 commit ahead of main\..*merge_quest/);
    assert.equal(s.q.view().cards[0].review, 'local', 'the page gets it, for its "Local" tag');

    const prompt = workerPrompt(c, 'Kestrel');
    assert.match(prompt, /local merge, not a pull request/);
    assert.match(prompt, /git diff main\.\.\.HEAD/);
    assert.match(prompt, /never push/);
    assert.doesNotMatch(prompt, /git push -u origin HEAD|ask_for_ship` and end|\/ship \(it is/);

    assert.match(await s.vega('list_jobs', {}), /Review; local, no PR\]/);
    const read = await s.vega('read_job', { id: card.id });
    assert.match(read, /Needs a pull request: no: a local quest, merged here with merge_quest into main/);
    assert.match(read, /Commits on quest\/write-the-done-file not on main \(1\):\n[0-9a-f]{7,} Do the quest/);
    assert.match(read, /Diff stat \(git diff main\.\.\.quest\/write-the-done-file\):\n done\.txt \| 1 \+\n 1 file changed/);

    const tree = c.worktree;
    const said = await s.vega('merge_quest', { id: card.id });
    assert.match(said, /^Merged "Write the done file" into main on this machine as [0-9a-f]{7} \(1 commit squashed\)/);
    assert.equal(s.card(card.id).state, 'done');
    assert.match(s.card(card.id).reason, /^Merged locally into main \([0-9a-f]{7}\)$/);
    assert.ok(!existsSync(tree), 'the worktree is removed');
    assert.equal(sh(s.repo, 'log', '-1', '--format=%s', 'main').trim(), 'Write the done file', 'squashed, with the title as the message');
    assert.equal(sh(s.repo, 'rev-list', '--count', 'main').trim(), '2', 'one commit on top of the first');
    assert.equal(readFileSync(join(s.repo, 'done.txt'), 'utf8'), 'Quest: Write the done file\n', 'the checkout of main has the file');
    assert.equal(sh(s.repo, 'status', '--porcelain'), '', 'and is clean');
    assert.match(await s.vega('merge_quest', { id: card.id }), /is in Finished: only a local quest in Review is merged/);
  } finally { await s.cleanup(); }
});

test('finish_job on a local quest: refused with uncommitted changes, off its branch, or with a PR URL; ask_for_ship refused', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Wait here', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    const c = s.card(card.id);
    assert.equal(c.review, 'local');
    assert.match(s.q.shipTo(card.id).error, /local: no pull request and no \/ship/);
    assert.match((await s.q.finish(c, {})).error, /summary/);
    assert.match((await s.q.finish(c, { summary: 'Done.', prUrl: 'https://github.com/example/sample/pull/3' })).error, /local: no pull request/);
    writeFileSync(join(c.worktree, 'README.md'), '# changed\n');
    assert.match((await s.q.finish(c, { summary: 'Done.' })).error, /^Not moved to Review: your worktree has changes that are not committed \(README\.md\)/);
    sh(c.worktree, 'checkout', '-q', '-b', 'elsewhere');
    sh(c.worktree, 'commit', '-q', '-am', 'Change the readme');
    assert.match((await s.q.finish(c, { summary: 'Done.' })).error, /you are on elsewhere, not your quest's branch quest\/wait-here/);
    sh(c.worktree, 'checkout', '-q', 'quest/wait-here');
    sh(c.worktree, 'merge', '-q', '--ff-only', 'elsewhere');
    writeFileSync(join(c.worktree, 'newModule.js'), 'export {};\n');
    assert.match((await s.q.finish(c, { summary: 'Done.' })).error, /new files that are not committed \(newModule\.js\), and only committed work is merged/);
    writeFileSync(join(c.worktree, '.gitignore'), 'build/\n');
    sh(c.worktree, 'add', 'newModule.js', '.gitignore');
    sh(c.worktree, 'commit', '-q', '-m', 'Add the module');
    mkdirSync(join(c.worktree, 'build'));
    writeFileSync(join(c.worktree, 'build', 'out.js'), 'ignored: fine\n');
    assert.equal((await s.q.finish(c, { summary: 'Changed the readme.' })).card.state, 'review');
    await s.q.finish(c, { prUrl: 'https://github.com/example/sample/pull/5' });
    assert.equal(s.card(card.id).prUrl, undefined, 'a later PR URL never lands on a local quest');
  } finally { await s.cleanup(); }
});

test('merge_quest refuses, changing nothing: a dirty worktree, a conflict with main, a dirty checkout of main; then merges', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Write the done file' });
    await until(() => s.card(card.id).state === 'review');
    const c = s.card(card.id), main0 = sh(s.repo, 'rev-parse', 'main').trim();

    writeFileSync(join(c.worktree, 'done.txt'), 'edited after finishing\n');
    assert.match(await s.vega('merge_quest', { id: card.id }), /Its worktree has changes that are not committed \(done\.txt\).*Nothing was merged/);
    sh(c.worktree, 'checkout', '--', 'done.txt');

    writeFileSync(join(s.repo, 'done.txt'), 'main got here first\n');
    sh(s.repo, 'add', 'done.txt');
    sh(s.repo, 'commit', '-q', '-m', 'Main moves on');
    const main1 = sh(s.repo, 'rev-parse', 'main').trim();
    assert.notEqual(main1, main0);
    assert.match(await s.vega('merge_quest', { id: card.id }), /quest\/write-the-done-file conflicts with main .* in done\.txt\. Nothing was merged\. Send it back/);
    assert.equal(sh(s.repo, 'rev-parse', 'main').trim(), main1, 'main untouched');
    sh(s.repo, 'reset', '-q', '--hard', main0);

    writeFileSync(join(s.repo, 'README.md'), '# someone is editing this\n');
    assert.match(await s.vega('merge_quest', { id: card.id }), new RegExp(`The checkout at ${s.repo} has main out with changes that are not committed \\(README\\.md\\)\\. Nothing was merged\\.`));
    assert.equal(sh(s.repo, 'rev-parse', 'main').trim(), main0);
    assert.equal(readFileSync(join(s.repo, 'README.md'), 'utf8'), '# someone is editing this\n', 'their edit is left alone');
    assert.equal(s.card(card.id).state, 'review');
    sh(s.repo, 'checkout', '--', 'README.md');

    writeFileSync(join(s.repo, 'notes.txt'), 'untracked: fine\n');
    assert.match(await s.vega('merge_quest', { id: card.id }), /^Merged/);
    assert.equal(s.card(card.id).state, 'done');
  } finally { await s.cleanup(); }
});

test('merge_quest with main checked out nowhere moves the branch ref; main that moved without conflict still merges', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Write the done file' });
    await until(() => s.card(card.id).state === 'review');
    writeFileSync(join(s.repo, 'other.txt'), 'unrelated\n');
    sh(s.repo, 'add', 'other.txt');
    sh(s.repo, 'commit', '-q', '-m', 'Unrelated change on main');
    sh(s.repo, 'checkout', '-q', '-b', 'side');
    assert.match(await s.vega('merge_quest', { id: card.id }), /^Merged/);
    assert.equal(sh(s.repo, 'symbolic-ref', '--short', 'HEAD').trim(), 'side', 'the checkout is left on its branch');
    assert.equal(sh(s.repo, 'show', 'main:done.txt'), 'Quest: Write the done file\n');
    assert.equal(sh(s.repo, 'show', 'main:other.txt'), 'unrelated\n');
    assert.equal(sh(s.repo, 'log', '-1', '--format=%P', 'main').split(' ').length, 1, 'a squash: one parent');
  } finally { await s.cleanup(); }
});

test('nothing to merge, and send back: close_job accept: false puts a local quest back in To do, naming its branch', async () => {
  const s = await setup();
  try {
    const { card } = s.q.post({ title: 'Look only', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    await s.q.finish(s.card(card.id), { summary: 'Nothing needed changing.' });
    assert.match(await s.vega('merge_quest', { id: card.id }), /has no commits that main lacks\. Nothing was merged\. If that is the right result, close_job accept: true/);
    assert.match(await s.vega('close_job', { id: card.id, accept: false, note: 'Add the done file.' }), /back in To do/);
    const c = s.card(card.id);
    assert.equal(c.state, 'todo');
    assert.match(c.detail, /Sent back by Vega: Add the done file\. \(its branch quest\/look-only has the last worker's commits\)$/);
    for (const k of ['review', 'base', 'branch', 'worktree', 'summary']) assert.equal(c[k], undefined, k);
    assert.match(await s.vega('merge_quest', { id: card.id }), /in To do: only a local quest in Review is merged/);
  } finally { await s.cleanup(); }
});

test('reviewMode: no remote, a remote off GitHub, or a GitHub remote with gh missing or signed out is local; GitHub with gh signed in is a PR', async () => {
  const { dir, cleanup } = fakeRepo();
  try {
    const calls = [];
    const signedIn = async args => { calls.push(args.join(' ')); return 'Logged in to github.com'; };
    assert.equal(await reviewMode(dir, { gh: signedIn }), 'local', 'no remote');
    assert.deepEqual(calls, [], 'gh is not asked without a GitHub remote');
    sh(dir, 'remote', 'add', 'origin', 'git@gitlab.example.com:alex/sample.git');
    assert.equal(await reviewMode(dir, { gh: signedIn }), 'local', 'a remote off GitHub');
    sh(dir, 'remote', 'set-url', 'origin', 'https://github.com/example/sample.git');
    assert.equal(await reviewMode(dir, { gh: NO_GH }), 'local', 'gh missing');
    assert.equal(await reviewMode(dir, { gh: async () => { throw new Error('You are not logged into any GitHub hosts.'); } }), 'local', 'gh signed out');
    await assert.rejects(reviewMode(dir, { gh: async () => { throw Object.assign(new Error('Command failed'), { stderr: 'error connecting to api.github.com' }); } }), /Command failed/,
      'offline: not a sign-out, so it throws and the quest stays a PR quest');
    assert.equal(await reviewMode(dir, { gh: signedIn }), 'pr');
    assert.deepEqual(calls, ['auth status --hostname github.com']);
    sh(dir, 'remote', 'set-url', 'origin', 'git@github.com:example/sample.git');
    assert.equal(await reviewMode(dir, { gh: signedIn }), 'pr', 'ssh to GitHub too');
    sh(dir, 'remote', 'set-url', 'origin', 'git@github.com-work:example/sample.git');
    const aliases = { 'github.com-work': 'github.com', 'git.example.com': 'git.example.com' };
    assert.equal(await reviewMode(dir, { gh: signedIn, sshHost: async h => aliases[h] }), 'pr', 'an ssh alias for GitHub');
    sh(dir, 'remote', 'set-url', 'origin', 'git@git.example.com:example/sample.git');
    assert.equal(await reviewMode(dir, { gh: signedIn, sshHost: async h => aliases[h] }), 'local');
  } finally { cleanup(); }
});

test('a gh check that fails for another reason (offline) keeps the quest a PR quest', async () => {
  const s = await setup({ review: async () => { throw new Error('error connecting to api.github.com'); } });
  try {
    const { card } = s.q.post({ title: 'Wait here', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    assert.equal(s.card(card.id).review, 'pr');
  } finally { await s.cleanup(); }
});

test('a schedule held by a local run in Review says so, not "pull request"', () => {
  const s = { id: 's1' };
  assert.equal(scheduleHold(s, [{ scheduleId: 's1', state: 'review', requiresPr: true, review: 'local' }]), 'the last run is in Review, waiting to be merged');
  assert.equal(scheduleHold(s, [{ scheduleId: 's1', state: 'review', requiresPr: true, review: 'pr' }]), 'the last run\'s pull request is in review');
});

test('a repo with a GitHub remote and no gh dispatches a local quest, from its own main (no fetch, no push)', async () => {
  const s = await setup({ gh: NO_GH });
  try {
    sh(s.repo, 'remote', 'add', 'origin', 'https://github.com/example/sample.git'); // never fetched or pushed: a local quest stays here
    const { card } = s.q.post({ title: 'Write the done file' });
    await until(() => s.card(card.id).state === 'review');
    assert.equal(s.card(card.id).review, 'local');
    assert.equal(s.card(card.id).base, 'main');
    assert.match(await s.vega('merge_quest', { id: card.id }), /^Merged/);
  } finally { await s.cleanup(); }
});

test('the PR flow is unchanged: a PR quest needs pr_url, never gets a local tag, and merge_quest points at gh', async () => {
  const s = await setup({ review: () => 'pr' });
  try {
    const { card } = s.q.post({ title: 'Ship it', detail: 'FAKE:wait' });
    await until(() => s.card(card.id).step);
    const c = s.card(card.id);
    assert.equal(c.review, 'pr');
    assert.match(workerPrompt(c, 'Kestrel'), /open the pull request with \/ship/);
    assert.match(workerPrompt(c, 'Kestrel'), /Push with `git push -u origin HEAD`/);
    assert.match((await s.q.finish(c, { summary: 'done' })).error, /needs a pull request/);
    assert.equal((await s.q.finish(c, { prUrl: 'https://github.com/example/sample/pull/7', summary: 'Opened the PR.' })).card.state, 'review');
    assert.equal(s.q.view().cards[0].review, 'pr');
    assert.match(await s.vega('merge_quest', { id: card.id }), /has a pull request \(https:\/\/github\.com\/example\/sample\/pull\/7\): merge it with gh pr merge/);
    assert.doesNotMatch(await s.vega('list_jobs', {}), /local/);
  } finally { await s.cleanup(); }
});

test('add_repo create: a new local repo on main with a first commit, added; refused over a folder with files', async () => {
  const s = await setup();
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sq-projects-')));
  try {
    const said = await s.vega('add_repo', { path: join(root, 'garden-planner'), create: true });
    assert.match(said, /^Made a new local repo at .*garden-planner \(main, with a README and a first commit\) and added it/);
    const dir = join(root, 'garden-planner');
    assert.equal(sh(dir, 'symbolic-ref', '--short', 'HEAD').trim(), 'main');
    assert.equal(sh(dir, 'log', '--format=%s').trim(), 'First commit');
    assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), '# garden-planner\n');
    assert.ok(s.q.repos().includes(dir));
    assert.match(await s.vega('add_repo', { path: dir, create: true }), /was already added/, 'a repo already there is just added');
    const busy = join(root, 'busy');
    mkdirSync(busy);
    writeFileSync(join(busy, 'a.txt'), 'x');
    assert.match(await s.vega('add_repo', { path: busy, create: true }), /already has files and is not a git repository/);
    assert.match(await s.vega('add_repo', { path: join(root, 'no', 'such', 'place'), create: true }), /does not exist/);
    assert.match(await s.vega('add_repo', { path: join(s.dir, 'stray'), create: true }), /inside Star Quest's own folder/);
    assert.ok(!existsSync(join(s.dir, 'stray')), 'nothing made in Star Quest\'s folder');
    // Its first quest is local and merges
    const { card } = s.q.post({ title: 'Write the done file', repo: 'garden-planner' });
    await until(() => s.card(card.id).state === 'review');
    assert.equal(s.card(card.id).review, 'local');
    assert.match(await s.vega('merge_quest', { id: card.id }), /^Merged/);
  } finally { rmSync(root, { recursive: true, force: true }); await s.cleanup(); }
});
