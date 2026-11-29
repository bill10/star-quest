// A node-pty that won't load (no binary for the platform, and npm 12 skipping the script that compiles one): an update
// compiles it or says so and leaves the running server up, and the login service stops once with the reason instead of
// crashing over and over. node-pty is a stand-in package, or its import is made to fail (test/fixtures/no-pty.mjs).
// Scratch folders and ports only: never the real config folder, the default port, launchd, systemd or the npm registry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { ensurePty } from '../server/pty-build.js';
import { main as update } from '../server/update-cli.js';
import * as service from '../server/service.js';

const RUN = fileURLToPath(new URL('../server/update-run.js', import.meta.url));
const START = fileURLToPath(new URL('../start.js', import.meta.url));
const NO_PTY = new URL('./fixtures/no-pty.mjs', import.meta.url).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A package folder whose node-pty loads only once "compiled": its install script writes the binary only when asked to
// build from source (compiles false: it fails instead)
function scratchPackage({ compiles = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sq-pty-'));
  const dir = join(root, 'star-quest'), pty = join(dir, 'node_modules', 'node-pty');
  mkdirSync(pty, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'star-quest', version: '0.1.0', dependencies: { 'node-pty': '*' } }));
  writeFileSync(join(pty, 'package.json'), JSON.stringify({ name: 'node-pty', version: '1.0.0', main: 'index.js', scripts: { install: 'node build.js' },
    // As node-pty's own refuses `npm run` on an older Node than it is developed on
    devEngines: { runtime: { name: 'node', version: '>=999', onFail: 'error' } } }));
  writeFileSync(join(pty, 'index.js'), "if (!require('fs').existsSync(__dirname + '/built')) throw new Error('Failed to load native module: pty.node');\n");
  writeFileSync(join(pty, 'build.js'), compiles
    ? "if (process.env.npm_config_build_from_source === 'true') require('fs').writeFileSync('built', '');\n"
    : "console.error('gyp ERR! no compiler'); process.exit(1);\n");
  return { root, dir, pty, built: () => existsSync(join(pty, 'built')), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const NEW_PACKAGE = JSON.stringify({ version: '0.2.0', dependencies: { 'node-pty': '*' } });

// Value: protects=an update leaving terminals working on a platform with no prebuilt node-pty; fails_when=a node-pty that
// doesn't load isn't compiled, is compiled without build_from_source, a working one is rebuilt, or a failed compile reads
// as success; why_new=new; seam=a stand-in node-pty and the real npm run; no_claim=node-gyp
test('ensurePty compiles a node-pty that does not load, leaves a working one alone, and says when it cannot', () => {
  const ok = scratchPackage(), bad = scratchPackage({ compiles: false });
  try {
    const said = [];
    const run = dir => ensurePty({ dir, say: s => said.push(s), stdio: 'ignore' });
    assert.equal(run(ok.dir), null);
    assert.ok(ok.built());
    assert.match(said.join('\n'), /doesn't load \(.*Failed to load native module.*npm_config_build_from_source=true npm run install --force[\s\S]*Compiled node-pty/);
    said.length = 0;
    assert.equal(run(ok.dir), null);
    assert.deepEqual(said, [], 'it loads: nothing to do');
    assert.match(run(bad.dir), /node-pty couldn't load on .*Failed to load native module.*cd ".*node-pty" && npm_config_build_from_source=true npm run install --force/);
    assert.match(said.join('\n'), /Compiling node-pty failed \(above\)/);
  } finally { ok.cleanup(); bad.cleanup(); }
});

// Value: protects=`star-quest update` on that platform; fails_when=it restarts without compiling, restarts a server that
// can't start, or exits 0 after a failed compile; why_new=new; seam=a stand-in updater, npm install, restart and node-pty
test('star-quest update compiles node-pty before the restart, and does not restart when it cannot', async () => {
  for (const compiles of [true, false]) {
    const s = scratchPackage({ compiles });
    try {
      const out = [], restarted = [];
      const code = await update([], {
        dir: s.dir, configDir: s.root, kind: 'npm', ptyStdio: 'ignore',
        updater: { info: async () => ({ version: { sha: '0.1.0' }, behind: 1, latest: '0.2.0' }) },
        exec: () => { writeFileSync(join(s.dir, 'package.json'), NEW_PACKAGE); return 0; },
        restart: async v => { assert.ok(s.built(), 'compiled before the restart'); restarted.push(v); return 0; },
        log: x => out.push(x), err: x => out.push(x),
      });
      assert.equal(code, compiles ? 0 : 1, out.join('\n'));
      assert.deepEqual(restarted, compiles ? ['0.2.0'] : []);
      if (!compiles) assert.match(out.join('\n'), /node-pty couldn't load[\s\S]*installed but wasn't restarted/);
    } finally { s.cleanup(); }
  }
});

// Value: protects=running `update` again after a failed compile; fails_when=it only says up to date and leaves terminals
// broken, or restarts a server whose node-pty already loaded; why_new=new; seam=a stand-in updater, restart and node-pty
test('star-quest update when up to date: compiles a node-pty that does not load and restarts, else touches nothing', async () => {
  const s = scratchPackage();
  try {
    const restarted = [];
    const ctx = {
      dir: s.dir, configDir: s.root, kind: 'npm', ptyStdio: 'ignore',
      updater: { info: async () => ({ version: { sha: '0.2.0' }, behind: 0 }) },
      restart: async v => { restarted.push(v); return 0; }, log: () => {}, err: () => {},
    };
    assert.equal(await update(['--dry-run'], ctx), 0);
    assert.ok(!s.built(), 'a dry run compiles nothing');
    assert.equal(await update([], ctx), 0);
    assert.ok(s.built());
    assert.equal(await update([], ctx), 0);
    assert.deepEqual(restarted, ['0.2.0'], 'once: only after compiling');
  } finally { s.cleanup(); }
});

// Value: protects=Settings' Update on that platform; fails_when=the child stops the server before node-pty loads, or stops
// it when the compile failed; why_new=new; seam=update-run.js as a child with a stand-in npm, server and node-pty
test("Settings' Update compiles node-pty before it stops the server, and leaves the server up when it cannot", async () => {
  for (const compiles of [true, false]) {
    const s = scratchPackage({ compiles });
    const srv = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
    try {
      const install = [process.execPath, '-e', `require("fs").writeFileSync(${JSON.stringify(join(s.dir, 'package.json'))}, ${JSON.stringify(NEW_PACKAGE)})`];
      const job = { kind: 'npm', dir: s.dir, pid: srv.pid, from: '0.1.0', want: '0.2.0', install, service: 'launchd', configDir: s.root };
      const r = await new Promise(ok => {
        let out = '';
        const c = spawn(process.execPath, [RUN, JSON.stringify(job)], { cwd: s.root, stdio: ['ignore', 'pipe', 'pipe'] });
        c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
        c.on('close', code => ok({ code, out }));
      });
      assert.equal(r.code, compiles ? 0 : 1, r.out);
      await sleep(200);
      assert.equal(srv.signalCode, compiles ? 'SIGTERM' : null, r.out);
      assert.equal(s.built(), compiles);
      // Settings shows the log's last 12 lines
      if (!compiles) assert.match(r.out.trim().split('\n').slice(-12).join('\n'), /node-pty couldn't load[\s\S]*wasn't restarted/);
    } finally { srv.kill(); s.cleanup(); }
  }
});

const freePort = () => new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

// start.js as the service runs it, with a HOME and config dir of its own
function asService(home, port, extra, imports = []) {
  const env = { PATH: process.env.PATH, HOME: home, STAR_QUEST_DIR: join(home, 'config'), PORT: String(port), BILLION: '0', ...extra };
  const child = spawn(process.execPath, [...imports.flatMap(i => ['--import', i]), START], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] });
  const r = { child, out: '', done: new Promise(ok => child.on('close', (code, signal) => ok(signal ?? code))) };
  child.stdout.on('data', d => { r.out += d; }); child.stderr.on('data', d => { r.out += d; });
  return r;
}
const until = async (f, ms = 15_000) => { for (const end = Date.now() + ms; !f(); await sleep(50)) if (Date.now() > end) throw new Error(`timed out: ${f}`); };

// Value: protects=no crash loop under the login service; fails_when=a stack trace is logged, the exit code is one the
// definition restarts, an older definition's server exits (and is started again), or the reason isn't left for status;
// why_new=new; seam=start.js as a child with node-pty's import failing; no_claim=launchd's and systemd's own behaviour
test('under the service a node-pty that cannot load ends the start once, with one line and no stack trace', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sq-nopty-'));
  const port = await freePort(), file = join(home, 'config', service.CANT_START_FILE);
  try {
    for (const [kind, want] of [['launchd', 0], ['systemd', 78]]) {
      const r = asService(home, port, { STAR_QUEST_SERVICE: kind, STAR_QUEST_CAN_STOP: '1' }, [NO_PTY]);
      assert.equal(await r.done, want, r.out);
      assert.match(r.out, /node-pty couldn't load on .*Failed to load native module.*\nStar Quest didn't start\. After fixing that, run .*restart\./);
      assert.doesNotMatch(r.out, /\n\s+at |ERR_|Starting anyway/);
      assert.match(readFileSync(file, 'utf8'), /^node-pty couldn't load/);
      rmSync(file);
    }
    // A definition from before this restarts every exit: the server waits instead
    const old = asService(home, port, { STAR_QUEST_SERVICE: 'launchd' }, [NO_PTY]);
    try {
      await until(() => old.out.includes("didn't start"));
      await sleep(500);
      assert.equal(old.child.exitCode, null, 'still there, so nothing starts it again');
      old.child.kill('SIGTERM');
      assert.equal(await old.done, 'SIGTERM');
    } finally { old.child.kill('SIGKILL'); }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Value: protects=a stopped server still coming back under the new launchd definition, and the reason going away once it
// starts; fails_when=SIGTERM exits 0 under launchd (Update's restart would never happen), or a stale reason stays;
// why_new=new; seam=start.js as a child on a free port; no_claim=launchd itself
test('a service server that starts clears the reason, and a stop under launchd exits to be started again', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sq-pty-ok-'));
  try {
    for (const [kind, want] of [['launchd', 75], ['systemd', 0]]) {
      service.setCantStart(join(home, 'config'), 'an old reason');
      const r = asService(home, await freePort(), { STAR_QUEST_SERVICE: kind, STAR_QUEST_CAN_STOP: '1' });
      try {
        await until(() => r.out.includes('Star Quest: http'));
        assert.equal(service.cantStartReason(join(home, 'config')), null);
        r.child.kill('SIGTERM');
        assert.equal(await r.done, want, r.out);
      } finally { r.child.kill('SIGKILL'); }
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

// Value: protects=the reason reaching the person, and the definitions that stop the loop; fails_when=status or restart
// say only that it isn't answering, restart waits a minute for it, or a definition restarts the can't-start exit;
// why_new=new; seam=a ctx that stubs launchctl, lsof and the clock; no_claim=launchd itself
test('status and restart say why it could not start; the definitions leave that exit stopped', async () => {
  const home = mkdtempSync(join(tmpdir(), 'sq-pty-status-'));
  const configDir = join(home, 'config');
  try {
    const def = service.serviceDefinition({ kind: 'launchd', execPath: '/opt/node/bin/node', path: '/usr/bin', home, configDir });
    assert.equal(def.env.STAR_QUEST_CAN_STOP, '1');
    assert.match(service.plist(def), /<key>KeepAlive<\/key>\s*<dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
    assert.match(service.systemdUnit(def), /\nRestartPreventExitStatus=78\n/);
    assert.equal(service.cantStartExit('launchd', false), null);

    const file = service.serviceFilePath('launchd', home, 'com.star-quest.test');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, service.plist(def));
    const out = [];
    let clock = 0, kicked = false;
    const ctx = {
      platform: 'darwin', home, uid: 501, env: {}, label: 'com.star-quest.test', configDir, port: 7177,
      run: async (bin, args) => {
        if (args[0] === 'kickstart') { kicked = true; service.setCantStart(configDir, "node-pty couldn't load (made up)"); }
        return { code: 0, stdout: bin === 'launchctl' ? '\tstate = not running\n' : '', stderr: '' };
      },
      now: () => clock, sleep: async ms => { clock += ms; },
      log: x => out.push(x), err: x => out.push(x), cmd: sub => `star-quest ${sub}`,
    };
    assert.equal(await service.main('restart', [], ctx), 1);
    assert.ok(kicked && clock < 5000, 'no minute-long wait');
    assert.match(out.join('\n'), /Star Quest couldn't start: node-pty couldn't load \(made up\)/);
    out.length = 0;
    assert.equal(await service.main('status', [], ctx), 3);
    assert.match(out.join('\n'), /isn't answering[\s\S]*it couldn't start: node-pty couldn't load \(made up\)\n  after fixing that: star-quest restart/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
