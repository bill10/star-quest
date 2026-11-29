// After an update (server/update-run.js, server/update-cli.js): does the node-pty just installed load, and if not,
// compile it with the step doctor prints (server/doctor.js, ptyFix). npm 12 skips dependency install scripts, so where
// node-pty ships no binary that loads, every update brings an uncompiled one. Both callers import this before npm
// replaces the package's folder under them.
import { spawnSync } from 'child_process';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import { ptyFix } from './doctor.js';

// Its folder as seen from dir (inside it or hoisted above), or null
const find = dir => { try { return dirname(createRequire(join(dir, 'package.json')).resolve('node-pty/package.json')); } catch { return null; } };

// null when it loads, else the error's line. In a process of its own: a failed load stays cached in this one
function loadError(pty, env) {
  const r = spawnSync(process.execPath, ['-e', 'try { require(process.argv[1]) } catch (e) { console.error(String(e.message || e).split("\\n")[0]); process.exit(1) }', pty], { env, encoding: 'utf8', timeout: 60_000 });
  return r.status === 0 ? null : (r.stderr || r.error?.message || r.signal || `exit ${r.status}`).trim().split('\n').at(-1).slice(0, 300);
}

// dir: Star Quest's package folder. null when node-pty loads (or dir doesn't depend on it), after compiling it if
// needed; else doctor's line, with the command to run by hand
export function ensurePty({ dir, say, env = process.env, stdio = 'inherit' }) {
  let wanted;
  try { wanted = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).dependencies?.['node-pty']; } catch {}
  if (!wanted) return null;
  const pty = find(dir);
  if (!pty) return ptyFix('not found', { dir: null });
  let why = loadError(pty, env);
  if (why === null) return null;
  say(`node-pty doesn't load (${why}). Compiling it: cd "${pty}" && npm_config_build_from_source=true npm run install --force`);
  const r = spawnSync('npm', ['run', 'install', '--force'], { cwd: pty, stdio, env: { ...env, npm_config_build_from_source: 'true' } });
  why = loadError(pty, env);
  if (why === null) { say('Compiled node-pty: terminals work.'); return null; }
  say(`Compiling node-pty failed${r.status === 0 ? ': it still doesn\'t load' : ' (above)'}.`);
  return ptyFix(why, { dir: pty });
}
