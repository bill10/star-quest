// `star-quest update [--dry-run]` (`npm start -- update` in a clone): Settings' Update from a terminal, as Agent 007's
// `agent007 update`. It asks the same updater the page does (server/update.js) whether there is something newer and
// whether it can be had, says the command, then runs it in this terminal:
//   npm install   npm install -g star-quest@<latest> --prefer-online, then package.json must say <latest>
//   checkout      git pull --ff-only origin main (when the checkout lacks commits), npm install if package-lock.json changed
//   npx           nothing: npx runs the newest on its next start
// then makes sure node-pty loads, compiling it if not (server/pty-build.js; it stops there if that fails),
// then restarts the login service if there is one (server/service.js), or says how to restart a Star Quest in a terminal.
// --dry-run says what it would run and runs nothing.
import { execFileSync, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createUpdater, GIT, BRANCH } from './update.js';
import { installKind, packageVersion, npmInstallArgs, cliCommand, PKG_NAME } from './install.js';
import { ensurePty } from './pty-build.js';

const lockHash = dir => { try { return createHash('sha256').update(readFileSync(join(dir, 'package-lock.json'))).digest('hex'); } catch { return null; } };
const GIT_ENV = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

// ctx: { dir, configDir, kind, updater, exec(argv, { cwd }) => exit code, restart(version) => exit code, log, err,
//   ptyStdio: the compile's output, the terminal unless the tests say }
export function defaultCtx({ dir, configDir, serviceCtx, restartAfterUpdate }) {
  const kind = installKind({ root: dir });
  return {
    dir, configDir, kind,
    updater: createUpdater({ dir, configDir, kind }),
    exec: ([file, ...args], { cwd }) => spawnSync(file, args, { cwd, stdio: 'inherit', env: file === 'git' ? GIT_ENV : process.env }).status ?? 1,
    restart: version => restartAfterUpdate(serviceCtx, version),
    log: s => console.log(s), err: s => console.error(s),
  };
}

// The new code's terminals, then the restart. A node-pty that won't compile: no restart, since the server that is
// running still has the one it loaded, and a new one couldn't start
function finish(ctx, version, { onlyIfCompiled = false } = {}) {
  let compiled = false; // ensurePty says something only when node-pty didn't load
  const bad = ensurePty({ dir: ctx.dir, say: s => { compiled = true; ctx.log(s); }, stdio: ctx.ptyStdio });
  if (!bad) return onlyIfCompiled && !compiled ? 0 : ctx.restart(version);
  ctx.err(`${bad}\nStar Quest ${version} is installed but wasn't restarted, so one still running is the old version on the new files. After compiling node-pty, run ${cliCommand('restart', ctx.kind)} (in a terminal: stop it and start it again).`);
  return 1;
}

export async function main(argv, ctx) {
  const dryRun = argv.includes('--dry-run');
  const bad = argv.find(a => a !== '--dry-run');
  if (bad) { ctx.err(`Unknown option: ${bad}\nUsage: ${cliCommand('update', ctx.kind)} [--dry-run]`); return 2; }
  if (ctx.kind === 'npx') {
    ctx.log(`npx runs the newest version each time it starts, so there is nothing to update: stop it (Ctrl-C) and run npx ${PKG_NAME}@latest.`);
    return 0;
  }
  const st = await ctx.updater.info({ fresh: true });
  if (!st.version) { ctx.err(st.blocked || 'Couldn\'t read the version Star Quest runs.'); return 1; }
  if (st.checkFailed && !st.behind) { ctx.err(st.checkFailed); return 1; }
  if (!st.behind) {
    ctx.log(`Star Quest ${st.version.sha} is up to date.`);
    // An update whose compile failed leaves the new version in place: running this again compiles it, then restarts
    return dryRun ? 0 : finish(ctx, st.version.sha, { onlyIfCompiled: true });
  }
  if (st.blocked) { ctx.err(st.blocked); return 1; }

  if (ctx.kind === 'npm') {
    const cmd = ['npm', ...npmInstallArgs(st.latest)];
    ctx.log(`Updating Star Quest ${st.version.sha} to ${st.latest}: ${cmd.join(' ')}`);
    if (dryRun) return 0;
    // Not from the package's own folder, which npm replaces
    const code = ctx.exec(cmd, { cwd: ctx.configDir });
    if (code) { ctx.err(`npm install -g failed (exit ${code}). Star Quest is still ${st.version.sha}.`); return 1; }
    const now = packageVersion(ctx.dir);
    if (now !== st.latest) { ctx.err(`npm finished, but Star Quest is ${now ?? 'unreadable'}, not ${st.latest}. Retry: ${cmd.join(' ')}`); return 1; }
    ctx.log(`Installed ${PKG_NAME} ${st.latest}.`);
    return finish(ctx, st.latest);
  }

  // A checkout: pull what it lacks (none when it's already at origin/main and only the running server is old)
  const pull = ['git', ...GIT, 'pull', '--ff-only', '--no-rebase', '--no-tags', 'origin', BRANCH];
  ctx.log(st.toPull
    ? `Pulling ${st.toPull} ${st.toPull === 1 ? 'commit' : 'commits'}: git pull --ff-only origin ${BRANCH}, then npm install if package-lock.json changed`
    : `The checkout already has the ${st.behind} new ${st.behind === 1 ? 'commit' : 'commits'}: a restart puts ${st.behind === 1 ? 'it' : 'them'} to use`);
  if (dryRun) return 0;
  const lock = lockHash(ctx.dir);
  if (st.toPull && ctx.exec(pull, { cwd: ctx.dir })) { ctx.err('git pull failed (above). Nothing was changed.'); return 1; }
  if (lockHash(ctx.dir) !== lock && ctx.exec(['npm', 'install', '--no-audit', '--no-fund'], { cwd: ctx.dir })) {
    ctx.err(`npm install failed (above). Run it in ${ctx.dir}, then ${cliCommand('restart', 'checkout')}.`);
    return 1;
  }
  let head = st.version.sha;
  try { head = execFileSync('git', [...GIT, 'rev-parse', '--short', 'HEAD'], { cwd: ctx.dir, env: GIT_ENV, encoding: 'utf8' }).trim(); } catch {}
  return finish(ctx, head);
}
