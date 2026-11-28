// Settings' Update section: which commit Star Quest runs, how far behind origin/main
// it is, and Update. As Agent 007's server/self-update.js, which compares the RUNNING
// version (fixed at boot) with the latest: "running" is the commit this server booted
// from (git rev-parse HEAD at start, kept in memory), not the checkout's HEAD, which
// Vega may already have pulled; "latest" is origin/main (git fetch, at most every
// 10 minutes, or every 10 s when the page asks to check). "What's new" is the commit
// subjects boot..origin/main, and Update is a detached child (server/update-run.js):
// git pull --ff-only if the checkout is behind origin/main, npm install only if
// package-lock.json differs between the boot commit and the new HEAD, then it stops
// this server and starts it again. With the checkout already at origin/main, Update
// only restarts.
// It cannot run inside this server, which it restarts. Its output goes to
// <config dir>/logs/update.log, read back here when it fails while this server is up.
// Only over the page's socket (server/index.js): fixed git commands, nothing from the page runs.

import { execFile, execFileSync, spawn as nodeSpawn } from 'child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';

export const BRANCH = 'main';
export const FETCH_MS = 10 * 60_000, FRESH_MS = 10_000, COMMITS_MAX = 50;
const RUN_SCRIPT = fileURLToPath(new URL('./update-run.js', import.meta.url));
// Hooks and fsmonitor live in the shared .git, which a worker can write, and would run as the server (as server/quests.js)
export const GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
const GIT_ENV = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

export const gitIn = dir => (args, { timeout = 30_000 } = {}) => new Promise((ok, fail) =>
  execFile('git', [...GIT, ...args], { cwd: dir, timeout, env: GIT_ENV, maxBuffer: 1 << 20 }, (err, stdout, stderr) => (err ? fail(Object.assign(err, { stderr: String(stderr) })) : ok(String(stdout).trim()))));

const firstLine = err => String(err?.stderr || err?.message || err).trim().split('\n').filter(Boolean).at(-1)?.replace(/^(fatal|error): /, '') || 'git failed';
// The restarted server prints its link, the per-start token in it, into the log: never to the page
export const redact = s => String(s).replace(/([?&]t=)[\w-]+/g, '$1…');
const tail = (file, n = 12) => { try { return redact(readFileSync(file, 'utf8').trim().split('\n').slice(-n).join('\n')); } catch { return ''; } };
const tilde = p => (p.startsWith(homedir() + '/') ? `~${p.slice(homedir().length)}` : p);
const quote = p => (/^[\w~/.-]+$/.test(p) ? p : `'${p.replace(/'/g, "'\\''")}'`);

// dir: the checkout. running(): how many workers are on quests. broadcast: to every page.
// git, spawn, now, pid, restart: the tests' own (a scratch repo, a spawn that starts nothing).
// restart: how this server was started, to start it again: { execPath, args, cwd }.
// token: the per-start secret, handed to the restarted server so the open pages keep their cookie.
// updatedFrom: the commit the update that started this server came from (STAR_QUEST_UPDATED_FROM).
// boot: the full sha this server booted from; by default the checkout's HEAD now, at start.
// service: 'launchd' | 'systemd' when this server runs under the login service (server/service.js): the child then
// only stops it, and the service starts it again (a second start of its own would make two).
export const headOf = dir => { try { return execFileSync('git', [...GIT, 'rev-parse', 'HEAD'], { cwd: dir, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() || null; } catch { return null; } };
export function createUpdater({ dir, configDir, running = () => 0, broadcast = () => {}, git = gitIn(dir), spawn = nodeSpawn, now = Date.now,
  pid = process.pid, restart = { execPath: process.execPath, args: [...process.execArgv, ...process.argv.slice(1)], cwd: process.cwd() },
  env = process.env, token = null, updatedFrom = null, service = null, script = RUN_SCRIPT, npm = null, boot = headOf(dir) } = {}) {
  const logFile = join(configDir, 'logs', 'update.log');
  const bootAt = now();
  let seenOrigin = null; // origin/main when update-state was last sent to every page: a pull (Vega's) moves it
  let fetchedAt = 0, freshAt = 0, fetchError = null, fetching = null;
  let run = null; // { done, code } for the update this server started
  let waiting = false; // Update once the workers are done
  let launching = false;

  // origin/main, fetched at most every FETCH_MS; fresh at most every FRESH_MS. A failure keeps the last origin/main.
  async function fetchOrigin(fresh) {
    const t = now();
    const due = !fetchedAt || t - fetchedAt >= FETCH_MS || (fresh && t - freshAt >= FRESH_MS);
    if (due && !fetching) {
      if (fresh) freshAt = t;
      fetching = git(['fetch', '--quiet', '--no-tags', 'origin', BRANCH], { timeout: 60_000 })
        .then(() => { fetchError = null; }, err => { fetchError = `Could not check origin: ${firstLine(err)}`; })
        .finally(() => { fetchedAt = now(); fetching = null; });
    }
    await fetching;
    return fetchError;
  }

  // Why Update can't run now, or null: local changes, HEAD not under origin/main, and when it pulls, not on main.
  // pull false: nothing to pull (HEAD under origin/main and none behind it: HEAD is origin/main), Update only
  // restarts, so the branch doesn't matter
  async function blockedWhy(pull = true) {
    const changed = (await git(['status', '--porcelain', '--untracked-files=no']).catch(() => '')).split('\n').filter(Boolean).length;
    if (changed) return `The checkout has local changes (${changed} ${changed === 1 ? 'file' : 'files'}). Commit or put them aside, then update.`;
    if (pull) {
      const branch = await git(['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '');
      if (!branch) return 'The checkout isn\'t on a branch. Switch it to main to update.';
      if (branch !== BRANCH) return `The checkout is on ${branch}, not ${BRANCH}. Switch it to ${BRANCH} to update.`;
    }
    const ff = await git(['merge-base', '--is-ancestor', 'HEAD', `origin/${BRANCH}`]).then(() => true, () => false);
    if (!ff) return `The checkout has commits that aren't on origin/${BRANCH}, so it can't fast-forward.`;
    return null;
  }

  // What the Settings page shows (update-state), and the menu's gear dot (behind).
  //   version   the commit this server booted from; behind, commits: origin/main's commits it lacks, newest first
  //   toPull    how many of those the checkout itself lacks: 0 with behind > 0, Update only restarts
  // cached: no fetch, origin/main as it is (a page that just connected, the gear dot)
  async function info({ fresh = false, cached = false } = {}) {
    if (fresh && run?.done) run = null; // Check again, after a failure: the page goes back to the version and Update
    const workers = running();
    const out = {
      type: 'update-state', version: null, behind: 0, toPull: 0, commits: [], blocked: null, checkFailed: null, workers,
      step: run && !run.done ? 'updating' : waiting ? 'waiting' : null,
      finished: run?.done && run.code !== 0 ? { code: run.code, log: tail(logFile) || 'The update stopped without saying why.' } : null,
      updatedFrom: updatedFrom && now() - bootAt < 3600e3 ? updatedFrom : null,
      command: `cd ${quote(tilde(dir))} && git pull --ff-only origin ${BRANCH} && npm install && npm start${service ? ' -- restart' : ''}`,
    };
    const head = boot && await git(['log', '-1', '--format=%h%x1f%cI', boot]).catch(() => null);
    if (!head) return { ...out, blocked: 'Star Quest isn\'t running from a git checkout, so it can\'t update itself.' };
    const [sha, date] = head.split('\x1f');
    out.version = { sha, date };
    out.checkFailed = cached ? fetchError : await fetchOrigin(fresh);
    const origin = await git(['rev-parse', '--verify', '-q', `origin/${BRANCH}`]).catch(() => null);
    if (!origin) return { ...out, checkFailed: out.checkFailed || `No origin/${BRANCH} to compare with.` };
    out.origin = origin;
    out.behind = Number(await git(['rev-list', '--count', `${boot}..${origin}`]).catch(() => 0)) || 0;
    if (out.behind) {
      out.toPull = Number(await git(['rev-list', '--count', `HEAD..${origin}`]).catch(() => 0)) || 0;
      const log = await git(['log', `-${COMMITS_MAX}`, '--format=%h%x1f%s%x1f%cI', `${boot}..${origin}`]).catch(() => '');
      out.commits = log.split('\n').filter(Boolean).map(l => { const [s, subject, at] = l.split('\x1f'); return { sha: s, subject, at }; });
    }
    out.blocked = await blockedWhy(out.toPull > 0 || !out.behind);
    return out;
  }
  const publish = (opts) => info(opts).then(s => { seenOrigin = s.origin ?? seenOrigin; broadcast(s); }, () => {});

  function launch(from) {
    waiting = false;
    mkdirSync(join(logFile, '..'), { recursive: true });
    const fd = openSync(logFile, 'w');
    const job = { dir, pid, restart, boot, ...(npm ? { npm } : {}), ...(service ? { service, configDir } : {}) };
    let child;
    try {
      child = spawn(restart.execPath, [script, JSON.stringify(job)], {
        cwd: dir, detached: true, stdio: ['ignore', fd, fd],
        env: { ...env, STAR_QUEST_UPDATED_FROM: from, ...(token ? { STAR_QUEST_TOKEN: token } : {}) },
      });
    } finally { closeSync(fd); }
    const mine = run = { done: false, code: null };
    const end = code => { if (mine.done) return; mine.done = true; mine.code = code; publish(); };
    child.on('error', () => end(-1));
    child.on('exit', code => end(code ?? -1));
    child.unref?.();
  }

  return {
    info,
    boot,
    logFile,
    // Workers are waited for, or the update runs: no new quest starts meanwhile (server/index.js holds the dispatch)
    holding: () => waiting || (!!run && !run.done),
    // mode: 'now' restarts even with workers on quests; 'wait' updates once they're done.
    // None, with workers on quests: { error, workers } so the page can ask. Otherwise { ok } or { error }.
    async start({ mode } = {}) {
      if ((run && !run.done) || launching) return { error: 'An update is already running.' };
      launching = true;
      try {
        const s = await info();
        if (s.blocked) return { error: s.blocked };
        if (!s.behind) return { error: 'Already up to date.' };
        if (s.workers && mode !== 'now') {
          if (mode !== 'wait') return { error: `${s.workers} ${s.workers === 1 ? 'worker is' : 'workers are'} on a quest.`, workers: s.workers };
          waiting = true;
          publish();
          return { ok: true, waiting: s.workers };
        }
        launch(s.version.sha);
        publish();
        return { ok: true };
      } finally { launching = false; }
    },
    cancel() { if (!waiting) return { error: 'No update is waiting.' }; waiting = false; publish(); return { ok: true }; },
    // Every 10 s: a waiting update starts once the last worker is done, and the page sees the count go down
    // Otherwise every page's gear dot: origin/main fetched again every 10 minutes after the last fetch (or boot),
    // and update-state sent again as soon as origin/main moves (Vega's git pull moves it without a fetch here)
    async tick() {
      if (!waiting && !launching && !(run && !run.done)) {
        if (now() - Math.max(fetchedAt, bootAt) >= FETCH_MS) return publish();
        const origin = await git(['rev-parse', '--verify', '-q', `origin/${BRANCH}`]).catch(() => null);
        if (origin && origin !== seenOrigin) return publish({ cached: true });
        return;
      }
      if (!waiting || launching) return;
      if (running()) return publish();
      launching = true;
      try {
        const s = await info();
        if (!waiting) return;
        if (s.blocked || !s.behind) { waiting = false; return publish(); }
        launch(s.version.sha);
        publish();
      } finally { launching = false; }
    },
    get running() { return !!run && !run.done; },
  };
}
