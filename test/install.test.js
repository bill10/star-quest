// How Star Quest was installed (server/install.js) and the update path that follows from it (server/update.js,
// server/update-run.js): a git checkout pulls, an npm install runs `npm install -g star-quest@<latest>`, npx has
// nothing to install. The registry, `npm root -g` and npm itself are stand-ins; a scratch folder plays the installed
// package. Never the real npm registry, the real global folder, the server on 7077 or a real restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { installKind, cliCommand, newer, npmInstallArgs, packageVersion, fetchPackument } from '../server/install.js';
import { createUpdater, underGlobal, FETCH_MS } from '../server/update.js';
import { version } from '../public/billion.js';
import { scratchCheckout } from './scratch-git.js';

const RUN = fileURLToPath(new URL('../server/update-run.js', import.meta.url));
const until = async (f, ms = 10000) => {
  const end = Date.now() + ms;
  while (!(await f())) { if (Date.now() > end) throw new Error(`timed out waiting for ${f}`); await new Promise(r => setTimeout(r, 50)); }
};
function fakeSpawn() {
  const calls = [];
  const fn = (file, args, opts) => {
    writeSync(opts.stdio[1], '');
    const child = new EventEmitter();
    child.pid = 4242; child.unref = () => {};
    calls.push({ file, args, opts, child });
    return child;
  };
  fn.calls = calls;
  return fn;
}
// A global npm folder with star-quest installed in it at version v
function scratchInstall(v = '0.1.0') {
  const root = mkdtempSync(join(tmpdir(), 'sq-npm-'));
  const globalRoot = join(root, 'lib', 'node_modules'), dir = join(globalRoot, 'star-quest'), config = join(root, 'home', 'config');
  mkdirSync(dir, { recursive: true }); mkdirSync(config, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'star-quest', version: v }));
  return { root, globalRoot, dir, config, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const noGit = () => { throw new Error('an npm install never runs git'); };
const REG = { latest: '0.2.0', versions: ['0.0.9', '0.1.0', '0.1.1', '0.2.0', '0.3.0-beta.1'], time: { '0.1.0': '2026-11-20T10:00:00.000Z', '0.1.1': '2026-11-24T10:00:00.000Z', '0.2.0': '2026-11-30T10:00:00.000Z' } };

// Value: protects=Settings' Update choosing git or npm; fails_when=a clone is treated as an npm install (or the reverse), a
// worktree's .git file is missed, or an npx run is offered npm install -g; why_new=npm installs are new; seam=existsSync and env
// stand-ins plus a real scratch folder; no_claim=npm's own layout beyond lib/node_modules and _npx
test('install kind: .git (a folder or a worktree\'s file) is a checkout, npx\'s cache or npm exec is npx, anything else is npm', () => {
  const s = scratchInstall();
  try {
    assert.equal(installKind({ root: s.dir, env: {} }), 'npm', 'no .git: an npm install');
    writeFileSync(join(s.dir, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n');
    assert.equal(installKind({ root: s.dir, env: {} }), 'checkout', 'a worktree\'s .git is a file');
    rmSync(join(s.dir, '.git')); mkdirSync(join(s.dir, '.git'));
    assert.equal(installKind({ root: s.dir, env: { npm_command: 'exec' } }), 'checkout', 'a clone run with npm exec is still a clone');
  } finally { s.cleanup(); }
  const none = () => false;
  assert.equal(installKind({ root: '/home/sam/.npm/_npx/3f2a/node_modules/star-quest', env: {}, exists: none }), 'npx');
  assert.equal(installKind({ root: '/usr/local/lib/node_modules/star-quest', env: { npm_command: 'exec' }, exists: none }), 'npx');
  assert.equal(installKind({ root: '/usr/local/lib/node_modules/star-quest', env: { npm_command: 'start' }, exists: none }), 'npm');
  assert.equal(installKind(), 'checkout', 'this repo, as the tests run it');

  assert.equal(cliCommand('', 'checkout'), 'npm start');
  assert.equal(cliCommand('voice', 'checkout'), 'npm start -- voice');
  assert.equal(cliCommand('', 'npm'), 'star-quest');
  assert.equal(cliCommand('remote --off', 'npm'), 'star-quest remote --off');
  assert.equal(cliCommand('status', 'npx'), 'npx star-quest status');

  assert.equal(newer('0.2.0', '0.1.9'), true);
  assert.equal(newer('0.10.0', '0.9.0'), true, 'numbers, not strings');
  assert.equal(newer('0.1.0', '0.1.0'), false);
  assert.equal(newer('0.3.0-beta.1', '0.1.0'), false, 'prereleases are never offered');
  assert.deepEqual(npmInstallArgs('0.2.0'), ['install', '-g', 'star-quest@0.2.0', '--prefer-online']);
  assert.match(packageVersion(), /^\d+\.\d+\.\d+$/);
});

// Value: protects=Settings' Version line and Update for an npm install; fails_when=it runs git, miscounts the releases, offers
// a prerelease, doesn't say the command it will run, or the child's job lacks the version; why_new=npm installs are new;
// seam=a stand-in registry, npm root -g and spawn; no_claim=the real registry's response shape beyond dist-tags, versions, time
test('npm install: the registry\'s latest, the releases between, the command it runs; Update starts one child with the npm job in the config dir', async () => {
  const s = scratchInstall('0.1.0');
  let asked = 0, t = 1_000_000;
  const spawnFake = fakeSpawn();
  const restart = { execPath: process.execPath, args: ['/opt/sq/bin/star-quest'], cwd: '/somewhere' };
  const u = createUpdater({ dir: s.dir, configDir: s.config, git: noGit, spawn: spawnFake, now: () => t, pid: 999999, restart, token: 'T'.repeat(43),
    packument: async () => { asked++; return REG; }, npmRoot: async () => s.globalRoot });
  try {
    assert.equal(u.kind, 'npm');
    assert.equal(u.boot, null, 'no commit to boot from');
    const st = await u.info();
    assert.equal(st.kind, 'npm');
    assert.deepEqual(st.version, { sha: '0.1.0', date: '2026-11-20T10:00:00.000Z' });
    assert.equal(st.latest, '0.2.0');
    assert.equal(st.behind, 2);
    assert.deepEqual(st.commits.map(c => c.sha), ['0.2.0', '0.1.1'], 'newest first, no prerelease, nothing older');
    assert.equal(st.commits[0].subject, 'Star Quest 0.2.0');
    assert.equal(st.blocked, null);
    assert.equal(st.checkFailed, null);
    assert.equal(st.runs, 'npm install -g star-quest@0.2.0 --prefer-online', 'Settings says what it runs');
    assert.equal(st.command, 'npm install -g star-quest@0.2.0 --prefer-online');
    await u.info(); await u.info({ fresh: true });
    assert.equal(asked, 2, 'the first read, then Check for updates; a plain read uses the last answer');
    t += FETCH_MS + 1;
    await u.info();
    assert.equal(asked, 3, 'asked again after 10 minutes');

    const v = version({ connected: true, update: st });
    assert.deepEqual([v.npm, v.runs, v.sha, v.behind, v.restartOnly], [true, st.runs, '0.1.0', 2, false]);

    assert.deepEqual(await u.start({}), { ok: true });
    const [call] = spawnFake.calls;
    assert.equal(call.args[0], RUN);
    assert.deepEqual(JSON.parse(call.args[1]), { kind: 'npm', dir: s.dir, pid: 999999, restart, from: '0.1.0', want: '0.2.0', install: ['npm', 'install', '-g', 'star-quest@0.2.0', '--prefer-online'] });
    assert.equal(call.opts.cwd, s.config, 'not the package folder npm replaces');
    assert.equal(call.opts.env.STAR_QUEST_UPDATED_FROM, '0.1.0');
    assert.equal(call.opts.env.STAR_QUEST_TOKEN, 'T'.repeat(43));
    assert.equal((await u.info()).step, 'updating');
  } finally { s.cleanup(); }
});

// Value: protects=Update refusing what npm install -g can't do; fails_when=a local install, an npx run or a registry that's down
// is offered Update; why_new=npm installs are new; seam=stand-ins; no_claim=npm's real global folder
test('npm install: up to date, the registry down, a copy outside npm\'s global folder, and npx each say so instead of updating', async () => {
  const s = scratchInstall('0.2.0');
  try {
    const at = (opts) => createUpdater({ dir: s.dir, configDir: s.config, git: noGit, spawn: fakeSpawn(), packument: async () => REG, npmRoot: async () => s.globalRoot, ...opts });
    const current = await at().info();
    assert.equal(current.behind, 0);
    assert.equal(current.blocked, null);
    assert.deepEqual(await at().start({}), { error: 'Already up to date.' });

    const down = await at({ version: '0.1.0', packument: async () => null }).info();
    assert.equal(down.checkFailed, 'Could not reach the npm registry to check for a new version.');
    assert.equal(down.behind, 0);
    const missing = await at({ version: '0.1.0', packument: async () => ({ missing: true }) }).info();
    assert.equal(missing.checkFailed, 'The npm registry has no star-quest package, so there\'s no newer version to compare with.');

    const local = at({ version: '0.1.0', npmRoot: async () => join(s.root, 'other', 'lib', 'node_modules') });
    const st = await local.info();
    assert.match(st.blocked, /not npm's global folder .* npm install -g wouldn't replace it/);
    assert.deepEqual(await local.start({}), { error: st.blocked });

    // npm prints a UUID-shaped segment as ***: it still counts
    const masked = s.globalRoot.replace(/sq-npm-[^/]+/, '***');
    assert.equal((await at({ version: '0.1.0', npmRoot: async () => masked }).info()).blocked, null, 'a *** segment from npm\'s output');
    assert.equal(underGlobal('/u/0f1e2d3c-aaaa-bbbb-cccc-0123456789ab/lib/node_modules/star-quest', '/u/***/lib/node_modules'), true);
    assert.equal(underGlobal('/u/a/b/lib/node_modules/star-quest', '/u/***/lib/node_modules'), false, 'one segment only');
    assert.equal(underGlobal('/u/lib/node_modules-old/star-quest', '/u/lib/node_modules'), false);
    const noNpm = await at({ version: '0.1.0', npmRoot: async () => null }).info();
    assert.match(noNpm.blocked, /npm root -g/);

    const npx = at({ version: '0.1.0', kind: 'npx' });
    const n = await npx.info();
    assert.equal(n.behind, 2);
    assert.match(n.blocked, /npx, which runs the newest version each time it starts: stop it \(Ctrl-C\) and run npx star-quest@latest/);
    assert.equal(n.command, 'npx star-quest@latest');
    assert.equal(n.runs, undefined, 'nothing to run');
    assert.deepEqual(await npx.start({}), { error: n.blocked });
  } finally { s.cleanup(); }
});

// Value: protects=a clone keeping the git path; fails_when=a checkout asks the registry or its job loses git's fields; why_new=the
// kind switch is new; seam=real git on a scratch origin and clone; no_claim=the pull itself (update.test.js)
test('a checkout keeps the git path: origin/main, never the registry, and the git job', async () => {
  const s = scratchCheckout(), config = mkdtempSync(join(tmpdir(), 'sq-upcfg-'));
  const spawnFake = fakeSpawn();
  const u = createUpdater({ dir: s.dir, configDir: config, spawn: spawnFake, packument: async () => { throw new Error('a checkout never asks npm'); }, npmRoot: async () => { throw new Error('nor npm root'); } });
  try {
    assert.equal(u.kind, 'checkout');
    s.push('One');
    const st = await u.info({ fresh: true });
    assert.equal(st.behind, 1);
    assert.equal(st.runs, undefined);
    assert.match(st.command, /git pull --ff-only origin main/);
    assert.equal(version({ connected: true, update: st }).npm, false);
    assert.deepEqual(await u.start({}), { ok: true });
    const job = JSON.parse(spawnFake.calls[0].args[1]);
    assert.equal(job.kind, undefined);
    assert.equal(job.boot, u.boot);
    assert.equal(spawnFake.calls[0].opts.cwd, s.dir);
  } finally { s.cleanup(); rmSync(config, { recursive: true, force: true }); }
});

// Value: protects=the npm update surviving: install, check, stop, start again; fails_when=the server is stopped before npm
// succeeds, a wrong version counts as updated, the token reaches npm, or nothing restarts; why_new=npm installs are new;
// seam=a stand-in npm (a node script that rewrites package.json), a stand-in server and restart; no_claim=the real npm
test('the npm child: runs the install, checks the version, stops the server and starts it again; a failed install leaves it up', async () => {
  const s = scratchInstall('0.1.0');
  const marks = join(s.root, 'marks');
  const read = () => (existsSync(marks) ? readFileSync(marks, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  const mark = tag => `require("fs").appendFileSync(${JSON.stringify(marks)}, JSON.stringify({ tag: ${JSON.stringify(tag)}, cwd: process.cwd(), token: process.env.STAR_QUEST_TOKEN || null, argv: process.argv.slice(1) }) + "\\n")`;
  const fakeNpm = to => [process.execPath, '-e', `${mark('npm')}; ${to ? `require("fs").writeFileSync(${JSON.stringify(join(s.dir, 'package.json'))}, JSON.stringify({ name: "star-quest", version: ${JSON.stringify(to)} }))` : ''}`];
  const server = () => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  const runChild = job => new Promise(ok => {
    let out = '';
    const c = spawn(process.execPath, [RUN, JSON.stringify(job)], { cwd: s.config, env: { ...process.env, STAR_QUEST_TOKEN: 'tok', STAR_QUEST_UPDATED_FROM: '0.1.0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('exit', code => ok({ code, out }));
  });
  try {
    // npm "succeeds" but leaves the old version: not updated, the server stays up
    let srv = server();
    let r = await runChild({ kind: 'npm', dir: s.dir, pid: srv.pid, from: '0.1.0', want: '0.2.0', install: fakeNpm(null), restart: { execPath: process.execPath, args: ['-e', mark('never')], cwd: s.config } });
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /has 0\.1\.0, not 0\.2\.0/);
    assert.match(r.out, /The update failed\. Star Quest is still running 0\.1\.0/);
    assert.equal(srv.exitCode, null); assert.equal(srv.signalCode, null);
    srv.kill();

    // npm fails outright
    srv = server();
    r = await runChild({ kind: 'npm', dir: s.dir, pid: srv.pid, from: '0.1.0', want: '0.2.0', install: [process.execPath, '-e', 'process.exit(3)'], restart: { execPath: process.execPath, args: ['-e', mark('never')], cwd: s.config } });
    assert.equal(r.code, 1);
    assert.match(r.out, /The update failed \(exit 3\)/);
    assert.equal(srv.exitCode, null);
    srv.kill();

    // It works: installed, the old server stopped, a new one started as before
    srv = server();
    r = await runChild({ kind: 'npm', dir: s.dir, pid: srv.pid, from: '0.1.0', want: '0.2.0', install: fakeNpm('0.2.0'), restart: { execPath: process.execPath, args: ['-e', mark('restart'), 'bin/star-quest'], cwd: s.config } });
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /Running: .*node/);
    assert.match(r.out, /Installed star-quest 0\.2\.0/);
    assert.match(r.out, /Restarted: pid \d+/);
    await until(() => srv.exitCode !== null || srv.signalCode !== null);
    assert.equal(srv.signalCode, 'SIGTERM');
    await until(() => read().some(m => m.tag === 'restart'));
    const runs = read();
    assert.equal(runs.filter(m => m.tag === 'never').length, 0);
    const installs = runs.filter(m => m.tag === 'npm');
    assert.ok(installs.every(m => m.token === null), 'npm never sees the token');
    assert.ok(installs.every(m => m.cwd !== s.dir), 'npm runs outside the folder it replaces');
    assert.deepEqual(runs.find(m => m.tag === 'restart'), { tag: 'restart', cwd: realpathSync(s.config), token: 'tok', argv: ['bin/star-quest'] });
  } finally { s.cleanup(); }
});

// Value: protects=reading the registry's answer; fails_when=a 404 or a network error throws into the server, or latest is read
// from the wrong field; why_new=new; seam=a stand-in fetch; no_claim=the real registry
test('the registry: dist-tags.latest, versions and time; a 404 or no network is null', async () => {
  const doc = { 'dist-tags': { latest: '0.2.0' }, versions: { '0.1.0': {}, '0.2.0': {} }, time: { '0.2.0': '2026-11-30T10:00:00.000Z' } };
  let url;
  const ok = await fetchPackument({ registry: 'https://registry.npmjs.org', fetch: async u => { url = u; return { ok: true, json: async () => doc }; } });
  assert.equal(url, 'https://registry.npmjs.org/star-quest');
  assert.deepEqual(ok, { latest: '0.2.0', versions: ['0.1.0', '0.2.0'], time: doc.time });
  assert.equal(await fetchPackument({ fetch: async () => ({ ok: false, status: 500 }) }), null);
  assert.deepEqual(await fetchPackument({ fetch: async () => ({ ok: false, status: 404 }) }), { missing: true }, 'not published');
  await fetchPackument({ registry: 'http://127.0.0.1:9/mirror/', fetch: async u => { url = u; return { ok: false, status: 500 }; } });
  assert.equal(url, 'http://127.0.0.1:9/mirror/star-quest', 'a mirror npm is set to');
  assert.equal(await fetchPackument({ fetch: async () => { throw new Error('offline'); } }), null);
});

// Value: protects=the `star-quest` command's basics and the service for an npm install; fails_when=--version or --help start a
// server, --help runs past one screen, a bad --port is taken, the service runs in the folder npm replaces, or status doesn't
// know a server started by the star-quest bin; why_new=the bin is new; seam=start.js as a child (it exits before listening),
// serviceDefinition and liveServer with a stand-in ps; no_claim=launchd or systemd themselves
test('the CLI: --version, a one-screen --help, a bad --port refused; the service of an npm install runs in the config dir; status knows the bin', async () => {
  const START = fileURLToPath(new URL('../start.js', import.meta.url));
  const run = (...args) => new Promise(ok => {
    let out = '', err = '';
    const c = spawn(process.execPath, [START, ...args], { env: { ...process.env, PORT: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('exit', code => ok({ code, out, err }));
  });
  const v = await run('--version');
  assert.deepEqual([v.code, v.out.trim()], [0, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version]);
  const h = await run('--help');
  assert.equal(h.code, 0);
  assert.match(h.out, /^Usage: npm start -- \[--port <n>\]/, 'a clone says npm start');
  assert.match(h.out, /install \[--dry-run\]/);
  assert.ok(h.out.trim().split('\n').length <= 30, 'one screen');
  const bad = await run('--port', 'nope');
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--port needs a port number/);
  assert.equal((await run('--frobnicate')).code, 2);

  const { serviceDefinition, liveServer } = await import('../server/service.js');
  const def = o => serviceDefinition({ kind: 'launchd', execPath: '/opt/node/bin/node', startJs: '/opt/sq/lib/node_modules/star-quest/start.js', root: '/opt/sq/lib/node_modules/star-quest', path: '/usr/bin', home: '/Users/sam', configDir: '/Users/sam/sq-config', ...o });
  assert.equal(def({ install: 'npm' }).cwd, '/Users/sam/sq-config');
  assert.equal(def({}).cwd, '/opt/sq/lib/node_modules/star-quest', 'a checkout runs in its folder');
  const ps = command => ({ port: 7177, run: async (bin) => (bin === 'lsof' ? { code: 0, stdout: '4321\n' } : { code: 0, stdout: `  01:02 ${command}\n` }) });
  assert.equal((await liveServer(ps('node /opt/sq/bin/star-quest'))).starQuest, true);
  assert.equal((await liveServer(ps('node /home/sam/.npm/_npx/3f2a/node_modules/.bin/star-quest --port 7177'))).starQuest, true);
  assert.equal((await liveServer(ps('node /src/star-quest/start.js'))).starQuest, true);
  assert.equal((await liveServer(ps('node /src/other/server.js'))).starQuest, false);
});
