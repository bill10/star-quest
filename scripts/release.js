// Turns changelog.d/ fragments into a release: run by .github/workflows/release.yml
// on pushes to main. PRs never edit VERSION, package.json's version or
// CHANGELOG.md, so parallel PRs cannot conflict on them; each adds its own
// changelog.d/<slug>.md:
//
//   ---
//   bump: patch
//   ---
//   ### Fixed
//
//   - ...
//
// `node scripts/release.js` collects every fragment, bumps VERSION (plain
// MAJOR.MINOR.PATCH semver) by the largest level among them, writes the same
// version into package.json and package-lock.json, adds a "## [X] - date"
// section to the top of CHANGELOG.md, deletes the fragments and prints the new
// version. With no fragments it changes nothing and prints nothing.
// See CONTRIBUTING.md "Releases".
import { readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LEVELS = ['major', 'minor', 'patch'];

export function parseFragment(text, name = 'fragment') {
  const m = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const bump = m?.[1].match(/^bump:\s*(\S+)\s*$/m)?.[1];
  if (!LEVELS.includes(bump)) {
    throw new Error(`${name}: needs front matter "---\\nbump: ${LEVELS.join('|')}\\n---"`);
  }
  const body = m[2].trim();
  if (!body) throw new Error(`${name}: has no release notes under its front matter`);
  return { bump, body };
}

// The largest bump wins and zeroes the parts after it: 0.1.4 + minor = 0.2.0.
export function nextVersion(version, bumps) {
  const parts = version.trim().split('.');
  if (parts.length !== 3 || parts.some((p) => !/^(0|[1-9]\d*)$/.test(p))) {
    throw new Error(`VERSION must be MAJOR.MINOR.PATCH, got "${version.trim()}"`);
  }
  const i = Math.min(...bumps.map((b) => LEVELS.indexOf(b)));
  return parts.map(Number).map((n, j) => (j < i ? n : j === i ? n + 1 : 0)).join('.');
}

// Fragments that share a "### Heading" are merged under one copy of it, in the
// order the headings first appear; text before any heading comes first.
export function mergeBodies(bodies) {
  const groups = new Map();
  for (const body of bodies) {
    let heading = '';
    for (const line of body.split('\n')) {
      if (/^### /.test(line)) { heading = line.trim(); continue; }
      if (!groups.has(heading)) groups.set(heading, []);
      groups.get(heading).push(line);
    }
    groups.get(heading)?.push('');
  }
  const loose = groups.get('');
  groups.delete('');
  const parts = loose ? [loose.join('\n').trim()] : [];
  for (const [heading, lines] of groups) {
    parts.push(`${heading}\n\n${lines.join('\n').trim().replace(/\n{3,}/g, '\n\n')}`);
  }
  return parts.filter(Boolean).join('\n\n');
}

export function changelogWith(changelog, version, date, bodies) {
  const section = `## [${version}] - ${date}\n\n${mergeBodies(bodies)}\n\n`;
  const at = changelog.search(/^## \[/m);
  return at === -1 ? `${changelog.trimEnd()}\n\n${section}` : changelog.slice(0, at) + section + changelog.slice(at);
}

export function release(root, date = new Date().toISOString().slice(0, 10)) {
  const dir = join(root, 'changelog.d');
  const entries = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [];
  // A fragment in a subfolder (a branch name with a slash) or without .md
  // would be skipped silently and never ship: refuse it instead.
  const stray = entries.filter((e) => !e.name.startsWith('.')).filter((e) => !e.isFile() || !e.name.endsWith('.md')).map((e) => e.name);
  if (stray.length) {
    throw new Error(`changelog.d/ holds only <slug>.md fragments with no slash in the slug; move or rename: ${stray.join(', ')}`);
  }
  const names = entries.map((e) => e.name).filter((n) => !n.startsWith('.') && n !== 'README.md').sort();
  if (!names.length) return null;
  const fragments = names.map((n) => parseFragment(readFileSync(join(dir, n), 'utf8'), `changelog.d/${n}`));

  const version = nextVersion(readFileSync(join(root, 'VERSION'), 'utf8'), fragments.map((f) => f.bump));
  writeFileSync(join(root, 'VERSION'), `${version}\n`);
  for (const file of ['package.json', 'package-lock.json']) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const json = JSON.parse(readFileSync(path, 'utf8'));
    json.version = version;
    if (json.packages?.['']) json.packages[''].version = version;
    writeFileSync(path, `${JSON.stringify(json, null, 2)}\n`);
  }
  const changelog = join(root, 'CHANGELOG.md');
  const before = existsSync(changelog) ? readFileSync(changelog, 'utf8') : '# Changelog\n';
  writeFileSync(changelog, changelogWith(before, version, date, fragments.map((f) => f.body)));
  for (const n of names) rmSync(join(dir, n));
  return version;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const version = release(process.argv[2] || '.');
  if (version) console.log(version);
}
