// The Backpack's Keys: the credentials Star Quest depends on, by name and state,
// never a secret value. Read-only, from these commands:
//   claude auth status --json     the Claude Code login Vega and every worker run on
//   gh auth status --json hosts   the GitHub accounts gh holds (never --show-token)
//   codex login status / agy models   optional: a row only when installed
//   git remotes of the added repos, and git ls-remote against one repo per host
// Nothing a command prints reaches the page as it is: only fields picked out and
// checked against a strict shape (a login, a host name, an email), so a token in
// a command's output or in a remote's URL (a user and token before the host) never does.
import { execFile } from 'child_process';
import { basename } from 'path';
import { agentEnv, thirdPartyAuth } from './env.js';

const CACHE_MS = 60_000;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,252})$/i;
const EMAIL = /^[^\s@]{1,64}@[A-Za-z0-9.-]{1,190}$/;
const PLAN = /^[a-z0-9_]{1,30}$/i;
const OFFLINE = /could not resolve|failed to connect|network is unreachable|timed out|connection refused|connect to host/i;

// run(file, args, { cwd }) -> { code, stdout, stderr }: stderr is only ever matched, never shown
const runCmd = (file, args, { cwd, env, timeout = 15_000 } = {}) => new Promise(ok =>
  execFile(file, args, { cwd, env, timeout, maxBuffer: 1 << 20 }, (err, stdout, stderr) => ok({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, missing: err?.code === 'ENOENT', stdout: String(stdout || ''), stderr: String(stderr || '') })));
const json = s => { try { return JSON.parse(s); } catch { return null; } };

// A remote's URL to its host alone: an https URL with a user and token in it, ssh://git@host/x, git@host:x
export function remoteHost(url) {
  const s = String(url || '').trim();
  let host = null;
  try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) host = new URL(s).hostname; } catch {}
  if (!host) host = s.match(/^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)/)?.[1] ?? null; // scp-like: [user@]host:path
  return host && HOST.test(host) && !/^file$/i.test(host) ? host.toLowerCase() : null;
}

const names = list => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', '));

// [{ id, icon, name, opens, state: works | expired | missing | offline, asks? }]
export async function readKeys({ repos = [], run = runCmd, asksFirst = [], now = Date.now() } = {}) {
  const env = agentEnv();
  const keys = [];

  // Claude Code: logged in or not, and the plan. The email is the account's name.
  const c = await run('claude', ['auth', 'status', '--json'], { env });
  const a = json(c.stdout) || {};
  const unread = !c.missing && (c.code === -1 || !json(c.stdout)), other = !a.loggedIn && !unread && thirdPartyAuth(env);
  const expired = !a.loggedIn && Date.parse(a.loginExpiresAt) < now;
  const plan = PLAN.test(a.subscriptionType || '') ? ` On the ${a.subscriptionType[0].toUpperCase()}${a.subscriptionType.slice(1)} plan.` : '';
  keys.push({
    id: 'claude', icon: 'plug',
    name: `Claude Code${a.loggedIn && EMAIL.test(a.email || '') ? `: ${a.email}` : ''}`,
    // "Not signed in" only on a definite no, as Vega's preflight: an API key or a cloud provider works, and an answer it couldn't read is "can't reach it"
    opens: `Vega and every worker think with it.${a.loggedIn ? plan : c.missing ? ' Not installed: get it from claude.com/claude-code.' : unread ? '' : other ? ' Signed in with an API key or a cloud provider.' : ' Not signed in: run claude in a terminal to sign in.'}`,
    state: c.missing ? 'missing' : a.loggedIn || other ? 'works' : unread ? 'offline' : expired ? 'expired' : 'missing',
  });

  // The remotes' hosts, and which repos use each
  // Codex and Antigravity are optional: a row only when the command is installed.
  // A stalled or killed command (code -1, not ENOENT) is "can't reach it", not "signed out".
  const optional = (r, signedIn) => (r.missing ? null : r.code === -1 || OFFLINE.test(r.stderr) ? 'offline' : signedIn ? 'works' : 'out');
  const [cx, ag] = await Promise.all([
    run('codex', ['login', 'status'], { env, timeout: 8_000 }),
    run('agy', ['models'], { env, timeout: 8_000 }), // lists models: needs the sign-in, starts no session, spends no allowance
  ]);
  const cxSays = `${cx.stdout}\n${cx.stderr}`; // codex prints its status on stderr; only the strict match below is kept
  const cxState = optional(cx, cx.code === 0 && /^Logged in/im.test(cxSays));
  if (cxState) {
    const how = cxSays.match(/^Logged in using ([A-Za-z][A-Za-z ]{0,29})$/m)?.[1];
    keys.push({ id: 'codex', icon: 'plug', name: 'Codex', opens: `Draws images for themes.${cxState === 'works' && how ? ` Signed in with ${how}.` : ''}`, state: cxState });
  }
  const agState = optional(ag, ag.code === 0 && /^[\w.-]+\t/m.test(ag.stdout));
  if (agState) keys.push({ id: 'antigravity', icon: 'plug', name: 'Antigravity', opens: `Second code reviewer.${agState === 'works' ? ' Signed in with Google.' : ''}`, state: agState });

  const hosts = new Map(); // host -> { repos: Set, repo, remote }
  for (const repo of repos) {
    const r = await run('git', ['-C', repo, 'config', '--get-regexp', '^remote\\..*\\.url$'], { env });
    for (const line of r.stdout.split('\n')) {
      const m = line.match(/^remote\.(.+)\.url\s+(\S+)/);
      const host = m && remoteHost(m[2]);
      if (!host) continue;
      const h = hosts.get(host) ?? hosts.set(host, { repos: new Set(), repo, remote: m[1] }).get(host);
      h.repos.add(basename(repo));
    }
  }

  // gh's accounts, one key per account and host; the repos on that host are what it opens
  const g = await run('gh', ['auth', 'status', '--json', 'hosts'], { env });
  const accounts = new Map();
  for (const [host, list] of Object.entries(json(g.stdout)?.hosts || {})) {
    for (const x of Array.isArray(list) ? list : []) {
      if (!LOGIN.test(x?.login || '') || !HOST.test(host)) continue;
      const k = `${host} ${x.login}`, was = accounts.get(k);
      accounts.set(k, { host: host.toLowerCase(), login: x.login, ok: was?.ok || x.state === 'success', active: was?.active || !!x.active });
    }
  }
  for (const x of accounts.values()) {
    keys.push({
      id: `gh ${x.host} ${x.login}`, icon: 'key',
      name: `GitHub: ${x.login}${x.host === 'github.com' ? '' : ` on ${x.host}`}`,
      opens: `Push branches, open pull requests, read their checks.${x.active ? ' The account gh uses now.' : ''}`,
      state: x.ok ? 'works' : 'expired',
    });
  }
  if (!accounts.size) keys.push({ id: 'gh', icon: 'key', name: 'GitHub', opens: g.missing ? 'Pull requests and their checks. The GitHub CLI isn\'t installed: get gh from cli.github.com, then run gh auth login.' : 'Pull requests and their checks. gh has no account: run gh auth login.', state: 'missing' });

  // Each host: can git reach one of its repos with what this machine has
  const ssh = env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=8' };
  keys.push(...await Promise.all([...hosts].map(async ([host, h]) => {
    const r = await run('git', ['-c', 'core.hooksPath=/dev/null', '-C', h.repo, 'ls-remote', '--quiet', h.remote, 'HEAD'], { env: { ...env, ...ssh, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', LC_ALL: 'C' } });
    return {
      id: `git ${host}`, icon: 'key', name: `Git: ${host}`,
      opens: `Fetch and push ${names([...h.repos])}.`,
      state: r.code === 0 ? 'works' : OFFLINE.test(r.stderr) ? 'offline' : 'missing',
    };
  })));
  return keys.map(k => (asksFirst.includes(k.name) ? { ...k, asks: true } : k));
}

// Read at most once a minute, whoever asks; the same read for two pages asking at once
export function keyring(opts) {
  let at = 0, last = null, reading = null;
  return {
    async get() {
      if (last && Date.now() - at < CACHE_MS) return last;
      reading ||= readKeys(opts()).then(k => { last = k; at = Date.now(); return k; }).finally(() => { reading = null; });
      return reading;
    },
  };
}
