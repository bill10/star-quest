// Vega's heartbeat (server/wake.js) on a moved clock: when a cycle fires and when it holds,
// the short pace, set_next_wake and its tool, persistence. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createWake, WAKE_PROMPT, WAKE_QUIET_MIN, WAKE_BUSY_MIN, WAKE_MIN_MIN, WAKE_MAX_MIN } from '../server/wake.js';
import { handleMcpMessage, TOOLS, WORKER_TOOLS } from '../server/mcp.js';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';

const MIN = 60_000;
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'); // a repo path
function setup({ dir = mkdtempSync(join(tmpdir(), 'star-quest-wake-')), clock = { t: Date.UTC(2026, 10, 15, 9) } } = {}) {
  const sent = [];
  const b = { running: true, working: false, queued: 0, send(text) { sent.push(text); return true; } };
  const s = { dir, clock, b, sent, busy: false, lastUserAt: 0, owed: false };
  s.wake = createWake({ configDir: dir, billion: () => b, busy: () => s.busy, lastUserAt: () => s.lastUserAt, replyOwed: () => s.owed, now: () => clock.t });
  s.at = min => { clock.t += min * MIN; return s.wake.tick(); };
  s.cleanup = () => rmSync(dir, { recursive: true, force: true });
  return s;
}

test('a cycle every 30 minutes from the start, typed once', () => {
  const s = setup();
  try {
    assert.equal(s.at(29), false);
    assert.equal(s.at(1), true);
    assert.deepEqual(s.sent, [WAKE_PROMPT]);
    assert.equal(s.wake.tick(), false, 'no second cycle on the next tick');
    assert.equal(s.at(29), false);
    assert.equal(s.at(1), true);
    assert.equal(s.sent.length, 2);
  } finally { s.cleanup(); }
});

test('it holds while Billion works, has a turn queued, is gone, the user just wrote, types in its terminal or waits for a reply', () => {
  const s = setup();
  try {
    assert.equal(s.wake.tick(), false, 'the start prompt\'s cycle has ended');
    s.b.working = true; // a user's turn
    assert.equal(s.at(31), false, 'never interrupts a turn');
    s.b.working = false; s.b.queued = 1;
    assert.equal(s.wake.tick(), false, "the user's turn goes first; nothing stacks");
    s.b.queued = 0; s.lastUserAt = s.clock.t - 30_000;
    assert.equal(s.wake.tick(), false, 'not in the middle of a conversation');
    s.lastUserAt = s.clock.t - 2 * MIN;
    s.owed = true;
    assert.equal(s.wake.tick(), false, 'Vega still owes the user a reply: a cycle would answer it');
    s.owed = false;
    s.b.running = false;
    assert.equal(s.wake.tick(), false);
    s.b.running = true;
    s.b.typedAgo = () => 30_000; // typing into its terminal on Party
    assert.equal(s.wake.tick(), false, 'not while the user types into its terminal');
    s.b.typedAgo = () => 2 * MIN;
    assert.equal(s.wake.tick(), true, 'fires once it is all clear');
    assert.equal(s.sent.length, 1);
  } finally { s.cleanup(); }
});

test('the pace counts from the end of a cycle: a long one is not followed straight away', () => {
  const s = setup();
  try {
    s.busy = true;
    assert.equal(s.at(3), true);
    s.b.working = true;
    for (let i = 0; i < 10; i++) assert.equal(s.at(1), false, 'mid-cycle'); // a 10-minute cycle
    s.b.working = false;
    assert.equal(s.at(0), false, 'not the moment it rests');
    assert.equal(s.at(2), false);
    assert.equal(s.at(1), true, '3 minutes after it ended');
  } finally { s.cleanup(); }
});

test('a clock that jumps back does not stop the heartbeat', () => {
  const s = setup();
  try {
    s.clock.t -= 24 * 60 * MIN;
    assert.equal(s.wake.tick(), false);
    assert.equal(s.at(29), false);
    assert.equal(s.at(1), true, '30 minutes on the new clock');
    s.wake.setNext(20);
    s.clock.t -= 24 * 60 * MIN;
    assert.equal(s.wake.tick(), false);
    assert.equal(s.at(59), false);
    assert.equal(s.at(1), true, 'a set_next_wake is never more than an hour away');
  } finally { s.cleanup(); }
});

test('every 3 minutes while a worker runs, back to 30 when it does not', () => {
  const s = setup();
  try {
    s.busy = true;
    assert.equal(s.at(2), false);
    assert.equal(s.at(1), true);
    assert.equal(s.at(3), true);
    s.busy = false;
    assert.equal(s.at(3), false);
    assert.equal(s.at(27), true);
  } finally { s.cleanup(); }
});

test('set_next_wake: 3 to 60 whole minutes, for the next cycle only, kept across a restart', () => {
  const s = setup();
  try {
    for (const bad of [2, 61, 4.5, '10', undefined]) assert.match(s.wake.setNext(bad).error, /3 to 60/);
    assert.ok(s.wake.setNext(50).at);
    assert.equal(s.at(30), false, 'the server pace is replaced, not added to');
    const again = setup({ dir: s.dir, clock: s.clock }); // a restart
    assert.equal(again.at(19), false);
    assert.equal(again.at(1), true, 'the restart kept the 50 minutes');
    assert.equal(again.at(29), false, 'after it, the 30-minute pace');
    assert.equal(again.at(1), true);
    again.wake.setNext(5);
    assert.equal(again.at(5), true, 'shorter than the server pace too');
    assert.deepEqual(JSON.parse(readFileSync(join(s.dir, 'wake.json'), 'utf8')), {}, 'spent, so not kept');
    for (const [what, body] of [['a past wakeAt', JSON.stringify({ wakeAt: s.clock.t - MIN })], ['one more than an hour ahead', JSON.stringify({ wakeAt: s.clock.t + 2 * 60 * MIN })], ['a broken file', '{not json']]) {
      writeFileSync(join(s.dir, 'wake.json'), body);
      const r = setup({ dir: s.dir, clock: s.clock });
      assert.equal(r.at(29), false, what);
      assert.equal(r.at(1), true, `${what}: the default pace`);
    }
  } finally { s.cleanup(); }
});

test('the set_next_wake tool: Billion only, and its errors', async () => {
  const s = setup();
  try {
    const call = (minutes, ctx) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_next_wake', arguments: { minutes } } }, null, null, ctx).result;
    const list = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, null, null, {}).result.tools;
    assert.ok(list.some(t => t.name === 'set_next_wake'));
    assert.match(call(10, { wake: s.wake }).content[0].text, /next cycle is at/);
    assert.equal(call(100, { wake: s.wake }).isError, true);
    assert.equal(call(10, {}).isError, true, 'no heartbeat wired: an error, not a crash');
    assert.equal(handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'set_next_wake', arguments: { minutes: 10 } } }, null, null, { wake: s.wake, worker: { id: 'q1' } }).error.code, -32602, "not a worker's");
  } finally { s.cleanup(); }
});

test("the charter (templates/billion/charter.md) names the server's prompt and forbids a loop of its own; docs/ARCHITECTURE.md lists every tool, PRODUCT.md points at it", () => {
  const charter = read('templates/billion/charter.md');
  const loop = charter.slice(charter.indexOf('## Operating loop'), charter.indexOf('## First run'));
  assert.ok(loop.replace(/\s+/g, ' ').includes(`\`${WAKE_PROMPT}\``), 'the prompt Vega is told to expect is the one the server types');
  for (const word of ['set_next_wake', '/loop', 'sleep', 'STATE.md', 'post_job']) assert.ok(loop.includes(word), word);
  const flat = loop.replace(/\s+/g, ' ');
  for (const pace of [`${WAKE_QUIET_MIN} minutes after the last cycle ended`, `${WAKE_BUSY_MIN} while a worker`, `(${WAKE_MIN_MIN} to ${WAKE_MAX_MIN})`]) assert.ok(flat.includes(pace), `the charter says the server's numbers: ${pace}`);
  const docs = read('docs/ARCHITECTURE.md');
  const row = docs.split('\n').find(l => l.startsWith("| The agents' tools"));
  for (const t of [...TOOLS, ...WORKER_TOOLS]) assert.ok(row.includes(`\`${t.name}\``), t.name);
  const product = read('PRODUCT.md');
  assert.ok(product.includes('the rest docs/ARCHITECTURE.md lists') && product.includes('server/wake.js'), 'PRODUCT.md points at the full tool list and the heartbeat');
});

// Value: protects=server/index.js wires the user's real thread into the heartbeat (a reply owed); fails_when=the chat fields it reads are renamed or the wiring dropped; why_new=the unit tests stub both; seam=the scripted Vega in a pty; no_claim=Claude's own handling of the prompt
test('the real server: no cycle while Billion owes the user a reply', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-wake-server-')), clock = { t: Date.now() };
  // A message Vega was given an hour ago minus a minute and never answered
  writeFileSync(join(dir, 'chat.json'), JSON.stringify([{ id: 'u1', at: new Date(Date.now() - 59 * MIN).toISOString(), from: 'owner', via: 'app', text: 'Hi', awaitsReply: true, deliveredAt: new Date(Date.now() - 59 * MIN).toISOString() }]));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, clock: () => clock.t, billion: { command: fakeBillion, idleMs: 300 } });
  try {
    const end = Date.now() + 8000;
    while (app.billion.working && Date.now() < end) await new Promise(r => setTimeout(r, 25));
    app.wake.tick(); // the start prompt's cycle ends
    clock.t += 31 * MIN;
    assert.equal(app.wake.tick(), false, 'a reply is owed');
    app.chat.tellUser('Hello.');
    clock.t += MIN;
    assert.equal(app.wake.tick(), true, 'answered: the cycle comes');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: the user typing into Vega's terminal on Party (billion.write) never cut into a turn Star Quest types, and holding both the queue and the heartbeat
// fails_when: write() goes straight to the pty mid-paste, flush() ignores typedAgo, or wake.tick() fires while the user types
// seam=none (the real server, the scripted Vega echoes its turns back through tell_user)
test('the real server: the user typing in Billion\'s terminal holds the queue and the heartbeat, and is never cut into a turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-wake-')), clock = { t: Date.now() };
  process.env.FAKE_STEP_MS = '30';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, clock: () => clock.t, billion: { command: fakeBillion, idleMs: 300, typingHoldMs: 1500 } });
  const until = async f => { const end = Date.now() + 30000; while (!f()) { if (Date.now() > end) throw new Error(`timed out: ${f}`); await new Promise(r => setTimeout(r, 25)); } };
  const screen = () => app.billion.screen.lines(200).join('\n');
  try {
    await until(() => !app.billion.working);
    app.wake.tick(); // the start prompt's cycle ends
    // A key while a turn is being typed, line by line: it comes after the turn's Enter, not inside it
    app.billion.send('[User via app] one\ntwo\nthree');
    assert.equal(app.billion.write('k\r'), true); // a line of the user's own, which the fake ignores
    await until(() => /GOT INPUT "[^"]*k\\r"/.test(screen())); // the pty may hand it over joined to the turn's Enter
    await until(() => app.chat.messages().some(m => m.from === 'billion' && /About/.test(m.text)));
    assert.match(app.chat.messages().findLast(m => m.from === 'billion').text, /About “one\ntwo\nthree”/, 'the turn arrived whole');
    await until(() => !app.billion.working);
    // Typing just now: a queued turn waits for the hold, then goes
    app.billion.write('x\r');
    app.billion.send('[User via app] later');
    await new Promise(r => setTimeout(r, 100)); // well inside the hold, even on a loaded machine
    assert.equal(app.billion.queued, 1, 'held while the user types');
    await until(() => app.billion.queued === 0);
    await until(() => !app.billion.working && app.chat.messages().some(m => /About “later”/.test(m.text)));
    // The heartbeat holds while the user typed in the last USER_QUIET_MS, then fires
    app.chat.tellUser('Done.'); // nothing owed
    app.wake.tick();
    clock.t += 31 * MIN;
    app.billion.write('y');
    assert.equal(app.wake.tick(), false, 'no cycle mid-keystroke');
    app.billion.typedAgo = () => 2 * MIN; // as if two minutes had passed since
    assert.equal(app.wake.tick(), true, 'the user went quiet: the cycle comes');
    await until(() => !app.billion.working); // typed in before the pty is closed
  } finally { delete process.env.FAKE_STEP_MS; await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
