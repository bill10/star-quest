// How this copy of Star Quest was installed, and so how to update it and what to tell people to type.
//   checkout  a git clone (a .git folder or file at the root): Settings' Update pulls (server/update.js),
//             commands are `npm start -- <command>`
//   npm       `npm i -g star-quest`, or any install without a .git: Update runs `npm install -g star-quest@<latest>`,
//             commands are `star-quest <command>`
//   npx       `npx star-quest`, from npm's _npx cache: npx fetches the newest itself, so Update has nothing to install,
//             commands are `npx star-quest <command>`
// As Agent 007's installKind (its server/service.js), with the checkout asked first: a clone run with `npm exec` is
// still a clone, and its git pull is what updates it.
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
export const PKG_NAME = 'star-quest';
export const REGISTRY = 'https://registry.npmjs.org';

export function installKind({ root = ROOT, env = process.env, exists = existsSync } = {}) {
  if (exists(join(root, '.git'))) return 'checkout';
  // Only npx's own cache: `npx star-quest` in a project that installed it runs that pinned copy (npm_command is exec there
  // too), which is an npm install like any other
  if (/[\\/]_npx[\\/]/.test(root)) return 'npx';
  return 'npm';
}

// The version in package.json, read when asked (an npm update replaces the file under a running server)
export const packageVersion = (root = ROOT) => {
  try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || null; } catch { return null; }
};

// The command a person types for a subcommand ('' for Star Quest itself), for this kind of install
export function cliCommand(sub = '', kind = installKind()) {
  const base = kind === 'checkout' ? (sub ? 'npm start --' : 'npm start') : kind === 'npx' ? `npx ${PKG_NAME}` : PKG_NAME;
  return sub ? `${base} ${sub}` : base;
}

// The command Settings' Update runs for an npm install, as an argv
export const npmInstallArgs = version => ['install', '-g', `${PKG_NAME}@${version}`, '--prefer-online'];

// a newer than b: "1.2.3" > "1.2.0". A prerelease ("1.3.0-beta.1") is never offered (a is plain x.y.z only), but one can be
// running, and is older than its own release: 1.3.0 > 1.3.0-beta.1
const parts = v => { const m = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(v || ''); return m ? [+m[1], +m[2], +m[3], !!m[4]] : null; };
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y || x[3]) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return y[3];
}

// The registry's document for star-quest: { latest, versions, time: { version: iso } }; { missing: true } when the
// registry has no star-quest (a 404), null when it can't be reached. The abbreviated document would be smaller, but only
// the full one has the release dates. npm's own registry setting (npm_config_registry, as npm sets it for a mirror) wins,
// since that's where `npm install -g` will look too.
export async function fetchPackument({ name = PKG_NAME, registry = process.env.npm_config_registry || REGISTRY, fetch: get = fetch } = {}) {
  try {
    const res = await get(`${registry.replace(/\/+$/, '')}/${name}`, { signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return { missing: true };
    if (!res.ok) return null;
    const doc = await res.json();
    return { latest: doc?.['dist-tags']?.latest ?? null, time: doc?.time ?? {}, versions: Object.keys(doc?.versions ?? {}) };
  } catch { return null; }
}
