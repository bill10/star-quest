// `npm start -- install [--dry-run] | uninstall | status | restart | logs [-f] [-n <lines>]`
// (`node start.js <command>`): Star Quest as a login service. A port of Agent 007's
// `agent007 install` (its server/service.js and bin/agent-007.js), cut down.
//
// install writes a per-user service: a LaunchAgent plist on macOS (~/Library/LaunchAgents,
// RunAtLoad + KeepAlive), a systemd --user unit on Linux (Restart=always). It runs this
// checkout's start.js with an absolute node, in this checkout, with the PATH of the person's
// login shell captured now: a service starts with a bare PATH, where claude, gh and an nvm
// node are not. Re-running install re-captures it. STAR_QUEST_SERVICE (launchd | systemd) in
// its environment tells the server it runs under the service: Settings' Update then only
// pulls, installs and stops it, and the service starts it again (server/update-run.js).
// Its output goes to <config dir>/logs/server.log, kept to 5 MB and one older copy (capLog).
// A server that can't start for good (node-pty won't load) must not be started again and again: it leaves the reason
// in <config dir>/cant-start.txt, which status and restart say, and exits as the definition doesn't restart
// (cantStartExit): 0 under launchd (KeepAlive only after an unsuccessful exit, so a stopped server exits 75 to be
// started again), 78 under systemd (RestartPreventExitStatus). STAR_QUEST_CAN_STOP marks such a definition.
//
// Star Quest has no control endpoint (Agent 007's server.json and /control/*): the running
// server is whatever listens on the port, asked for with lsof (or ss), and checked to be a
// node running start.js before anything is said or done to it.
// Everything that touches the machine goes through ctx (defaultCtx below), so the tests stub
// launchctl, systemctl, lsof and ps, and never write outside a temp HOME.
import { execFile } from 'child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, truncateSync, writeFileSync } from 'fs';
import { homedir, userInfo } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { cliCommand, installKind } from './install.js';

export const LABEL = 'com.star-quest.server';
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const START_JS = join(ROOT, 'start.js');
const LOG_MAX_BYTES = 5 * 1024 * 1024;
const MANAGER_MS = 15_000;
// What the service carries over from the terminal install ran in, when set there. Only these: the server reads
// config.json itself, and a secret (an API key, an OAuth token) would sit in a world-readable plist
export const CARRIED = ['STAR_QUEST_DIR', 'PORT', 'HOST', 'BILLION', 'BILLION_MODEL', 'CLAUDE_CONFIG_DIR', 'LANG', 'LC_ALL', 'STAR_QUEST_LABEL', 'STAR_QUEST_LAUNCHD_DOMAIN'];

export const serviceKind = (platform = process.platform) => ({ darwin: 'launchd', linux: 'systemd' })[platform] || null;
export const unitName = (label = LABEL) => (label === LABEL ? 'star-quest.service' : `${label}.service`);
export function serviceFilePath(kind, home = homedir(), label = LABEL) {
  if (kind === 'launchd') return join(home, 'Library', 'LaunchAgents', `${label}.plist`);
  if (kind === 'systemd') return join(home, '.config', 'systemd', 'user', unitName(label));
  return null;
}
export const logPath = configDir => join(configDir, 'logs', 'server.log');

export const CANT_START_FILE = 'cant-start.txt';
export const CANT_START_CODE = 78; // sysexits' EX_CONFIG
export const RESTART_ME_CODE = 75; // launchd: a stop that wants a new server
// How to exit so the service leaves it stopped; null for a definition written before this, which restarts every
// exit: the server then waits, doing nothing, until `restart` stops it
export const cantStartExit = (kind, canStop) => (!canStop ? null : kind === 'systemd' ? CANT_START_CODE : 0);
export const cantStartReason = configDir => { try { return readFileSync(join(configDir, CANT_START_FILE), 'utf8').trim() || null; } catch { return null; } };
export function setCantStart(configDir, why) {
  const file = join(configDir, CANT_START_FILE);
  if (!why) return rmSync(file, { force: true });
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${why}\n`);
}
const tilde = (p, home = homedir()) => (p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p);

// --- The definition ---

// The login shell's PATH, between markers: an interactive shell may print a banner or a prompt theme's
// noise around it. -i as well as -l, since nvm and friends are often set up in .zshrc / .bashrc only.
// Started from a bare environment, as at login, so this terminal's own PATH (npm start's
// node_modules/.bin, say) does not come along. null when it fails.
export async function loginShellPath(run, { SHELL, HOME, USER } = {}) {
  const env = { HOME, USER, SHELL, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  const r = await run(SHELL || '/bin/sh', ['-ilc', 'printf "\\n__SQ_PATH__%s__SQ_PATH__\\n" "$PATH"'], { timeout: 10_000, env });
  return /__SQ_PATH__(.*?)__SQ_PATH__/.exec(r.stdout || '')?.[1] || null;
}

// node's own folder first, so `node` in a hook or an npm script is this one
export function mergePath(execPath, ...paths) {
  const dirs = [dirname(execPath), ...paths.flatMap(p => (p || '').split(':'))].filter(Boolean);
  return [...new Set(dirs)].join(':');
}

// A node on the PATH that is this node (/opt/homebrew/bin/node, say), else this node's own path: process.execPath
// is the resolved one (/opt/homebrew/Cellar/node/<version>/bin/node), which the next brew upgrade deletes
export function stableNode(execPath, path, real = p => { try { return realpathSync(p); } catch { return null; } }) {
  const self = real(execPath) || execPath;
  return (path || '').split(':').filter(Boolean).map(d => join(d, 'node')).find(n => n !== execPath && real(n) === self) || execPath;
}

// { args, env, cwd, log, label, background }: what either file says
// background: launchd's per-user Background session (user/<uid>) instead of the login one (gui/<uid>); see launchdDomain
// install: how this copy was installed (server/install.js), 'checkout' or 'npm'
export function serviceDefinition({ kind, execPath, startJs = START_JS, root = ROOT, path, home, configDir, launchEnv = {}, label = LABEL, background = false, install = 'checkout' }) {
  const log = logPath(configDir);
  const env = { PATH: path, HOME: home, STAR_QUEST_SERVICE: kind, STAR_QUEST_CAN_STOP: '1' };
  for (const key of CARRIED) if (launchEnv[key]) env[key] = launchEnv[key];
  // A clone runs in its folder; an npm install in the config dir, since npm replaces the package's folder on an update
  return { args: [execPath, startJs], env, cwd: install === 'checkout' ? root : configDir, log, label, background };
}

// gui/<uid>, the login session, by default: it shares the login keychain, where Claude Code and gh keep their sign-ins.
// STAR_QUEST_LAUNCHD_DOMAIN=user/<uid> puts it in the Background session instead, which runs without a GUI login
// (a headless Mac) but may not reach that keychain. The scratch test used it on a Mac whose login session launchd had
// put in on-demand-only mode (a logout that never finished), where KeepAlive and RunAtLoad starts are held
export function launchdDomain(env, uid) {
  return /^user\/\d+$/.test(env.STAR_QUEST_LAUNCHD_DOMAIN || '') ? env.STAR_QUEST_LAUNCHD_DOMAIN : `gui/${uid}`;
}

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function plist({ args, env, cwd, log, label = LABEL, background = false }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args.map(a => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>WorkingDirectory</key><string>${xml(cwd)}</string>
${background ? '  <key>LimitLoadToSessionType</key><string>Background</string>\n' : ''}  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

// systemd expands %specifiers everywhere and $VARS in ExecStart
const sdPct = s => String(s).replace(/%/g, '%%');
const sdQuote = (s, dollar) => `"${sdPct(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, dollar ? '$$$$' : '$')}"`;
const unsd = s => s.replace(/\\(.)/g, '$1').replace(/%%/g, '%').replace(/\$\$/g, '$');

export function systemdUnit({ args, env, cwd, log }) {
  return `[Unit]
Description=Star Quest
After=network-online.target

[Service]
ExecStart=${args.map(a => sdQuote(a, true)).join(' ')}
WorkingDirectory=${sdPct(cwd)}
${Object.entries(env).map(([k, v]) => `Environment=${sdQuote(`${k}=${v}`)}`).join('\n')}
Restart=always
RestartSec=5
RestartPreventExitStatus=${CANT_START_CODE}
StandardOutput=append:${sdPct(log)}
StandardError=append:${sdPct(log)}

[Install]
WantedBy=default.target
`;
}

// { args, env } back out of either file (the tests, and status's "runs <checkout>")
export function parseServiceFile(text) {
  if (text.includes('<plist')) {
    const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] || '';
    const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(text)?.[1] || '';
    return {
      args: [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map(m => unxml(m[1])),
      env: Object.fromEntries([...dict.matchAll(/<key>([\s\S]*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g)].map(m => [unxml(m[1]), unxml(m[2])])),
    };
  }
  const exec = /^ExecStart=(.*)$/m.exec(text)?.[1] || '';
  const env = {};
  for (const m of text.matchAll(/^Environment="((?:[^"\\]|\\.)*)"$/gm)) {
    const kv = unsd(m[1]);
    env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1);
  }
  return { args: [...exec.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => unsd(m[1])), env };
}

// What launchctl print / systemctl show say about it
export function parseServiceState(kind, out = '') {
  if (kind === 'launchd') {
    const state = /^\s*state = (\S+)/m.exec(out)?.[1] || null;
    const pid = /^\s*pid = (\d+)/m.exec(out)?.[1];
    // A start launchd holds back (RunAtLoad's "speculative", KeepAlive's "inefficient" in an on-demand-only session)
    const pended = /^\s*pended nondemand spawn = (\S+)/m.exec(out)?.[1] || null;
    return { running: state === 'running', state: /^\s*state = (.+)$/m.exec(out)?.[1].trim() || null, pid: pid ? Number(pid) : null, pended };
  }
  const kv = Object.fromEntries(out.split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  return { running: kv.ActiveState === 'active', state: kv.ActiveState || null, pid: Number(kv.MainPID) || null };
}

// ps's etime ([[dd-]hh:]mm:ss) in seconds
export function parseEtime(s = '') {
  const m = /^\s*(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*$/.exec(s);
  return m ? ((Number(m[1] || 0) * 24 + Number(m[2] || 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : null;
}
export function formatUptime(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor(sec / 3600) % 24, m = Math.floor(sec / 60) % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return m ? `${m}m` : `${sec}s`;
}

// --- The service manager ---

const launchdDomainOf = ctx => launchdDomain(ctx.env, ctx.uid);
const launchdTarget = ctx => `${launchdDomainOf(ctx)}/${ctx.label}`;

async function managerInstall(ctx, kind, file) {
  const { run } = ctx;
  if (kind === 'launchd') {
    // bootout returns before launchd has let go of a KeepAlive job, and a bootstrap into that gap fails
    // with EIO (5): wait, then retry on 5 only
    await run('launchctl', ['bootout', launchdTarget(ctx)], { timeout: MANAGER_MS });
    for (let i = 0; i < 30 && (await run('launchctl', ['print', launchdTarget(ctx)], { timeout: MANAGER_MS })).code === 0; i++) await ctx.sleep(500);
    let r;
    for (let i = 0; i < 5; i++) {
      r = await run('launchctl', ['bootstrap', launchdDomainOf(ctx), file], { timeout: MANAGER_MS });
      if (r.code !== 5) break;
      await ctx.sleep(1000);
    }
    if (r.code) throw new Error(`launchctl bootstrap failed (${r.code}): ${(r.stderr || r.stdout).trim()}`);
    // RunAtLoad may only pend the first start ("pended nondemand spawn = speculative", seen on macOS 27): start it now.
    // No -k, so one launchd already started is left alone
    await run('launchctl', ['kickstart', launchdTarget(ctx)], { timeout: MANAGER_MS });
    return;
  }
  const unit = unitName(ctx.label);
  for (const args of [['daemon-reload'], ['enable', unit], ['restart', unit]]) {
    const r = await run('systemctl', ['--user', ...args], { timeout: MANAGER_MS });
    if (r.code) throw new Error(`systemctl --user ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
  }
  // Without linger, systemd stops a user's services at logout
  const linger = async () => (await run('loginctl', ['show-user', ctx.user, '-p', 'Linger', '--value'], { timeout: MANAGER_MS })).stdout.trim() === 'yes';
  if (!(await linger())) {
    await run('loginctl', ['enable-linger', ctx.user], { timeout: MANAGER_MS });
    if (!(await linger())) ctx.err(`! Linger is off for ${ctx.user}, so Star Quest stops when you log out. Fix: sudo loginctl enable-linger ${ctx.user}`);
  }
}

const managerUninstall = (ctx, kind) => (kind === 'launchd'
  ? ctx.run('launchctl', ['bootout', launchdTarget(ctx)], { timeout: MANAGER_MS })
  : ctx.run('systemctl', ['--user', 'disable', '--now', unitName(ctx.label)], { timeout: MANAGER_MS }));

async function managerState(ctx, kind) {
  const r = kind === 'launchd'
    ? await ctx.run('launchctl', ['print', launchdTarget(ctx)], { timeout: MANAGER_MS })
    : await ctx.run('systemctl', ['--user', 'show', unitName(ctx.label), '-p', 'ActiveState', '-p', 'MainPID'], { timeout: MANAGER_MS });
  return r.code ? { running: false, state: null, pid: null } : parseServiceState(kind, r.stdout);
}

const managerRestart = (ctx, kind) => (kind === 'launchd'
  ? ctx.run('launchctl', ['kickstart', '-k', launchdTarget(ctx)], { timeout: MANAGER_MS })
  : ctx.run('systemctl', ['--user', 'restart', unitName(ctx.label)], { timeout: MANAGER_MS }));

// --- The running server ---

// The pid listening on the port, from lsof, else ss (Linux without lsof). null when none.
async function listener(ctx) {
  const l = await ctx.run('lsof', ['-nP', `-iTCP:${ctx.port}`, '-sTCP:LISTEN', '-t'], { timeout: 10_000 });
  const pid = Number(l.stdout.trim().split('\n')[0]);
  if (pid) return pid;
  if (l.code !== -1 && ctx.platform === 'darwin') return null;
  const s = await ctx.run('ss', ['-Hltnp', `sport = :${ctx.port}`], { timeout: 10_000 });
  return Number(/pid=(\d+)/.exec(s.stdout)?.[1]) || null;
}

// What listens on the port: { pid, starQuest, command, uptime (s) }, or null
export async function liveServer(ctx) {
  const pid = await listener(ctx);
  if (!pid) return null;
  const ps = await ctx.run('ps', ['-o', 'etime=', '-o', 'command=', '-p', String(pid)], { timeout: 10_000 });
  const m = /^\s*(\S+)\s+(.*)$/.exec(ps.stdout.trim()) || [];
  const command = (m[2] || '').trim();
  return { pid, command, uptime: parseEtime(m[1]), starQuest: /\bnode\b.*(\bstart\.js\b|\bbin\/star-quest(\s|$))/.test(command) };
}

// The link a service-started server printed last (start.js's "Star Quest: <url>"): its token is per start
// and only in that line, so this is how the person opens a server they didn't start in a terminal
export function lastLink(configDir) {
  try {
    const text = readFileSync(logPath(configDir), 'utf8').slice(-256 * 1024);
    return [...text.matchAll(/^Star Quest: (http:\/\/\S+)/gm)].at(-1)?.[1] || null;
  } catch { return null; }
}

// SIGTERM (what Ctrl-C does: Vega and the workers stop and resume at the next start), then wait for it to go
async function stopServer(ctx, pid) {
  try { ctx.kill(pid, 'SIGTERM'); } catch { return true; }
  for (let i = 0; i < 60; i++) {
    if (!ctx.alive(pid)) return true;
    await ctx.sleep(500);
  }
  return false;
}

// Until a Star Quest other than notPid listens on the port; null after timeoutMs
async function waitForServer(ctx, notPid = null, timeoutMs = 30_000) {
  for (const end = ctx.now() + timeoutMs; ctx.now() < end; await ctx.sleep(500)) {
    const live = await liveServer(ctx);
    if (live?.starQuest && live.pid !== notPid) return live;
    if (cantStartReason(ctx.configDir)) break; // it said why and won't be coming
  }
  return null;
}

// --- Commands ---

async function install(ctx, { dryRun = false } = {}) {
  const kind = serviceKind(ctx.platform);
  if (!kind) {
    ctx.err(`Running Star Quest as a service isn't supported on ${ctx.platform}. Run it in a terminal instead: ${cliCommand()}`);
    return 1;
  }
  if (ctx.install === 'npx') {
    // npx runs from a cache it prunes and replaces: a service there would break, or change version, under launchd
    ctx.err(`npx runs Star Quest from a temporary cache, so a service there would stop working when npx clears it. Install it first, then start the service from the install:\n  npm install -g star-quest\n  star-quest start`);
    return 1;
  }
  const file = serviceFilePath(kind, ctx.home, ctx.label);
  if (!dryRun) {
    const live = await liveServer(ctx);
    if (live && !live.starQuest) {
      ctx.err(`Port ${ctx.port} is in use by another program (pid ${live.pid}: ${live.command || 'unknown'}), so the service couldn't start. Stop it first, or install with another PORT.`);
      return 1;
    }
    const ours = live && existsSync(file) && (await managerState(ctx, kind)).pid === live.pid;
    if (live && !ours) {
      // Two servers on one config dir would both drive Vega: the terminal's goes first
      ctx.log(`Star Quest is already running on port ${ctx.port} (pid ${live.pid}, not under the service). Stopping it (SIGTERM, as Ctrl-C does) so there's only one; Vega and the workers pick up again when the service starts it.`);
      if (!(await stopServer(ctx, live.pid))) {
        ctx.err(`Star Quest (pid ${live.pid}) hasn't stopped after 30 s. Stop it yourself (kill ${live.pid}), then run install again.`);
        return 1;
      }
    }
  }
  const loginPath = await loginShellPath(ctx.run, ctx.env);
  if (!loginPath) ctx.err(`! Couldn't read your login shell's PATH (${ctx.env.SHELL || '/bin/sh'}); using this terminal's.`);
  const node = stableNode(ctx.execPath, loginPath || ctx.env.PATH, ctx.realpath);
  const def = serviceDefinition({
    kind, install: ctx.install, execPath: node, startJs: ctx.startJs, root: ctx.root, path: mergePath(node, loginPath || ctx.env.PATH),
    home: ctx.home, configDir: ctx.configDir, launchEnv: ctx.env, label: ctx.label, background: launchdDomainOf(ctx).startsWith('user/'),
  });
  const text = kind === 'launchd' ? plist(def) : systemdUnit(def);
  if (dryRun) {
    ctx.log(`Would write ${file}:\n\n${text}`);
    const unit = unitName(ctx.label);
    ctx.log(kind === 'launchd'
      ? `Then: launchctl bootout ${launchdTarget(ctx)}; launchctl bootstrap ${launchdDomainOf(ctx)} ${file}; launchctl kickstart ${launchdTarget(ctx)}`
      : `Then: systemctl --user daemon-reload; systemctl --user enable ${unit}; systemctl --user restart ${unit}; loginctl enable-linger ${ctx.user}`);
    return 0;
  }
  // The same label from another copy (a clone's service, now installed from npm, or the reverse): one service, this copy's.
  // managerInstall takes the old one out (bootout, or systemd's restart) before it starts the new
  let before = null;
  try { before = parseServiceFile(readFileSync(file, 'utf8')).args?.[1] ?? null; } catch {}
  if (before && before !== ctx.startJs) ctx.log(`Replacing the service that ran ${tilde(before, ctx.home)} with this copy's.`);
  mkdirSync(dirname(file), { recursive: true });
  mkdirSync(dirname(def.log), { recursive: true });
  writeFileSync(file, text);
  setCantStart(ctx.configDir, null); // an old reason would end the wait below at once
  try {
    await managerInstall(ctx, kind, file);
  } catch (err) {
    ctx.err(`Wrote ${file}, but it didn't start: ${err.message}`);
    return 1;
  }
  ctx.log(`Installed ${tilde(file, ctx.home)}, running ${tilde(ctx.startJs, ctx.home)}.\nStar Quest now starts when you log in and comes back if it stops.`);
  const up = await waitForServer(ctx, null, 20_000);
  const why = !up && cantStartReason(ctx.configDir);
  if (why) { ctx.err(`Star Quest couldn't start: ${why}\nAfter fixing that: ${ctx.cmd('restart')}`); return 1; }
  const link = up && lastLink(ctx.configDir);
  ctx.log(up ? `Running on port ${ctx.port} (pid ${up.pid}).${link ? ` Open: ${link}` : ''}` : `Not answering yet; see ${ctx.cmd('logs')}.`);
  ctx.log(`Log: ${tilde(def.log, ctx.home)}\nCheck on it with ${ctx.cmd('status')}; stop it and take it off login with ${ctx.cmd('uninstall')}.`);
  return 0;
}

async function uninstall(ctx) {
  const kind = serviceKind(ctx.platform);
  const file = serviceFilePath(kind, ctx.home, ctx.label);
  if (!file || !existsSync(file)) {
    ctx.log('No Star Quest service is installed.');
    return 0;
  }
  await managerUninstall(ctx, kind);
  rmSync(file, { force: true });
  if (kind === 'systemd') await ctx.run('systemctl', ['--user', 'daemon-reload'], { timeout: MANAGER_MS });
  ctx.log(`Stopped and removed ${tilde(file, ctx.home)}. Your thread, quests and logs in ${tilde(ctx.configDir, ctx.home)} are kept.`);
  return 0;
}

async function status(ctx) {
  const kind = serviceKind(ctx.platform);
  const file = serviceFilePath(kind, ctx.home, ctx.label);
  const installed = !!file && existsSync(file);
  const st = installed ? await managerState(ctx, kind) : null;
  const live = await liveServer(ctx);
  const lines = [];
  if (live?.starQuest) {
    const service = st?.pid === live.pid;
    lines.push(`Star Quest is running ${service ? `as a service (${kind})` : 'in a terminal (or started by Update)'}.`,
      `  pid ${live.pid}, port ${ctx.port}${live.uptime != null ? `, up ${formatUptime(live.uptime)}` : ''}`);
    const link = service && lastLink(ctx.configDir);
    if (link) lines.push(`  open: ${link}`);
  } else if (live) {
    lines.push(`Port ${ctx.port} is in use by another program (pid ${live.pid}: ${live.command || 'unknown'}), not Star Quest.`);
  } else if (installed) {
    lines.push(`Star Quest isn't answering on port ${ctx.port}. ${kind} says: ${st.state || 'not loaded'}${st.pid ? ` (pid ${st.pid})` : ''}.`);
    if (st.pended) lines.push(`  launchd is holding its start (pended nondemand spawn = ${st.pended}): this login session is in launchd's on-demand-only mode, as while a logout or an OS update is under way. It starts at your next login, or now with ${ctx.cmd('restart')}.`);
  } else {
    lines.push(`Star Quest isn't running on port ${ctx.port}.`);
  }
  const why = installed && !live?.starQuest && cantStartReason(ctx.configDir);
  if (why) lines.push(`  it couldn't start: ${why}`, `  after fixing that: ${ctx.cmd('restart')}`);
  if (installed) {
    const runs = parseServiceFile(readFileSync(file, 'utf8')).args[1];
    lines.push(`  service: installed (${tilde(file, ctx.home)})${runs ? `, runs ${tilde(runs, ctx.home)}` : ''}`);
  } else lines.push(kind ? `  service: not installed (${ctx.cmd('install')} runs it in the background and at login)` : '  service: not supported on this platform');
  lines.push(installed ? `  log: ${tilde(logPath(ctx.configDir), ctx.home)}` : '  log: the terminal it runs in');
  ctx.log(lines.join('\n'));
  return live?.starQuest ? 0 : 3;
}

// Under the service only: a server in a terminal has nothing to start it again (Settings' Update does)
async function restart(ctx) {
  const kind = serviceKind(ctx.platform);
  const file = serviceFilePath(kind, ctx.home, ctx.label);
  const live = await liveServer(ctx);
  if (!file || !existsSync(file)) {
    ctx.err(live?.starQuest
      ? `Star Quest runs in a terminal (pid ${live.pid}), not as a service. Restart it there (Ctrl-C, then ${cliCommand()}), or run it in the background with ${ctx.cmd('install')}.`
      : `Star Quest isn't installed as a service; start it with ${cliCommand()}, or in the background with ${ctx.cmd('install')}.`);
    return 1;
  }
  const old = live?.starQuest ? live.pid : null;
  setCantStart(ctx.configDir, null); // the new server writes it again if it still can't
  const r = await managerRestart(ctx, kind);
  if (r.code) { ctx.err(`The restart failed (${r.code}): ${(r.stderr || r.stdout).trim()}`); return 1; }
  const up = await waitForServer(ctx, old, 60_000);
  const why = !up && cantStartReason(ctx.configDir);
  if (why) { ctx.err(`Star Quest couldn't start: ${why}`); return 1; }
  if (!up) { ctx.err(`Star Quest hasn't come back yet; see ${ctx.cmd('logs')}.`); return 1; }
  ctx.log(old ? `Restarted: pid ${old} → ${up.pid}.` : `Started: pid ${up.pid}.`);
  return 0;
}

// After `update`: the service restarted on the new code, or what to do when Star Quest runs in a terminal (or not at all)
export async function restartAfterUpdate(ctx, version) {
  const kind = serviceKind(ctx.platform);
  const file = serviceFilePath(kind, ctx.home, ctx.label);
  if (file && existsSync(file)) return restart(ctx);
  const live = await liveServer(ctx);
  ctx.log(live?.starQuest
    ? `Star Quest is running in a terminal (pid ${live.pid}) on the old version: restart it there (Ctrl-C, then ${cliCommand()}) to use ${version}.`
    : `Start it with ${cliCommand()}, or in the background with ${ctx.cmd('install')}.`);
  return 0;
}

// The last `lines` lines, then (follow) whatever is added, until Ctrl-C
async function logs(ctx, { follow = false, lines = 50 } = {}) {
  const file = logPath(ctx.configDir);
  if (!existsSync(file)) {
    ctx.err(`No log at ${tilde(file, ctx.home)} yet. The service writes there; a server in a terminal logs to that terminal.`);
    return 1;
  }
  const read = (from, to) => {
    const buf = Buffer.alloc(to - from);
    const fd = openSync(file, 'r');
    try { readSync(fd, buf, 0, buf.length, from); } finally { closeSync(fd); }
    return buf.toString('utf8');
  };
  let size = statSync(file).size;
  const tail = read(Math.max(0, size - 256 * 1024), size).split('\n');
  if (tail.at(-1) === '') tail.pop();
  ctx.write(tail.slice(-Math.max(1, Number(lines) || 50)).join('\n') + (tail.length ? '\n' : ''));
  if (!follow) return 0;
  for (;;) {
    await ctx.sleep(500);
    let now;
    try { now = statSync(file).size; } catch { continue; }
    if (now < size) size = 0; // capped (copied to server.log.1 and emptied)
    if (now > size) { ctx.write(read(size, now)); size = now; }
  }
}

// start and stop are the names people see (start: the login service, started now; stop: stopped and off login);
// install and uninstall, Agent 007's names and the first ones here, are the same commands
const COMMANDS = { start: install, stop: uninstall, install, uninstall, status, restart, logs };
export const SERVICE_COMMANDS = Object.keys(COMMANDS);

// argv after the command: --dry-run, -f/--follow, -n/--lines <n>
export function parseOptions(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '-f' || a === '--follow') opts.follow = true;
    else if (a === '-n' || a === '--lines') opts.lines = argv[++i];
    else return { error: `Unknown option: ${a}` };
  }
  return opts;
}

// --- The real machine ---

// Never rejects: { code, stdout, stderr }, code -1 when it couldn't run
function run(cmd, args, { timeout, cwd, env } = {}) {
  return new Promise(done => {
    execFile(cmd, args, { timeout, cwd, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      done({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: stdout || '', stderr: stderr || (err && typeof err.code !== 'number' ? err.message : '') });
    });
  });
}

// What a person types for a service command, by its public name: install is start, uninstall is stop
export const serviceCommand = (sub, kind) => cliCommand(sub.replace(/^install\b/, 'start').replace(/^uninstall\b/, 'stop'), kind);

export function defaultCtx({ configDir, port, env = process.env }) {
  return {
    run, platform: process.platform, home: homedir(), uid: process.getuid?.() ?? 0, user: env.USER || userInfo().username,
    env, execPath: process.execPath, root: ROOT, startJs: START_JS, install: installKind({ root: ROOT, env }), configDir, port, label: env.STAR_QUEST_LABEL || LABEL,
    kill: (pid, sig) => process.kill(pid, sig),
    alive: pid => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } },
    sleep: ms => new Promise(r => setTimeout(r, ms)), now: Date.now,
    log: s => console.log(s), err: s => console.error(s), write: s => process.stdout.write(s),
    cmd: sub => serviceCommand(sub),
  };
}

export async function main(name, argv, ctx) {
  const opts = parseOptions(argv);
  if (opts.error) { ctx.err(`${opts.error}\nUsage: ${ctx.cmd('start')} [--dry-run] | stop | status | restart | logs [-f] [-n <lines>]`); return 2; }
  return COMMANDS[name](ctx, opts);
}

// A service's log, kept to LOG_MAX_BYTES and one older copy. Copy then truncate, not rename:
// launchd and systemd keep writing to the open file.
export function capLog(file, max = LOG_MAX_BYTES) {
  try {
    if (statSync(file).size <= max) return false;
    copyFileSync(file, `${file}.1`);
    truncateSync(file, 0);
    return true;
  } catch { return false; }
}

// --- Settings' Update under the service (server/update-run.js, start.js) ---
// The service starts the new server, not update-run, so the per-start token and the commit it came from
// can't ride in its environment: update-run leaves them here (0600, in the 0700 config dir) just before it
// stops the server, and start.js takes them at boot and removes the file. Only a fresh one counts, so one
// left by an update whose server never came back can't hand an old token to a start much later.
export const HANDOFF_FILE = 'restart-handoff.json';
export const HANDOFF_MS = 120_000;
export function writeHandoff(configDir, { token, updatedFrom }, now = Date.now()) {
  const file = join(configDir, HANDOFF_FILE);
  rmSync(file, { force: true }); // mode applies only to a new file
  writeFileSync(file, JSON.stringify({ token: token || null, updatedFrom: updatedFrom || null, at: now }), { mode: 0o600 });
  return file;
}
export function takeHandoff(configDir, now = Date.now()) {
  const file = join(configDir, HANDOFF_FILE);
  let h = null;
  try { h = JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; }
  rmSync(file, { force: true });
  if (!h || typeof h.at !== 'number' || now - h.at > HANDOFF_MS || now < h.at - 5000) return {};
  return { token: h.token || undefined, updatedFrom: h.updatedFrom || undefined };
}
