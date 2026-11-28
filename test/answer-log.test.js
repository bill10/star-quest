// An answer to a question goes in the Log at the time it was given, led by what it answers: a tapped choice (on Home or
// the Bulletin), the Bulletin's Done, an email draft's Send / Not now / Send with edits, and a typed answer alike. The
// line typed into Vega's terminal is the one it always was, sent once, and the entry awaits no reply. No Claude usage.
// protects: "if I answer your question on the bulletin by pick a choice, the log doesn't show the question at all but only your answer" (user 11/25)
// fails_when: a tapped answer adds no message of the user's, or adds one without reQ (the question's number and line), or
//   Vega's terminal is sent the answer twice, or the entry awaits a reply; or the Log (logRows) shows no entry of the
//   user's for a question answered by a tap before this change, or throws on such a thread
// seam=server/chat.js answer(); public/billion.js logRows, qAbout
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createChat, PREFIX } from '../server/chat.js';
import { createBulletin } from '../server/bulletin.js';
import { handleMcpMessage } from '../server/mcp.js';
import { logRows, qAbout, view } from '../public/billion.js';

const stubBillion = () => {
  const q = [];
  return { running: true, working: false, q, send(text) { q.push(text); return true; }, cancel: () => false };
};
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-answer-log-'));
  const b = stubBillion();
  let bulletin;
  const chat = createChat({ configDir: dir, billion: () => b, onQuestion: q => bulletin?.sync(q) });
  bulletin = createBulletin({ configDir: dir, chat, billion: () => b, times: 'billion' });
  const call = (name, args) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, chat, bulletin).result;
  return { b, chat, bulletin, call, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const Q60 = 'Acme: did you sign the contract, and is it still running? It decides whether the contract gets its own row in the money plan.';
const DRAFT = { draft_id: 'r-1', draft: { to: 'Ms. Alder', subject: 'Re: The river trip', body: 'Hello, the form comes Monday.' }, text: 'I drafted an answer.' };
const qOf = (chat, n) => chat.messages().find(m => m.q?.n === n).q;
const own = chat => chat.messages().at(-1);

test('chat.answer: a tapped choice, a typed answer, Done and an email draft each leave an entry of the user\'s led by the question', () => {
  const s = setup();
  try {
    s.bulletin.notify(Q60, { choices: ['Signed, still running', 'Not signed'] }); // Q1
    s.bulletin.notify('Book the dentist?', { choices: ['Tuesday', 'Thursday'] }); // Q2
    s.bulletin.notify('Clean up the old worktrees?'); // Q3
    s.call('show_email_draft', DRAFT); // Q4
    s.call('show_email_draft', { ...DRAFT, draft_id: 'r-2' }); // Q5
    s.call('show_email_draft', { ...DRAFT, draft_id: 'r-3' }); // Q6
    const about = 'Acme: did you sign the contract, and is it still running?';

    // Tapped (waiting-answer): one line to Vega, as before, and an entry of the user's now
    let sent = s.b.q.length;
    assert.deepEqual(s.chat.answer(qOf(s.chat, 1).id, 'Signed, still running'), { ok: true });
    assert.equal(s.b.q.length - sent, 1, 'sent to Vega once');
    assert.match(s.b.q.at(-1), new RegExp(`^${PREFIX.replace(/[[\]]/g, '\\$&')} Q1: Signed, still running \\(re: "`));
    let m = own(s.chat);
    assert.deepEqual({ from: m.from, text: m.text, re: m.re, reQ: m.reQ, picked: m.picked, awaitsReply: m.awaitsReply, queued: m.queued },
      { from: 'owner', text: 'Signed, still running', re: 1, reQ: { id: qOf(s.chat, 1).id, n: 1, about }, picked: true, awaitsReply: undefined, queued: undefined });
    assert.equal(s.chat.given().length, 0, 'it is no message a turn waits to answer');
    assert.equal(view({ messages: s.chat.messages(), status: s.chat.status() }).answer, null, 'Home doesn\'t hold a tap up as your answer');

    // Typed (chat-send with answers): the same entry, not picked, with its nonce
    sent = s.b.q.length;
    assert.equal(s.chat.userSays('Friday if they can', { answers: qOf(s.chat, 2).id, nonce: 'n1' }).ok, true);
    assert.equal(s.b.q.length - sent, 1);
    m = own(s.chat);
    assert.deepEqual({ text: m.text, reQ: m.reQ, picked: m.picked, utterance: m.utterance }, { text: 'Friday if they can', reQ: { id: qOf(s.chat, 2).id, n: 2, about: 'Book the dentist?' }, picked: undefined, utterance: 'chat-n1' });

    // The Bulletin's Done on a question
    assert.deepEqual(s.bulletin.done(qOf(s.chat, 3).id), { ok: true });
    m = own(s.chat);
    assert.deepEqual({ text: m.text, done: m.done, about: m.reQ.about, n: m.reQ.n }, { text: 'Done', done: true, about: 'Clean up the old worktrees?', n: 3 });

    // Email drafts: Send, Not now, Send with the user's edits; the lead is the email's recipient and subject
    s.chat.answer(qOf(s.chat, 4).id, 'Send');
    m = own(s.chat);
    assert.deepEqual({ text: m.text, about: m.reQ.about, edited: m.edited }, { text: 'Send', about: 'Email to Ms. Alder: Re: The river trip', edited: undefined });
    s.chat.answer(qOf(s.chat, 5).id, 'Not now');
    assert.equal(own(s.chat).text, 'Not now');
    sent = s.b.q.length;
    s.chat.answer(qOf(s.chat, 6).id, 'Send', { edit: 'Hello, the form comes Tuesday.' });
    assert.equal(s.b.q.length - sent, 1);
    assert.deepEqual({ text: own(s.chat).text, edited: own(s.chat).edited }, { text: 'Send', edited: true });

    // An answer to an answered question adds nothing
    const count = s.chat.messages().length;
    assert.match(s.chat.answer(qOf(s.chat, 1).id, 'Not signed').error, /answered already/);
    assert.equal(s.chat.messages().length, count);
  } finally { s.cleanup(); }
});

test('view: your own words on an open draft stay up as your answer to it when you tap a choice on another question', () => {
  const at = n => new Date(Date.UTC(2026, 10, 25, 9, n)).toISOString();
  const thread = [
    { id: 'd7', at: at(0), from: 'billion', text: 'I drafted an answer.', q: { id: 'q7', n: 7, status: 'open', choices: ['Send', 'Not now'], email: { draftId: 'r-9', draft: { to: 'Ann', subject: 'Hi', body: 'Hello' } } } },
    { id: 'o7', at: at(1), from: 'owner', text: 'make it shorter', re: 7 },
  ];
  const status = { currentRequest: null, pending: [] };
  assert.equal(view({ messages: thread, status }).answer?.id, 'o7');
  const tapped = [...thread, { id: 'o2', at: at(2), from: 'owner', text: 'Tuesday', re: 2, picked: true }];
  assert.equal(view({ messages: tapped, status }).answer?.id, 'o7', 'a tap on Q2 (the Bulletin\'s) doesn\'t take it down');
  assert.equal(view({ messages: [...thread, { id: 'o9', at: at(2), from: 'owner', text: 'Send', re: 7, picked: true }], status }).answer, null, 'a tap on the draft itself isn\'t held up');
});

test('logRows: an answer is led by its question; a thread from before (a tap with no entry, a typed answer with re alone) still reads', () => {
  const t = h => new Date(Date.UTC(2026, 10, 25, h)).toISOString();
  const thread = [
    { id: 'q60', at: t(0), from: 'billion', text: Q60, q: { id: 'q60', n: 60, status: 'answered', choices: ['Signed, still running', 'Not signed'], answer: 'Signed, still running', answeredAt: t(11) } },
    { id: 'q61', at: t(1), from: 'billion', text: 'Which day suits the dentist?\nThey have two.', q: { id: 'q61', n: 61, status: 'answered', choices: ['Tuesday'], answer: 'Friday', answeredAt: t(2) } },
    { id: 'o61', at: t(2), from: 'owner', text: 'Friday', re: 61 },
    { id: 'm1', at: t(3), from: 'billion', text: 'I\'ll ask for Friday.' },
    { id: 'q62', at: t(4), from: 'billion', text: 'Merge?', q: { id: 'q62', n: 62, status: 'answered', choices: ['Merge'], answer: 'Merge', answeredAt: t(5) } },
    { id: 'o62', at: t(5), from: 'owner', text: 'Merge', re: 62, reQ: { id: 'q62', n: 62, about: 'Merge?' }, picked: true },
    { id: 'm2', at: t(12), from: 'billion', text: 'Recorded.' },
    { id: 'gone', at: t(13), from: 'billion', text: 'odd', q: { id: 'gone', n: 63, status: 'answered', answer: 'x' } }, // no answeredAt: left alone
  ];
  const rows = logRows(thread);
  assert.deepEqual(rows.map(r => r.id), ['q60', 'q61', 'o61', 'm1', 'q62', 'o62', 'pick-q60', 'm2', 'gone'], 'the old tap goes in at the time it was given, right above the reply');
  const pick = rows.find(r => r.id === 'pick-q60');
  assert.deepEqual({ from: pick.from, text: pick.text, at: pick.at, reQ: pick.reQ }, { from: 'owner', text: 'Signed, still running', at: t(11), reQ: { id: 'q60', n: 60, about: 'Acme: did you sign the contract, and is it still running?' } });
  assert.deepEqual(rows.find(r => r.id === 'o61').reQ, { id: 'q61', n: 61, about: 'Which day suits the dentist?' }, 'a typed answer from before gets its question\'s first line');
  assert.equal(rows.filter(r => r.reQ?.id === 'q62').length, 1, 'an answer already in the thread is not shown twice');
  assert.deepEqual(logRows([{ id: 'x', at: 'bad', from: 'owner', text: 'hi', re: 9 }]).map(r => r.reQ), [undefined], 'a re to a question no longer in the thread just shows');
  assert.equal(qAbout({ text: 'x', q: { email: { draft: { to: 'Ann', subject: 'Hi' } } } }), 'Email to Ann: Hi');
  // An old draft: your own words on it (re alone), then a tapped Send: the Send still gets its entry
  const draft = [
    { id: 'q4', at: t(1), from: 'billion', text: 'I drafted an answer.', q: { id: 'q4', n: 4, status: 'answered', choices: ['Send', 'Not now'], answer: 'Send', answeredAt: t(3), email: { draftId: 'r-1', draft: { to: 'Ann', subject: 'Hi' } } } },
    { id: 'o4', at: t(2), from: 'owner', text: 'make it shorter', re: 4 },
  ];
  assert.deepEqual(logRows(draft).map(r => [r.id, r.text]), [['q4', 'I drafted an answer.'], ['o4', 'make it shorter'], ['pick-q4', 'Send']]);
  assert.equal(qAbout({ text: '**Merge** the `docs` PR? See [it](https://x.test).', q: {} }), 'Merge the docs PR? See it.', 'markdown marks dropped');
  const v25 = `${'a'.repeat(30)} first sentence ends here. Then a long one that names version 2.5 of the thing and goes on${' and on'.repeat(8)}`;
  assert.equal(qAbout({ text: v25, q: {} }), `${'a'.repeat(30)} first sentence ends here.`, 'a dot inside a number is no sentence end');
  assert.match(qAbout({ text: 'word '.repeat(40), q: {} }), /^word( word)+…$/, 'a long line with no short sentence is cut between words');
});
