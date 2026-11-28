// The Bulletin collects what Vega asks and tells, and chat still says it: headless Chrome (test/chrome.js), the real
// server and the scripted Vega, whose question and note come over its own /mcp tools.
// protects: a question and a note from Vega each in Home's Log and on the Bulletin's paper (the question under New questions, the note under Notes, the note as a note: no
//   choices, a Reply and a Done control, its title over its words, a link that works), the menu badge counting both, Reply
//   then Done in one row under the item's text (desktop and phone; a question's choices then Done the same way), the text
//   the item's full width, Reply hidden while its box is open, Reply and Your own words
//   opening a box right under the item (focused, Esc or Cancel back to the button, a refusal kept in it),
//   sending the user's words (a reply to the note while it stays open, an answer to the question) and then going Home,
//   and Done on the note taking it off the Bulletin's open list and the badge while the Log keeps it, staying on the Bulletin
// fails_when: either misses the Log or the paper, the note gets choices, Reply is missing, not in one row with Done under the
//   text, the text narrowed by a side column, Reply still shown with its box open, Reply closes the note, the box is not
//   under its item or loses the focus, a send stays on the Bulletin, Done leaves it open or leaves the page, or Done takes it out of the Log
// SHOTS=<dir> saves the Bulletin and Home as screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const NOTE = 'Top three today: [A post on pty sizing](https://example.com/pty) is worth ten minutes.';
const QUESTION = 'Renew the car insurance at $412, or shall I get two quotes?';
const texts = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => e.textContent.trim()))`;
// What shows: the words outside a hidden child (the New tag)
const shown = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => [...e.childNodes].filter(n => !n.hidden).map(n => n.textContent).join('').trim()))`;

test('the Bulletin and Home: Billion\'s note and question in the Log and on the paper; Done takes the note off the Bulletin, not the Log', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, name), await page.shot()); };
  try {
    assert.match((await mcp('notify_user', { text: QUESTION, project: 'Life Admin', choices: ['Renew', 'Get two quotes'], recommended: 'Get two quotes' })).result.content[0].text, /^Asked as Q1/);
    assert.match((await mcp('post_note', { text: NOTE, project: 'Life Admin', title: 'Evening picks' })).result.content[0].text, /^Said in chat, and note 2/);

    // The Bulletin: both on the paper under their project, the note as a note
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".projects .item").length === 2', 20000);
    assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects .part:not([hidden]) > .sec'))).map(t => t.replace(/\s*\d+$/, '')), ['New questions', 'Notes'], 'questions apart from notes, questions first; nothing still open yet');
    assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects .quest h4'))), ['Life Admin'], 'the notes under their project tag; the questions are one list');
    assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects [data-part=asked] .item .proj'))), [', Life Admin'], 'a question names its project in a label');
    assert.deepEqual(JSON.parse(await page.evaluate(shown('.projects .item .kind'))), ['Q1, Life Admin', 'Note · Evening picks'], 'the question in New questions, the note under Notes; each says what it is (nothing is New before the first bulletin)');
    assert.equal(await page.evaluate('document.querySelector(".projects [data-part=asked] .item").classList.contains("qslip")'), true, 'a question is its own slip');
    const note = '.projects .item.note';
    assert.deepEqual(JSON.parse(await page.evaluate(texts(`${note} .opt`))), ['Reply'], 'a note has no choices, only Reply');
    assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects .item:not(.note) .opt'))), ['Get two quotes Recommended', 'Renew', 'Your own words']);
    assert.equal(await page.evaluate(`document.querySelector("${note} .words a")?.href`), 'https://example.com/pty', 'Vega\'s link works on the paper');
    assert.equal(await page.evaluate('document.querySelector(".menu [data-dest=bulletin] .count").dataset.n'), '2', 'the badge counts questions and notes');
    await shot('bulletin.png');

    // No input on Vega's box any more: you answer at the item
    assert.equal(await page.evaluate('document.querySelector(".word textarea, .word input")'), null, 'Vega\'s box has no input');

    // Under the text, one row: Reply then Done (same top, Reply left of Done, both below the words); the words span the
    // item's width (no side column); a question's choices then Done the same way; on a phone too, and nothing overflows
    const pair = `(() => { const li = document.querySelector("${note}"), r = li.querySelector(".opt.reply"), d = li.querySelector(".done"), R = r.getBoundingClientRect(), D = d.getBoundingClientRect(), W = li.querySelector(".words").getBoundingClientRect(), C = li.querySelector(":scope > div").getBoundingClientRect(), L = li.getBoundingClientRect();
      const q = document.querySelector(".projects .item:not(.note)"), qb = [...q.querySelectorAll(".item-acts > *")], Q = q.querySelector(".words").getBoundingClientRect(), QD = q.querySelector(".done").getBoundingClientRect();
      return JSON.stringify([r.nextElementSibling === d, Math.abs(R.top - D.top) < 1, R.right <= D.left, R.top >= W.bottom, Math.abs(C.right - L.right) < 2, Math.abs(W.left - R.left) < 1,
        qb.at(-1).classList.contains("done"), qb.slice(0, -1).every(b => b.matches(".opt")), QD.top >= Q.bottom, document.documentElement.scrollWidth <= innerWidth]); })()`;
    const together = [true, true, true, true, true, true, true, true, true, true];
    assert.deepEqual(JSON.parse(await page.evaluate(pair)), together, 'Reply then Done in one row under the words, the words full width; the question\'s choices then Done');
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until('document.querySelectorAll(".projects .item").length === 2', 20000);
    assert.deepEqual(JSON.parse(await page.evaluate(pair)), together, 'together on a phone too, and nothing overflows');
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".projects .item").length === 2', 20000);

    // Reply on the note opens a box right under it, with the focus in it, and goes while the box is open; Esc closes the
    // box and brings Reply back, with the focus on it; so does Cancel
    const box = `${note} .answer textarea`;
    await page.evaluate(`document.querySelector("${note} .opt.reply").click()`);
    assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([document.activeElement === document.querySelector("${box}"), document.querySelector("${box}").getAttribute("aria-label"), !!document.querySelector("${note} .opt.reply"), !!document.querySelector("${note} .done"), document.querySelectorAll(".answer").length])`)),
      [true, 'Your reply to note 2', false, true, 1], 'one box, under the note, focused and labelled; Reply hidden, Done still there');
    assert.deepEqual(JSON.parse(await page.evaluate(`(() => { const li = document.querySelector("${note}"), D = li.querySelector(".done").getBoundingClientRect(), W = li.querySelector(".words").getBoundingClientRect(), A = li.querySelector(".answer").getBoundingClientRect();
      return JSON.stringify([D.top >= W.bottom, Math.abs(D.left - W.left) < 1, A.top >= W.bottom]); })()`)), [true, true, true], 'Done stays in the row under the words, where Reply began; the box under the words too');
    await page.type('never mind');
    await page.key('Escape');
    assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([!!document.querySelector(".answer"), document.activeElement === document.querySelector("${note} .opt.reply"), location.pathname])`)),
      [false, true, '/bulletin.html'], 'Esc cancels (not the menu\'s Esc to Home) and Reply is back, with the focus');
    await page.evaluate(`document.querySelector("${note} .opt.reply").click()`);
    assert.equal(await page.evaluate(`!!document.querySelector("${note} .opt.reply")`), false, 'hidden again while the box is open');
    await page.evaluate(`document.querySelector("${note} .answer .cancel").click()`);
    assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([!!document.querySelector(".answer"), document.activeElement === document.querySelector("${note} .opt.reply")])`)),
      [false, true], 'Cancel closes the box and brings Reply back, focused');
    assert.deepEqual(JSON.parse(await page.evaluate(pair)), together, 'back in its place, left of Done');

    // A refusal keeps the words in the box and says why under the item, on the Bulletin
    await page.evaluate(`document.querySelector("${note} .opt").click()`);
    await page.evaluate(`document.querySelector("${box}").value = "x".repeat(200001); document.querySelector("${note} .answer").requestSubmit()`);
    await page.until(`!document.querySelector("${note} .err").hidden`, 10000);
    assert.match(await page.evaluate(`document.querySelector("${note} .err").textContent`), /over 200000 characters/);
    assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([document.querySelector("${box}")?.value.length, location.pathname])`)), [200001, '/bulletin.html']);

    // Enter sends the reply to Vega led by the note, and the page goes Home; the note stays open
    await page.evaluate(`document.querySelector("${box}").value = ""; document.querySelector("${box}").focus()`);
    await page.type('save the pty one for Sunday');
    await page.key('Enter');
    await page.until('location.pathname === "/"', 10000);
    const reply = app.chat.messages().find(m => m.from === 'owner' && m.reNote);
    assert.deepEqual([reply?.text, reply?.reNote.num, reply?.reNote.about], ['save the pty one for Sunday', 2, 'Evening picks']);
    assert.equal(app.bulletin.view().current.items.filter(i => i.status === 'open').length, 2, 'the note stays open');

    // Your own words on the question: the box under it, Send answers it in the thread, and the page goes Home
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".projects .item").length === 2', 20000);
    const q = '.projects .item:not(.note)';
    await page.evaluate(`[...document.querySelectorAll("${q} .opt")].find(b => b.textContent === "Your own words").click()`);
    assert.equal(await page.evaluate(`document.activeElement === document.querySelector("${q} .answer textarea")`), true);
    await page.type('Get two quotes, but only from the big three');
    await page.evaluate(`document.querySelector("${q} .answer .go").click()`);
    await page.until('location.pathname === "/"', 10000);
    const answered = app.chat.messages().find(m => m.q?.text === QUESTION || m.text?.startsWith(QUESTION))?.q;
    assert.deepEqual([answered?.status, answered?.answer], ['answered', 'Get two quotes, but only from the big three']);
    assert.ok(app.chat.messages().some(m => m.from === 'owner' && m.text === 'Get two quotes, but only from the big three'), 'the words in the thread, as the user\'s');
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until(`document.querySelector("${note}") && document.querySelector(".menu [data-dest=bulletin] .count").dataset.n === "1"`, 20000);

    // Done on the note: off the open list and the badge
    await page.evaluate(`document.querySelector("${note} .done input").click()`);
    await page.until(`document.querySelector("${note}")?.classList.contains("closed") && document.querySelector("${note} .done input").checked`, 10000);
    await page.until('document.querySelector(".menu [data-dest=bulletin] .count")?.hidden', 10000);
    assert.equal(app.bulletin.view().current.items.filter(i => i.status === 'open').length, 0);
    assert.equal(await page.evaluate('location.pathname'), '/bulletin.html', 'Done stays on the Bulletin');
    await shot('bulletin-done.png');

    // Home: the question and the note are both in the Log, the note still there after its Done
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0', 20000);
    await page.evaluate('document.querySelector("[aria-controls=log]").click()');
    const log = JSON.parse(await page.evaluate(texts('.said.by .body')));
    assert.ok(log.some(t => t.startsWith(QUESTION)), 'the question is in the Log');
    assert.ok(log.some(t => t.startsWith('Evening picks') && t.includes('A post on pty sizing')), 'the note is in the Log, after its Done too');
    assert.ok(JSON.parse(await page.evaluate(texts('.said:not(.by) b span'))).includes('You, re note 2'), 'the reply in the Log as the user\'s, naming the note');
    await shot('home.png');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// The user's 11/25 ask: answered and cleared items no longer push the open ones down the page.
// protects: closed since this bulletin out of the three parts, into one folded line at the bottom of the paper that counts
//   them and opens to each struck through with what came of it; the open question first; an item cleared on the page held where
//   it was (closed, ticked) for a moment and then folded away, the count going up; a choice on the page going Home and, on the
//   way back, folded with the others
// fails_when: a closed item sits in a part or above an open one, the line misses or miscounts, opening it does not show them
//   with their outcome, a cleared item jumps away at once or never leaves its part, or an answer given on the page comes back unfolded
test('the Bulletin: what closed since this bulletin folds into one line at the bottom; open items first', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const tick = () => new Promise(r => setTimeout(r, 15));
  try {
    const b = app.bulletin;
    const old = b.notify('Renew the insurance?', { project: 'Life Admin', choices: ['Renew', 'Get quotes'] });
    await tick(); b.releaseNow({ brief: 'Morning.' }); await tick();
    const asked = ['Merge #42?', 'Fix the flaky tests?', 'Buy the domain?', 'Book the dentist?'].map(text => b.notify(text, { project: 'Agent 007', choices: ['Yes', 'No'] }));
    const note = b.note('Bin day moves to Thursday.', { project: 'Life Admin', title: 'Email digest' });
    await tick(); b.releaseNow({ brief: 'Evening.' }); await tick();
    app.chat.answer(asked[0].id, 'Yes');
    app.chat.answer(asked[1].id, 'No');
    b.done([asked[2].id, note.id]); // asked[3] stays open, new

    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until('!document.querySelector(".since").hidden && document.querySelectorAll(".projects .item").length === 2', 20000);
    const paper = `JSON.stringify({ parts: [...document.querySelectorAll(".projects .item")].map(li => [li.closest(".part").dataset.part, li.dataset.id, li.classList.contains("closed")]),
      line: document.querySelector(".since summary").textContent, open: document.querySelector(".since").open,
      below: document.querySelector(".since").getBoundingClientRect().top >= Math.max(...[...document.querySelectorAll(".projects .item")].map(li => li.getBoundingClientRect().bottom)),
      last: document.querySelector(".today").lastElementChild.matches(".since"), counts: [...document.querySelectorAll(".projects .part:not([hidden]) .sec span")].map(s => s.textContent) })`;
    let p = JSON.parse(await page.evaluate(paper));
    assert.deepEqual(p.parts, [['asked', asked[3].id, false], ['waiting', old.id, false]], 'only open items in the parts, new then still open');
    assert.deepEqual([p.line, p.open, p.below, p.last, p.counts], ['2 answered and 2 cleared since this bulletin', false, true, true, ['1', '1']], 'one folded line, at the foot of the paper, under every open item; the parts count their open ones');

    // Opening it: each as it is now, struck through, with what was chosen; nothing to press
    await page.evaluate('document.querySelector(".since summary").click()');
    const inFold = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll(".since .item")].map(li => [li.dataset.id, li.classList.contains("closed"), getComputedStyle(li.querySelector(".words")).textDecorationLine, li.querySelector("small").textContent, li.querySelectorAll("button.opt, input").length]))`));
    assert.deepEqual(inFold.map(([id, ...rest]) => rest), [
      [true, 'line-through', 'Cleared.', 0], [true, 'line-through', 'You chose No.', 0], [true, 'line-through', 'You chose Yes.', 0], [true, 'line-through', 'Cleared.', 0]]);
    assert.deepEqual(inFold.map(([id]) => id).sort(), [asked[0].id, asked[1].id, asked[2].id, note.id].sort());

    // Done on the open new question: it stays where it was, ticked, then folds away with the others
    const q = `.projects .item[data-id="${asked[3].id}"]`;
    await page.evaluate(`document.querySelector('${q} .done input').click()`);
    await page.until(`document.querySelector('${q}')?.classList.contains("closed") && document.querySelector('${q} .done input').checked`, 10000);
    assert.equal(await page.evaluate(`document.querySelector('${q}').closest(".part").dataset.part`), 'asked', 'held in its part a moment, not jumping under the cursor');
    await page.until(`!document.querySelector('${q}') && document.querySelector('.since .item[data-id="${asked[3].id}"]')`, 10000);
    p = JSON.parse(await page.evaluate(paper));
    assert.deepEqual([p.parts, p.line, p.open], [[['waiting', old.id, false]], '2 answered and 3 cleared since this bulletin', true], 'folded in, the count up, the fold still open');
    assert.equal(await page.evaluate('document.querySelector(".projects [data-part=asked] .hint").textContent'), 'No new question left open.', 'not "nothing new": the new ones are in the fold');

    // A choice on the page: Home, as before; back on the Bulletin it is folded with the others and nothing is left open
    await page.evaluate(`[...document.querySelectorAll('.projects .item[data-id="${old.id}"] .opt')].find(o => o.textContent === "Get quotes").click()`);
    await page.until('location.pathname === "/"', 10000);
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until(`document.querySelector('.since .item[data-id="${old.id}"]')`, 20000);
    p = JSON.parse(await page.evaluate(paper));
    assert.deepEqual([p.parts, p.line, p.open], [[], '3 answered and 3 cleared since this bulletin', false], 'on a phone too: no part holds a closed item; the fold starts shut');
    assert.deepEqual(JSON.parse(await page.evaluate('JSON.stringify([[...document.querySelectorAll(".projects .part")].every(s => s.hidden), document.querySelector(".projects .empty").textContent, document.querySelector(".brief").textContent.trim()])')),
      [true, 'Nothing open.', 'Evening.'], 'nothing open: no empty part heading, one line, and Vega\'s summary still on top');
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'nothing overflows');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
