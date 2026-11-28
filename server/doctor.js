// `star-quest doctor` (`npm start -- doctor` in a clone): what Star Quest needs, one plain line each with the fix, as
// Agent 007's `agent007 doctor`, cut down. Changes nothing. Exits 1 when a required check fails.
//   required     Node >= 22.13, git on the PATH, Claude Code on the PATH and signed in (server/billion.js's preflight)
//   recommended  gh signed in (quests that end in a pull request)
//   optional     Tailscale (remote access), Chrome (Claude in Chrome, the page tests)
//   and          the port (free, or Star Quest already on it) and the login service
// `star-quest start` runs the required ones first and installs no service when one fails; a bare `star-quest` prints the
// failures and starts anyway, since Home then says what's missing (start.js).
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { onPath, agentEnv } from './env.js';
import { cliCommand } from './install.js';

export const NODE_MIN = [22, 13];
const CHROMES = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const runOk = (file, args, env) => new Promise(ok => execFile(file, args, { env, timeout: 10_000, encoding: 'utf8' }, (err, stdout, stderr) => ok({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: `${stdout}${stderr}` })));

// The probes: what this computer has. The tests give their own.
export function defaultProbes({ env = process.env, port, serviceCtx, service }) {
  return {
    node: process.versions.node,
    has: cmd => onPath(cmd, env.PATH),
    claude: async () => {
      const { claudePreflight } = await import('./billion.js');
      return claudePreflight('claude', agentEnv({}, env));
    },
    ghAuth: async () => (await runOk('gh', ['auth', 'status'], env)).code === 0,
    tailscale: async () => { const { tailscaleBin } = await import('./remote.js'); return !!tailscaleBin(env); },
    chrome: () => [env.CHROME, ...CHROMES].some(p => p && existsSync(p)),
    port,
    live: () => service.liveServer(serviceCtx),
    serviceInstalled: () => { const k = service.serviceKind(serviceCtx.platform); const f = k && service.serviceFilePath(k, serviceCtx.home, serviceCtx.label); return k ? !!(f && existsSync(f)) : null; },
  };
}

// [{ level: 'required' | 'recommended' | 'optional' | 'info', ok, line }]
export async function checks(p, { requiredOnly = false } = {}) {
  const out = [];
  const add = (level, ok, good, bad) => out.push({ level, ok, line: ok ? good : bad });
  const [major, minor] = p.node.split('.').map(Number);
  add('required', major > NODE_MIN[0] || (major === NODE_MIN[0] && minor >= NODE_MIN[1]), `Node.js ${p.node}`,
    `Node.js ${p.node} is too old: Star Quest needs ${NODE_MIN.join('.')} or later. Install a newer one from https://nodejs.org.`);
  add('required', p.has('git'), 'git is installed', 'git isn\'t on the PATH: workers work in git worktrees. Install it (macOS: xcode-select --install; Linux: your package manager).');
  const claude = await p.claude();
  add('required', claude === null, 'Claude Code is installed and signed in',
    claude === 'missing'
      ? 'Claude Code (claude) isn\'t on the PATH: Vega and the workers run on it. Install it from https://claude.com/claude-code, then run claude once to sign in.'
      : 'Claude Code isn\'t signed in: run claude in a terminal and sign in.');
  if (requiredOnly) return out;
  const gh = p.has('gh') && await p.ghAuth();
  add('recommended', gh, 'GitHub CLI (gh) is signed in',
    p.has('gh') ? 'GitHub CLI (gh) isn\'t signed in: run gh auth login, for quests that end in a pull request.' : 'GitHub CLI (gh) isn\'t installed: get it from https://cli.github.com and run gh auth login, for quests that end in a pull request.');
  add('optional', await p.tailscale(), 'Tailscale is installed (remote access)', 'Tailscale isn\'t installed: only needed to open Star Quest from your phone (https://tailscale.com/download).');
  add('optional', p.chrome(), 'Google Chrome is installed', 'Google Chrome isn\'t installed: only needed for Claude in Chrome and the page tests.');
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
