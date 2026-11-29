// Star Quest as a login service (server/service.js, `npm start -- install | uninstall | status | restart | logs`):
// the plist and the systemd unit, --dry-run, install stopping a terminal Star Quest first, refusing a port
// another program holds, uninstall, status, and the token handoff Update uses under the service. launchctl,
// systemctl, lsof, ps and the login shell are stubbed (ctx.run); HOME and the config dir are temp folders.
// Never the real LaunchAgents, ~/.star-quest or the server on 7077.
// protects: the service runs this checkout's start.js with an absolute node, the login PATH and STAR_QUEST_SERVICE;
//   never two servers on one port; uninstall keeps the config dir; Update's token survives a service restart once
// fails_when: a secret lands in the plist; install leaves a terminal server running beside the service, or kills
//   another program; a stale handoff hands an old token to a later start
// seam=ctx.run's fake commands; no_claim=what the real launchctl does (the PR's scratch transcript)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import {
  main, plist, systemdUnit, parseServiceFile, serviceDefinition, mergePath, parseEtime, formatUptime, serviceFilePath, capLog,
  writeHandoff, takeHandoff, lastLink, stableNode, parseServiceState, HANDOFF_FILE, LABEL, serviceCommand, SERVICE_COMMANDS,
} from '../server/service.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// A machine where `fake` answers each command: (cmd, args) => { code, stdout, stderr } or undefined (code 0, empty)
function machine({ platform = 'darwin', fake = () => undefined, env = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'sq-svc-home-'));
  const configDir = join(home, '.sq');
  const out = [], calls = [], killed = [];
  let t = 0;
  const ctx = {
    run: async (cmd, args, opts) => { calls.push([cmd, ...args]); return { code: 0, stdout: '', stderr: '', ...(fake(cmd, args, opts) || {}) }; },
    platform, home, uid: 501, user: 'me', env: { SHELL: '/bin/zsh', HOME: home, USER: 'me', PATH: '/term/bin:/usr/bin', ...env },
    execPath: '/opt/node/bin/node', realpath: p => (p === '/login/bin/node' ? '/elsewhere/node' : p), root: '/src/star quest', startJs: '/src/star quest/start.js', configDir, port: 7177, label: 'com.star-quest.test',
    kill: (pid, sig) => killed.push([pid, sig]), alive: pid => !killed.some(([p]) => p === pid),
    sleep: async ms => { t += ms; }, now: () => t,
    log: s => out.push(s), err: s => out.push(`ERR ${s}`), write: s => out.push(s), cmd: sub => `npm start -- ${sub}`,
  };
  return { ctx, home, configDir, out, calls, killed, text: () => out.join('\n'), cleanup: () => rmSync(home, { recursive: true, force: true }) };
}
const login = (cmd, args) => (args[0] === '-ilc' ? { stdout: 'banner\n__SQ_PATH__/login/bin:/usr/bin__SQ_PATH__\n' } : undefined);

test('the plist and the unit: this checkout\'s start.js with an absolute node, the login PATH, STAR_QUEST_SERVICE, only the carried settings; escaped, and read back', () => {
  const def = serviceDefinition({
    kind: 'launchd', execPath: '/opt/node/bin/node', startJs: '/src/a&b/start.js', root: '/src/a&b', path: mergePath('/opt/node/bin/node', '/login/bin:/usr/bin', '/usr/bin'),
    home: '/Users/me', configDir: '/tmp/sq', label: 'com.star-quest.test',
    launchEnv: { PORT: '7177', STAR_QUEST_DIR: '/tmp/sq', ANTHROPIC_API_KEY: 'sk-secret', CLAUDE_CODE_OAUTH_TOKEN: 'secret', npm_lifecycle_event: 'start' },
  });
  assert.equal(def.env.PATH, '/opt/node/bin:/login/bin:/usr/bin', 'node\'s folder first, no repeats');
  assert.deepEqual(Object.keys(def.env).sort(), ['HOME', 'PATH', 'PORT', 'STAR_QUEST_CAN_STOP', 'STAR_QUEST_DIR', 'STAR_QUEST_SERVICE']);
  assert.equal(def.log, '/tmp/sq/logs/server.log');
  const p = plist(def);
  assert.match(p, /<key>Label<\/key><string>com\.star-quest\.test<\/string>/);
  assert.match(p, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(p, /<key>KeepAlive<\/key>\s*<dict><key>SuccessfulExit<\/key><false\/><\/dict>/);
  assert.match(p, /<string>\/src\/a&amp;b\/start\.js<\/string>/);
  assert.match(p, /<key>WorkingDirectory<\/key><string>\/src\/a&amp;b<\/string>/);
  assert.match(p, /<key>StandardOutPath<\/key><string>\/tmp\/sq\/logs\/server\.log<\/string>/);
  assert.doesNotMatch(p, /secret/);
  assert.deepEqual(parseServiceFile(p), { args: ['/opt/node/bin/node', '/src/a&b/start.js'], env: def.env });
  try { execFileSync('plutil', ['-lint', '-'], { input: p }); } catch (err) { if (err.code !== 'ENOENT') throw new Error(`plutil: ${err.stdout}`); }

  const u = systemdUnit({ ...def, env: { ...def.env, STAR_QUEST_SERVICE: 'systemd', ODD: '50% $HOME "q"' } });
  assert.match(u, /^ExecStart="\/opt\/node\/bin\/node" "\/src\/a&b\/start\.js"$/m);
  assert.match(u, /^Restart=always$/m);
  assert.match(u, /^StandardOutput=append:\/tmp\/sq\/logs\/server\.log$/m);
  assert.equal(parseServiceFile(u).env.ODD, '50% $HOME "q"');
  assert.equal(parseServiceFile(u).env.STAR_QUEST_SERVICE, 'systemd');
  assert.equal(serviceFilePath('launchd', '/Users/me'), `/Users/me/Library/LaunchAgents/${LABEL}.plist`);
  assert.equal(serviceFilePath('systemd', '/home/me'), '/home/me/.config/systemd/user/star-quest.service');
  const real = p => ({ '/opt/homebrew/bin/node': '/opt/homebrew/Cellar/node/26/bin/node', '/opt/homebrew/Cellar/node/26/bin/node': '/opt/homebrew/Cellar/node/26/bin/node' })[p] || null;
  assert.equal(stableNode('/opt/homebrew/Cellar/node/26/bin/node', '/usr/bin:/opt/homebrew/bin', real), '/opt/homebrew/bin/node', 'the link brew keeps, not the Cellar path it deletes');
  assert.equal(stableNode('/opt/n/bin/node', '/usr/bin:/opt/homebrew/bin', real), '/opt/n/bin/node', 'none on the PATH is this node: its own path');
  assert.deepEqual(parseServiceState('launchd', '\tstate = not running\n\tpended nondemand spawn = inefficient\n'), { running: false, state: 'not running', pid: null, pended: 'inefficient' });
  assert.equal(parseEtime('05:07'), 307);
  assert.equal(parseEtime('2-01:00:00'), 2 * 86400 + 3600);
  assert.equal(formatUptime(3 * 3600 + 120), '3h 2m');
});

test('install --dry-run: prints the plist and the launchctl steps, writes nothing, stops nothing; on Linux the unit', async () => {
  const m = machine({ fake: login });
  try {
    assert.equal(await main('install', ['--dry-run'], m.ctx), 0);
    const file = join(m.home, 'Library/LaunchAgents/com.star-quest.test.plist');
    assert.match(m.text(), new RegExp(`Would write ${file}:`));
    assert.match(m.text(), /<key>PATH<\/key><string>\/opt\/node\/bin:\/login\/bin:\/usr\/bin<\/string>/, 'the login shell\'s PATH, not the terminal\'s');
    assert.match(m.text(), /Then: launchctl bootout gui\/501\/com\.star-quest\.test; launchctl bootstrap gui\/501 .*; launchctl kickstart gui\/501\/com\.star-quest\.test/);
    assert.doesNotMatch(m.text(), /LimitLoadToSessionType/);
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(m.configDir), false);
    assert.deepEqual(m.calls.map(c => c[0]), ['/bin/zsh'], 'only the login shell, no lsof, no launchctl');
    assert.deepEqual(m.killed, []);
    assert.equal(await main('install', ['--bogus'], m.ctx), 2);
  } finally { m.cleanup(); }
  const b = machine({ fake: login, env: { STAR_QUEST_LAUNCHD_DOMAIN: 'user/501' } });
  try {
    assert.equal(await main('install', ['--dry-run'], b.ctx), 0);
    assert.match(b.text(), /<key>LimitLoadToSessionType<\/key><string>Background<\/string>/, 'the Background session, asked for');
    assert.match(b.text(), /launchctl bootstrap user\/501 /);
  } finally { b.cleanup(); }
  const l = machine({ platform: 'linux', fake: login });
  try {
    assert.equal(await main('install', ['--dry-run'], l.ctx), 0);
    assert.match(l.text(), /Would write .*\.config\/systemd\/user\/com\.star-quest\.test\.service:/);
    assert.match(l.text(), /ExecStart="\/opt\/node\/bin\/node" "\/src\/star quest\/start\.js"/);
    assert.match(l.text(), /systemctl --user enable com\.star-quest\.test\.service/);
  } finally { l.cleanup(); }
});

test('install: a Star Quest already on the port is stopped with SIGTERM first, then the plist is bootstrapped and the new server found; another program on the port is refused', async () => {
  let loaded = false;
  const m = machine({
    fake: (cmd, args) => {
      if (args[0] === '-ilc') return login(cmd, args);
      if (cmd === 'lsof') return m.killed.length && !loaded ? { code: 1 } : { stdout: `${loaded ? 222 : 111}\n` };
      if (cmd === 'ps') return { stdout: ` 01:05 /opt/node/bin/node /src/star quest/start.js\n` };
      if (cmd === 'launchctl' && args[0] === 'bootstrap') { loaded = true; return {}; }
      if (cmd === 'launchctl' && args[0] === 'print') return loaded ? { stdout: 'state = running\npid = 222\n' } : { code: 113 };
    },
  });
  try {
    assert.equal(await main('install', [], m.ctx), 0, m.text());
    assert.deepEqual(m.killed, [[111, 'SIGTERM']], 'the terminal one, as Ctrl-C would');
    assert.match(m.text(), /already running on port 7177 \(pid 111, not under the service\)\. Stopping it/);
    const file = join(m.home, 'Library/LaunchAgents/com.star-quest.test.plist');
    assert.equal(parseServiceFile(readFileSync(file, 'utf8')).env.STAR_QUEST_SERVICE, 'launchd');
    assert.ok(m.calls.some(c => c.join(' ') === `launchctl bootstrap gui/501 ${file}`));
    assert.ok(m.calls.findIndex(c => c.join(' ') === 'launchctl kickstart gui/501/com.star-quest.test') > m.calls.findIndex(c => c[1] === 'bootstrap'), 'then started now, not left pending');
    assert.ok(m.calls.findIndex(c => c[1] === 'bootstrap') > m.calls.findIndex(c => c[0] === 'lsof'), 'stopped before loading');
    assert.match(m.text(), /Running on port 7177 \(pid 222\)/);
    assert.ok(existsSync(join(m.configDir, 'logs')), 'logs under the config dir');

    // Again, now that the service is the one on the port: nothing is SIGTERMed, launchctl reloads it
    m.killed.length = 0; m.killed.push([0, 'none']);
    assert.equal(await main('install', [], m.ctx), 0, m.text());
    assert.deepEqual(m.killed, [[0, 'none']]);

    // status: as a service, with the pid, port and uptime
    m.out.length = 0;
    assert.equal(await main('status', [], m.ctx), 0);
    assert.match(m.text(), /running as a service \(launchd\)/);
    assert.match(m.text(), /pid 222, port 7177, up 1m/);
    assert.match(m.text(), /service: installed .*runs \/src\/star quest\/start\.js/);

    // uninstall: bootout, the plist gone, the config dir kept
    m.out.length = 0;
    assert.equal(await main('uninstall', [], m.ctx), 0);
    assert.ok(m.calls.some(c => c.join(' ') === 'launchctl bootout gui/501/com.star-quest.test'));
    assert.equal(existsSync(file), false);
    assert.ok(existsSync(m.configDir));
    assert.match(m.text(), /are kept/);
    assert.equal(await main('uninstall', [], m.ctx), 0);
    assert.match(m.text(), /No Star Quest service is installed/);
  } finally { m.cleanup(); }

  const o = machine({ fake: (cmd, args) => (args[0] === '-ilc' ? login(cmd, args) : cmd === 'lsof' ? { stdout: '333\n' } : cmd === 'ps' ? { stdout: ' 10:00 /usr/sbin/httpd -D\n' } : undefined) });
  try {
    assert.equal(await main('install', [], o.ctx), 1);
    assert.match(o.text(), /in use by another program \(pid 333: \/usr\/sbin\/httpd -D\)/);
    assert.deepEqual(o.killed, [], 'never another program');
    assert.equal(existsSync(join(o.home, 'Library/LaunchAgents/com.star-quest.test.plist')), false);
    o.out.length = 0;
    assert.equal(await main('status', [], o.ctx), 3);
    assert.match(o.text(), /not Star Quest/);
    assert.equal(await main('restart', [], o.ctx), 1, 'no service, no restart');
  } finally { o.cleanup(); }
});

test('Update\'s handoff under the service: 0600, taken once, a stale one ignored; the last link from the log; the log capped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-handoff-'));
  try {
    const tok = 'k'.repeat(43);
    writeHandoff(dir, { token: tok, updatedFrom: 'abc1234' }, 1000);
    assert.equal(statSync(join(dir, HANDOFF_FILE)).mode & 0o777, 0o600);
    assert.deepEqual(takeHandoff(dir, 5000), { token: tok, updatedFrom: 'abc1234' });
    assert.equal(existsSync(join(dir, HANDOFF_FILE)), false, 'taken out');
    assert.deepEqual(takeHandoff(dir, 5000), {}, 'once');
    writeHandoff(dir, { token: tok }, 1000);
    assert.deepEqual(takeHandoff(dir, 1000 + 121_000), {}, 'too old: a fresh token');
    assert.equal(existsSync(join(dir, HANDOFF_FILE)), false, 'and gone');

    mkdirSync(join(dir, 'logs'));
    writeFileSync(join(dir, 'logs/server.log'), 'Star Quest: http://localhost:7177/?t=old\nnoise\nStar Quest: http://localhost:7177/?t=new\n');
    assert.equal(lastLink(dir), 'http://localhost:7177/?t=new');
    const log = join(dir, 'logs/server.log');
    assert.equal(capLog(log, 10), true);
    assert.equal(readFileSync(log, 'utf8'), '');
    assert.match(readFileSync(`${log}.1`, 'utf8'), /t=new/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('start.js runs the commands: status on a free port says it isn\'t running and exits 3', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-svc-cli-'));
  try {
    let code = 0, out = '';
    try { out = execFileSync(process.execPath, [join(ROOT, 'start.js'), 'status'], { env: { ...process.env, STAR_QUEST_DIR: dir, PORT: '7199', STAR_QUEST_LABEL: 'com.star-quest.cli-test' }, encoding: 'utf8' }); } catch (err) { code = err.status; out = err.stdout; }
    assert.equal(code, 3, out);
    assert.match(out, /isn't running on port 7199/);
    assert.match(out, /service: not installed \(npm start -- start runs it in the background and at login\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=`star-quest install` from a global npm install replacing a service a clone installed (same label): one
// service, pointing at the installed package's start.js (a path `npm install -g` replaces in place, so it survives updates),
// run in the config dir, not the package folder npm swaps out; fails_when=the old service is left loaded beside the new one,
// the plist still runs the clone, the running service is SIGTERMed as a stray, or the unit keeps the clone's folder;
// why_new=npm installs are new; seam=ctx.run's fake launchctl, systemctl, lsof and ps; no_claim=the real launchd
test('install from npm over a service a clone installed: the plist is rewritten to the package\'s start.js in the config dir, the old one booted out first; on Linux the unit restarted', async () => {
  const NPM_ROOT = '/opt/sq/lib/node_modules/star-quest';
  for (const platform of ['darwin', 'linux']) {
    let loaded = false;
    const m = machine({
      platform,
      fake: (cmd, args) => {
        if (args[0] === '-ilc') return login(cmd, args);
        if (cmd === 'lsof') return { stdout: '222\n' };
        if (cmd === 'ps') return { stdout: ' 03:00 /opt/node/bin/node /src/star quest/start.js\n' };
        if (cmd === 'launchctl' && args[0] === 'bootstrap') { loaded = true; return {}; }
        if (cmd === 'launchctl' && args[0] === 'print') return loaded ? { stdout: 'state = running\npid = 222\n' } : { code: 113 };
        if (cmd === 'systemctl' && args[1] === 'show') return { stdout: 'ActiveState=active\nMainPID=222\n' };
      },
    });
    try {
      assert.equal(await main('install', [], m.ctx), 0, m.text());
      const file = platform === 'darwin' ? join(m.home, 'Library/LaunchAgents/com.star-quest.test.plist') : join(m.home, '.config/systemd/user/com.star-quest.test.service');
      assert.equal(parseServiceFile(readFileSync(file, 'utf8')).args[1], '/src/star quest/start.js', 'the clone\'s service first');

      // Now from a global npm install, the same label
      Object.assign(m.ctx, { install: 'npm', root: NPM_ROOT, startJs: `${NPM_ROOT}/start.js`, cmd: sub => serviceCommand(sub, 'npm') });
      m.calls.length = 0; m.out.length = 0; m.killed.length = 0; loaded = true;
      assert.equal(await main('install', [], m.ctx), 0, m.text());
      assert.match(m.text(), /Replacing the service that ran \/src\/star quest\/start\.js with this copy's/);
      const text = readFileSync(file, 'utf8');
      assert.deepEqual(parseServiceFile(text).args, ['/opt/node/bin/node', `${NPM_ROOT}/start.js`], 'the installed package, not the clone');
      assert.doesNotMatch(text, /src\/star quest/, 'nothing of the clone is left');
      if (platform === 'darwin') {
        assert.match(text, /<key>WorkingDirectory<\/key><string>[^<]*\/\.sq<\/string>/, 'the config dir: npm replaces the package folder');
        const bootout = m.calls.findIndex(c => c.join(' ') === 'launchctl bootout gui/501/com.star-quest.test');
        assert.ok(bootout >= 0 && bootout < m.calls.findIndex(c => c[1] === 'bootstrap'), 'the old one taken out before the new one loads');
      } else {
        assert.match(text, /^WorkingDirectory=.*\/\.sq$/m);
        assert.ok(m.calls.some(c => c.join(' ') === 'systemctl --user daemon-reload'));
        assert.ok(m.calls.some(c => c.join(' ') === 'systemctl --user restart com.star-quest.test.service'), 'restarted on the new unit');
      }
      assert.deepEqual(m.killed, [], 'the running service is replaced by its manager, never SIGTERMed as a stray');
      assert.match(m.text(), /Check on it with star-quest status; stop it and take it off login with star-quest stop/);
      // Installing again from the same copy says nothing about replacing
      m.out.length = 0;
      assert.equal(await main('install', [], m.ctx), 0);
      assert.doesNotMatch(m.text(), /Replacing/);
    } finally { m.cleanup(); }
  }
});
