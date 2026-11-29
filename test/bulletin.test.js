// The Bulletin (server/bulletin.js): every question and note said in chat and
// listed until answered or Done, Qn numbering, editions (release_bulletin, the
// safety net, fixed times), persistence and the old file's migration; then the
// page's adapter against the real server with the scripted Vega. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import WebSocket from 'ws';
import { createChat, PREFIX } from '../server/chat.js';
import { createBulletin, bulletinTimes, nextSlot, lastSlot, titleOf, slotAt, SAFETY_MS } from '../server/bulletin.js';
import { handleMcpMessage } from '../server/mcp.js';
import { startServer } from '../server/index.js';
import { connect, bulletin as shape, bulletinSay, bulletinNext } from '../public/billion.js';
import { fakeBillion, fakeRepo, seededDir, NO_SKILLS } from './demo.js';

const at = (h, m = 0, day = 8) => new Date(2026, 10, day, h, m).getTime(); // 8 November 2026, this machine's clock
const stubBillion = () => {
  const q = [];
  return { running: true, working: false, q, send(text) { q.push(text); return true; }, cancel: () => false };
};
// A chat and a bulletin on a fresh dir, wired as server/index.js wires them, with a clock to move.
// Fixed times (08:30 and 15:30) unless told otherwise: "billion" for Vega mode, [] for off.
function setup(dir = mkdtempSync(join(tmpdir(), 'star-quest-bulletin-')), clock = { t: at(9) }, { times = ['08:30', '15:30'], routine } = {}) {
  const b = stubBillion();
  let bulletin;
  const chat = createChat({ configDir: dir, billion: () => b, onQuestion: q => bulletin?.sync(q) });
  bulletin = createBulletin({ configDir: dir, chat, billion: () => b, now: () => clock.t, times, routine });
  return { dir, clock, b, chat, bulletin, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const items = bulletin => bulletin.view().current.items;
const open = bulletin => items(bulletin).filter(i => i.status === 'open');
const question = (chat, id) => chat.messages().find(m => m.q?.id === id)?.q;

test('the clock: bulletin times, the next and the last, their titles', () => {
  assert.equal(bulletinTimes(undefined), 'billion', 'Vega releases them by default');
  assert.equal(bulletinTimes('billion'), 'billion');
  assert.deepEqual(bulletinTimes(['7:05', '18:00', '7:05']), ['07:05', '18:00']);
  assert.deepEqual(bulletinTimes([]), [], 'off');
  assert.equal(bulletinTimes(['noon']), 'billion', 'a typo is the default');
  assert.deepEqual(slotAt(at(19, 5)), { at: at(19, 5), id: '2026-11-08 19:05' });
  assert.equal(titleOf(slotAt(at(19, 5)).id), 'Evening Bulletin');
  const times = ['08:30', '15:30'];
  assert.equal(nextSlot(at(9), times).id, '2026-11-08 15:30');
  assert.equal(nextSlot(at(16), times).id, '2026-11-09 08:30');
  assert.equal(lastSlot(at(9), times).id, '2026-11-08 08:30');
  assert.equal(lastSlot(at(7), times).id, '2026-11-07 15:30');
  assert.equal(titleOf('2026-11-08 08:30'), 'Morning Bulletin');
  assert.equal(titleOf('2026-11-08 15:30'), 'Afternoon Bulletin');
});

// Value: protects=the user's ask: a question is said in chat when Vega asks it and is on the Bulletin until answered; fails_when=a question waits for a release, or misses the thread or the paper
test('questions: said in chat at once and listed under their project until answered; Qn numbering goes on', () => {
  const s = setup();
  try {
    s.bulletin.startNow(); // an edition out: questions still don't wait for the next
    const r = s.bulletin.notify('Renew the car insurance?', { project: 'Life Admin', choices: ['Renew', 'Shop around'], recommended: 'Renew' });
    assert.deepEqual(r, { ok: true, id: r.id, n: 1, num: 1, project: 'Life Admin', open: 1 });
    const m = s.chat.messages().find(x => x.text === 'Renew the car insurance?');
    assert.ok(m, 'in the thread, where Home shows it and the Log keeps it');
    assert.deepEqual([m.from, m.q.n, m.q.status, m.q.choices, m.q.project], ['billion', 1, 'open', ['Renew', 'Shop around'], 'Life Admin']);
    assert.deepEqual(open(s.bulletin).map(i => [i.kind, i.n, i.num, i.project, i.text]), [['question', 1, 1, 'Life Admin', 'Renew the car insurance?']]);
    const two = s.bulletin.notify('Merge PR #42?', { project: 'Agent 007' });
    assert.deepEqual([two.n, two.num], [2, 2]);
    assert.deepEqual(s.chat.answer(m.q.id, 'Renew'), { ok: true }, 'answered on Home');
    assert.equal(s.b.q.at(-1), `${PREFIX} Q1: Renew (re: "Renew the car insurance?")`);
    assert.deepEqual(open(s.bulletin).map(i => i.n), [2], 'off the open list');
    assert.deepEqual(items(s.bulletin).find(i => i.n === 1).status, 'answered', 'still on today\'s paper, closed, until the next edition');
    s.clock.t += 1000;
    const three = s.bulletin.notify('Fix the flaky tests?', { project: 'Agent 007' });
    assert.deepEqual([three.n, three.num], [3, 3], 'Q numbers never repeat; item 1 is still on the paper (closed), so it is not reused yet');
    assert.match(s.bulletin.notify('x', { urgency: 'soon' }).error, /urgency/);
    assert.match(s.bulletin.notify('x', { rank: 0 }).error, /rank/);
    assert.match(s.bulletin.notify('x', { choices: ['One'] }).error, /2 to 5/);
    s.bulletin.startNow(); // the answered one folds away; the open ones keep their numbers, so "item 3" still means Q3
    assert.deepEqual(open(s.bulletin).map(i => [i.n, i.num]), [[3, 3], [2, 2]], 'the newest first in Agent 007; Qn and the item number unchanged by an edition');
    assert.equal(s.bulletin.notify('Book the dentist?').num, 1, 'the smallest free number: item 1 folded away with the edition');
  } finally { s.cleanup(); }
});

// Value: protects=notes: said like tell_user, kept on the Bulletin until Done, Done is the user's alone and leaves the Log as it was; fails_when=a note answers a user message, needs Vega to clear, or vanishes from the thread
test('notes: said in chat (answering nothing), listed until Done; Done clears it off the Bulletin, not out of the Log, and works with Billion down', () => {
  const s = setup();
  try {
    s.chat.userSays('How is the deploy?');
    const r = s.bulletin.note('Top three today:\n- [A post](https://example.com/a) worth a read.', { project: 'Life Admin', title: 'Evening picks' });
    assert.deepEqual(r, { ok: true, id: r.id, num: 1, project: 'Life Admin', open: 1 });
    const m = s.chat.messages().find(x => x.note);
    assert.equal(m.from, 'billion');
    assert.equal(m.text, '**Evening picks**\n\nTop three today:\n- [A post](https://example.com/a) worth a read.', 'the title leads its line in chat');
    assert.deepEqual(m.note, { id: m.note.id, status: 'open', num: 1, project: 'Life Admin', title: 'Evening picks' });
    assert.equal(m.replyTo, undefined, 'it answers none of the user\'s messages');
    assert.equal(s.chat.status().pending.length, 1, 'the user\'s message still waits for its tell_user');
    const [note] = open(s.bulletin);
    assert.deepEqual([note.kind, note.num, note.title, note.n], ['note', 1, 'Evening picks', undefined]);
    assert.equal(s.bulletin.notify('Merge?').num, 2, 'questions and notes share the paper\'s numbers');
    s.b.q.length = 0;
    s.b.running = false; // Vega down: a note's Done is still the user's to make
    assert.deepEqual(s.bulletin.done([note.id]), { ok: true });
    assert.deepEqual(s.b.q, [], 'Vega is not told: a note wants no answer');
    assert.deepEqual(open(s.bulletin).map(i => i.kind), ['question']);
    assert.deepEqual(items(s.bulletin).find(i => i.id === note.id), { ...note, status: 'done', done: true }, 'closed on today\'s paper');
    const kept = s.chat.messages().find(x => x.note);
    assert.equal(kept.text, m.text, 'still in the Log');
    assert.equal(kept.note.status, 'done');
    assert.match(s.bulletin.note('').error, /empty/);
    assert.match(s.bulletin.note('x', { title: 'y'.repeat(121) }).error, /title/);
    assert.match(s.bulletin.done('nope').error, /not on the Bulletin/);
  } finally { s.cleanup(); }
});

test('Done and answers: a question\'s Done reaches Billion as "[User via app] Q3: Done"; choices and own words too', () => {
  const s = setup();
  try {
    for (const t of ['Merge PR #42?', 'Fix the flaky tests?', 'Book the dentist?']) s.bulletin.notify(t, { project: t, choices: ['Yes', 'No'], recommended: 'Yes' });
    s.b.q.length = 0;
    const byText = t => items(s.bulletin).find(i => i.text === t);
    const [merge, flaky, dentist] = ['Merge PR #42?', 'Fix the flaky tests?', 'Book the dentist?'].map(byText);
    assert.deepEqual(s.bulletin.done([merge.id]), { ok: true });
    assert.equal(s.b.q.at(-1), `${PREFIX} Q${merge.n}: Done (re: "Merge PR #42?")`);
    assert.deepEqual(s.chat.answer(flaky.id, 'No'), { ok: true }, 'a choice, as Home answers it');
    s.chat.userSays('Tuesday at ten', { answers: dentist.id }); // your own words
    assert.equal(s.b.q.at(-1), `${PREFIX} Q${dentist.n}: Tuesday at ten (re: "Book the dentist?")`);
    assert.deepEqual(['Merge PR #42?', 'Fix the flaky tests?', 'Book the dentist?'].map(byText).map(i => [i.status, i.answer, !!i.done]), [['answered', 'Done', true], ['answered', 'No', false], ['answered', 'Tuesday at ten', false]]);
    assert.equal(open(s.bulletin).length, 0);
    s.b.running = false;
    const q = s.bulletin.notify('One more?');
    assert.match(s.bulletin.done([open(s.bulletin)[0].id]).error, /not running/, 'a question\'s Done is an answer, so it needs Vega');
    assert.equal(q.ok, true);
  } finally { s.cleanup(); }
});

// Value: protects=the user's 11/27 ask: the open questions in one order by urgency then Vega's rank, across projects, not within each;
//   fails_when=questions group by project again, or the order drops urgency/rank
test('order: one order across projects, by urgency, rank, then the newest; drop_item takes one down, in the Log still', () => {
  const s = setup();
  try {
    const ask = (text, o) => { s.clock.t += 1000; return s.bulletin.notify(text, { project: 'Agent 007', ...o }); };
    ask('Low one', { urgency: 'low' });
    ask('Ranked second', { rank: 2 });
    s.clock.t += 1000; s.bulletin.note('Merged #41.', { project: 'Life Admin' });
    ask('Ranked first', { rank: 1, project: 'Life Admin' });
    ask('Unranked');
    ask('Stuck', { urgency: 'blocking', project: 'Garden' });
    assert.deepEqual(open(s.bulletin).map(i => i.text), ['Stuck', 'Ranked first', 'Ranked second', 'Unranked', 'Merged #41.', 'Low one'], 'the paper\'s order across projects');
    const t = shape({ bulletin: s.bulletin.view() }).today;
    assert.deepEqual(t.questions.map(p => p.project), [null], 'the questions are one list, not one per project');
    assert.deepEqual(t.questions[0].items.map(i => [i.text, i.project]), [['Stuck', 'Garden'], ['Ranked first', 'Life Admin'], ['Ranked second', 'Agent 007'], ['Unranked', 'Agent 007'], ['Low one', 'Agent 007']], 'each item names its project');
    assert.deepEqual(t.notes.map(p => p.project), ['Life Admin'], 'notes stay by project');
    const unranked = open(s.bulletin).find(i => i.text === 'Unranked');
    assert.deepEqual(s.bulletin.drop({ q: unranked.n }), { ok: true, kind: 'question', num: unranked.num, n: unranked.n });
    assert.equal(s.chat.messages().find(m => m.q?.id === unranked.id).q.status, 'dismissed', 'closed on Home too, and kept in the Log');
    assert.match(s.bulletin.drop({ q: unranked.n }).error, /closed already/);
    const note = open(s.bulletin).find(i => i.kind === 'note');
    assert.equal(s.bulletin.drop({ item: note.num }).kind, 'note');
    assert.equal(s.chat.messages().find(m => m.note?.id === note.id).note.status, 'dismissed');
    assert.match(s.bulletin.drop({ item: 99 }).error, /Nothing open is item 99/);
  } finally { s.cleanup(); }
});

// Value: protects=release_bulletin as the summary moment: brief on top, closed items fold into the past, open ones stay, new ones marked, stale named; fails_when=a release hides open items, loses closed ones, or forgets the brief
test('release_bulletin: the brief on top, what closed folds into the past, everything open stays; new marked, stale named', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    const call = (name, args) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, s.chat, s.bulletin).result.content[0].text;
    s.bulletin.tick();
    assert.match(call('notify_user', { text: 'Merge PR #42?', project: 'Agent 007' }), /^Asked as Q1: said in chat now, and item 1 under Agent 007 on the Bulletin until answered or Done/);
    assert.match(call('post_note', { text: 'Your digest: nothing urgent.', title: 'Email digest' }), /^Said in chat, and note 2 under general on the Bulletin until the user clears it/);
    const answered = s.bulletin.notify('Book the dentist?');
    s.chat.answer(open(s.bulletin).find(i => i.n === answered.n).id, 'Tuesday');
    s.clock.t = at(9, 30);
    assert.match(call('release_bulletin', { brief: 'One merge and your digest.' }), /^Released the Morning Bulletin \(2026-11-08 09:30\): 2 item\(s\) open on it, 2 new since the last one\.$/);
    let v = s.bulletin.view();
    assert.deepEqual([v.current.title, v.current.brief, v.current.by], ['Morning Bulletin', 'One merge and your digest.', 'billion']);
    assert.deepEqual(v.current.items.map(i => [i.text, i.status, !!i.fresh]), [['Merge PR #42?', 'open', false], ['Your digest: nothing urgent.', 'open', false]], 'open items stay; nothing came after this edition');
    assert.deepEqual(v.past.map(p => [p.title, p.items.map(i => [i.text, i.status])]), [['Morning Bulletin', [['Book the dentist?', 'answered']]]], 'what closed before the first edition folds under the time it began');
    s.clock.t = at(10);
    s.bulletin.notify('Fix the flaky tests?', { project: 'Agent 007' });
    v = s.bulletin.view();
    assert.equal(v.current.items.find(i => i.text === 'Fix the flaky tests?').fresh, true, 'new since the edition');
    s.clock.t = at(16, 10);
    const out = call('release_bulletin', { brief: 'Tests next.' });
    assert.match(out, /2026-11-08 16:10\): 3 item\(s\) open on it, 1 new since the last one\. Open since before the last bulletin: item 1 \(Q1\), note 2\. drop_item what no longer matters\./);
    assert.equal(s.bulletin.view().past.length, 1, 'an edition with nothing closed under it adds no fold');
    assert.equal(s.b.q.filter(l => l.startsWith('[Bulletin]')).length, 0, 'Vega\'s own release hears it in the reply, not a [Bulletin] line');
    const list = call('list_bulletin', {});
    assert.match(list, /^On the user's Bulletin \(last released 2026-11-08 16:10\):\n\nQuestions, in the user's order \(2\)\n {2}3\. \[Q3, Agent 007, new\] Fix the flaky tests\?\n {2}1\. \[Q1, Agent 007\] Merge PR #42\?\n\nNotes \(1\)\n {2}2\. \[note, general\] Email digest: Your digest/);
    s.clock.t = at(17);
    s.bulletin.notify('Ship it?', { project: 'Agent 007', urgency: 'blocking' });
    assert.match(call('list_bulletin', {}), /\n {2}4\. \[Q4, Agent 007, blocking, new\] Ship it\?\n {2}3\. \[Q3, Agent 007, new\]/);
    assert.equal(call('set_round_brief', { text: 'A quiet day.', round: 'current' }), 'The brief is set for the bulletin on the user\'s paper.');
    assert.match(call('release_bulletin', { brief: 'x'.repeat(601) }), /600/);
    s.clock.t = at(19, 30);
    assert.equal(s.bulletin.startNow().id, '2026-11-08 19:30', 'the user can still start one now');
    assert.match(s.b.q.at(-1), /^\[Bulletin\] The Evening Bulletin \(2026-11-08 19:30\), started by the user, is out with 4 open items, 1 new since the last; open since before the last bulletin: /);
  } finally { s.cleanup(); }
});

// Value: protects=Vega's own Daily routine isn't interrupted by a second edition; fails_when=the safety edition fires seconds after a note posted mid-routine, or never fires for a note that has waited
test('Billion mode safety net: waits for the oldest new item to be 60 minutes old', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    s.bulletin.tick();
    s.bulletin.startNow(); // 09:00
    s.clock.t = at(9, 0, 9) + 7 * 3600e3 - 60e3; // 17h after the last edition
    s.bulletin.notify('Email digest', { project: 'Life Admin' });
    s.clock.t += 60e3;
    assert.equal(s.bulletin.tick(), null, 'a minute old: Vega is mid-routine');
    s.clock.t += 58 * 60e3;
    assert.equal(s.bulletin.tick(), null, 'under 60 minutes');
    s.clock.t += 2 * 60e3;
    assert.equal(s.bulletin.tick()?.fresh, 1, 'over 60 minutes: the safety edition');
  } finally { s.cleanup(); }
});

// Value: protects=the summary still happens when Vega is down or stuck; fails_when=the safety edition never comes, comes early, or comes with nothing new
test('Billion mode safety net: 12 hours with no edition and new items, the server starts one and tells Billion', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    s.bulletin.tick();
    s.bulletin.startNow(); // 09:00
    s.clock.t = at(20, 0, 8);
    assert.equal(s.bulletin.tick(), null, 'nothing new: nothing to sum up, however long');
    s.bulletin.notify('Renew the insurance?', { project: 'Life Admin' });
    s.clock.t = at(9, 0, 8) + SAFETY_MS - 60e3;
    assert.equal(s.bulletin.tick(), null, 'not yet 12 hours');
    s.b.q.length = 0;
    s.clock.t = at(9, 0, 8) + SAFETY_MS;
    const r = s.bulletin.tick();
    assert.deepEqual([r.open, r.fresh], [1, 1]);
    assert.deepEqual([s.bulletin.view().current.by, s.bulletin.view().current.id], ['safety', '2026-11-08 21:00']);
    assert.match(s.b.q.at(-1), /^\[Bulletin\] The Evening Bulletin \(2026-11-08 21:00\), started by the server because nothing went out for 12 hours.*release_bulletin/);
    assert.equal(s.bulletin.tick(), null, 'once');
    s.clock.t += 1000;
    s.bulletin.notify('Another', { project: 'Life Admin' });
    const again = setup(s.dir, s.clock, { times: 'billion' });
    s.clock.t = at(21, 0, 8) + SAFETY_MS - 1;
    assert.equal(again.bulletin.tick(), null);
    s.clock.t += 1;
    assert.equal(again.bulletin.tick().fresh, 1, 'a restart keeps the clock');
  } finally { s.cleanup(); }
});

// Value: protects=the two other modes; fails_when=Vega mode leaks into [] or fixed times
test('off ([]) still lists every open item with no editions; fixed times start one on the clock', () => {
  const off = setup(undefined, undefined, { times: [] });
  try {
    off.bulletin.tick();
    assert.match(off.bulletin.startNow().error, /off/);
    off.bulletin.notify('One');
    off.bulletin.note('Two', { project: 'A' });
    assert.match(off.bulletin.releaseNow().error, /off/);
    off.clock.t += 2 * SAFETY_MS;
    assert.equal(off.bulletin.tick(), null);
    const v = off.bulletin.view();
    assert.deepEqual([v.on, v.mode, v.routineAt, v.current.id, open(off.bulletin).length], [false, 'off', null, null, 2]);
  } finally { off.cleanup(); }
  const fixed = setup(undefined, undefined, { times: ['08:30', '15:30'], routine: () => 'ignored' });
  try {
    fixed.bulletin.tick(); // the first start notes the time: 08:30 already passed, and isn't released on the spot
    assert.equal(fixed.bulletin.view().current.id, null);
    assert.equal(fixed.bulletin.startNow().id, '2026-11-08 15:30', 'takes 15:30');
    assert.equal(fixed.bulletin.view().current.early, true);
    fixed.clock.t = at(15, 31);
    assert.equal(fixed.bulletin.tick(), null, 'its time is taken');
    assert.equal(fixed.bulletin.view().routineAt, null, 'the routine line is Vega mode\'s only');
    fixed.clock.t = at(12);
    assert.equal(fixed.bulletin.releaseNow({ brief: 'Midday.' }).id, '2026-11-08 12:00', 'release_bulletin works on fixed times too');
    fixed.clock.t = at(8, 30, 9);
    assert.equal(fixed.bulletin.tick().id, '2026-11-09 08:30', 'and the clock goes on');
    assert.match(fixed.b.q.at(-1), /^\[Bulletin\] The Morning Bulletin \(2026-11-09 08:30\) is out with 0 open items\.$/);
  } finally { fixed.cleanup(); }
});

test('persistence: bulletins.json keeps the open items, the edition and the past across a restart', () => {
  const s = setup();
  try {
    s.bulletin.notify('Merge?', { project: 'A' });
    s.bulletin.note('Digest', { project: 'B' });
    const gone = s.bulletin.notify('Gone?');
    s.chat.answer(open(s.bulletin).find(i => i.n === gone.n).id, 'Yes');
    s.bulletin.releaseNow({ brief: 'Kept.' });
    const again = setup(s.dir, s.clock);
    const v = again.bulletin.view();
    assert.equal(v.current.brief, 'Kept.');
    assert.deepEqual(v.current.items.map(i => [i.kind, i.text]), [['question', 'Merge?'], ['note', 'Digest']]);
    assert.deepEqual(v.past[0].items.map(i => i.text), ['Gone?']);
    assert.ok(JSON.parse(readFileSync(join(s.dir, 'bulletins.json'), 'utf8')).lastAt);
    assert.equal(again.bulletin.notify('Next').n, 3, 'Q numbers go on');
    const note = open(again.bulletin).find(i => i.kind === 'note');
    assert.deepEqual(again.bulletin.done([note.id]), { ok: true }, 'Done after a restart, through the thread');
  } finally { s.cleanup(); }
});

// Value: protects=an upgrade from the queued design: nothing on the paper is lost and what was queued (never seen) is asked now; fails_when=the old file breaks the server or queued questions vanish
test('migration: the old { queue, current, past } file keeps the paper and asks what was queued', () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-bulletin-'));
  const q = (n, num, status, extra = {}) => ({ id: `q${n}`, n, num, project: 'A', urgency: 'normal', text: `Question ${n}`, at: new Date(at(8)).toISOString(), status, ...extra });
  writeFileSync(join(dir, 'bulletins.json'), JSON.stringify({
    lastAt: new Date(at(8, 30)).toISOString(),
    queue: [{ ...q(4, undefined, 'queued'), project: 'B' }],
    current: { id: '2026-11-08 08:30', at: new Date(at(8, 30)).toISOString(), releasedAt: new Date(at(8, 30)).toISOString(), brief: 'Old brief.', items: [q(1, 1, 'open', { outside: true }), q(2, 2, 'answered', { answer: 'Yes' })] },
    past: [{ id: '2026-11-07 15:30', items: [q(3, 1, 'consolidated')] }],
  }));
  const s = setup(dir);
  try {
    const v = s.bulletin.view();
    assert.deepEqual([v.current.id, v.current.brief], ['2026-11-08 08:30', 'Old brief.']);
    assert.deepEqual(v.current.items.map(i => [i.text, i.status, i.num]), [['Question 1', 'open', 1], ['Question 4', 'open', 3], ['Question 2', 'answered', 2]]);
    assert.deepEqual(v.past[0].items.map(i => [i.kind, i.status]), [['question', 'consolidated']]);
    assert.equal(s.chat.messages().find(m => m.q?.n === 4).q.status, 'open', 'the queued one is asked in chat now');
    assert.ok(!('queue' in JSON.parse(readFileSync(join(dir, 'bulletins.json'), 'utf8'))));
  } finally { s.cleanup(); }
});

// Value: protects=the user's reply to a note reaches Vega naming the note, shows as their own message, and leaves the note open; fails_when=the reply is refused, reaches Vega without the note, closes or answers the note, or a cleared note still takes one
test('a reply to a note: into Vega\'s terminal led by the note, the user\'s message in the thread, the note still open', () => {
  const s = setup();
  try {
    s.bulletin.note('Ms. Lee wrote about the trip; I drafted a reply.', { project: 'Life Admin', title: 'Email digest, Thursday' });
    s.bulletin.note('Merged #41, restart when you like. Nothing else changed today, all quiet on every other front.');
    const [digest, merged] = open(s.bulletin);
    assert.deepEqual(s.chat.userSays('send the Ms. Lee reply', { answers: digest.id, nonce: 'n1' }).ok, true);
    assert.equal(s.b.q.at(-1), `${PREFIX} Re note 1 (Email digest, Thursday): send the Ms. Lee reply`);
    const m = s.chat.messages().at(-1);
    assert.deepEqual([m.from, m.text, m.awaitsReply, m.reNote], ['owner', 'send the Ms. Lee reply', true, { id: digest.id, num: 1, about: 'Email digest, Thursday' }], 'a message of the user\'s, waiting for Vega\'s reply');
    assert.equal(s.chat.messages().find(x => x.note?.id === digest.id).note.status, 'open', 'the note stays open');
    assert.deepEqual(open(s.bulletin).map(i => i.id), [digest.id, merged.id], 'still on the Bulletin');
    assert.ok(s.chat.userSays('and thank her', { answers: digest.id, nonce: 'n2' }).ok, 'a second reply');
    assert.match(s.b.q.at(-1), /Re note 1 \(Email digest, Thursday\): and thank her$/);
    s.chat.userSays('thanks', { answers: merged.id });
    assert.equal(s.b.q.at(-1), `${PREFIX} Re note 2 (Merged #41, restart when you like. Nothing else changed…): thanks`, 'no title: its first words');
    assert.deepEqual(s.bulletin.done([digest.id]), { ok: true });
    assert.match(s.chat.userSays('one more', { answers: digest.id }).error, /cleared already/);
  } finally { s.cleanup(); }
});

// Value: protects=the whole path a page takes: socket, Vega's tools over /mcp, the page's shape and badge, Done typed into Vega's pty; fails_when=bulletin-state isn't broadcast, the shape loses items, notes or the badge count, a note's reply never reaches Vega's pty naming the note, or Done never reaches Vega; seam=the scripted Vega in a pty; no_claim=Claude's own reading of the lines
test('the page against the real server: a question and a note from Billion, in the thread and on the paper, the badge, a reply to the note, Done', async () => {
  process.env.FAKE_STEP_MS = '250';
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const client = connect({ open: () => new WebSocket(`ws://127.0.0.1:${app.port}/`, { origin: `http://127.0.0.1:${app.port}`, headers: { cookie: app.cookie } }) });
  const until = (ok, ms = 8000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { off(); reject(new Error(`timed out: ${JSON.stringify(shape(client.state))}`)); }, ms);
    const off = client.on(s => { if (ok(s)) { clearTimeout(t); queueMicrotask(() => off()); resolve(shape(s)); } });
  });
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  try {
    const first = await until(s => s.bulletin);
    assert.deepEqual(first.today.projects, []);
    await mcp('notify_user', { text: 'Merge PR #42? It deploys to production.', project: 'Agent 007', choices: ['Merge', 'Not yet'], recommended: 'Merge' });
    await mcp('post_note', { text: 'Renewal is due on the 30th.', project: 'Life Admin', title: 'Car insurance' });
    const b = await until(s => shape(s).open === 2 && s.messages.some(m => m.note));
    assert.deepEqual(b.today.projects.map(p => [p.project, p.items.map(i => [i.kind, i.num])]), [['Life Admin', [['note', 2]]], ['Agent 007', [['question', 1]]]], 'the newest project first');
    assert.ok(client.state.messages.some(m => m.q?.n === 1 && m.text.startsWith('Merge PR #42?')), 'the question is in the thread');
    assert.ok(client.state.messages.some(m => m.note && m.text.includes('Renewal is due')), 'and the note');
    const note = b.today.projects[0].items[0];
    // A reply to the note: typed into Vega's pty led by the note, a message of the user's, and the note stays open
    assert.deepEqual(await client.say('renew it', { answers: note.id }), { ok: true });
    await until(s => s.messages.some(m => m.from === 'billion' && m.text.includes('About “Re note 2 (Car insurance): renew it”')), 15000);
    assert.ok(client.state.messages.some(m => m.from === 'owner' && m.text === 'renew it' && m.reNote?.num === 2), 'the user\'s own message in the thread');
    assert.equal(shape(client.state).open, 2, 'the note is still open');
    client.done([note.id]);
    const after = await until(s => shape(s).open === 1);
    assert.equal(after.today.projects.find(p => p.project === 'Life Admin').items[0].status, 'done');
    assert.ok(client.state.messages.some(m => m.note?.status === 'done' && m.text.includes('Renewal is due')), 'still in the Log');
    client.done([b.today.projects[1].items[0].id]);
    await until(s => shape(s).open === 0 && s.messages.some(m => m.text?.startsWith('Done: done.')));
  } finally {
    client.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// Value: protects=starting the real server on an old bulletins.json; fails_when=asking the queued question during createBulletin reaches chat's onQuestion before index.js has bulletin (the 11/16 "Cannot access 'bulletin' before initialization" crash on npm start); why_new=the migration test above wires its own chat and bulletin; seam=startServer
test('the real server starts on an old { queue, current, past } bulletins.json and asks what was queued', async () => {
  const dir = seededDir();
  const at = new Date(Date.now() - 3600_000).toISOString();
  writeFileSync(join(dir, 'bulletins.json'), JSON.stringify({
    lastAt: at,
    queue: [{ id: 'old-q', n: 1, project: 'A', urgency: 'normal', text: 'Queued before the upgrade?', at, status: 'queued' }],
    current: { id: '2026-11-16 15:30', at, releasedAt: at, items: [] },
    past: [],
  }));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  try {
    assert.deepEqual(app.bulletin.view().current.items.map(i => [i.text, i.status]), [['Queued before the upgrade?', 'open']]);
    assert.ok(!('queue' in JSON.parse(readFileSync(join(dir, 'bulletins.json'), 'utf8'))), 'migrated and saved');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// Value: protects=server/index.js's wiring: Vega mode by default and the page's "next" read off the Daily routine schedule; fails_when=the default stays on fixed times or the routine lookup breaks
test('the real server: Billion mode by default, and the next run of the "Daily routine" schedule in bulletin-state', async () => {
  const dir = seededDir(), repo = fakeRepo('life');
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: false });
  try {
    const v = app.bulletin.view();
    assert.deepEqual([v.mode, v.times, v.next, v.routineAt], ['billion', 'billion', null, null], 'no config: Vega releases, no routine yet');
    assert.ok(!app.quests.addRepo(repo.dir).error);
    app.quests.post({ title: 'Nightly HN picks', repo: 'life', schedule: '0 6 * * *', requiresPr: false });
    const routine = app.quests.post({ title: 'Daily routine', repo: 'life', schedule: '0 8,15 * * *', requiresPr: false });
    assert.ok(!routine.error, routine.error);
    const card = app.quests.cards().find(c => c.title === 'Daily routine');
    assert.equal(app.bulletin.view().routineAt, card.nextRunAt);
    // The log held (an update, a usage limit): its nextRunAt not moved on past the run, which fires once the hold lifts.
    // No time then, never a past one, nor a later slot the run will come before
    card.nextRunAt = new Date(Date.now() - 5 * 60e3).toISOString();
    assert.equal(app.bulletin.view().routineAt, null);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
    repo.cleanup();
  }
});

// Value: protects=the user's 11/28 design: every open question in one list in Vega's order (urgency, then rank), never split
//   into new and still open, so an urgent old question can't sink under a trivial new one; one asked since the bulletin before
//   the one out is marked recent (the page's New tag), in its ranked place; fails_when=a blocking old question sits below a
//   normal new one, rank doesn't decide within an urgency, an old question is recent again, or a question is listed twice
test('one list: a blocking old question above a normal new one, rank decides within an urgency; recent only on the new ones', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    const shaped = () => shape({ bulletin: s.bulletin.view() }).today;
    const names = t => t.questions.flatMap(p => p.items.map(i => `Q${i.n}${i.recent ? ' new' : ''}`));
    s.bulletin.notify('Renew the staging certificate?', { project: 'Agent 007', urgency: 'blocking' });
    s.bulletin.note('Monday digest', { project: 'Life Admin', title: 'Email digest' });
    let t = shaped();
    assert.deepEqual([names(t), t.notes.flatMap(p => p.items.map(i => i.num))], [['Q1 new'], [2]], 'before any bulletin, every question is recent; notes apart');
    s.clock.t = at(9, 30); s.bulletin.releaseNow({ brief: 'Morning.' });
    assert.deepEqual(names(shaped()), ['Q1 new'], 'asked during the routine that released it: still recent on that bulletin');
    s.clock.t = at(11); s.bulletin.notify('Archive the drafts?', { project: 'Finnamon', urgency: 'low' });
    s.clock.t = at(15, 30); s.bulletin.releaseNow({ brief: 'Afternoon.' });
    s.clock.t = at(16); s.bulletin.notify('Merge #42?', { project: 'Agent 007' });
    s.clock.t = at(16, 5); s.bulletin.notify('Book the dentist?', { project: 'Life Admin' });
    t = shaped();
    assert.deepEqual(names(t), ['Q1', 'Q4 new', 'Q3 new', 'Q2 new'], 'the blocking old question first, above the normal new ones (newest first), low last; Q1 recent no more');
    assert.deepEqual(t.questions.map(p => p.project), [null], 'one list across projects');
    assert.ok(t.questions.every(p => p.items.every(i => i.kind === 'question')) && t.notes.every(p => p.items.every(i => i.kind === 'note')), 'questions apart from notes');
    // Vega's rank decides within an urgency: the older one ranked first goes above the newer
    const q = n => open(s.bulletin).find(i => i.n === n);
    assert.equal(s.bulletin.rank([{ q: 3 }, { q: 4 }]).ok, true);
    assert.deepEqual(names(shaped()), ['Q1', 'Q3 new', 'Q4 new', 'Q2 new'], 'ranked: Q3 above Q4, both under the blocking one');
    assert.equal(s.bulletin.rank([{ q: 2, urgency: 'normal' }, { q: 4 }]).ok, true); // the low one made normal and ranked first
    assert.deepEqual(names(shaped()), ['Q1', 'Q2 new', 'Q4 new', 'Q3 new'], 'one ranked first goes above the new ones of its urgency');
    assert.equal(q(1).urgency, 'blocking');
    s.clock.t = at(20); s.bulletin.releaseNow({ brief: 'Evening.' });
    t = shaped();
    assert.deepEqual(names(t), ['Q1', 'Q2', 'Q4 new', 'Q3 new'], 'the next bulletin: the order kept, Q2 (asked before the afternoon one) recent no more');
    const all = names(t);
    assert.equal(new Set(all).size, all.length, 'no question listed twice');
    assert.equal(s.bulletin.view().current.prevAt, undefined, 'prevAt is the server\'s own');
  } finally { s.cleanup(); }
});

// Value: protects=a digest replacing yesterday's instead of stacking (series or replaces); fails_when=two digests are open at once,
//   the old one leaves the Log, a note of another series is closed, or a bad series or replaces is taken
test('post_note series and replaces: the new note takes the open one of its series off the Bulletin; the Log keeps it', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    const call = (name, args) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, s.chat, s.bulletin).result.content[0].text;
    assert.match(call('post_note', { text: 'Monday: quiet.', title: 'Email digest, Mon', series: 'email-digest' }), /^Said in chat, and note 1 under general/);
    call('post_note', { text: 'Three links.', title: 'Evening picks', series: 'evening-picks' });
    s.clock.t += 1000;
    assert.match(call('post_note', { text: 'Tuesday: one bill.', title: 'Email digest, Tue', series: 'Email-Digest' }), /^Said in chat, and note 3 under general on the Bulletin until the user clears it\. It replaces note 1, now off the Bulletin \(still in the Log\)\./);
    assert.deepEqual(open(s.bulletin).map(i => i.title).sort(), ['Email digest, Tue', 'Evening picks'], 'one digest open; the other series untouched');
    const old = items(s.bulletin).find(i => i.title === 'Email digest, Mon');
    assert.deepEqual([old.status, old.replacedBy], ['replaced', 3]);
    assert.equal(s.chat.messages().find(m => m.note?.id === old.id).note.status, 'replaced', 'still in the thread, closed');
    assert.deepEqual(shape({ bulletin: s.bulletin.view() }).today.notes.flatMap(p => p.items.map(i => i.title)), ['Email digest, Tue', 'Evening picks'], 'off the page');
    assert.match(call('list_bulletin', {}), /\[note, general, series email-digest\] Email digest, Tue/);
    // replaces: one note by its number
    const picks = open(s.bulletin).find(i => i.title === 'Evening picks');
    assert.deepEqual(s.bulletin.note('Four links.', { title: 'Evening picks, Tue', replaces: picks.num }).replaced, [picks.num]);
    assert.ok(!s.bulletin.isOpen(picks.id));
    assert.match(s.bulletin.note('x', { replaces: 99 }).error, /Nothing open is note 99/);
    assert.match(s.bulletin.note('x', { series: 'email digest!' }).error, /series must be/);
    const q = s.bulletin.notify('A question?');
    assert.match(s.bulletin.note('x', { replaces: q.num }).error, /Nothing open is note/, 'a question is not a note to replace');
    s.clock.t += 1000; s.bulletin.releaseNow({});
    assert.ok(!s.bulletin.view().past.some(p => p.items.some(i => i.status === 'replaced')), 'a replaced note doesn\'t come back in Past bulletins: the Log has it');
  } finally { s.cleanup(); }
});

// Value: protects=an upgrade from before prevAt: an existing bulletins.json loads, keeps every item and number, and splits new from
//   still open by the past list; fails_when=the old file breaks the server, loses an item, or renumbers one
test('an old bulletins.json (no prevAt) loads: items and numbers kept, every question recent until the next bulletin, then only the newer ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-bulletin-'));
  const iso = (h, m = 0) => new Date(at(h, m)).toISOString();
  const q = (n, num, h, extra = {}) => ({ id: `q${n}`, kind: 'question', n, num, project: 'A', urgency: 'normal', text: `Question ${n}`, at: iso(h), status: 'open', ...extra });
  writeFileSync(join(dir, 'bulletins.json'), JSON.stringify({
    lastAt: iso(15, 30),
    edition: { id: '2026-11-08 15:30', at: iso(15, 30), releasedAt: iso(15, 30), brief: 'Afternoon.', by: 'billion' },
    open: [q(1, 4, 7), q(2, 2, 12), { id: 'n1', kind: 'note', num: 1, project: 'B', title: 'Email digest', text: 'Quiet.', at: iso(8), status: 'open' }],
    closed: [],
    past: [{ id: '2026-11-08 08:30', at: iso(8, 30), items: [q(9, 1, 6, { status: 'answered', answer: 'Yes' })] }],
  }));
  const s = setup(dir, { t: at(16) }, { times: 'billion' });
  try {
    const t = shape({ bulletin: s.bulletin.view() }).today;
    assert.deepEqual(t.questions.flatMap(p => p.items.map(i => [i.n, i.num, !!i.recent])), [[2, 2, true], [1, 4, true]], 'when the bulletin before went out is unknown: all recent, numbers kept');
    assert.deepEqual(t.notes.flatMap(p => p.items.map(i => i.num)), [1]);
    assert.equal(JSON.parse(readFileSync(join(dir, 'bulletins.json'), 'utf8')).edition.prevAt, null, 'migrated on load, nothing guessed');
    assert.equal(s.bulletin.notify('Next').n, 10, 'Q numbers go on');
    s.clock.t = at(20); s.bulletin.releaseNow({});
    const later = shape({ bulletin: s.bulletin.view() }).today;
    assert.deepEqual(later.questions.flatMap(p => p.items.map(i => [i.n, !!i.recent])), [[10, true], [2, false], [1, false]], 'the next bulletin: only the one asked since is recent');
  } finally { s.cleanup(); }
});

// Value: protects=the user's 11/25 ask: what still needs the user comes first; everything answered, cleared or taken down since
//   the bulletin leaves the three parts for one list (the page's fold at the bottom), in the parts' order, nothing lost; an item
//   the page holds (closed while it was on screen) stays in its part until let go; fails_when=a closed item sits in a part above
//   an open one, the closed list misses one or takes an open one, or a held item jumps away
test('the page\'s shape: closed since this bulletin out of the parts into one list; a held item stays put', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    const b = s.bulletin;
    const old = b.notify('Renew the insurance?', { project: 'Life Admin', choices: ['Renew', 'Quotes'] });
    s.clock.t += 1000; b.releaseNow({ brief: 'Morning.' });
    s.clock.t += 1000;
    const asked = ['Merge #42?', 'Fix the flaky tests?', 'Buy the domain?'].map(text => b.notify(text, { project: 'Agent 007', choices: ['Yes', 'No'] }));
    const note = b.note('Bin day moves to Thursday.', { project: 'Life Admin', title: 'Email digest' });
    s.clock.t += 1000; b.releaseNow({ brief: 'Evening.' });
    s.chat.answer(asked[0].id, 'Yes');
    s.chat.answer(asked[1].id, 'No');
    b.done([asked[2].id, note.id]);
    const ids = list => list.flatMap(p => p.items.map(i => i.id));
    const t = shape({ bulletin: b.view() }).today;
    assert.deepEqual([ids(t.questions), ids(t.notes)], [[old.id], []], 'only the open one in the parts, nothing above it');
    assert.deepEqual(ids(t.closed).sort(), [...asked.map(r => r.id), note.id].sort(), 'every closed one in the fold\'s list');
    assert.deepEqual(t.closed.flatMap(p => p.items.map(i => [i.status, i.answer ?? null, !!i.done])),
      [['answered', 'Done', true], ['answered', 'No', false], ['answered', 'Yes', false], ['done', null, true]], 'as they are now (what was chosen, or cleared), the questions before the note, as on the paper');
    assert.equal(t.projects.flatMap(p => p.items).length, 5, 'projects still has them all (the release button reads it)');
    const held = shape({ bulletin: b.view() }, new Set([asked[0].id])).today;
    assert.deepEqual([ids(held.questions).includes(asked[0].id), ids(held.closed).includes(asked[0].id)], [true, false], 'held: still in its part, not in the fold');
    const two = { current: { items: [{ id: 'a', kind: 'question', project: 'P', status: 'answered', recent: true }, { id: 'b', kind: 'question', project: 'P', status: 'open', recent: true }] } };
    assert.deepEqual(ids(shape({ bulletin: two }, new Set(['a'])).today.questions), ['a', 'b'], 'held: in its own place, not dropped below the open one after it');
    s.clock.t += 1000; b.releaseNow({});
    assert.deepEqual(shape({ bulletin: b.view() }).today.closed, [], 'the next bulletin takes them into the past list, as before');
  } finally { s.cleanup(); }
});

// Value: protects=the user's 11/27 ask: Vega re-ranks the open questions in each routine (urgency then rank), and the paper follows;
//   fails_when=the tool can't change urgency or rank, accepts a closed or unknown Q, half-applies a bad call, or isn't saved
test('rank_questions: Vega re-orders the open questions across projects, sets urgency; unknown and closed refused by name, nothing half-done', () => {
  const s = setup(undefined, undefined, { times: 'billion' });
  try {
    const call = (name, args) => handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, s.chat, s.bulletin).result.content[0].text;
    const ask = (text, o) => { s.clock.t += 1000; return s.bulletin.notify(text, o); };
    const q1 = ask('Renew the insurance?', { project: 'Life Admin' });
    const q2 = ask('Merge #42?', { project: 'Agent 007', rank: 1 });
    const q3 = ask('Order seeds?', { project: 'Garden', urgency: 'low' });
    const q4 = ask('Fix the flaky tests?', { project: 'Agent 007' });
    s.bulletin.note('Bin day moves.', { project: 'Life Admin' });
    const order = () => open(s.bulletin).filter(i => i.kind !== 'note').map(i => i.n);
    assert.deepEqual(order(), [q2.n, q4.n, q1.n, q3.n], 'as asked: rank 1, then the newest, low last');
    const out = call('rank_questions', { order: [{ q: q3.n, urgency: 'blocking' }, { q: q1.n }] });
    assert.equal(out, `Re-ranked. The questions on the Bulletin now read: Q${q3.n} (blocking), Q${q1.n}, Q${q4.n}, Q${q2.n}.`);
    assert.deepEqual(order(), [q3.n, q1.n, q4.n, q2.n], 'blocking first; then ranked; the ones left out after, newest first, their old rank gone');
    const t = shape({ bulletin: s.bulletin.view() }).today;
    assert.deepEqual(t.questions[0].items.map(i => [i.n, i.project, i.urgency ?? 'normal']), [[q3.n, 'Garden', 'blocking'], [q1.n, 'Life Admin', 'normal'], [q4.n, 'Agent 007', 'normal'], [q2.n, 'Agent 007', 'normal']], 'the page reads the same order, one list');
    assert.match(call('list_bulletin', {}), new RegExp(`\\[Q${q3.n}, Garden, blocking, rank 1, new\\][^\\n]*\\n {2}\\d+\\. \\[Q${q1.n}, Life Admin, rank 2, new\\]`));
    // Refusals: by name, and nothing changes
    s.chat.answer(open(s.bulletin).find(i => i.n === q4.n).id, 'Yes');
    const before = JSON.stringify(s.bulletin.view());
    assert.match(call('rank_questions', { order: [{ q: q2.n }, { q: q4.n }, { q: 77 }] }), new RegExp(`Q${q4.n} is closed already \\(answered\\); Q77 is not on the Bulletin\\. Nothing was re-ranked`));
    assert.match(call('rank_questions', { order: [{ q: q2.n }, { q: q2.n }] }), /listed twice/);
    assert.match(call('rank_questions', { order: [{ q: q2.n, urgency: 'soon' }] }), /urgency must be/);
    assert.match(call('rank_questions', { order: [] }), /at least one/);
    const note = open(s.bulletin).find(i => i.kind === 'note');
    assert.match(s.bulletin.rank([{ q: note.num }]).error ?? '', /not on the Bulletin|closed already/, 'a note is not a question to rank');
    assert.equal(JSON.stringify(s.bulletin.view()), before, 'a refused call changes nothing');
    // Saved: a restart reads the same order
    const again = setup(s.dir, s.clock, { times: 'billion' });
    assert.deepEqual(open(again.bulletin).filter(i => i.kind !== 'note').map(i => i.n), [q3.n, q1.n, q2.n]);
    const saved = JSON.parse(readFileSync(join(s.dir, 'bulletins.json'), 'utf8')).open.find(i => i.n === q3.n);
    assert.deepEqual([saved.urgency, saved.rank], ['blocking', 1]);
  } finally { s.cleanup(); }
});

// Value: protects=old bulletins.json files load unchanged: urgency and rank were always there, so no migration; fails_when=a file
//   without rank (or with notify_user's rank) breaks the load or the order, or is rewritten
test('rank_questions on an old bulletins.json: loads as it was, no migration, and the ranks it had still order it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'star-quest-bulletin-'));
  const iso = (h, m = 0) => new Date(at(h, m)).toISOString();
  const q = (n, num, h, extra = {}) => ({ id: `q${n}`, kind: 'question', n, num, project: 'A', urgency: 'normal', text: `Question ${n}`, at: iso(h), status: 'open', ...extra });
  const file = JSON.stringify({
    lastAt: iso(8, 30),
    edition: { id: '2026-11-08 08:30', at: iso(8, 30), releasedAt: iso(8, 30), prevAt: null, brief: 'Morning.', by: 'billion' },
    open: [q(1, 1, 7, { project: 'B' }), q(2, 2, 7, { rank: 1 }), q(3, 3, 6, { project: 'C', urgency: 'blocking' })],
    closed: [], past: [],
  });
  writeFileSync(join(dir, 'bulletins.json'), file);
  const s = setup(dir, { t: at(9) }, { times: 'billion' });
  try {
    assert.equal(readFileSync(join(dir, 'bulletins.json'), 'utf8'), file, 'not rewritten on load');
    assert.deepEqual(open(s.bulletin).map(i => i.n), [3, 2, 1], 'blocking, then the rank it had, across projects');
    assert.deepEqual(s.bulletin.rank([{ q: 1 }]).order.map(i => i.q), [3, 1, 2]);
  } finally { s.cleanup(); }
});

// Value: protects=the user's 11/27 ask: Vega's summary from its latest routine is what the box says, also with nothing open; the
//   all-clear only before the first edition; a stopped Vega still first; the "next" line never names a time gone by;
//   fails_when=the box falls back to "All clear" once the user clears everything, or names a past run
test('Vega\'s box: the latest brief with 0 open; the all-clear only before the first bulletin; never a past routine time', () => {
  const now = at(19, 50);
  const base = { connected: true, loaded: true, running: true, down: false, open: 0 };
  const today = (o = {}) => ({ id: '2026-11-08 19:45', brief: '', on: true, billion: true, next: null, routineAt: null, ...o });
  const brief = 'Merged the fix; nothing waits on you.';
  assert.equal(bulletinSay({ ...base, today: today({ brief }) }, now), brief, '0 open: the summary stays');
  assert.equal(bulletinSay({ ...base, open: 2, today: today({ brief }) }, now), brief);
  assert.match(bulletinSay({ ...base, running: false, today: today({ brief }) }, now), /^I'm not running/, 'a stopped Vega comes first');
  assert.match(bulletinSay({ ...base, down: true, running: false, today: today({ brief }) }, now), /^I've stopped/);
  assert.match(bulletinSay({ ...base, connected: false, today: today({ brief }) }, now), /lost the line/);
  const later = new Date(at(23, 45)).toISOString(), past = new Date(at(19, 45)).toISOString();
  assert.equal(bulletinSay({ ...base, today: today({ id: null, routineAt: later }) }, now), 'All clear. My questions and notes collect here as I say them, and I sum them up with my daily routine, next around 23:45.', 'before the first bulletin');
  assert.doesNotMatch(bulletinSay({ ...base, today: today({ id: null, routineAt: past }) }, now), /19:45/, 'never a run already past');
  assert.equal(bulletinNext(today({ routineAt: later }), now), ' Next: when Vega\'s routine runs (next ~23:45).');
  assert.equal(bulletinNext(today({ routineAt: past }), now), ' Next: Vega releases it with its routine.', 'a past time is no time');
  assert.match(bulletinSay({ ...base, today: today({ brief, on: false }) }, now), /^All clear\. When I ask/, 'bulletins off: no edition will replace an old brief');
  // The server side of the same rule: a routine time already gone is not sent
  const s = setup(undefined, { t: now }, { times: 'billion', routine: () => past });
  try {
    assert.equal(s.bulletin.view().routineAt, null);
    // The user's Release now, and the safety net, keep Vega's latest summary; Vega's own release without one doesn't
    s.bulletin.releaseNow({ brief });
    s.clock.t += 60e3; s.bulletin.startNow();
    assert.equal(s.bulletin.view().current.brief, brief, 'started by the user: the summary stays');
    s.bulletin.setBrief('Queued for the next.');
    s.clock.t += 60e3; s.bulletin.startNow();
    assert.equal(s.bulletin.view().current.brief, 'Queued for the next.', 'a queued brief still goes out');
  } finally { s.cleanup(); }
});
