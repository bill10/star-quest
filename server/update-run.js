// Star Quest's Update, run by server/update.js as a detached child, since it restarts
// the server that started it. Its stdout and stderr are <config dir>/logs/update.log.
//   node server/update-run.js '{"dir":…,"pid":…,"boot":<sha>,"restart":{"execPath":…,"args":[…],"cwd":…}}'
// 1. git pull --ff-only origin main in dir (the server checked it can; git says so if not), unless the checkout
//    is already at origin/main (Vega pulls it after every merge): then this is only a restart
// 2. npm install, only if package-lock.json differs between boot (the commit the server runs) and the new HEAD:
//    not just in this pull, since the lock may have changed in an earlier pull the server never ran
//    Then node-pty must load, compiled here if it doesn't (server/pty-build.js)
// 3. SIGTERM to pid (the server: it stops Vega and the workers), wait for it to exit
// 4. start it again as it was started (same command, dir and environment), detached, into this log
//    Under the login service (job.service, server/service.js) not this: launchd (KeepAlive) or systemd
//    (Restart=always) starts it again as it stops, and a start here would make two. The token and the commit
//    go in <config dir>/restart-handoff.json instead (0600, taken and removed by start.js at boot), written
//    before the SIGTERM so the service's start can't miss it.
// An npm install (job.kind 'npm', server/install.js) instead of 1 and 2: job.install, `npm install -g star-quest@<want>`,
// run from the config dir (npm replaces job.dir), then package.json in job.dir must say job.want; then 3 and 4.
// A failure before 3 exits non-zero with the server still up, which shows the log's tail.
// The job comes from server/update.js only, never from a page.
import { execFileSync, spawn } from 'child_process';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { GIT, BRANCH } from './update.js';
import { writeHandoff } from './service.js';
import { cliCommand } from './install.js';
import { ensurePty } from './pty-build.js';

const job = JSON.parse(process.argv[2]);
const say = s => console.log(`[${new Date().toISOString()}] ${s}`);
const lockHash = () => { try { return createHash('sha256').update(readFileSync(join(job.dir, 'package-lock.json'))).digest('hex'); } catch { return null; } };
// git and npm (and the install scripts of whatever npm installs) never see the token, only the restarted server does
const { STAR_QUEST_TOKEN, ...plain } = process.env;
const GIT_ENV = { ...plain, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const git = (...args) => execFileSync('git', [...GIT, ...args], { cwd: job.dir, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', env: GIT_ENV }).trim();
const alive = pid => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const installedVersion = () => { try { return JSON.parse(readFileSync(join(job.dir, 'package.json'), 'utf8')).version; } catch { return null; } };

if (job.kind === 'npm') {
  try {
    say(`Updating Star Quest ${job.from} to ${job.want} in ${job.dir}`);
    const [file, ...args] = job.install;
    say(`Running: ${job.install.join(' ')}`);
    execFileSync(file, args, { cwd: process.cwd(), stdio: ['ignore', 'inherit', 'inherit'], env: plain });
    const got = installedVersion();
    if (got !== job.want) throw Object.assign(new Error(), { why: `npm finished, but ${job.dir} has ${got ?? 'no readable version'}, not ${job.want}. Retry in a terminal: npm install -g star-quest@${job.want}` });
    say(`Installed star-quest ${job.want}`);
  } catch (err) {
    if (err.why) say(err.why);
    say(`The update failed${err.status ? ` (exit ${err.status})` : ''}. Star Quest is still running ${job.from}.`);
    process.exit(1);
  }
} else try {
  say(`Updating Star Quest in ${job.dir}`);
  const from = git('rev-parse', '--short', 'HEAD'), lock = lockHash();
  git('fetch', '--quiet', '--no-tags', 'origin', BRANCH);
  const pulled = Number(git('rev-list', '--count', `HEAD..origin/${BRANCH}`)) > 0;
  if (pulled) {
    execFileSync('git', [...GIT, 'pull', '--ff-only', '--no-rebase', '--no-tags', 'origin', BRANCH], { cwd: job.dir, stdio: ['ignore', 'inherit', 'inherit'], env: GIT_ENV });
    say(`Pulled ${from} → ${git('rev-parse', '--short', 'HEAD')}`);
  } else say(`The checkout is already at origin/${BRANCH} (${from}): no pull`);
  const to = git('rev-parse', '--short', 'HEAD');
  // Since the commit the server booted from; without one (or if git can't tell), since before this pull
  let lockChanged;
  try {
    if (!job.boot) throw new Error('no boot commit');
    execFileSync('git', [...GIT, 'diff', '--quiet', job.boot, 'HEAD', '--', 'package-lock.json'], { cwd: job.dir, stdio: 'ignore', env: GIT_ENV });
    lockChanged = false;
  } catch (err) { lockChanged = err.status === 1 ? true : lockHash() !== lock; }
  if (lockChanged) {
    say('package-lock.json changed: npm install');
    const [file, ...args] = job.npm ?? ['npm', 'install', '--no-audit', '--no-fund'];
    try { execFileSync(file, args, { cwd: job.dir, stdio: ['ignore', 'inherit', 'inherit'], env: plain }); } catch (err) {
      say(`npm install failed. Star Quest is still running ${job.boot ? job.boot.slice(0, 7) : from}; its files are now ${to}. Run npm install in ${job.dir}, then restart it.`);
      throw err;
    }
  } else say('package-lock.json unchanged: no npm install');
} catch (err) {
  say(`The update failed${err.status ? ` (exit ${err.status})` : ''}.`);
  process.exit(1);
}

// The new code's terminals. A node-pty that won't compile: the running server, which has the old one loaded, stays up
// and Settings shows this
const bad = ensurePty({ dir: job.dir, say, env: plain });
if (bad) {
  say(bad);
  say(`The update is installed, but Star Quest wasn't restarted: it couldn't start. The one running is the old version on the new files, so compile node-pty soon, then restart it${job.service ? ` (${cliCommand('restart')})` : ''}.`);
  process.exit(1);
}

if (job.service) {
  try { writeHandoff(job.configDir, { token: STAR_QUEST_TOKEN, updatedFrom: process.env.STAR_QUEST_UPDATED_FROM }); } catch (err) {
    say(`Couldn't leave the token for the restarted server (${err.message}): open pages will need its new link (${cliCommand('status')}).`);
  }
  say(`Stopping Star Quest: ${job.service} starts it again`);
} else say('Restarting Star Quest…');
try { process.kill(job.pid, 'SIGTERM'); } catch {}
for (let i = 0; alive(job.pid); i++) {
  if (i === 150) { say('It hasn\'t stopped after 30 s: SIGKILL'); try { process.kill(job.pid, 'SIGKILL'); } catch {} }
  await sleep(200);
}
if (job.service) {
  say(`Stopped (pid ${job.pid}); ${job.service} starts the new one, logging to logs/server.log`);
  process.exit(0);
}
// Our stdout and stderr are the log: the restarted server writes on into it
const child = spawn(job.restart.execPath, job.restart.args, { cwd: job.restart.cwd, env: process.env, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
child.unref();
say(`Restarted: pid ${child.pid}`);
process.exit(0);
