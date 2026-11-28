// scripts/release.js: changelog.d fragments into a version. Also checks the
// fragments waiting in this checkout, so a bad one fails before merge instead
// of failing (and blocking) the release workflow on main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFragment, nextVersion, mergeBodies, release } from '../scripts/release.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const frag = (bump, body) => `---\nbump: ${bump}\n---\n${body}\n`;

test('every fragment in changelog.d/ parses', () => {
  const dir = join(root, 'changelog.d');
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'README.md') continue;
    assert.ok(e.isFile() && e.name.endsWith('.md'), `changelog.d/${e.name}: fragments are <slug>.md files, no subfolders`);
    parseFragment(readFileSync(join(dir, e.name), 'utf8'), `changelog.d/${e.name}`);
  }
  assert.match(readFileSync(join(root, 'VERSION'), 'utf8'), /^\d+\.\d+\.\d+\n$/);
});

test('parseFragment wants a known bump and some notes', () => {
  assert.deepEqual(parseFragment(frag('minor', '### Added\n\n- x')), { bump: 'minor', body: '### Added\n\n- x' });
  assert.throws(() => parseFragment(frag('feature', '- x')), /front matter/);
  assert.throws(() => parseFragment('bump: patch\n- x'), /front matter/);
  assert.throws(() => parseFragment(frag('patch', '   ')), /no release notes/);
});

test('nextVersion: the largest bump wins and zeroes what follows', () => {
  assert.equal(nextVersion('0.0.1\n', ['minor']), '0.1.0');
  assert.equal(nextVersion('0.1.4', ['patch', 'minor', 'patch']), '0.2.0');
  assert.equal(nextVersion('1.2.3', ['major']), '2.0.0');
  assert.throws(() => nextVersion('0.74.1.0', ['patch']), /MAJOR\.MINOR\.PATCH/);
  assert.throws(() => nextVersion('1.02.3', ['patch']), /MAJOR\.MINOR\.PATCH/);
});

test('mergeBodies puts fragments that share a heading under one copy of it', () => {
  assert.equal(
    mergeBodies(['### Fixed\n\n- a', '### Added\n\n- b', '### Fixed\n\n- c']),
    '### Fixed\n\n- a\n\n- c\n\n### Added\n\n- b',
  );
});

function fixture(fragments) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-release-'));
  writeFileSync(join(dir, 'VERSION'), '0.0.1\n');
  writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', version: '0.0.1' }));
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ name: 'x', version: '0.0.1', packages: { '': { version: '0.0.1' } } }));
  mkdirSync(join(dir, 'changelog.d'));
  writeFileSync(join(dir, 'changelog.d', 'README.md'), '# changelog.d\n');
  for (const [name, text] of Object.entries(fragments)) writeFileSync(join(dir, 'changelog.d', name), text);
  return dir;
}

test('release writes the version everywhere and removes the fragments', () => {
  const dir = fixture({ 'a.md': frag('patch', '### Fixed\n\n- a'), 'b.md': frag('minor', '### Added\n\n- b') });
  assert.equal(release(dir, '2026-01-02'), '0.1.0');
  assert.equal(readFileSync(join(dir, 'VERSION'), 'utf8'), '0.1.0\n');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version, '0.1.0');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package-lock.json'), 'utf8')).packages[''].version, '0.1.0');
  assert.match(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), /## \[0\.1\.0\] - 2026-01-02\n\n### Fixed\n\n- a\n\n### Added\n\n- b\n/);
  assert.deepEqual(readdirSync(join(dir, 'changelog.d')), ['README.md']);
  assert.equal(release(dir), null);
});

test('release refuses a fragment it would otherwise skip', () => {
  const dir = fixture({ 'notes.txt': 'x' });
  mkdirSync(join(dir, 'changelog.d', 'quest'));
  writeFileSync(join(dir, 'changelog.d', 'quest', 'fix-x.md'), frag('patch', '- x'));
  assert.throws(() => release(dir), /quest.*notes\.txt|notes\.txt.*quest/);
  assert.equal(readFileSync(join(dir, 'VERSION'), 'utf8'), '0.0.1\n');
  assert.ok(existsSync(join(dir, 'changelog.d', 'quest', 'fix-x.md')));
});
