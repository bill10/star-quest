// Home takes up a message of yours it didn't send itself: an answer, a choice, a note's reply, an email draft's Send or
// Done given on the Bulletin. Home opens on it as on a send of its own: your box carries it, led by what it answers, and
// Vega's box shows the status until Vega's reply. The rule (public/billion.js sentElsewhere) on made-up threads, then the
// whole path over the socket: what the Bulletin sends, the thread and the status a Home opened after it gets. No Claude usage.
// protects: "I answered Q192 on the Bulletin and Home still shows my last message, and Vega's status doesn't change" (user 12/14)
// fails_when: a Bulletin answer, choice, note reply, email Send or Done is in the thread but sentElsewhere doesn't return it
//   to a Home that opens after it while Vega works on it; or it still returns it once Vega's reply is in; or a reply to
//   another message of yours, a mid-turn or background line counts as its reply; or an old one, or one the server settled,
//   is taken up
// seam=public/billion.js sentElsewhere, logRows; server/chat.js answer(), userSays(); server/bulletin.js done(); public/home.js takeUp
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { connect, logRows, sentElsewhere, RECENT_OWN_MS } from '../public/billion.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';

const NOW = Date.parse('2026-12-14T22:10:00Z');
const at = min => new Date(NOW + min * 60e3).toISOString();
const vega = (id, min, more = {}) => ({ id, at: at(min), from: 'billion', text: `line ${id}`, ...more });
const you = (id, min, more = {}) => ({ id, at: at(min), from: 'owner', text: `words ${id}`, ...more });
const taken = (rows, seen = null, o = {}) => sentElsewhere(rows, seen, { now: NOW, ...o })?.id ?? null;

test('sentElsewhere: your newest message until Vega answers it', () => {
  const answer = you('o2', -1, { re: 192, reQ: { id: 'q192', n: 192, about: 'Which day for the team lunch?' }, picked: true });
  assert.equal(taken([vega('a1', -5), answer]), 'o2', 'nothing of Vega\'s since: it is taken up');
  assert.equal(taken([vega('a1', -5), answer, vega('a2', 0)]), null, 'a tapped choice\'s reply is bound to nothing, and answers it');
  assert.equal(taken([vega('a1', -5), answer, vega('a2', 0, { replyTo: 'o2' })]), null, 'a reply bound to it answers it');
  // Typed while Vega was still on your last message: that message's reply lands after it, and answers only that one
  const note = you('o1', -3, { awaitsReply: true, reNote: { id: 'n1', num: 1, about: 'Merged PR #58' } });
  assert.equal(taken([vega('a1', -5), note, answer, vega('a2', 0, { replyTo: 'o1' })]), 'o2');
  assert.equal(taken([answer, vega('a2', 0, { background: true }), vega('a3', 0, { midTurn: true, replyTo: 'o1' }), vega('a4', 0, { notice: true }), vega('a5', 0, { screen: true })]), 'o2',
    'a background line, a mid-turn line, a notice and a screen are no reply');
  assert.equal(taken([vega('a1', -5)]), null, 'none of yours');
});

test('sentElsewhere: each new one once, and only while it waits or was given minutes ago', () => {
  const asked = you('o1', -70, { awaitsReply: true });
  const rows = [vega('a1', -90), asked];
  assert.equal(taken(rows, new Set(['o1'])), null, 'seen already: never twice');
  assert.equal(taken(rows), null, `given over ${RECENT_OWN_MS / 60e3} minutes before Home opened: not waited on`);
  assert.equal(taken(rows, new Set()), null, 'nor when it first comes in hours late (a page woken from sleep)');
  assert.equal(taken(rows, null, { pending: ['o1'] }), 'o1', 'unless the server says it still waits for its reply');
  assert.equal(taken([vega('a1', -90), you('o1', -70, { awaitsReply: true, queued: true })]), 'o1', 'or it is still in the queue');
  assert.equal(taken([vega('a1', -90), you('o1', -70, { re: 3, undelivered: true })]), 'o1', 'or not yet typed into Vega\'s terminal');
  assert.equal(taken([vega('a1', -90), you('o1', -2, { re: 3 })]), 'o1', 'an answer given just now');
  assert.equal(taken([vega('a1', -90), you('o1', -2, { re: 3 })], new Set()), 'o1', 'and as it comes in');
  // One turn took two messages and replied once, bound to the first: the second is settled (no longer awaits a reply)
  const two = [you('o1', -3, { awaitsReply: false }), you('o2', -2, { awaitsReply: false }), vega('a2', -1, { replyTo: 'o1' })];
  assert.equal(taken(two), null, 'a message the server settled is not taken up');
  assert.equal(taken([vega('a1', -9), you('o1', -2, { awaitsReply: false, cancelled: true })]), null, 'nor a withdrawn one');
});

// Value: protects=the 12/14 report end to end on the server: each way the Bulletin sends something reaches the thread a Home
// opened after it reads, as the message it takes up, while Vega works on it, and is let go once Vega's reply is in;
// fails_when=a Bulletin path adds no message of the user's, one Home's rule doesn't take up, or Vega's status never says
// working while it waits; seam=the socket, server/chat.js, server/bulletin.js, the scripted Vega in a pty
test('the Bulletin\'s answers over the socket: a Home opened after each takes it up while Vega works, then lets it go', async () => {
  process.env.FAKE_STEP_MS = '600';
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const client = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } }) });
  const until = (ok, what, ms = 15000) => new Promise((resolve, reject) => {
    if (ok(client.state)) return resolve(client.state);
    const t = setTimeout(() => { off(); reject(new Error(`timed out: ${what}`)); }, ms);
    const off = client.on(s => { if (ok(s)) { clearTimeout(t); queueMicrotask(() => off()); resolve(s); } });
  });
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  // What a Home opening now takes up (seen: null), as the page passes Vega's state
  const homeTakes = s => sentElsewhere(logRows(s.messages), null, { pending: s.status.pending });
  const item = (s, pick) => s.bulletin.current.items.find(i => i.status === 'open' && pick(i));
  // One send from the Bulletin: Home takes up the user's message it made, while Vega works on it, until Vega's reply
  async function sent(what, send, check) {
    const before = client.state.messages.length;
    await send();
    const s = await until(s => s.messages.slice(before).some(m => m.from === 'owner'), `${what}: in the thread`);
    const mine = s.messages.slice(before).find(m => m.from === 'owner');
    check(mine);
    assert.equal(homeTakes(s)?.id, mine.id, `${what}: Home takes it up`);
    await until(s => s.status.working && homeTakes(s)?.id === mine.id, `${what}: Vega's status says working while Home shows it`);
    await until(s => !s.status.working && s.messages.slice(before).some(m => m.from === 'billion'), `${what}: Vega's reply`);
    assert.equal(homeTakes(client.state), null, `${what}: let go once Vega replied`);
  }
  try {
    await until(s => s.bulletin && s.status.running, 'the bulletin and Vega');
    await mcp('notify_user', { text: 'Which day for the team lunch?', project: 'Team', choices: ['Tuesday', 'Friday'], recommended: 'Friday' });
    await mcp('notify_user', { text: 'Rename the sample board to Garden?', project: 'Team', choices: ['Rename', 'Keep it'] });
    await mcp('notify_user', { text: 'Archive the old sample notes?', project: 'Team' });
    await mcp('post_note', { text: 'The sample site moved to its new host.', project: 'Team', title: 'Site move' });
    await mcp('show_email_draft', { draft_id: 'd-1', draft: { to: 'Sam Example', subject: 'Lunch', body: 'Friday works for me.' }, text: 'I drafted a reply.' });
    const s = await until(s => s.bulletin.current.items.filter(i => i.status === 'open').length === 5, 'five open items');
    const lunch = item(s, i => i.text.startsWith('Which day')), rename = item(s, i => i.text.startsWith('Rename')), archive = item(s, i => i.text.startsWith('Archive'));
    const note = item(s, i => i.kind === 'note'), mail = s.messages.find(m => m.q?.email).q;

    await sent('a choice', () => client.answer(lunch.id, 'Friday'), m => assert.deepEqual([m.text, m.re, m.picked], ['Friday', lunch.n, true]));
    await sent('typed words', () => client.say('Rename it to Garden Plot', { answers: rename.id }), m => assert.deepEqual([m.text, m.reQ.n, m.picked], ['Rename it to Garden Plot', rename.n, undefined]));
    await sent('a note\'s reply', () => client.say('Thanks, check the redirects', { answers: note.id }), m => assert.deepEqual([m.text, m.reNote.num, m.awaitsReply], ['Thanks, check the redirects', note.num, true]));
    await sent('an email draft\'s Send', () => client.answer(mail.id, 'Send'), m => assert.deepEqual([m.text, m.reQ.about], ['Send', 'Email to Sam Example: Lunch']));
    await sent('Done', () => client.done([archive.id]), m => assert.deepEqual([m.text, m.done], ['Done', true]));
  } finally {
    client.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
