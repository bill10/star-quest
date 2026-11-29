// Home's adapter (public/billion.js) against Star Quest's real server, with the
// scripted Vega (test/fake-billion.js) in its pty: the chat, status, queue
// and question flow, through the pty and the MCP tools, with no Claude usage.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, existsSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { connect, view, leadOf, qAbout } from '../public/billion.js';
import { startServer, fromOwnPage } from '../server/index.js';
import { createChat, PREFIX, MAX_STATUS_CHARS, STATUS_TTL_MS, QUIET_MS } from '../server/chat.js';
import { handleMcpMessage } from '../server/mcp.js';
import { trustDialogKey, isRealOutput, claudeCommand } from '../server/billion.js';
import { claudeWorker } from '../server/quests.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';

let app, client, dir;
const socket = (origin = `http://127.0.0.1:${app.port}`) => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin, headers: { cookie: app.cookie } });
before(async () => {
  process.env.FAKE_STEP_MS = '250';
  process.env.FAKE_STEPS = 'Reading the code|Running the tests';
  dir = seededDir();
  app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  client = connect({ open: () => socket() });
});
after(async () => {
  client.close();
  await app.close();
  assert.ok(!existsSync(join(dir, 'mcp', 'billion.json')), 'Vega\'s credential goes with it');
  rmSync(dir, { recursive: true, force: true }); });

// Resolves with the view once it matches
const until = (ok, ms = 8000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => { off(); reject(new Error(`timed out; view: ${JSON.stringify(view(client.state))}`)); }, ms);
  const off = client.on(s => { const v = view(s); if (ok(v)) { clearTimeout(t); queueMicrotask(() => off()); resolve(v); } });
});

test('the thread arrives: Billion\'s last line, nothing pinned or queued', async () => {
  const v = await until(v => v.connected && v.said);
  assert.equal(v.said.id, 'm2');
  assert.equal(v.pinned, null);
  assert.equal(v.working, false);
  assert.deepEqual(v.queue, []);
});

test('a message is pinned while Billion works, with its steps, until Billion replies to it', async () => {
  assert.deepEqual(await client.say('Fix the login bug'), { ok: true });
  const working = await until(v => v.working && v.steps.length === 2);
  assert.equal(working.pinned.text, 'Fix the login bug');
  assert.deepEqual(working.steps.map(s => s.text), ['Reading the code', 'Running the tests']);
  const done = await until(v => !v.working && v.said.replyTo);
  assert.equal(done.said.replyTo, working.pinned.id);
  assert.match(done.said.text, /Fix the login bug/);
});

test('sent while Billion works, messages queue oldest first; a withdrawn one leaves; the next is picked up after the reply', async () => {
  await client.say('First');
  await until(v => v.working);
  await client.say('Second');
  await client.say('Third');
  const queued = await until(v => v.queue.length === 2);
  assert.deepEqual(queued.queue.map(m => m.text), ['Second', 'Third']);
  assert.deepEqual(await client.withdraw(queued.queue[0].id), { ok: true });
  const left = await until(v => v.queue.length === 1);
  assert.equal(left.queue[0].text, 'Third');
  const next = await until(v => v.working && v.pinned.text === 'Third');
  assert.deepEqual(next.queue, []);
  assert.ok(!client.state.messages.some(m => m.text === 'Second' && !m.cancelled), 'the withdrawn message never reached Vega');
  // Vega has it now: too late to withdraw, and the server says so (the page then never puts it back in the input)
  assert.deepEqual(await client.withdraw(next.pinned.id), { error: 'Already sent to Vega.', delivered: true });
  await until(v => !v.working && v.said.replyTo === next.pinned.id);
});

test('a released question shows its choices; answering it closes it', async () => {
  await client.say('ask about the merge');
  const asked = await until(v => v.question && !v.working);
  assert.match(asked.said.text, /Merge it\?$/);
  assert.deepEqual(asked.question.choices, ['Merge it', 'Show me first']);
  assert.equal(asked.question.recommended, 'Merge it');
  client.answer(asked.question.id, 'Merge it');
  const after = await until(v => !v.question && /^Merge it: done/.test(v.said.text));
  assert.equal(after.working, false);
});

test('a refused send says why, and nothing is pinned', async () => {
  assert.deepEqual(await client.say('   '), { error: 'The message is empty.' });
  assert.equal(view(client.state).pinned, null);
});

test('view: cancelled messages and terminal screens are not shown; the queue is what Billion has not been given', () => {
  const v = view({
    connected: true,
    status: { running: true, currentRequest: 'o1', pending: ['o1'], progress: { o1: ['Reading', { text: 'Testing', at: 't' }] } },
    messages: [
      { id: 'b1', at: '2026-11-08T10:00:00Z', from: 'billion', text: 'Hello' },
      { id: 'o1', at: '2026-11-08T09:59:00Z', from: 'owner', text: 'Do it', deliveredAt: '2026-11-08T10:01:00Z' },
      { id: 's1', from: 'billion', screen: true, text: '$ ls' },
      { id: 'o2', from: 'owner', text: 'Also this', queued: true },
      { id: 'o3', from: 'owner', text: 'Never mind', queued: true, cancelled: true },
    ],
  });
  assert.equal(v.said.id, 'b1');
  assert.equal(v.pinned.id, 'o1');
  assert.equal(v.working, true);
  assert.equal(v.since, '2026-11-08T10:01:00Z');
  assert.deepEqual(v.steps, [{ text: 'Reading', at: null }, { text: 'Testing', at: 't' }]);
  assert.deepEqual(v.queue.map(m => m.id), ['o2']);
});

test('view: a server notice or a released question does not end the work; a request Billion never answered within the hour is not pinned', () => {
  const at = m => `2026-11-08T10:0${m}:00Z`;
  const messages = [
    { id: 'o1', at: at(0), from: 'owner', text: 'Do it', deliveredAt: at(1) },
    { id: 'n1', at: at(2), from: 'billion', notice: true, text: 'Agent 007 restarted.' },
    { id: 'q1', at: at(3), from: 'billion', text: 'Buy the domain?', q: { id: 'q', status: 'open', choices: ['Yes', 'No'] } },
  ];
  const v = view({ connected: true, status: { running: true, currentRequest: 'o1', pending: ['o1'] }, messages });
  assert.equal(v.working, true);
  assert.equal(v.question.id, 'q');
  const stale = view({ connected: true, status: { running: true, currentRequest: 'o1', pending: [] }, messages });
  assert.equal(stale.pinned, null);
  assert.equal(stale.working, false);
});

// Value: protects=view's answer, the typed answer Home keeps on the stage under its question; fails_when=it is missing, shows for a
// tapped choice (no message of yours), or stays once Vega or you said something newer; seam=none
test('view: your own words answering the question in the box are its answer, until something newer is said', () => {
  const q = { id: 'q1', at: 't1', from: 'billion', text: 'Merge it?', q: { id: 'q', n: 3, status: 'answered', answer: 'Diff first', choices: ['Merge', 'No'] } };
  const typed = { id: 'o1', at: 't2', from: 'owner', text: 'Diff first', re: 3 };
  const v = ms => view({ connected: true, status: { running: true }, messages: ms });
  assert.equal(v([q, typed]).answer.id, 'o1');
  assert.equal(v([q, typed]).question, null);
  assert.equal(v([q]).answer, null, 'a tapped choice: no message of yours');
  assert.equal(v([q, typed, { id: 'o2', from: 'owner', text: 'Also this' }]).answer, null, 'you said more');
  assert.equal(v([q, typed, { id: 'b2', from: 'billion', text: 'Here it is' }]).answer, null, 'Vega said more');
  assert.equal(v([{ ...q, q: { ...q.q, status: 'open' } }, typed]).answer, null);
});

// Value: protects=view's answer for words given on the Bulletin to an older question, while Vega works and after its reply, and
// the lead naming what a box answers (a question, a note); fails_when=answer is null whenever said is another line (11/28), stays
// once Vega replied, or a background line takes it down; seam=none
test('view: your own words on an older question are your answer while Billion works, and go when it replies', () => {
  const q7 = { id: 'b7', at: 't1', from: 'billion', text: 'Rename the Pantry tab to Stock? It reads shorter.', q: { id: 'q7', n: 7, status: 'answered', answer: 'Keep Pantry', choices: ['Rename', 'Keep'] } };
  const q8 = { id: 'b8', at: 't2', from: 'billion', text: 'Book the dentist?', q: { id: 'q8', n: 8, status: 'open', choices: ['Yes', 'No'] } };
  const note = { id: 'b9', at: 't3', from: 'billion', text: 'Digest: nothing urgent.', note: { id: 'n9', num: 9, status: 'open', title: 'Email digest' } };
  const typed = { id: 'o7', at: 't4', from: 'owner', text: 'Keep Pantry', re: 7, reQ: { id: 'q7', n: 7, about: 'Rename the Pantry tab to Stock?' } };
  const v = (ms, working = true) => view({ connected: true, status: { running: true, working, currentRequest: null, pending: [] }, messages: ms });
  const now = v([q7, q8, note, typed]);
  assert.equal(now.said.id, 'b9', 'said is a later line, not Q7');
  assert.equal(now.answer?.id, 'o7', 'while Vega works on it');
  assert.equal(now.question?.id, undefined, 'the box\'s line is the note: no choices of Q8 there');
  assert.equal(v([q7, q8, note, typed], false).answer?.id, 'o7', 'given and not yet taken up: still yours');
  assert.equal(v([q7, q8, note, typed, { id: 'c1', at: 't5', from: 'billion', text: 'A cycle note', background: true }]).answer?.id, 'o7', 'a background line doesn\'t take it down');
  assert.equal(v([q7, q8, note, typed, { id: 'o8', at: 't5', from: 'owner', text: 'Yes', re: 8, picked: true }]).answer?.id, 'o7', 'a tap on Q8 is no word on Q7');
  const replied = v([q7, q8, note, typed, { id: 'r1', at: 't6', from: 'billion', text: 'Keeping Pantry.', replyTo: 'o7' }], false);
  assert.equal(replied.answer, null, 'replied: headFor keeps your words over the reply, by its replyTo');
  assert.equal(replied.said.replyTo, 'o7');
  assert.equal(leadOf(typed), 'Your answer to Q7 · Rename the Pantry tab to Stock?');
  assert.equal(leadOf({ re: 7 }), 'Your answer to Q7', 'an answer saved before reQ');
});

// Value: protects=an answer given while Vega is busy, and one whose turn ends with no line; fails_when=the reply to the message
// Vega was already on takes it down before Vega has read it (it flickers), it stays up for good after a turn that said nothing,
// or the question is matched by its number instead of its id; seam=state.now
test('view: an answer waiting behind Vega\'s turn stays up through that turn\'s reply, and goes once its own turn says nothing', () => {
  const q7 = { id: 'b7', at: '2026-11-28T09:00:00.000Z', from: 'billion', text: 'Rename the tab?', q: { id: 'q7', n: 7, status: 'answered', answer: 'Keep it', choices: ['Rename', 'Keep'] } };
  const msg = { id: 'o1', at: '2026-11-28T09:01:00.000Z', deliveredAt: '2026-11-28T09:01:00.000Z', from: 'owner', text: 'Fix the login bug' };
  const typed = { id: 'o7', at: '2026-11-28T09:02:00.000Z', from: 'owner', text: 'Keep it', re: 7, reQ: { id: 'q7', n: 7, about: 'Rename the tab?' }, undelivered: true };
  const reply = { id: 'r1', at: '2026-11-28T09:03:00.000Z', from: 'billion', text: 'Fixed.', replyTo: 'o1' };
  const v = (ms, working, now) => view({ connected: true, now, status: { running: true, working, currentRequest: null, pending: [] }, messages: ms });
  assert.equal(v([q7, msg, typed, reply], true).answer?.id, 'o7', 'still in the queue: the reply to the earlier message says nothing about it');
  const given = { ...typed, undelivered: undefined, deliveredAt: '2026-11-28T09:03:01.000Z' };
  assert.equal(v([q7, msg, given, reply], true).answer?.id, 'o7', 'typed in after that reply: the reply came before it');
  const early = { id: 'e1', at: '2026-11-28T09:03:30.000Z', from: 'billion', text: 'On it.' };
  assert.equal(v([q7, msg, given, reply, early], true).answer, null, 'a line of Vega\'s since it was typed in');
  const at = Date.parse(given.deliveredAt);
  assert.equal(v([q7, msg, given, reply], false, at + 5e3).answer?.id, 'o7', 'a moment after: Vega may not have started');
  assert.equal(v([q7, msg, given, reply], false, at + 60e3).answer, null, 'its turn over with no line: it goes');
  assert.equal(v([q7, msg, typed, reply], false).answer, null, 'undelivered with Vega at rest: stale');
  const twin = { id: 'b7b', at: '2026-11-28T09:01:30.000Z', from: 'billion', text: 'Another Q7', q: { id: 'q7b', n: 7, status: 'open', choices: ['Yes', 'No'] } };
  assert.equal(v([q7, twin, given], true).answer?.id, 'o7', 'the question by its id: another open Q7 doesn\'t hide it');
  const old = { id: 'old', at: '2026-11-28T09:04:00.000Z', from: 'owner', text: 'Keep it', re: 7 };
  assert.equal(leadOf(old, [q7, old]), 'Your answer to Q7 · Rename the tab?', 'an answer saved before reQ, named from the thread');
});

// Value: protects=a reply to a note, from the Bulletin: pinned while Vega works, led by the note; fails_when=it isn't pinned, or
// its box says only "You" with nothing of the note it is about; seam=none
test('view: a reply to a note given on the Bulletin is pinned while Billion works, led by the note', () => {
  const note = { id: 'b9', at: 't1', from: 'billion', text: 'Digest: nothing urgent.', note: { id: 'n9', num: 9, status: 'open', title: 'Email digest' } };
  const reply = { id: 'o9', at: 't2', deliveredAt: 't2', from: 'owner', text: 'Move the dentist to Wednesday', awaitsReply: true, reNote: { id: 'n9', num: 9, about: 'Email digest' } };
  const s = { running: true, working: true, currentRequest: 'o9', pending: ['o9'] };
  const now = view({ connected: true, status: s, messages: [note, reply] });
  assert.equal(now.pinned?.id, 'o9');
  assert.equal(now.working, true);
  assert.equal(now.answer, null, 'a note reply is a message: the pinned box, not an answer');
  assert.equal(leadOf(now.pinned), 'Your reply to note 9 · Email digest');
  const after = view({ connected: true, status: { running: true, currentRequest: null, pending: [] }, messages: [note, reply, { id: 'r9', at: 't3', from: 'billion', text: 'Asked them.', replyTo: 'o9' }] });
  assert.equal(after.said.replyTo, 'o9', 'the reply answers it: Home keeps it over the reply (headFor)');
  assert.equal(leadOf({ text: 'hi' }), '', 'a plain message has no lead');
});

// Value: protects=an answer typed on the Bulletin to an older question (not Vega's latest line) showing on Home as yours, while Vega
// works and over its reply, and a tap on one keeping today's moment; fails_when=view's answer is null because said is another line
// (11/28: "it doesn't show up on the chat page"), or the reply carries no replyTo, so Home shows it alone; seam=the scripted Vega
test('your own words on an older question: Home shows them while Billion works on them, and over its reply', async () => {
  await client.say('ask first');
  const first = await until(v => v.question && !v.working);
  await client.say('ask second');
  const second = await until(v => v.question && v.question.id !== first.question.id && !v.working);
  assert.notEqual(second.said.id, first.said.id, 'the question answered is not the latest line');
  assert.deepEqual(await client.say('Keep Pantry, it is shorter', { answers: first.question.id }), { ok: true });
  const working = await until(v => v.busy && v.answer?.text === 'Keep Pantry, it is shorter');
  assert.equal(working.answer.re, first.question.n);
  assert.equal(leadOf(working.answer), `Your answer to Q${first.question.n} · ${qAbout(first.said)}`, 'led by the question it answers');
  const done = await until(v => /^Keep Pantry, it is shorter: done/.test(v.said?.text ?? ''));
  assert.equal(done.answer, null, 'answered: the reply keeps your words over it now (home.js headFor), not view\'s answer');
  assert.equal(done.said.replyTo, working.answer.id, 'the reply answers your words');
  // A tap on the other question: a moment on Home, never held up; its reply answers no message of yours
  client.answer(second.question.id, 'Yes');
  const tapped = await until(v => /^Yes: done/.test(v.said?.text ?? ''));
  assert.equal(tapped.answer, null);
  assert.equal(tapped.said.replyTo, undefined);
});

test('a question answered in your own words goes to Billion and shows as yours; a dismissed one closes', async () => {
  await client.say('ask again');
  const asked = await until(v => v.question && !v.working);
  assert.deepEqual(await client.say('Show me the diff first', { answers: asked.question.id }), { ok: true });
  await until(v => !v.question && /^Show me the diff first: done/.test(v.said.text));
  const typed = client.state.messages.find(m => m.from === 'owner' && m.re === asked.question.n && m.text === 'Show me the diff first');
  assert.ok(typed);
  assert.equal(client.state.messages.findLast(m => m.from === 'billion' && /^Show me the diff first: done/.test(m.text)).replyTo, typed.id, 'the reply answers your words: Home keeps them over it');
  await client.say('ask once more');
  const third = await until(v => v.question && v.question.id !== asked.question.id && !v.working);
  client.dismiss(third.question.id);
  await until(v => !v.question);
  client.answer(third.question.id, 'Merge it');
  await new Promise(r => { const off = client.on(st => { if (st.error?.id === third.question.id) { queueMicrotask(() => off()); r(); } }); });
  assert.equal(client.state.error.text, 'That question is gone.');
});

test('the same send retried keeps its nonce and is taken once', async () => {
  const before = client.state.messages.length;
  await client.say('Only once', { nonce: 'n-1' });
  await client.say('Only once', { nonce: 'n-1' });
  await until(v => !v.working && v.said.text.includes('Only once'));
  assert.equal(client.state.messages.filter(m => m.text === 'Only once').length, 1);
  assert.ok(client.state.messages.length > before);
});

test('the thread and step logs are kept in the config dir; Billion\'s folder holds its charter', () => {
  const saved = JSON.parse(readFileSync(join(dir, 'chat.json'), 'utf8'));
  const reply = saved.find(m => m.from === 'billion' && m.workDetails?.length);
  assert.deepEqual(reply.workDetails.map(s => s.text), ['Reading the code', 'Running the tests']);
  assert.match(readFileSync(join(dir, 'billion', 'CHARTER.md'), 'utf8'), /tell_user/);
  assert.match(readFileSync(join(dir, 'billion', 'CLAUDE.md'), 'utf8'), /^@CHARTER\.md$/m);
  assert.ok(existsSync(join(dir, 'mcp', 'billion.json')));
});

test('a page from another origin gets no socket, and /mcp wants Billion\'s token', async () => {
  const foreign = socket('http://evil.example');
  await new Promise(r => { foreign.on('error', r); foreign.on('unexpected-response', r); });
  assert.notEqual(foreign.readyState, WebSocket.OPEN);
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tell_user', arguments: { text: 'hi' } } };
  const post = headers => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(call) });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ Authorization: 'Bearer nope' })).status, 401);
  const auth = { Authorization: `Bearer ${app.billion.token}` };
  assert.equal((await post({ ...auth, Origin: `http://127.0.0.1:${app.port}` })).status, 401, 'a browser carries an Origin');
  const list = await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) });
  assert.deepEqual((await list.json()).result.tools.map(t => t.name), ['tell_user', 'set_status', 'notify_user', 'show_email_draft', 'post_note', 'list_bulletin', 'drop_item', 'rank_questions', 'set_round_brief', 'release_bulletin', 'post_job', 'list_jobs', 'read_job', 'close_job', 'merge_quest', 'read_agent_screen', 'add_repo', 'give_user_file', 'set_next_wake']);
  const wake = await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'set_next_wake', arguments: { minutes: 7 } } }) });
  assert.match((await wake.json()).result.content[0].text, /next cycle is at/);
  assert.ok(Math.abs(app.wake.nextAt() - Date.now() - 7 * 60_000) < 5000, 'the server holds the next cycle');
});

test('notify_user checks its choices', () => {
  assert.match(app.chat.notifyUser('Pick', { choices: ['One'] }).error, /2 to 5/);
  assert.match(app.chat.notifyUser('Pick', { choices: ['A', 'B'], recommended: 'C' }).error, /one of choices/);
  assert.match(app.chat.notifyUser('  ').error, /empty/);
});

test('with Billion off, a message is refused and the status says not running', async () => {
  const off = seededDir();
  const quiet = await startServer({ skills: NO_SKILLS, configDir: off, port: 0, billion: false });
  try {
    assert.match(quiet.chat.userSays('Hello').error, /not running/);
    assert.equal(quiet.chat.status().running, false);
  } finally { await quiet.close(); rmSync(off, { recursive: true, force: true }); }
});

// --- Pure pieces of the server, checked without the pty

// A stand-in for startBillion's object, as createChat takes it: a queue send() fills and cancel() empties
const stubBillion = () => {
  const q = [];
  return { running: true, working: false, q, send(text, { key, onDeliver } = {}) { q.push({ text, key, onDeliver }); return true; }, cancel(k) { const i = q.findIndex(e => e.key === k); if (i < 0) return false; q.splice(i, 1); return true; } };
};
const tmpChat = () => mkdtempSync(join(tmpdir(), 'star-quest-chat-'));

// Value: protects=the trust-dialog answer and the at-rest output filter; fails_when=the server presses Enter on "No, exit" (Claude Code quits) or a spinner tick counts as Vega working; why_new=trustDialogKey/isRealOutput had no test, the fake Vega never shows the dialog; seam=none; no_claim=that Claude Code's real dialog renders in this exact text
test('trust dialog: Enter on Yes, Ctrl-N off No, nothing otherwise; only real text counts as output', () => {
  const yes = '❯ Yes, I trust this folder', no = '  No, exit';
  assert.equal(trustDialogKey(`Do you trust the files in this folder?\n${yes}\n${no}`), '\r');
  assert.equal(trustDialogKey('Do you trust the files?\n  Yes, I trust this folder\n❯ No, exit'), '\x0e');
  assert.equal(trustDialogKey('  Yes, I trust this folder\n  No, exit'), null, 'no cursor, no key');
  assert.equal(trustDialogKey(`${yes}\n`), null, 'half a dialog is not the dialog');
  assert.equal(trustDialogKey('❯ Fix the login bug'), null);
  for (const t of ['⠋', '...', '────────', '12;3H', 'ab', '|/-\\']) assert.equal(isRealOutput(t), false, t);
  for (const t of ['Working on it', 'Reading the code']) assert.equal(isRealOutput(t), true, t);
  const first = claudeCommand({ dir: '/nowhere', mcpConfig: '/c.json', created: true, model: 'haiku' });
  assert.deepEqual(first.args.slice(0, 6), ['--mcp-config', '/c.json', '--dangerously-skip-permissions', '--chrome', '--model', 'haiku']);
  // --mcp-config takes every value up to the next flag: with no model the prompt must still not follow it
  const plain = claudeCommand({ dir: '/nowhere', mcpConfig: '/c.json', created: true, model: '' });
  assert.deepEqual(plain.args.slice(0, 4), ['--mcp-config', '/c.json', '--dangerously-skip-permissions', '--chrome']);
  assert.equal(plain.args.length, 5);
  assert.match(plain.args[4], /first run/);
  assert.ok(!first.args.includes('--continue'), 'a first run has nothing to continue');
  assert.match(first.args.at(-1), /first run/);
});

test('claudeCommand: the first-run prompt until STATE.md says "Status: introduction done"', t => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-cmd-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prompt = created => claudeCommand({ dir, mcpConfig: '/c.json', created, model: '', env: { PATH: '' } }).args.at(-1);
  assert.match(prompt(true), /first run/);
  assert.match(prompt(true), /Voice on this computer: Home's mic is not set up, Read aloud is not\./, 'a fresh config dir: no voice');
  assert.match(prompt(false), /first run/, 'an existing desk with no STATE.md');
  writeFileSync(join(dir, 'STATE.md'), '# State\n\nStatus: introduction not finished\n');
  assert.match(prompt(false), /first run/, 'an existing desk, introduction incomplete');
  writeFileSync(join(dir, 'STATE.md'), '# State\n\nStatus: introduction done\n\nPlan: ...\n');
  // Value: protects=a restarted Vega runs a cycle at once (wake.js counts its pace from the start); fails_when=the restart prompt goes back to waiting for the user; why_new=only /restarted/ was checked; seam=none; no_claim=Claude following it (prompt bytes only)
  assert.match(prompt(false), /restarted.*operating cycle/);
});

// Value: protects=Claude in Chrome for Vega, on a fresh and a resumed start, and only for Vega; fails_when=--chrome is dropped from either launch or a worker gets the shared browser; why_new=nothing asserted --chrome; seam=HOME (where hasConversation looks for transcripts); no_claim=that Claude Code connects to the extension
test('--chrome: Billion has it fresh and resumed, a worker does not', t => {
  const home = mkdtempSync(join(tmpdir(), 'sq-home-')), dir = mkdtempSync(join(tmpdir(), 'sq-desk-'));
  const oldHome = process.env.HOME;
  t.after(() => { process.env.HOME = oldHome; rmSync(home, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); });
  process.env.HOME = home;
  const fresh = claudeCommand({ dir, mcpConfig: '/c.json', created: false, model: '' });
  assert.ok(fresh.args.includes('--chrome') && !fresh.args.includes('--continue'));
  const key = realpathSync(dir).replace(/[^a-zA-Z0-9]/g, '-');
  mkdirSync(join(home, '.claude', 'projects', key), { recursive: true });
  writeFileSync(join(home, '.claude', 'projects', key, 'a.jsonl'), '');
  const resumed = claudeCommand({ dir, mcpConfig: '/c.json', created: false, model: '' });
  assert.ok(resumed.args.includes('--continue'), 'the transcript is seen');
  assert.ok(resumed.args.includes('--chrome'));
  assert.ok(!claudeWorker({ prompt: 'Quest: x', model: '', mcpConfig: '/w.json' }).args.includes('--chrome'));
});

// Value: protects=the socket's origin check (Vega runs without permission prompts); fails_when=a DNS-rebound name, a LAN name, another port or a missing Origin gets a socket; why_new=home.test only tried one foreign origin; seam=none; no_claim=TLS or proxy setups
test('fromOwnPage: this host on this machine only', () => {
  const req = (origin, host) => ({ headers: { ...(origin ? { origin } : {}), host } });
  assert.equal(fromOwnPage(req('http://127.0.0.1:7077', '127.0.0.1:7077')), true);
  assert.equal(fromOwnPage(req('http://localhost:7077', 'localhost:7077')), true);
  assert.equal(fromOwnPage(req('http://[::1]:7077', '[::1]:7077')), true);
  assert.equal(fromOwnPage(req('http://evil.example:7077', 'evil.example:7077')), false, 'DNS rebinding');
  assert.equal(fromOwnPage(req('http://127.0.0.1:9999', '127.0.0.1:7077')), false, 'another port');
  assert.equal(fromOwnPage(req(null, '127.0.0.1:7077')), false, 'no Origin');
  assert.equal(fromOwnPage(req('http://mybox.lan:7077', 'mybox.lan:7077')), false, 'a LAN name');
});

// Value: protects=the thread surviving a restart and a queued message reaching the new Vega; fails_when=chat.json is not reloaded, requeue skips or double-sends, or a message queued before the restart can no longer be withdrawn; why_new=no test restarted the chat; seam=none (createChat's billion argument); no_claim=a real pty restart
test('chat.json: a restart keeps the thread, requeues what was never typed, and it can still be withdrawn', () => {
  const d = tmpChat();
  try {
    const b1 = stubBillion();
    const one = createChat({ configDir: d, billion: () => b1 });
    const sent = one.userSays('Typed');
    b1.q.shift().onDeliver();
    const later = one.userSays('Later');
    const never = one.userSays('Never mind');
    // Restarted: the old queue went with the old Vega
    const b2 = stubBillion();
    const two = createChat({ configDir: d, billion: () => b2 });
    assert.deepEqual(two.messages().map(m => m.text), ['Typed', 'Later', 'Never mind']);
    const b3 = stubBillion();
    const gone = createChat({ configDir: d, billion: () => b3 });
    assert.deepEqual(gone.cancel(never.id), { ok: true }, 'queued before the restart, in no queue: still withdrawn');
    const three = createChat({ configDir: d, billion: () => b2 });
    three.requeue();
    assert.deepEqual(b2.q.map(e => [e.text, e.key]), [[`${PREFIX} Later`, later.id]], 'the typed one and the withdrawn one are not sent again');
    b2.q.shift().onDeliver();
    const saved = JSON.parse(readFileSync(join(d, 'chat.json'), 'utf8')).find(m => m.id === later.id);
    assert.ok(saved.deliveredAt && !saved.queued);
    assert.deepEqual(three.cancel(sent.id), { delivered: true, error: 'Already sent to Vega.' });
    assert.deepEqual(three.cancel('nope'), { error: 'That message is gone.' });
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=which user message a tell_user answers and set_status's limits and step log; fails_when=a short or unknown reply_to answers the oldest anyway, a queued (unread) message gets answered, a 141-char or non-string status is taken, or a repeated status doubles a step; why_new=the fake Vega never passes reply_to or a bad status; seam=none; no_claim=the MCP schema's maxLength is enforced by Claude Code
test('tell_user binds to reply_to or the oldest read message; set_status checks its text and logs steps once', () => {
  const d = tmpChat();
  try {
    const b = stubBillion();
    const chat = createChat({ configDir: d, billion: () => b });
    const a = chat.userSays('A'), bb = chat.userSays('B');
    b.q.splice(0).forEach(e => e.onDeliver());
    chat.userSays('C'); // still queued: Vega hasn't read it
    assert.equal(chat.setStatus(5).error, 'text must be a string ("" clears it).');
    assert.match(chat.setStatus('x'.repeat(MAX_STATUS_CHARS + 1)).error, /keep it to 140/);
    assert.deepEqual(chat.setStatus('Reading'), { ok: true, cleared: false });
    chat.setStatus('  Reading  ');
    assert.deepEqual(chat.messages().find(m => m.id === a.id).workDetails.map(s => s.text), ['Reading'], 'a step on the oldest read message, once');
    assert.equal(chat.status().text, 'Reading');
    assert.equal(chat.status(Date.now() + STATUS_TTL_MS + 1).text, '', 'the status fades');
    assert.deepEqual(chat.setStatus(''), { ok: true, cleared: true });
    const reply = () => chat.messages().at(-1);
    assert.match(chat.tellUser('x', 'abc').note, /matched no message/, 'under 8 characters answers none');
    assert.equal(reply().replyTo, undefined);
    assert.match(chat.tellUser('x', 'ffffffff').note, /matched no message/);
    assert.deepEqual(chat.tellUser('For B', `#${bb.id.slice(0, 8)}`), { ok: true });
    assert.equal(reply().replyTo, bb.id);
    chat.tellUser('For A');
    assert.equal(reply().replyTo, a.id);
    assert.deepEqual(reply().workDetails.map(s => s.text), ['Reading'], 'the reply carries its step log');
    chat.tellUser('Nothing left');
    assert.equal(reply().replyTo, undefined, 'the queued one is not answered');
    assert.match(chat.tellUser('x'.repeat(3001)).error, /under 3000/);
    assert.equal(chat.tellUser('  ').error, 'The message is empty.');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=Home's Terminal-tool dot; fails_when=it shows while Vega is at rest, on a queued (unread) message, or before 3 minutes of nothing on its screen; seam=stubBillion's quietFor
test('quiet: Billion on a read message with no real output for 3 minutes, and only then', () => {
  const d = tmpChat();
  try {
    const b = stubBillion();
    b.quietFor = QUIET_MS;
    const chat = createChat({ configDir: d, billion: () => b });
    assert.equal(chat.status().quiet, false, 'at rest');
    chat.userSays('A');
    assert.equal(chat.status().quiet, false, 'queued, not read yet');
    b.q.splice(0).forEach(e => e.onDeliver());
    assert.equal(chat.status().quiet, true);
    b.quietFor = QUIET_MS - 1;
    assert.equal(chat.status().quiet, false, 'something on its screen lately');
    b.quietFor = QUIET_MS;
    chat.tellUser('Done');
    assert.equal(chat.status().quiet, false, 'answered');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=Home's box during Vega's own work (a cycle, a review); fails_when=activity is missing while Vega works with no
// message of the user's, shows a status from an earlier turn, outlives the turn, stays up over a line Vega said, or shows while the
// user's message is pinned (its steps go there); seam=stubBillion's working/turnAt; no_claim=the box's look (test/home-own-work.test.js)
test('activity: Billion\'s latest status of this turn while it works on its own, and only then', async () => {
  const d = tmpChat();
  try {
    const b = stubBillion(), t0 = Date.now() - 60_000;
    const chat = createChat({ configDir: d, billion: () => b });
    chat.setStatus('Left over', t0 - 1000);
    assert.equal(chat.status().activity, null, 'at rest');
    Object.assign(b, { working: true, turnAt: t0 });
    assert.deepEqual(chat.status().activity, { text: 'Working on something for you', at: new Date(t0).toISOString() }, 'no status this turn yet: the earlier one is stale, and no reason was given');
    b.turnReason = 'Checking on the quests';
    assert.equal(chat.status().activity.text, 'Checking on the quests', 'the reason the server started the turn, until a status');
    chat.setStatus('Reviewing the terminal link', t0 + 5000);
    assert.deepEqual(chat.status().activity, { text: 'Reviewing the terminal link', at: new Date(t0 + 5000).toISOString() });
    chat.userSays('Is it done?');
    assert.equal(chat.status().activity.text, 'Reviewing the terminal link', 'a queued message is not pinned: still its own work');
    chat.setStatus('Trying it on a test copy', t0 + 9000);
    assert.equal(chat.status().activity.text, 'Trying it on a test copy');
    const asked = chat.messages().at(-1);
    assert.deepEqual(asked.workDetails, undefined, 'its own statuses stay out of the queued message\'s step log');
    b.working = false;
    assert.equal(chat.status().activity, null, 'the turn ended');
    // The next turn is the user's message: pinned, so no activity; its statuses go to its log
    b.q.splice(0).forEach(e => e.onDeliver());
    Object.assign(b, { working: true, turnAt: Date.now() + 1 });
    assert.equal(chat.status().activity, null, 'the user\'s message is pinned');
    // A cycle in which Vega speaks: the line stays up, no status over it
    chat.tellUser('Yes, done.');
    b.working = false;
    await new Promise(r => setTimeout(r, 5));
    Object.assign(b, { working: true, turnAt: Date.now() });
    assert.equal(chat.status().activity?.text, 'Checking on the quests', 'a new turn of its own');
    await new Promise(r => setTimeout(r, 5));
    chat.tellUser('I merged the terminal link.');
    chat.setStatus('Checking the next quest');
    assert.equal(chat.status().activity, null, 'it spoke this turn: its line shows, not a status');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=the JSON-RPC edges of /mcp; fails_when=a notification gets a reply (or no 202), an unknown tool or method is not an error, or a tool's refusal is not isError; why_new=only tools/list and tools/call happy paths ran; seam=none; no_claim=full MCP spec conformance
test('handleMcpMessage: initialize, ping, notifications, unknown tool and method, a refused call', async () => {
  const chat = { setStatus: () => ({ error: 'nope' }) };
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, chat).result.protocolVersion, '2025-03-26');
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, chat), null);
  assert.equal(handleMcpMessage(null, chat), null);
  assert.deepEqual(handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'ping' }, chat).result, {});
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'toString' } }, chat).error.code, -32602);
  assert.equal(handleMcpMessage({ jsonrpc: '2.0', id: 4, method: 'resources/list' }, chat).error.code, -32601);
  assert.deepEqual(handleMcpMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'set_status', arguments: { text: 1 } } }, chat).result, { content: [{ type: 'text', text: 'nope' }], isError: true });
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` };
  const note = await fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: auth, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  assert.equal(note.status, 202);
  assert.equal((await fetch(`http://127.0.0.1:${app.port}/mcp`)).status, 405, 'no SSE stream');
});

// Value: protects=a numbered trust dialog still answered; fails_when=Claude Code numbers its options and Vega sits at the dialog for good; why_new=the test above covers the unnumbered drawing only; seam=none; no_claim=which drawing the installed Claude Code shows
test('trust dialog: numbered options are answered too', () => {
  assert.equal(trustDialogKey('Do you trust the files in this folder?\n❯ 1. Yes, I trust this folder\n  2. No, exit'), '\r');
  assert.equal(trustDialogKey('  1. Yes, I trust this folder\n❯ 2. No, exit'), '\x0e');
});

// Value: protects=Home learning Vega stopped, and its credential going with it; fails_when=a dead Vega still reads as running, its token file stays on disk, or a message sent meanwhile is refused or lost; why_new=only a clean stop() was covered, never Vega exiting by itself; seam=none; no_claim=what a real Claude Code exit looks like
test('Billion exiting by itself: status says down and when it restarts, a message waits in the queue, its credential file is gone', async () => {
  const off = seededDir();
  const quick = await startServer({ skills: NO_SKILLS, configDir: off, port: 0, billion: { command: () => ({ file: process.execPath, args: ['-e', 'console.log("Vega here, leaving"); setTimeout(() => {}, 200)'] }), idleMs: 100, backoffMs: [60_000] } });
  try {
    for (let i = 0; i < 50 && quick.billion.running; i++) await new Promise(r => setTimeout(r, 100));
    const s = quick.chat.status();
    assert.equal(s.running, false);
    assert.ok(s.down && s.down.restartAt > Date.now() + 50_000, 'down, coming back after the first wait');
    const r = quick.chat.userSays('Still there?');
    assert.ok(r.ok, 'kept for the next run');
    assert.equal(quick.chat.messages().find(m => m.id === r.id).queued, true);
    assert.deepEqual(quick.chat.status().pending, [r.id]);
    assert.ok(!existsSync(join(off, 'mcp', 'billion.json')));
  } finally { await quick.close(); rmSync(off, { recursive: true, force: true }); }
});

// Value: protects=start-up with a damaged thread file, and Home's route; fails_when=a corrupt chat.json crashes the server, or /flow.html stops sending the chat flow to the real Home; why_new=neither path had a test; seam=none; no_claim=recovery of the damaged file's content (it starts empty)
test('a corrupt chat.json starts an empty thread; /flow.html goes to Home but the Bulletin flow stays a mock', async () => {
  const bad = mkdtempSync(join(tmpdir(), 'star-quest-bad-'));
  writeFileSync(join(bad, 'chat.json'), '{not json');
  const s = await startServer({ skills: NO_SKILLS, configDir: bad, port: 0, billion: false });
  try {
    assert.deepEqual(s.chat.messages(), []);
    const flow = await fetch(`http://127.0.0.1:${s.port}/flow.html`, { redirect: 'manual', headers: { cookie: s.cookie } });
    assert.equal(flow.status, 302);
    assert.equal(flow.headers.get('location'), '/');
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/flow.html?flow=briefing`, { headers: { cookie: s.cookie } })).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${s.port}/`, { headers: { cookie: s.cookie } })).status, 200);
  } finally { await s.close(); rmSync(bad, { recursive: true, force: true }); }
});

// Value: protects=Vega never listening off this machine; fails_when=HOST=0.0.0.0 or a LAN address puts a permission-free agent, or the saved thread, behind header-only checks; why_new=nothing tried a non-loopback HOST; seam=none; no_claim=other local users (headers can be forged on loopback)
test('a non-loopback HOST is refused, with Billion on or off', async () => {
  const d = mkdtempSync(join(tmpdir(), 'star-quest-host-'));
  try {
    await assert.rejects(startServer({ skills: NO_SKILLS, configDir: d, port: 0, host: '0.0.0.0', billion: { command: fakeBillion } }), /on the network/);
    await assert.rejects(startServer({ skills: NO_SKILLS, configDir: d, port: 0, host: '192.168.1.5', billion: false }), /on the network/);
    const local = await startServer({ skills: NO_SKILLS, configDir: d, port: 0, host: '::1', billion: false });
    await local.close();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=the paste staying a paste, and a long message reaching Vega as one turn; fails_when=ESC[201~ in the user's text ends the bracketed paste and types keystrokes, or a line over 200 characters is split into turns; why_new=every other message is short and plain; seam=none; no_claim=how Claude Code itself parses pastes
test('control characters are stripped and a long message arrives whole as one turn', async () => {
  const long = 'x'.repeat(450);
  await client.say(`a\x1b[201~\rb ${long}`);
  const v = await until(v => !v.working && v.said.replyTo && v.said.text.includes('a[201~b x'));
  assert.ok(app.billion.running);
  const turns = client.state.messages.filter(m => m.from === 'billion' && m.replyTo === v.said.replyTo);
  assert.equal(turns.length, 1);
});

// Value: protects=open questions and live requests surviving the thread cap, and a request Vega never answered letting go; fails_when=the cap drops an open question or a waiting message, or an hour-old unanswered message takes the next tell_user; why_new=neither the cap nor the age-out had a test; seam=none; no_claim=the cap's exact size
test('the thread keeps open questions and live requests over its cap; an hour-old unanswered request takes no reply', () => {
  const d = tmpChat();
  try {
    const old = new Date(Date.now() - 2 * 3600e3).toISOString(), now = new Date().toISOString();
    const seed = [
      { id: 'stale-0000', at: old, deliveredAt: old, from: 'owner', text: 'never answered', awaitsReply: true },
      { id: 'q', at: old, from: 'billion', text: 'Q?', q: { id: 'q1', n: 1, status: 'open' } },
      { id: 'live-0000', at: now, deliveredAt: now, from: 'owner', text: 'waiting', awaitsReply: true },
      ...Array.from({ length: 505 }, (_, i) => ({ id: `m${i}`, at: old, from: 'billion', text: `line ${i}` })),
    ];
    writeFileSync(join(d, 'chat.json'), JSON.stringify(seed));
    const chat = createChat({ configDir: d, billion: stubBillion });
    assert.deepEqual(chat.status().pending, ['live-0000']);
    chat.tellUser('Done');
    const kept = chat.messages();
    assert.equal(kept.length, 500);
    assert.ok(kept.some(m => m.id === 'q'), 'the open question stays');
    assert.ok(!kept.some(m => m.id === 'stale-0000'), 'the stale request no longer holds a place');
    assert.equal(kept.at(-1).replyTo, 'live-0000');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// Value: protects=the per-start secret that gates the page, its files and the socket (Vega runs without permission prompts); fails_when=a process that forges Origin/Host, or holds an old start's cookie, gets the page or a socket, or the token stays in the address bar; why_new=headers alone were the only gate; seam=none; no_claim=a process that reads the user's terminal or browser profile
test('the printed link\'s token: ?t= becomes a cookie, and nothing opens without it', async () => {
  const d = mkdtempSync(join(tmpdir(), 'star-quest-token-'));
  const opens = (s, cookie, origin = `http://127.0.0.1:${s.port}`) => new Promise(ok => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/`, { origin, ...(cookie ? { headers: { cookie } } : {}) });
    ws.on('open', () => { ws.close(); ok(true); });
    ws.on('error', () => ok(false));
  });
  let s = await startServer({ skills: NO_SKILLS, configDir: d, port: 0, billion: false });
  try {
    const base = `http://127.0.0.1:${s.port}`;
    const t = new URL(s.url).searchParams.get('t');
    assert.equal(Buffer.from(t, 'base64url').length, 32);
    const none = await fetch(`${base}/`);
    assert.equal(none.status, 401);
    assert.match(await none.text(), /Open Star Quest from the link printed when it started\./);
    assert.equal((await fetch(`${base}/billion.js`)).status, 401, 'no static file either');
    assert.equal(await opens(s), false, 'no cookie, no socket');
    assert.equal((await fetch(`${base}/?t=wrong`, { redirect: 'manual' })).status, 401);
    assert.equal((await fetch(`${base}/`, { headers: { cookie: `${s.cookie.split('=')[0]}=wrong` } })).status, 401);
    assert.equal(await opens(s, `${s.cookie.split('=')[0]}=wrong`), false);

    const { get } = await import('http'); // raw paths: fetch would normalise them first
    const location = path => new Promise(ok => get({ host: '127.0.0.1', port: s.port, path, agent: false }, res => { res.resume(); ok(res.headers.location); }));
    assert.equal(await location(`/.//evil.example/?t=${t}`), '/evil.example/', 'never an open redirect');
    assert.equal((await fetch(`${base}/?t=wrong`, { redirect: 'manual', headers: { cookie: s.cookie } })).status, 401, 'a good cookie doesn\'t excuse a bad link');
    const got = await fetch(`${base}/flow.html?flow=briefing&t=${t}`, { redirect: 'manual' });
    assert.equal(got.status, 302);
    assert.equal(got.headers.get('location'), '/flow.html?flow=briefing', 'the token leaves the address bar');
    const set = got.headers.get('set-cookie');
    assert.match(set, new RegExp(`^${s.cookie.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')};`));
    assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/); assert.match(set, /Path=\//);
    assert.equal((await fetch(`${base}/`, { headers: { cookie: `other=1; ${s.cookie}` } })).status, 200);
    assert.equal(await opens(s, s.cookie), true);
    assert.equal(await opens(s, s.cookie, 'http://evil.example'), false, 'the cookie is in addition to the origin check');

    const old = s.cookie.split('=')[1];
    const port = s.port;
    await s.close();
    s = await startServer({ skills: NO_SKILLS, configDir: d, port, billion: false });
    assert.notEqual(new URL(s.url).searchParams.get('t'), old);
    // a fresh connection: fetch's pooled one died with the old server
    assert.equal(await new Promise(ok => get(`${base}/`, { agent: false, headers: { cookie: `${s.cookie.split('=')[0]}=${old}` } }, res => { res.resume(); ok(res.statusCode); })), 401, 'a restart retires the old cookie');
    assert.equal(await opens(s, `${s.cookie.split('=')[0]}=${old}`), false);
  } finally { await s.close(); rmSync(d, { recursive: true, force: true }); }
});
