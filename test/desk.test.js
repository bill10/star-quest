// Vega's desk as a git repo: set up once, never rewritten, and no git is no crash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { BILLION_NOTES, BILLION_RULES, OLD_NOTES, OLD_RULES, ensureBillionDir } from '../server/billion.js';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const desk = t => { const d = mkdtempSync(join(tmpdir(), 'sq-desk-')); t.after(() => rmSync(d, { recursive: true, force: true })); return join(d, 'billion'); };

test('a fresh desk is a repo whose first commit has the charter, the rules and USER.md', t => {
  const dir = desk(t);
  assert.equal(ensureBillionDir(dir).created, true);
  assert.ok(existsSync(join(dir, '.git')));
  const files = git(dir, 'ls-tree', '--name-only', 'HEAD').split('\n');
  for (const f of ['CHARTER.md', 'CLAUDE.md', 'USER.md']) assert.ok(files.includes(f), f);
  assert.match(readFileSync(join(dir, 'USER.md'), 'utf8'), /^## Mission$[^]*^## What we know$/m);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('a second start keeps edited USER.md and CLAUDE.md and adds no commit', t => {
  const dir = desk(t);
  ensureBillionDir(dir);
  writeFileSync(join(dir, 'USER.md'), 'mine');
  writeFileSync(join(dir, 'CLAUDE.md'), 'my rules');
  assert.equal(ensureBillionDir(dir).created, false);
  assert.equal(readFileSync(join(dir, 'USER.md'), 'utf8'), 'mine');
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), 'my rules');
  assert.equal(git(dir, 'rev-list', '--count', 'HEAD'), '1');
});

test('a desk made before git gets a repo with what is there', t => {
  const dir = desk(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'CLAUDE.md'), 'old rules');
  writeFileSync(join(dir, 'STATE.md'), 'busy');
  assert.equal(ensureBillionDir(dir).created, false);
  assert.equal(git(dir, 'show', 'HEAD:STATE.md'), 'busy');
  assert.equal(git(dir, 'show', 'HEAD:CLAUDE.md'), 'old rules');
});

test('without git the desk is still set up', t => {
  const dir = desk(t), path = process.env.PATH;
  process.env.PATH = mkdtempSync(join(tmpdir(), 'sq-nogit-'));
  t.after(() => { rmSync(process.env.PATH, { recursive: true, force: true }); process.env.PATH = path; });
  assert.doesNotThrow(() => ensureBillionDir(dir));
  assert.ok(existsSync(join(dir, 'USER.md')));
  assert.ok(!existsSync(join(dir, '.git')));
});

// Value: protects=desks made when the templates said "owner"; fails_when=an untouched old CLAUDE.md/USER.md keeps "owner", or one the user or Vega edited is overwritten; why_new=owner became user; seam=ensureBillionDir
test('an untouched old CLAUDE.md and USER.md get the new templates; edited ones are left alone', t => {
  const dir = desk(t), other = desk(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'CLAUDE.md'), OLD_RULES);
  writeFileSync(join(dir, 'USER.md'), OLD_NOTES);
  ensureBillionDir(dir);
  assert.match(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), /^## User's rules$/m);
  assert.match(readFileSync(join(dir, 'USER.md'), 'utf8'), /^# The user\n\nName: /);
  mkdirSync(other, { recursive: true });
  const edited = `${OLD_RULES}\n- Projects go in ~/Code\n`;
  writeFileSync(join(other, 'CLAUDE.md'), edited);
  writeFileSync(join(other, 'USER.md'), OLD_NOTES.replace('_(not written yet)_', 'Ship games'));
  ensureBillionDir(other);
  assert.equal(readFileSync(join(other, 'CLAUDE.md'), 'utf8'), edited);
  assert.match(readFileSync(join(other, 'USER.md'), 'utf8'), /Ship games/);
});

// Value: protects=desks made while the character was Billion; fails_when=an untouched CLAUDE.md/USER.md keeps "Billion", an edited one is overwritten, or the charter still names Billion; why_new=renamed Vega 11/19; seam=ensureBillionDir
test('the character is Vega: the charter says so, untouched Billion-era CLAUDE.md and USER.md get the new name, edited ones stay', t => {
  const dir = desk(t), other = desk(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'CLAUDE.md'), BILLION_RULES);
  writeFileSync(join(dir, 'USER.md'), BILLION_NOTES);
  ensureBillionDir(dir);
  for (const f of ['CHARTER.md', 'CLAUDE.md', 'USER.md']) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /Billion/, f);
  assert.match(readFileSync(join(dir, 'CHARTER.md'), 'utf8'), /^You are \*\*Vega\*\*/m);
  assert.match(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), /^# Vega$/m);
  mkdirSync(other, { recursive: true });
  const edited = `${BILLION_RULES}\n- Projects go in ~/Code\n`;
  writeFileSync(join(other, 'CLAUDE.md'), edited);
  ensureBillionDir(other);
  assert.equal(readFileSync(join(other, 'CLAUDE.md'), 'utf8'), edited);
});

// Value: protects=the setup conversation on first run; fails_when=a step of First run is dropped from the charter; why_new=first run asks the setup questions; seam=templates/billion/charter.md
test('the charter\'s First run asks the six setup questions and says where everything lives', () => {
  const charter = readFileSync(new URL('../templates/billion/charter.md', import.meta.url), 'utf8');
  const first = charter.match(/^## First run$([^]*?)^## /m)[1];
  for (const re of [/^1\. Introduce yourself/m, /^2\. Ask what to call them/m, /^3\. Show them the \*\*Escalate\*\* list/m, /^4\. Ask for the mission/m, /^5\. Don't ask where new project repos go: find out/m, /^6\. Ask whether to ask before merging a PR that deploys/m, /Status: introduction done/, /CHARTER\.md[^]*CLAUDE\.md[^]*USER\.md[^]*STATE\.md/])
    assert.match(first, re);
  assert.doesNotMatch(charter, /owner/i);
});
