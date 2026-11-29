// `star-quest doctor` (`npm start -- doctor` in a clone): what Star Quest needs, one plain line each with the fix, as
// Agent 007's `agent007 doctor`, cut down. Changes nothing. Exits 1 when a required check fails.
//   required     Node >= 22.13, git on the PATH, node-pty loading (Vega's and the workers' terminals), Claude Code on the
//                PATH and signed in (server/billion.js's preflight)
//   recommended  gh signed in (quests that end in a pull request)
//   optional     Tailscale (remote access), Chrome (Claude in Chrome, the page tests), the Google connectors
//                (Gmail, Calendar, Drive: `claude mcp list`, with a timeout; "couldn't check" when it fails)
//   and          the port (free, or Star Quest already on it) and the login service
// `star-quest start` and a bare `star-quest` run the required ones first and stop when one fails (start.js; under the
// login service it starts anyway, and Home says what's missing). The recommended setup is asked about once, in a
// terminal (server/first-start.js).
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { createRequire } from 'module';
import { dirname } from 'path';
import { onPath, agentEnv } from './env.js';
import { cliCommand } from './install.js';
import { CONNECTORS_URL, googleConnectors } from './connectors.js';

export const NODE_MIN = [22, 13];
const CHROMES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const runOk = (file, args, env) => new Promise(ok => execFile(file, args, { env, timeout: 10_000, encoding: 'utf8' }, (err, stdout, stderr) => ok({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}` })));

// The probes: what this computer has. The tests give their own.
export function defaultProbes({ env = process.env, port, serviceCtx, service }) {
  return {
    node: process.versions.node,
    has: cmd => onPath(cmd, env.PATH),
    // node-pty loads its binary on import: it ships ready-built for some platforms, and is compiled by its install
    // script elsewhere, which npm 12 skips unless told to (README "Quick start"). null, or the error's first line
    pty: () => import('node-pty').then(() => null, e => String(e?.message || e).split('\n')[0].slice(0, 300)),
    claude: async () => {
      const { claudePreflight } = await import('./billion.js');
      return claudePreflight('claude', agentEnv({}, env));
    },
    ghAuth: async () => (await runOk('gh', ['auth', 'status'], env)).code === 0,
    tailscale: async () => { const { tailscaleBin } = await import('./remote.js'); return !!tailscaleBin(env); },
    google: () => googleConnectors({ env }),
    chrome: () => [env.CHROME, ...CHROMES].some(p => p && existsSync(p)),
    port,
    live: () => service.liveServer(serviceCtx),
    serviceInstalled: () => { const k = service.serviceKind(serviceCtx.platform); const f = k && service.serviceFilePath(k, serviceCtx.home, serviceCtx.label); return k ? !!(f && existsSync(f)) : null; },
  };
}

// Where node-pty is installed (beside Star Quest or hoisted above it, as under npx), or null
function ptyDir() {
  try { return dirname(createRequire(import.meta.url).resolve('node-pty/package.json')); } catch { return null; }
}

// The line when node-pty won't load. Its own install script, run in its folder, is not subject to npm's script approval;
// build_from_source makes it compile even where a ready-built binary is there but won't load (musl, an older glibc).
// --force: node-pty's devEngines asks for Node 24 to develop it, and npm refuses to run its scripts on Node 22 without
export const ptyFix = (why, { dir = ptyDir(), platform = `${process.platform}-${process.arch}` } = {}) =>
  `node-pty couldn't load on ${platform} (${why}): Vega and the workers can't open terminals. ${dir
    ? `Compile it (needs Python 3, make and a C++ compiler): cd "${dir}" && npm_config_build_from_source=true npm run install --force`
    : 'It isn\'t installed: install Star Quest again.'}`;

// [{ level: 'required' | 'recommended' | 'optional' | 'info', ok, line }]
export async function checks(p, { requiredOnly = false } = {}) {
  const out = [];
  const add = (level, ok, good, bad) => out.push({ level, ok, line: ok ? good : bad });
  const [major, minor] = p.node.split('.').map(Number);
  add('required', major > NODE_MIN[0] || (major === NODE_MIN[0] && minor >= NODE_MIN[1]), `Node.js ${p.node}`,
    `Node.js ${p.node} is too old: Star Quest needs ${NODE_MIN.join('.')} or later. Install a newer one from https://nodejs.org.`);
  add('required', p.has('git'), 'git is installed', 'git isn\'t on the PATH: workers work in git worktrees. Install it (macOS: xcode-select --install; Linux: your package manager).');
  const pty = await p.pty();
  add('required', pty === null, 'Terminals work (node-pty loads)', pty !== null && ptyFix(pty));
  // The Claude Code check is server/billion.js's, which can't be imported without node-pty
  if (pty === null) {
    const claude = await p.claude();
    add('required', claude === null, 'Claude Code is installed and signed in',
      claude === 'missing'
        ? 'Claude Code (claude) isn\'t on the PATH: Vega and the workers run on it. Install it from https://claude.com/claude-code, then run claude once to sign in.'
        : 'Claude Code isn\'t signed in: run claude in a terminal and sign in.');
  }
  if (requiredOnly) return out;
  const gh = p.has('gh') && await p.ghAuth();
  add('recommended', gh, 'GitHub CLI (gh) is signed in',
    p.has('gh') ? 'GitHub CLI (gh) isn\'t signed in: run gh auth login, for quests that end in a pull request.' : 'GitHub CLI (gh) isn\'t installed: get it from https://cli.github.com and run gh auth login, for quests that end in a pull request.');
  add('optional', await p.tailscale(), 'Tailscale is installed (remote access)', 'Tailscale isn\'t installed: only needed for remote access, to open Star Quest from your other devices (laptop, phone, tablet) over your tailnet (https://tailscale.com/download).');
  add('optional', p.chrome(), 'Google Chrome is installed', 'Google Chrome isn\'t installed: only needed for Claude in Chrome and the page tests.');
  if (p.google) {
    const g = await p.google();
    const on = g && Object.keys(g).filter(k => g[k]), off = g && Object.keys(g).filter(k => !g[k]);
    add('optional', !!g && !off.length, `Google connectors are connected: ${on?.join(', ')}`,
      !g ? 'Couldn\'t check the Google connectors (claude mcp list failed or took too long).'
        : `Google connectors: ${on.length ? `${on.join(', ')} connected; ` : ''}${off.join(', ')} not. Only needed for Vega to read mail and your calendar: turn them on at ${CONNECTORS_URL}.`);
  }
  const live = await p.live();
  out.push({ level: 'info', ok: !live || live.starQuest, line: !live ? `Port ${p.port} is free` : live.starQuest ? `Star Quest is running on port ${p.port} (pid ${live.pid})` : `Port ${p.port} is in use by another program (pid ${live.pid}): start Star Quest with --port <another>.` });
  const svc = p.serviceInstalled();
  out.push({ level: 'info', ok: true, line: svc === null ? 'The login service isn\'t supported on this platform' : svc ? `The login service is installed (${cliCommand('status')} says more)` : `No login service (${cliCommand('start')} runs Star Quest in the background and at login)` });
  return out;
}

const MARK = { true: '✓', false: { required: '✗', recommended: '!', optional: '·', info: '!' } };
export const format = list => list.map(c => `${c.ok ? MARK.true : MARK.false[c.level]} ${c.line}`).join('\n');
export const requiredFailed = list => list.some(c => c.level === 'required' && !c.ok);

export async function main(argv, { probes, log = console.log, err = console.error }) {
  if (argv.length) { err(`Unknown option: ${argv[0]}\nUsage: ${cliCommand('doctor')}`); return 2; }
  const list = await checks(probes);
  log(format(list));
  if (requiredFailed(list)) { err('\nStar Quest can\'t work until the ✗ lines are fixed.'); return 1; }
  log('\nStar Quest has what it needs.');
  return 0;
}
