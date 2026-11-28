// Settings' Update (server/update.js, server/update-run.js): the version and how far behind
// origin/main, read off a scratch git repo (a bare origin, a clone that plays Star Quest's
// checkout, and a second clone that pushes new commits); the fetch cache; the refusals (local
// changes, another branch, diverged); waiting for workers; the detached child's job, with a
// spawn that starts nothing; the child itself run against the scratch clone with a stand-in
// process as "the server" and a stand-in restart; and the page's adapter. Never the real
// checkout, ~/.star-quest or the server on 7077; nothing real is restarted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import { execFileSync, spawn } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { createUpdater, redact, FETCH_MS } from '../server/update.js';
import { version } from '../public/billion.js';
import { scratchCheckout } from './scratch-git.js';

const RUN = fileURLToPath(new URL('../server/update-run.js', import.meta.url));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const until = async (f, ms = 10000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 50)); }
};

// A spawn that starts nothing: it records the call and writes what a child would have logged
function fakeSpawn(log = '') {
  const calls = [];
  const fn = (file, args, opts) => {
    if (log) writeSync(opts.stdio[1], log);
    const child = new EventEmitter();
    child.pid = 4242; child.unref = () => {};
    calls.push({ file, args, opts, child });
    return child;
  };
  fn.calls = calls;
  return fn;
}

// Value: protects=the version line, "N updates available" and What's new; fails_when=behind is miscounted, subjects missing or out of order, the fetch runs on every read or never, or Check for updates isn't held to 10 s; why_new=Settings is new; seam=real git on a scratch origin and clone; no_claim=GitHub's own auth
test('version and behind: HEAD\'s sha and date, origin/main\'s new commits newest first, the fetch cached 10 minutes and a check at most every 10 s', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  let t = 1_000_000;
  const u = createUpdater({ dir: s.dir, configDir: config, now: () => t, spawn: fakeSpawn() });
  try {
    const first = await u.info();
    assert.equal(first.version.sha, git(s.dir, 'rev-parse', '--short', 'HEAD'));
    assert.match(first.version.date, /^\d{4}-\d\d-\d\dT/);
    assert.equal(first.behind, 0);
    assert.equal(first.blocked, null);
    assert.equal(first.checkFailed, null);
    assert.equal(first.step, null);

    s.push('Quests page: wider cards', 'fix: Home keeps the draft');
    assert.equal((await u.info()).behind, 0, 'cached: no fetch within 10 minutes');
    const checked = await u.info({ fresh: true });
    assert.equal(checked.behind, 2, 'Check for updates fetches');
    assert.deepEqual(checked.commits.map(c => c.subject), ['fix: Home keeps the draft', 'Quests page: wider cards'], 'newest first');
    assert.match(checked.commits[0].sha, /^[0-9a-f]{7,}$/);

    s.push('Backpack: previews');
    t += 5_000;
    assert.equal((await u.info({ fresh: true })).behind, 2, 'a second check within 10 s doesn\'t fetch');
    t += 6_000;
    assert.equal((await u.info({ fresh: true })).behind, 3, 'after 10 s it does');
    s.push('Map: a ninth slot');
    t += FETCH_MS - 1000;
    assert.equal((await u.info()).behind, 3);
    t += 2000;
    assert.equal((await u.info()).behind, 4, 'a plain read fetches once the last fetch is 10 minutes old');

    // An unreachable origin: the last origin/main stays, and the check says why
    git(s.dir, 'remote', 'set-url', 'origin', join(s.root, 'nowhere.git'));
    t += 11_000;
    const failed = await u.info({ fresh: true });
    assert.match(failed.checkFailed, /^Could not check origin: /);
    assert.equal(failed.behind, 4);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

// Value: protects=the checkout from a pull that can't or shouldn't run; fails_when=Update starts with local changes, off main, or with commits origin lacks, or untracked files block it; why_new=Update is new; seam=real git; no_claim=what git pull does on a race after the check (the child's own git refuses)
test('refusals: local changes, another branch, a detached HEAD and a diverged checkout; untracked files are fine', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  const spawn = fakeSpawn();
  const u = createUpdater({ dir: s.dir, configDir: config, spawn });
  try {
    assert.deepEqual(await u.start({}), { error: 'Already up to date.' });
    s.push('New thing');
    await u.info({ fresh: true });

    writeFileSync(join(s.dir, 'scratch.txt'), 'untracked\n');
    assert.equal((await u.info()).blocked, null, 'an untracked file doesn\'t block it');

    writeFileSync(join(s.dir, 'README.md'), '# edited\n');
    const dirty = await u.info();
    assert.equal(dirty.blocked, 'The checkout has local changes (1 file). Commit or put them aside, then update.');
    assert.deepEqual(await u.start({ mode: 'now' }), { error: dirty.blocked });
    git(s.dir, 'checkout', '-q', 'README.md');

    git(s.dir, 'checkout', '-q', '-b', 'experiment');
    assert.match((await u.info()).blocked, /^The checkout is on experiment, not main\./);
    git(s.dir, 'checkout', '-q', '--detach');
    assert.match((await u.info()).blocked, /isn't on a branch/);
    git(s.dir, 'checkout', '-q', 'main');

    writeFileSync(join(s.dir, 'mine.txt'), 'a local commit\n');
    git(s.dir, 'add', 'mine.txt'); git(s.dir, 'commit', '-q', '-m', 'Mine');
    const diverged = await u.info();
    assert.equal(diverged.blocked, 'The checkout has commits that aren\'t on origin/main, so it can\'t fast-forward.');
    assert.deepEqual(await u.start({ mode: 'now' }), { error: diverged.blocked });
    assert.equal(spawn.calls.length, 0, 'nothing was started');

    const none = await createUpdater({ dir: s.root, configDir: config, kind: 'checkout' }).info();
    assert.match(none.blocked, /isn't running from a git checkout/);
    assert.equal(none.version, null);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

// Value: protects=Update's job and its handling of busy workers; fails_when=workers are stopped without asking, wait never starts or starts with workers on, the child isn't detached, the token is lost or leaks into a URL, the log tail shows the link's token, or two updates run; why_new=Update is new; seam=the spawn (injected: nothing restarts); no_claim=the child's own steps (next test)
test('Update: asks with workers on a quest, waits for them or goes now, starts one detached child with the job, the token and the commit, and shows the log on a failure', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  let workers = 2;
  const sent = [];
  const spawn = fakeSpawn('Updating Star Quest\nfatal: Not possible to fast-forward, aborting.\nStar Quest: http://localhost:7123/?t=SECRETTOKENVALUE\n');
  const restart = { execPath: '/usr/local/bin/node', args: ['--no-warnings', '/opt/star-quest/start.js'], cwd: '/opt/star-quest' };
  const u = createUpdater({ dir: s.dir, configDir: config, spawn, running: () => workers, broadcast: m => sent.push(m), pid: 999999, restart, token: 'T'.repeat(43), env: { PATH: '/bin', PORT: '7123' } });
  try {
    s.push('One', 'Two');
    await u.info({ fresh: true });
    const asked = await u.start({});
    assert.deepEqual(asked, { error: '2 workers are on a quest.', workers: 2 }, 'with workers on, the page asks first');
    assert.deepEqual(await u.start({ mode: 'wait' }), { ok: true, waiting: 2 });
    assert.equal(u.holding(), true, 'no new quest starts while it waits');
    await until(() => sent.some(m => m.step === 'waiting'));
    assert.equal((await u.info()).step, 'waiting');
    await u.tick();
    assert.equal(spawn.calls.length, 0, 'not while a worker is on');
    assert.deepEqual(u.cancel(), { ok: true });
    assert.equal(u.holding(), false);
    assert.equal((await u.info()).step, null);
    await u.start({ mode: 'wait' });
    workers = 0;
    await u.tick();
    assert.equal(spawn.calls.length, 1, 'the last worker done, it starts');

    const [call] = spawn.calls;
    assert.equal(call.file, restart.execPath);
    assert.equal(call.args[0], RUN);
    const job = JSON.parse(call.args[1]);
    assert.deepEqual(job, { dir: s.dir, pid: 999999, restart, boot: u.boot }, 'pull here, stop this pid, start it again as it was started, npm against the boot commit');
    assert.equal(call.opts.detached, true, 'it outlives this server');
    assert.equal(call.opts.cwd, s.dir);
    assert.equal(call.opts.env.STAR_QUEST_TOKEN, 'T'.repeat(43), 'the open pages keep their cookie');
    assert.equal(call.opts.env.STAR_QUEST_UPDATED_FROM, git(s.dir, 'rev-parse', '--short', 'HEAD'));
    assert.equal(call.opts.env.PORT, '7123', 'the same environment');
    assert.ok(!call.args.join(' ').includes('T'.repeat(43)), 'the token is never an argument');
    assert.equal(u.holding(), true, 'nor while it runs');
    assert.equal((await u.info()).step, 'updating');
    assert.deepEqual(await u.start({ mode: 'now' }), { error: 'An update is already running.' });

    // The child fails with this server still up: the log's tail, the link's token taken out
    call.child.emit('exit', 1);
    await until(() => sent.some(m => m.finished));
    const failed = await u.info();
    assert.equal(failed.step, null);
    assert.equal(failed.finished.code, 1);
    assert.match(failed.finished.log, /Not possible to fast-forward/);
    assert.doesNotMatch(failed.finished.log, /SECRETTOKENVALUE/);
    assert.match(failed.command, /&& git pull --ff-only origin main && npm install && npm start$/);
    assert.equal(readFileSync(u.logFile, 'utf8').includes('Updating Star Quest'), true, 'logs/update.log in the config dir');
    assert.equal(redact('x?t=abc_-1&y=2'), 'x?t=…&y=2');
    assert.equal((await u.info()).finished.code, 1, 'it stays until the page checks again');
    assert.equal((await u.info({ fresh: true })).finished, null, 'Check again clears it');

    // Again, now, with a worker on
    workers = 1;
    assert.deepEqual(await u.start({ mode: 'now' }), { ok: true });
    assert.equal(spawn.calls.length, 2);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

// Value: protects=the restart surviving: pull, npm only when the lock changed, the old server stopped, a new one started with the same env; fails_when=the pull is skipped, npm runs needlessly or not at all, the server isn't stopped or isn't started again, or the token reaches npm; why_new=Update is new; seam=a stand-in server process and a stand-in restart command; no_claim=the real npm registry
test('the child: pulls, runs npm only when package-lock.json changed, stops the server, starts it again; a failed pull leaves it up', async () => {
  const s = scratchCheckout();
  const marks = join(s.root, 'marks');
  const write = (tag) => `require("fs").appendFileSync(${JSON.stringify(marks)}, JSON.stringify({ tag: ${JSON.stringify(tag)}, cwd: process.cwd(), token: process.env.STAR_QUEST_TOKEN || null, from: process.env.STAR_QUEST_UPDATED_FROM || null, argv: process.argv.slice(1) }) + "\\n")`;
  const read = () => (existsSync(marks) ? readFileSync(marks, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  const server = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  const runChild = (job, env = {}) => new Promise(ok => {
    let out = '';
    const c = spawn(process.execPath, [RUN, JSON.stringify(job)], { cwd: s.dir, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('exit', code => ok({ code, out }));
  });
  const npm = [process.execPath, '-e', write('npm')];
  try {
    s.push('Lock unchanged');
    let srv = server();
    let r = await runChild({ dir: s.dir, pid: srv.pid, npm, restart: { execPath: process.execPath, args: ['-e', write('restart'), 'start.js', '--flag'], cwd: s.dir } }, { STAR_QUEST_TOKEN: 'tok', STAR_QUEST_UPDATED_FROM: 'abc1234' });
    assert.equal(r.code, 0, r.out);
    assert.equal(git(s.dir, 'rev-parse', 'HEAD'), git(s.dev, 'rev-parse', 'HEAD'), 'fast-forwarded to origin/main');
    assert.match(r.out, /package-lock\.json unchanged: no npm install/);
    assert.match(r.out, /Restarted: pid \d+/);
    await until(() => srv.exitCode !== null || srv.signalCode !== null);
    assert.equal(srv.signalCode, 'SIGTERM', 'the old server was asked to stop');
    await until(() => read().length === 1);
    assert.deepEqual(read()[0], { tag: 'restart', cwd: s.dir, token: 'tok', from: 'abc1234', argv: ['start.js', '--flag'] }, 'started again in its dir, with its args and env');

    // The lock changed: npm install, without the token
    writeFileSync(join(s.dev, 'package-lock.json'), '{"v":2}\n');
    git(s.dev, 'add', '.'); git(s.dev, 'commit', '-q', '-m', 'Bump a dependency'); git(s.dev, 'push', '-q', 'origin', 'main');
    srv = server();
    r = await runChild({ dir: s.dir, pid: srv.pid, npm, restart: { execPath: process.execPath, args: ['-e', write('restart2')], cwd: s.dir } }, { STAR_QUEST_TOKEN: 'tok' });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /package-lock\.json changed: npm install/);
    await until(() => read().length === 3);
    const [, npmRun, again] = read();
    assert.equal(npmRun.tag, 'npm');
    assert.equal(npmRun.token, null, 'npm never sees the token');
    assert.equal(again.tag, 'restart2');

    // Diverged: git refuses, the "server" keeps running, nothing restarts
    writeFileSync(join(s.dir, 'mine.txt'), 'x\n');
    git(s.dir, 'add', '.'); git(s.dir, 'commit', '-q', '-m', 'Mine');
    s.push('Theirs');
    srv = server();
    r = await runChild({ dir: s.dir, pid: srv.pid, npm, restart: { execPath: process.execPath, args: ['-e', write('never')], cwd: s.dir } });
    assert.equal(r.code, 1);
    assert.match(r.out, /The update failed/);
    assert.match(r.out, /fast-forward/i);
    assert.equal(srv.exitCode, null, 'the server is still up');
    assert.equal(srv.signalCode, null);
    srv.kill();
    assert.equal(read().length, 3);
  } finally { s.cleanup(); }
});

// Value: protects=Settings offering Update after Vega already pulled the checkout (the bug: HEAD == origin/main, so "up to date", while the server ran six merges old); fails_when=behind counts from HEAD instead of the boot commit, Update refuses or pulls when only a restart is needed, or a server at origin/main is offered an update; why_new=the boot commit is new; seam=real git on a scratch origin and clone; no_claim=the restart itself (the child's test)
test('the running version: booted at A, the checkout pulled to C == origin/main, 2 updates available and Update only restarts; booted at origin/main, up to date', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  const spawn = fakeSpawn(), sent = [];
  const A = git(s.dir, 'rev-parse', 'HEAD');
  const u = createUpdater({ dir: s.dir, configDir: config, spawn, broadcast: m => sent.push(m) });
  try {
    assert.equal(u.boot, A, 'the commit HEAD was at when it started');
    s.push('B: Quests page', 'C: Home');
    git(s.dir, 'pull', '-q', '--ff-only', 'origin', 'main'); // as Vega does after a merge
    const C = git(s.dir, 'rev-parse', 'HEAD');
    assert.equal(C, git(s.dev, 'rev-parse', 'HEAD'));

    // No fetch needed: the pull moved origin/main. A page that just connects sees it (the gear's dot)
    const seen = await u.info({ cached: true });
    assert.equal(seen.version.sha, A.slice(0, seen.version.sha.length), 'the version is the one running, not the checkout');
    assert.equal(seen.behind, 2);
    assert.equal(seen.toPull, 0, 'the checkout already has them');
    assert.deepEqual(seen.commits.map(c => c.subject), ['C: Home', 'B: Quests page']);
    assert.equal(seen.blocked, null);
    const checked = await u.info({ fresh: true });
    assert.equal(checked.behind, 2);

    // The menu learns of it without a page asking: origin/main moved since the last update-state
    await u.tick();
    assert.equal(sent.at(-1)?.behind, 2);
    const before = sent.length;
    await u.tick();
    assert.equal(sent.length, before, 'nothing new, nothing sent');

    // Local changes still block it: a restart would run them
    writeFileSync(join(s.dir, 'README.md'), '# edited\n');
    assert.match((await u.info()).blocked, /local changes/);
    git(s.dir, 'checkout', '-q', 'README.md');
    // Off main but at origin/main: nothing to pull, so the branch doesn't matter
    git(s.dir, 'checkout', '-q', '--detach');
    assert.equal((await u.info()).blocked, null);
    git(s.dir, 'checkout', '-q', 'main');

    assert.deepEqual(await u.start({}), { ok: true });
    const job = JSON.parse(spawn.calls[0].args[1]);
    assert.equal(job.boot, A, 'the child compares the lock with the commit the server runs');
    assert.equal(spawn.calls[0].opts.env.STAR_QUEST_UPDATED_FROM, seen.version.sha);
    assert.equal(git(s.dir, 'rev-parse', 'HEAD'), C, 'the server pulled nothing itself');

    // A server booted at origin/main: up to date
    const fresh = createUpdater({ dir: s.dir, configDir: config, spawn: fakeSpawn() });
    assert.equal(fresh.boot, C);
    const none = await fresh.info({ fresh: true });
    assert.equal(none.behind, 0);
    assert.deepEqual(none.commits, []);
    assert.deepEqual(await fresh.start({}), { error: 'Already up to date.' });

    // The checkout half way: boot A, HEAD B, origin C: 2 behind, 1 to pull
    git(s.dir, 'reset', '-q', '--hard', 'HEAD~1');
    const half = await u.info();
    assert.deepEqual([half.behind, half.toPull, half.blocked], [2, 1, null]);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

// Value: protects=the restart after an earlier pull: npm install when the lock changed since the boot commit, even though not in this pull; no pull when the checkout is at origin/main; fails_when=the lock is compared only across this pull, or the child pulls anyway; why_new=the boot commit is new; seam=a stand-in server process and restart, a stand-in npm; no_claim=the real npm registry
test('the child, the checkout already at origin/main: no pull; npm install when package-lock.json changed between the boot commit and HEAD, not otherwise', async () => {
  const s = scratchCheckout();
  const marks = join(s.root, 'marks');
  const write = tag => `require("fs").appendFileSync(${JSON.stringify(marks)}, ${JSON.stringify(tag)} + "\\n")`;
  const read = () => (existsSync(marks) ? readFileSync(marks, 'utf8').trim().split('\n') : []);
  const runChild = job => new Promise(ok => {
    let out = '';
    const srv = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
    const c = spawn(process.execPath, [RUN, JSON.stringify({ dir: s.dir, pid: srv.pid, npm: [process.execPath, '-e', write('npm')], restart: { execPath: process.execPath, args: ['-e', write('restart')], cwd: s.dir }, ...job })], { cwd: s.dir, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('exit', code => ok({ code, out }));
  });
  try {
    const A = git(s.dir, 'rev-parse', 'HEAD');
    // B changes the lock, C doesn't; Vega pulled to B, then to C: the last pull didn't touch the lock
    writeFileSync(join(s.dev, 'package-lock.json'), '{"v":2}\n');
    git(s.dev, 'add', '.'); git(s.dev, 'commit', '-q', '-m', 'B: bump a dependency'); git(s.dev, 'push', '-q', 'origin', 'main');
    git(s.dir, 'pull', '-q', '--ff-only', 'origin', 'main');
    const B = git(s.dir, 'rev-parse', 'HEAD');
    s.push('C: Home');
    git(s.dir, 'pull', '-q', '--ff-only', 'origin', 'main');
    const C = git(s.dir, 'rev-parse', 'HEAD');

    let r = await runChild({ boot: A });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /already at origin\/main .*: no pull/);
    assert.doesNotMatch(r.out, /Pulled/);
    assert.match(r.out, /package-lock\.json changed: npm install/);
    assert.equal(git(s.dir, 'rev-parse', 'HEAD'), C);
    await until(() => read().length === 2);
    assert.deepEqual(read(), ['npm', 'restart']);

    // Booted at B: the lock is the same as at C, so no npm install
    r = await runChild({ boot: B });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /package-lock\.json unchanged: no npm install/);
    await until(() => read().length === 3);
    assert.deepEqual(read(), ['npm', 'restart', 'restart']);
  } finally { s.cleanup(); }
});

test('the page\'s adapter: loading, available, waiting, updating, restarting when the server goes away, failed, checking', () => {
  const base = { type: 'update-state', version: { sha: 'abc1234', date: '2026-11-14T10:00:00Z' }, behind: 3, commits: [{ sha: 'def', subject: 'x' }], blocked: null, checkFailed: null, workers: 0, step: null, finished: null, updatedFrom: null, command: 'cd x' };
  assert.equal(version({ connected: true }).step, 'loading');
  const v = version({ connected: true, update: base });
  assert.deepEqual([v.step, v.sha, v.behind, v.loaded, v.restartOnly], [null, 'abc1234', 3, true, true]);
  assert.equal(version({ connected: true, update: { ...base, toPull: 3 } }).restartOnly, false, 'the checkout lacks them: Update pulls');
  assert.equal(version({ connected: true, update: { ...base, behind: 0, toPull: 0 } }).restartOnly, false);
  assert.equal(version({ connected: true, update: { ...base, step: 'waiting', workers: 2 } }).step, 'waiting');
  assert.equal(version({ connected: true, update: { ...base, step: 'updating' } }).step, 'updating');
  assert.equal(version({ connected: false, update: { ...base, step: 'updating' } }).step, 'restarting');
  assert.equal(version({ connected: false, update: base }, { started: true }).step, 'restarting', 'pressed here, the server gone before the state said updating');
  assert.equal(version({ connected: false, update: base }).step, null, 'a dropped socket alone is not a restart');
  const f = version({ connected: true, update: { ...base, finished: { code: 1, log: 'fatal: no' } } });
  assert.deepEqual([f.step, f.log], ['failed', 'fatal: no']);
  assert.equal(version({ connected: true, update: base }, { checking: true }).step, 'checking');
});

// Value: protects=Update under the login service (server/service.js): one server after it, not two (launchd's KeepAlive start
// and update-run's own); the open pages keep their cookie through the handoff file; fails_when=update-run starts a server of
// its own under the service, doesn't stop the old one, or the token and commit don't reach the service's start (or reach
// npm); why_new=the service is new; seam=a stand-in server and a stand-in restart that must never run; no_claim=launchd itself
// (the PR's scratch transcript)
test('under the service: the job says so, the command says restart; the child pulls, stops the server, leaves the token for the service\'s start and starts nothing itself', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  const spawnFake = fakeSpawn();
  const restart = { execPath: process.execPath, args: ['/opt/star-quest/start.js'], cwd: '/opt/star-quest' };
  const u = createUpdater({ dir: s.dir, configDir: config, spawn: spawnFake, pid: 999999, restart, token: 'T'.repeat(43), service: 'launchd' });
  const marks = join(s.root, 'marks');
  try {
    s.push('One');
    assert.match((await u.info({ fresh: true })).command, /&& npm install && npm start -- restart$/);
    assert.deepEqual(await u.start({}), { ok: true });
    const job = JSON.parse(spawnFake.calls[0].args[1]);
    assert.deepEqual(job, { dir: s.dir, pid: 999999, restart, boot: u.boot, service: 'launchd', configDir: config });

    // The child, for real, against a stand-in server
    const srv = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
    const never = `require("fs").writeFileSync(${JSON.stringify(marks)}, "started")`;
    const r = await new Promise(ok => {
      let out = '';
      const c = spawn(process.execPath, [RUN, JSON.stringify({ ...job, pid: srv.pid, npm: [process.execPath, '-e', ''], restart: { execPath: process.execPath, args: ['-e', never], cwd: s.dir } })],
        { cwd: s.dir, env: { ...process.env, STAR_QUEST_TOKEN: 'T'.repeat(43), STAR_QUEST_UPDATED_FROM: 'abc1234' }, stdio: ['ignore', 'pipe', 'pipe'] });
      c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
      c.on('exit', code => ok({ code, out }));
    });
    assert.equal(r.code, 0, r.out);
    assert.equal(git(s.dir, 'rev-parse', 'HEAD'), git(s.dev, 'rev-parse', 'HEAD'), 'pulled');
    await until(() => srv.exitCode !== null || srv.signalCode !== null);
    assert.equal(srv.signalCode, 'SIGTERM', 'stopped, for launchd to start again');
    assert.match(r.out, /Stopping Star Quest: launchd starts it again/);
    assert.match(r.out, /Stopped \(pid \d+\); launchd starts the new one/);
    assert.doesNotMatch(r.out, /Restarted: pid/);
    await new Promise(ok => setTimeout(ok, 300));
    assert.equal(existsSync(marks), false, 'no server of its own: two would fight over the port and Vega');
    const handoff = JSON.parse(readFileSync(join(config, 'restart-handoff.json'), 'utf8'));
    assert.equal(handoff.token, 'T'.repeat(43), 'the open pages keep their cookie');
    assert.equal(handoff.updatedFrom, 'abc1234');
    assert.equal(statSync(join(config, 'restart-handoff.json')).mode & 0o777, 0o600);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});
