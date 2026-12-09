// Vega's desk files measured before a cycle (server/desk-size.js): limits, the imports CLAUDE.md names (never
// CHARTER.md), the back-off once a file is flagged, and the line on the wake and restart prompts. Temp dirs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DESK_LIMITS, FLAG_AGAIN_MS, deskImports, deskLimits, deskSizeCheck, deskSizeNote, dueFlags, measureDesk, sizeLine } from '../server/desk-size.js';
import { createWake, WAKE_PROMPT } from '../server/wake.js';
import { claudeCommand } from '../server/billion.js';

const KB = 1024, HOUR = 3_600_000;
const pad = n => 'x'.repeat(n);
const DONE = 'Status: introduction done\n';
const state = n => DONE + pad(n - DONE.length); // a set-up desk's STATE.md of n bytes
function desk() {
  const config = mkdtempSync(join(tmpdir(), 'star-quest-desk-size-'));
  const dir = join(config, 'billion');
  mkdirSync(join(dir, 'memory'), { recursive: true });
  return { config, dir, put: (name, text) => writeFileSync(join(dir, name), text), cleanup: () => rmSync(config, { recursive: true, force: true }) };
}

test('imports: bare @-lines inside the desk, CHARTER.md, ~, absolute and climbing paths left out', () => {
  const rules = ['# Rules', '@CHARTER.md', '@memory/MEMORY.md', '  @notes.md  ', '@~/elsewhere.md', '@/etc/hosts', '@../outside.md', '@memory/../../out.md', 'Mail @someone about it', '@memory/MEMORY.md', '@./Charter.md'].join('\n');
  assert.deepEqual(deskImports(rules), ['memory/MEMORY.md', 'notes.md']);
});

test('measuring: STATE.md, CLAUDE.md and its imports with their limits; CHARTER.md never; missing files skipped', () => {
  const d = desk();
  try {
    d.put('CHARTER.md', pad(50 * KB));
    d.put('CLAUDE.md', '@CHARTER.md\n@memory/MEMORY.md\n@gone.md\nBe brief.\n');
    d.put('STATE.md', pad(9 * KB));
    d.put('memory/MEMORY.md', pad(3 * KB));
    const files = measureDesk(d.dir);
    assert.deepEqual(files.map(f => [f.name, f.limit]), [['STATE.md', DESK_LIMITS.state], ['CLAUDE.md', DESK_LIMITS.claude], ['memory/MEMORY.md', DESK_LIMITS.import]]);
    assert.equal(files[0].bytes, 9 * KB);
  } finally { d.cleanup(); }
});

test('limits: the defaults, and config.json deskSizeLimits (KB) over them; nonsense ignored', () => {
  const d = desk();
  try {
    assert.deepEqual(deskLimits(d.config), { state: 8 * KB, claude: 10 * KB, import: 8 * KB });
    writeFileSync(join(d.config, 'config.json'), JSON.stringify({ deskSizeLimits: { state: 4, claude: 'big', import: -1 } }));
    assert.deepEqual(deskLimits(d.config), { state: 4 * KB, claude: 10 * KB, import: 8 * KB });
  } finally { d.cleanup(); }
});

test('flags: over only, then quiet for 24 h unless it grows 20%; a pruned file starts afresh', () => {
  const t = Date.UTC(2026, 10, 15, 9);
  const file = bytes => [{ name: 'STATE.md', bytes, limit: 8 * KB }];
  assert.deepEqual(dueFlags(file(8 * KB), {}, t).over, [], 'at the limit is not over');
  let r = dueFlags(file(10 * KB), {}, t);
  assert.equal(r.over.length, 1);
  assert.deepEqual(r.flags, { 'STATE.md': { at: t, bytes: 10 * KB } });
  const flags = r.flags;
  assert.equal(dueFlags(file(10 * KB), flags, t + HOUR).over.length, 0, 'not again within the day');
  assert.equal(dueFlags(file(11.9 * KB), flags, t + HOUR).over.length, 0, 'grown under 20%');
  r = dueFlags(file(12 * KB), flags, t + HOUR);
  assert.equal(r.over.length, 1, 'grown 20%');
  assert.equal(r.flags['STATE.md'].bytes, 12 * KB);
  assert.equal(dueFlags(file(10 * KB), flags, t + FLAG_AGAIN_MS).over.length, 1, 'a day later');
  assert.equal(dueFlags(file(10 * KB), flags, t - HOUR).over.length, 1, 'the clock went back');
  r = dueFlags(file(6 * KB), flags, t + HOUR);
  assert.deepEqual(r.flags, {}, 'pruned under the limit: forgotten');
  assert.equal(dueFlags(file(9 * KB), r.flags, t + 2 * HOUR).over.length, 1);
});

test('the line names the file, its size and the limit, and points at the charter section the charter has', () => {
  const line = sizeLine({ name: 'STATE.md', bytes: 17 * KB, limit: 8 * KB });
  assert.equal(line, 'STATE.md is 17 KB (limit 8 KB): review and prune it this cycle (see CHARTER.md, Keeping your files small).');
  const charter = readFileSync(new URL('../templates/billion/charter.md', import.meta.url), 'utf8');
  const section = charter.match(/^### Keeping your files small$([^]*?)^## /m)?.[1];
  assert.ok(section, 'the charter has the section, under Your files');
  assert.ok(charter.indexOf('## Your files') < charter.indexOf('### Keeping your files small'));
  for (const word of ['STATE.md', 'CLAUDE.md', 'notify_user', 'Never drop', 'Commit']) assert.ok(section.includes(word), word);
});

test('deskSizeNote: one line per file over, saved so the next cycle is quiet', () => {
  const d = desk();
  try {
    d.put('CLAUDE.md', '@CHARTER.md\n@memory/MEMORY.md\n');
    d.put('CHARTER.md', pad(40 * KB));
    d.put('STATE.md', state(17 * KB));
    d.put('memory/MEMORY.md', pad(11 * KB));
    const t = Date.UTC(2026, 10, 15, 9);
    const peek = deskSizeCheck({ configDir: d.config, now: t });
    assert.match(peek.note, /^STATE\.md is 17 KB/);
    assert.equal(deskSizeCheck({ configDir: d.config, now: t }).note, peek.note, 'a check not recorded uses nothing up');
    const note = deskSizeNote({ configDir: d.config, now: t });
    assert.match(note, /^STATE\.md is 17 KB \(limit 8 KB\).* memory\/MEMORY\.md is 11 KB \(limit 8 KB\)/);
    assert.doesNotMatch(note, /CHARTER\.md is|CLAUDE\.md is/);
    assert.equal(deskSizeNote({ configDir: d.config, now: t + HOUR }), '');
    assert.ok(JSON.parse(readFileSync(join(d.config, 'desk-size.json'), 'utf8'))['STATE.md']);
  } finally { d.cleanup(); }
});

test('the wake prompt carries the line only when a file is over', () => {
  const d = desk();
  try {
    const clock = { t: Date.UTC(2026, 10, 15, 9) };
    const sent = [];
    const b = { running: true, working: false, queued: 0, send(text) { sent.push(text); return true; } };
    const wake = createWake({ configDir: d.config, billion: () => b, now: () => clock.t, notice: () => deskSizeNote({ configDir: d.config, now: clock.t }) });
    const cycle = () => { clock.t += 30 * 60_000; assert.equal(wake.tick(), true); return sent.at(-1); };
    d.put('CLAUDE.md', '@CHARTER.md\n');
    d.put('STATE.md', pad(17 * KB)); // First run not done: a cycle does nothing, so no warning is spent on it
    assert.equal(cycle(), WAKE_PROMPT);
    d.put('STATE.md', DONE + 'Plan: none yet.\n');
    assert.equal(cycle(), WAKE_PROMPT);
    d.put('STATE.md', state(17 * KB));
    assert.equal(cycle(), `${WAKE_PROMPT} STATE.md is 17 KB (limit 8 KB): review and prune it this cycle (see CHARTER.md, Keeping your files small).`);
    assert.equal(cycle(), WAKE_PROMPT, 'not every cycle');
    const broken = createWake({ configDir: d.config, billion: () => b, now: () => clock.t, notice: () => { throw new Error('no'); } });
    clock.t += 30 * 60_000;
    assert.equal(broken.tick(), true);
    assert.equal(sent.at(-1), WAKE_PROMPT, 'a failed check never stops the cycle');
  } finally { d.cleanup(); }
});

test('the restart prompt carries it too; the first-run prompt never', () => {
  const d = desk();
  try {
    d.put('STATE.md', 'Status: introduction done\n');
    const args = sizeNote => claudeCommand({ dir: d.dir, mcpConfig: '/m.json', created: false, model: '', env: { PATH: '' }, sizeNote }).args.at(-1);
    assert.match(args(() => ''), /run one operating cycle.*for the next\.$/);
    assert.match(args(() => 'STATE.md is 9 KB (limit 8 KB): x.'), /for the next\. STATE\.md is 9 KB/);
    d.put('STATE.md', 'Setting up\n');
    assert.doesNotMatch(args(() => 'STATE.md is 9 KB'), /9 KB/);
  } finally { d.cleanup(); }
});

test('the restart prompt\'s warning is saved only once Vega starts with it', async () => {
  const { startBillion } = await import('../server/billion.js');
  const d = desk();
  try {
    d.put('CLAUDE.md', '@CHARTER.md\n');
    d.put('USER.md', '# A. User\n');
    d.put('STATE.md', state(17 * KB));
    const prompts = [];
    const command = ({ sizeNote }) => { prompts.push(sizeNote()); return { file: 'claude', args: [] }; };
    const b = startBillion({ configDir: d.config, mcpUrl: 'http://127.0.0.1:1/mcp', command, preflight: () => 'missing', trust: () => {}, backoffMs: [60_000], toolNames: [] });
    try {
      await new Promise(r => setTimeout(r, 50));
      assert.match(prompts[0] ?? '', /^STATE\.md is 17 KB/);
      assert.match(deskSizeCheck({ configDir: d.config }).note, /^STATE\.md is 17 KB/, 'Vega never started: the warning is still due');
    } finally { b.stop?.(); }
  } finally { d.cleanup(); }
});
