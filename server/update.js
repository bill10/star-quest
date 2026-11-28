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
// An npm install (server/install.js: no .git) has no commits to pull: the version is package.json's, "latest" is the
// registry's (asked as often as origin/main is fetched), "What's new" is the newer releases, and Update's child runs
// `npm install -g star-quest@<latest>` instead of git, then restarts the same way. Settings says that command before
// it runs. Started with npx, nothing is installed: npx runs the newest on its next start, and Settings says so.

import { execFile, execFileSync, spawn as nodeSpawn } from 'child_process';
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { installKind, packageVersion, fetchPackument, newer, npmInstallArgs, cliCommand, PKG_NAME } from './install.js';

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
// kind: 'checkout' | 'npm' | 'npx' (server/install.js); by default from dir. For npm and npx: packument() (the registry's
// { latest, time, versions }, null when unreachable), npmRoot() (npm's global folder, null when npm can't say) and
// version (the running one, package.json's at start) stand in for git, and the tests give their own.
const runOut = (file, args) => new Promise(ok => execFile(file, args, { timeout: 30_000, encoding: 'utf8' }, (err, out) => ok(err ? null : String(out).trim() || null)));
const real = p => { try { return realpathSync(p); } catch { return p; } };
// dir inside npm's global folder g. npm prints anything shaped like a UUID (its token format) as ***, so a *** in g
// stands for one path segment
export function underGlobal(dir, g) {
  if (!g.includes('***')) return dir.startsWith(`${real(g)}/`);
  const re = new RegExp(`^${g.split('***').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}/`);
  return re.test(dir) || re.test(dir.replace(/^\/private\//, '/'));
}
// The registry npm itself uses (the user's .npmrc, a mirror), asked once: the one `npm install -g` will install from.
// npm sets npm_config_registry only for what it starts, so a server started from the bin or by launchd has to ask
let npmRegistry = null;
const defaultPackument = async () => {
  npmRegistry ??= runOut('npm', ['config', 'get', 'registry']).then(r => (/^https?:\/\//.test(r || '') ? r : null));
  const registry = (await npmRegistry) || undefined;
  return fetchPackument(registry ? { registry } : {});
};
const canWrite = p => { try { accessSync(p, constants.W_OK); return true; } catch { return false; } };
export const headOf = dir => { try { return execFileSync('git', [...GIT, 'rev-parse', 'HEAD'], { cwd: dir, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() || null; } catch { return null; } };
export function createUpdater({ dir, configDir, running = () => 0, broadcast = () => {}, git = gitIn(dir), spawn = nodeSpawn, now = Date.now,
  pid = process.pid, restart = { execPath: process.execPath, args: [...process.execArgv, ...process.argv.slice(1)], cwd: process.cwd() },
  env = process.env, token = null, updatedFrom = null, service = null, script = RUN_SCRIPT, npm = null, kind = installKind({ root: dir, env }),
  packument = defaultPackument, npmRoot = () => runOut('npm', ['root', '-g']), version = packageVersion(dir), writable = canWrite,
  boot = kind === 'checkout' ? headOf(dir) : null } = {}) {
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
    if (kind !== 'checkout') return npmInfo(out, { fresh, cached });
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
  // --- An npm install: the registry instead of origin/main ---
  let reg = null, regAt = 0, regFreshAt = 0, regError = null, asking = null, globalRoot = null;
  async function askRegistry(fresh) {
    const t = now();
    const due = !regAt || t - regAt >= FETCH_MS || (fresh && t - regFreshAt >= FRESH_MS);
    if (due && !asking) {
      if (fresh) regFreshAt = t;
      asking = Promise.resolve().then(() => packument()).catch(() => null)
        .then(doc => {
          if (doc?.latest) { reg = doc; regError = null; } else regError = doc?.missing ? `The npm registry has no ${PKG_NAME} package, so there's no newer version to compare with.` : 'Could not reach the npm registry to check for a new version.';
        })
        .finally(() => { regAt = now(); asking = null; });
    }
    await asking;
    return regError;
  }
  // Why `npm install -g` can't update this copy, or null
  async function npmBlocked() {
    if (kind === 'npx') return `You started Star Quest with npx, which runs the newest version each time it starts: stop it (Ctrl-C) and run npx ${PKG_NAME}@latest.`;
    globalRoot ??= Promise.resolve().then(() => npmRoot()).catch(() => null);
    const g = await globalRoot;
    if (!g) { globalRoot = null; return 'Couldn\'t ask npm where its global packages are (npm root -g), so Update can\'t tell whether npm install -g would replace this copy.'; }
    if (!underGlobal(real(dir), g)) return `This copy is in ${tilde(dir)}, not npm's global folder (${tilde(g)}), so npm install -g wouldn't replace it. Update it where it was installed: npm install ${PKG_NAME}@latest there.`;
    // A global folder only root can write (a system Node, or an install done with sudo): npm would fail with EACCES
    if (!writable(join(dir, '..')) || !writable(dir)) return `npm's global folder isn't writable by you (it was installed with sudo, or by a system Node), so Update can't run npm install -g. Run it in a terminal: sudo npm ${npmInstallArgs(reg?.latest || 'latest').join(' ')}`;
    return null;
  }
  async function npmInfo(out, { fresh, cached }) {
    out.kind = kind;
    out.command = kind === 'npx' ? `npx ${PKG_NAME}@latest` : `npm ${npmInstallArgs(reg?.latest || 'latest').join(' ')}${service ? ` && ${cliCommand('restart', kind)}` : ''}`;
    out.checkFailed = cached ? regError : await askRegistry(fresh);
    out.version = version ? { sha: version, date: reg?.time?.[version] ?? null } : null;
    if (!version) return { ...out, blocked: 'Couldn\'t read Star Quest\'s version from its package.json.' };
    const latest = reg?.latest;
    out.command = kind === 'npx' ? `npx ${PKG_NAME}@latest` : `npm ${npmInstallArgs(latest || 'latest').join(' ')}${service ? ` && ${cliCommand('restart', kind)}` : ''}`;
    if (!latest || !newer(latest, version)) return out;
    // The releases between this one and latest, newest first; prereleases left out
    const between = (reg.versions || []).filter(v => newer(v, version) && !newer(v, latest)).sort((a, b) => (newer(a, b) ? -1 : 1));
    out.latest = latest;
    out.behind = out.toPull = Math.max(between.length, 1);
    out.commits = (between.length ? between : [latest]).slice(0, COMMITS_MAX).map(v => ({ sha: v, subject: `Star Quest ${v}`, at: reg.time?.[v] ?? null }));
    out.blocked = await npmBlocked();
    if (kind === 'npm') out.runs = `npm ${npmInstallArgs(latest).join(' ')}`;
    return out;
  }

  const publish = (opts) => info(opts).then(s => { seenOrigin = s.origin ?? seenOrigin; broadcast(s); }, () => {});

  // s: the info() it starts from. An npm install's child runs in the config dir: npm replaces the package's own
  // folder under it
  function launch(s) {
    waiting = false;
    const from = s.version.sha;
    mkdirSync(join(logFile, '..'), { recursive: true });
    const fd = openSync(logFile, 'w');
    const job = kind === 'checkout'
      ? { dir, pid, restart, boot, ...(npm ? { npm } : {}), ...(service ? { service, configDir } : {}) }
      : { kind, dir, pid, restart, from, want: s.latest, install: npm ?? ['npm', ...npmInstallArgs(s.latest)], ...(service ? { service, configDir } : {}) };
    let child;
    try {
      child = spawn(restart.execPath, [script, JSON.stringify(job)], {
        cwd: kind === 'checkout' ? dir : configDir, detached: true, stdio: ['ignore', fd, fd],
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
    kind,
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
        launch(s);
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
        if (kind !== 'checkout') return now() - Math.max(regAt, bootAt) >= FETCH_MS ? publish() : undefined;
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
        launch(s);
        publish();
      } finally { launching = false; }
    },
    get running() { return !!run && !run.done; },
  };
}
