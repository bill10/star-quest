// Email drafts (show_email_draft): Vega's draft shown on Home as letters, with Send / Edit / Not now; listed on the
// Bulletin as a question (Qn) until answered; the answer typed into Vega's terminal with the draft's id and, when the
// user edited it, the whole text; Sent only once Vega's tell_user says so (sent_draft). No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createChat, checkEmail, emailAnswerLine, PREFIX, MAX_EMAIL_CHARS, MAX_ASKS } from '../server/chat.js';
import { createBulletin } from '../server/bulletin.js';
import { handleMcpMessage, TOOLS } from '../server/mcp.js';
import { view } from '../public/billion.js';

const stubBillion = () => {
  const q = [];
  return { running: true, working: false, q, send(text) { q.push(text); return true; }, cancel: () => false };
};
function setup(dir = mkdtempSync(join(tmpdir(), 'star-quest-email-'))) {
  const b = stubBillion();
  let bulletin;
  const chat = createChat({ configDir: dir, billion: () => b, onQuestion: q => bulletin?.sync(q) });
  bulletin = createBulletin({ configDir: dir, chat, billion: () => b, times: 'billion' });
  const call = (name, args) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, chat, bulletin).result;
  return { dir, b, chat, bulletin, call, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const TEACHER = {
  draft_id: 'r-1234567890',
  draft: { to: 'Ms. Alder', subject: 'Re: The river trip', body: 'Hello Ms. Alder, thank you.\n\nThe signed form will come in with Juno on Monday.\n\nAnd yes, I can help with pick-up at 15:00.' },
  incoming: { from: 'Ms. Alder', org: 'Larkfield Primary', time: 'Thu 16:12', subject: 'Re: The river trip', body: 'Thank you for your note.\n\nWe need the signed form back by Wednesday.\n\nCould you help with pick-up at 15:00?' },
  asks: [{ ask: 'We need the signed form back by Wednesday.', answer: 'The signed form will come in with Juno on Monday.' }, 'Could you help with pick-up at 15:00?'],
  note: 'Your calendar is clear at 15:00 on the 20th, so I said yes.',
  text: 'The teacher replied; I drafted an answer.',
  project: 'family',
};

// Value: protects=Vega gets told plainly what is wrong with a draft it shows; fails_when=a bad or oversize draft is shown, or a good one refused
test('show_email_draft: its arguments are checked as notify_user\'s are', () => {
  assert.ok(TOOLS.some(t => t.name === 'show_email_draft'), 'Vega has the tool');
  const ok = checkEmail(TEACHER);
  assert.equal(ok.error, undefined);
  assert.equal(ok.line, TEACHER.text);
  assert.deepEqual(ok.email.asks, [{ ask: TEACHER.asks[0].ask, answer: TEACHER.asks[0].answer }, { ask: TEACHER.asks[1] }], 'a bare string is an ask with no answer');
  assert.equal(checkEmail({ ...TEACHER, text: undefined }).line, 'Ms. Alder wrote; I drafted an answer.', 'a line of its own when Vega gives none');
  assert.equal(checkEmail({ ...TEACHER, incoming: undefined, text: undefined }).line, 'I drafted an email to Ms. Alder.', 'a new email');
  assert.equal(checkEmail({ ...TEACHER, draft: { ...TEACHER.draft, body: 'a\r\n\r\n\r\n\r\nb  ' } }).email.draft.body, 'a\n\nb', 'paragraphs normalised');
  const bad = [
    [{ ...TEACHER, draft_id: '' }, /draft_id is missing/],
    [{ ...TEACHER, draft_id: 'r 1' }, /no spaces/],
    [{ ...TEACHER, draft: undefined }, /draft must be/],
    [{ ...TEACHER, draft: { ...TEACHER.draft, to: '  ' } }, /draft.to is empty/],
    [{ ...TEACHER, draft: { ...TEACHER.draft, subject: undefined } }, /draft.subject is missing/],
    [{ ...TEACHER, draft: { ...TEACHER.draft, body: '' } }, /draft.body is empty/],
    [{ ...TEACHER, draft: { ...TEACHER.draft, body: 'x'.repeat(MAX_EMAIL_CHARS + 1) } }, /keep it under/],
    [{ ...TEACHER, incoming: { ...TEACHER.incoming, from: undefined } }, /incoming.from is missing/],
    [{ ...TEACHER, incoming: [] }, /incoming must be/],
    [{ ...TEACHER, asks: Array(MAX_ASKS + 1).fill('Why?') }, /up to 9/],
    [{ ...TEACHER, asks: [42] }, /Each of asks/],
    [{ ...TEACHER, note: 'n'.repeat(301) }, /note is 301 characters/],
    [{ ...TEACHER, text: 'x'.repeat(3001) }, /keep it under 3000/],
  ];
  for (const [args, why] of bad) assert.match(checkEmail(args).error ?? '', why);
  const s = setup();
  try {
    const r = s.call('show_email_draft', { ...TEACHER, draft_id: '' });
    assert.equal(r.isError, true, 'refused through MCP too');
    assert.equal(s.chat.messages().length, 0, 'nothing said');
    assert.equal(s.bulletin.view().current.items.length, 0, 'nothing listed');
  } finally { s.cleanup(); }
});

// Value: protects=a draft is said at once, numbered with the questions, listed on the Bulletin, and kept across a restart; fails_when=it waits, takes another number, or a restart loses it
test('show_email_draft: said in chat at once, a Qn on the Bulletin, kept across a restart', () => {
  const s = setup();
  try {
    s.bulletin.notify('Renew the car insurance?'); // Q1
    const text = s.call('show_email_draft', TEACHER).content[0].text;
    assert.match(text, /^Shown as Q2:/);
    const m = s.chat.messages().at(-1);
    assert.equal(m.text, TEACHER.text);
    assert.deepEqual({ n: m.q.n, status: m.q.status, choices: m.q.choices, recommended: m.q.recommended, draftId: m.q.email.draftId, project: m.q.project },
      { n: 2, status: 'open', choices: ['Send', 'Not now'], recommended: 'Send', draftId: 'r-1234567890', project: 'family' });
    assert.equal(m.q.email.incoming.org, 'Larkfield Primary');
    const item = s.bulletin.view().current.items.find(i => i.n === 2);
    assert.equal(item.title, 'Email to Ms. Alder: Re: The river trip');
    assert.equal(item.email.draft.body, TEACHER.draft.body);
    assert.match(s.call('list_bulletin', {}).content[0].text, /\[Q2, family, new\] Email to Ms\. Alder: Re: The river trip/);
    // A restart: the thread and the Bulletin both have it
    const again = setup(s.dir);
    assert.equal(again.chat.messages().at(-1).q.email.draft.body, TEACHER.draft.body);
    assert.equal(again.bulletin.view().current.items.find(i => i.n === 2)?.status, 'open');
    assert.equal(again.bulletin.view().current.items.find(i => i.n === 2)?.email.draftId, 'r-1234567890');
  } finally { s.cleanup(); }
});

// Value: protects=the exact line Vega reads: the draft id, the user's choice, and their edited text in full; fails_when=Vega can't tell which draft, sends Vega's text after the user changed it, or sends on Not now
test('the answer reaches Billion\'s terminal with the draft id, and the whole text when edited', () => {
  assert.equal(emailAnswerLine(2, 'r-1', 'Send'), 'Q2: Send (draft r-1)');
  assert.equal(emailAnswerLine(2, 'r-1', 'Send', 'Hi.\n\nYes.'), 'Q2: Send, edited (draft r-1):\nHi.\n\nYes.');
  const s = setup();
  try {
    const qid = () => s.chat.messages().findLast(m => m.q?.email).q.id;
    s.call('show_email_draft', TEACHER);
    // Unchanged text is no edit
    assert.deepEqual(s.chat.answer(qid(), 'Send', { edit: `${TEACHER.draft.body}\n` }), { ok: true });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q1: Send (draft r-1234567890)`);
    assert.equal(s.bulletin.view().current.items.find(i => i.n === 1).status, 'answered', 'off the open list');
    // Edited, then Send: the whole text, Windows line ends and trailing spaces cleaned
    s.call('show_email_draft', TEACHER);
    s.chat.answer(qid(), 'Send', { edit: 'Hello Ms. Alder.  \r\n\r\nThe form comes Monday.' });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q2: Send, edited (draft r-1234567890):\nHello Ms. Alder.\n\nThe form comes Monday.`);
    assert.equal(s.chat.messages().findLast(m => m.q?.email).q.edit, 'Hello Ms. Alder.\n\nThe form comes Monday.', 'the edit is kept for the letters');
    // Not now, plain and edited
    s.call('show_email_draft', TEACHER);
    s.chat.answer(qid(), 'Not now');
    assert.equal(s.b.q.at(-1), `${PREFIX} Q3: Not now (draft r-1234567890)`);
    s.call('show_email_draft', TEACHER);
    s.chat.answer(qid(), 'Not now', { edit: 'Later.' });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q4: Not now, edited (draft r-1234567890):\nLater.`);
    // The Bulletin's Done on a draft is Not now: it stays a draft
    s.call('show_email_draft', TEACHER);
    const item = s.bulletin.view().current.items.find(i => i.n === 5);
    s.bulletin.done([item.id]);
    assert.equal(s.b.q.at(-1), `${PREFIX} Q5: Not now (draft r-1234567890)`);
    // Own words: the draft id goes with them, and the user's changed text "with your edits:" (11/19); the draft stays open
    s.call('show_email_draft', TEACHER);
    s.chat.answer(qid(), 'Make it shorter', { edit: TEACHER.draft.body });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q6: Make it shorter (draft r-1234567890)`, 'unchanged text is no edit');
    s.chat.answer(qid(), 'how is my edits?', { edit: 'Hi.\r\n\r\nMonday works.  ' });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q6: how is my edits? (draft r-1234567890), with your edits:\nHi.\n\nMonday works.`);
    assert.equal(s.chat.messages().findLast(m => m.q?.email).q.status, 'open', 'own words decide nothing: still Send / Not now');
    assert.equal(s.bulletin.view().current.items.find(i => i.n === 6).status, 'open', 'still open on the Bulletin');
    // Only Send or Not now close it; then a second answer is refused
    s.chat.answer(qid(), 'Send');
    assert.equal(s.b.q.at(-1), `${PREFIX} Q6: Send (draft r-1234567890)`);
    assert.match(s.chat.answer(qid(), 'Send').error, /answered already/);
  } finally { s.cleanup(); }
});

// Value: protects=whatever the user says from Home's box while a draft is open carries their changed text, and the draft
// stays open (the 11/19 bug: "how is my edits?" closed it and the edits were lost); fails_when=the edits are dropped, or the question closes
test('said while a draft is open with edits: the words carry the edited text, the draft stays open', () => {
  assert.equal(emailAnswerLine(18, 'r-1', 'how is my edits?', 'Hi.\n\nYes.'), 'Q18: how is my edits? (draft r-1), with your edits:\nHi.\n\nYes.');
  assert.equal(emailAnswerLine(18, 'r-1', 'how is my edits?'), 'Q18: how is my edits? (draft r-1)');
  const s = setup();
  try {
    s.call('show_email_draft', TEACHER);
    const m = () => s.chat.messages().find(x => x.q?.email);
    // Own words typed as the answer (chat-send with answers)
    assert.equal(s.chat.userSays('how is my edits?', { answers: m().q.id, nonce: 'a1', edit: 'Hello.\n\nMonday.' }).ok, true);
    assert.equal(s.b.q.at(-1), `${PREFIX} Q1: how is my edits? (draft r-1234567890), with your edits:\nHello.\n\nMonday.`);
    assert.equal(m().q.status, 'open');
    assert.deepEqual((({ text, re }) => ({ text, re }))(s.chat.messages().at(-1)), { text: 'how is my edits?', re: 1 }, 'the words are in the thread as the answer to Q1');
    // A plain message said while the draft is open: it carries the edits too
    s.b.q.length = 0;
    assert.equal(s.chat.userSays('looks ok?', { nonce: 'a2', draft: m().q.id, edit: 'Hello again.' }).ok, true);
    assert.equal(s.b.q.at(-1), `${PREFIX} Q1: looks ok? (draft r-1234567890), with your edits:\nHello again.`);
    // Unchanged text: a plain message stays plain
    s.chat.userSays('thanks', { nonce: 'a3', draft: m().q.id, edit: TEACHER.draft.body });
    assert.equal(s.b.q.at(-1), `${PREFIX} thanks`);
    assert.equal(m().q.status, 'open', 'still open');
  } finally { s.cleanup(); }
});

// Value: protects=the 11/20 bug: after the user's own words with edits and Vega's tell_user, the draft is still open on Home
// with the edited text, beside Vega's reply; fails_when=the question closes, view's email goes null, or the reply isn't one the letters stay beside
test('the user\'s words with edits, then Vega\'s tell_user: the draft stays open, with the edited text', () => {
  const s = setup();
  try {
    s.call('show_email_draft', TEACHER);
    const m = () => s.chat.messages().find(x => x.q?.email);
    const state = () => ({ connected: true, status: { running: true }, messages: s.chat.messages() });
    const edit = 'Hello Ms. Alder.\n\nThe form comes Monday. Thanks!';
    for (const [how, said] of [['typed as its answer', () => s.chat.userSays('is this ok?', { answers: m().q.id, nonce: 'w1', edit })],
      ['said with its edits', () => s.chat.userSays('and now?', { nonce: 'w2', draft: m().q.id, edit })]]) {
      assert.equal(said().ok, true, how);
      assert.equal(m().q.edit, edit, `${how}: the edited text is the draft's now`);
      const r = s.call('tell_user', { text: 'I updated the draft with your changes.' });
      assert.equal(r.isError, undefined);
      const e = view(state()).email;
      assert.equal(e?.state, 'open', `${how}: still open after Vega's reply`);
      assert.equal(e.q.edit, edit);
      assert.deepEqual(e.replies.slice(-1), [s.chat.messages().at(-1).id], `${how}: the letters stay up beside Vega's reply`);
    }
    // Something else of the user's: Vega's answer to that is no reply on the draft (it stays open, waiting behind)
    s.chat.userSays('what time is it?', { nonce: 'w3' });
    s.call('tell_user', { text: 'Nine.' });
    assert.equal(view(state()).email.state, 'open');
    assert.equal(view(state()).email.replies.includes(s.chat.messages().at(-1).id), false);
    // Send decides it, with the edit
    assert.equal(s.chat.answer(m().q.id, 'Send', { edit }).ok, true);
    assert.equal(view(state()).email.state, 'sending');
  } finally { s.cleanup(); }
});

// Value: protects=Home never says Sent before Vega has sent it; fails_when=a tell_user without sent_draft, or naming a draft the user didn't Send, marks it sent
test('Sent only once Billion\'s tell_user names the draft', () => {
  const s = setup();
  try {
    s.call('show_email_draft', TEACHER);
    const q = () => s.chat.messages().find(m => m.q?.email).q;
    const r1 = s.call('tell_user', { text: 'Sending it now.', sent_draft: 'r-1234567890' });
    assert.match(r1.content[0].text, /matched no email the user said Send to/, 'not before Send');
    assert.equal(q().sent, undefined);
    s.chat.answer(q().id, 'Send');
    s.call('tell_user', { text: 'On it.' });
    assert.equal(q().sent, undefined, 'a tell_user without sent_draft is no confirmation');
    const r2 = s.call('tell_user', { text: 'Sent to Ms. Alder.', sent_draft: 'r-1234567890' });
    assert.equal(r2.isError, undefined);
    assert.ok(Date.parse(q().sent), 'marked sent');
    assert.equal(s.chat.messages().at(-1).sentDraft, 'r-1234567890', 'the line that confirmed it says which');
    assert.ok(setup(s.dir).chat.messages().find(m => m.q?.email).q.sent, 'kept across a restart');
  } finally { s.cleanup(); }
});
