// The Bulletin's two parts (public/bulletin.js render), on the real server: Questions (one list, Vega's order), then Notes.
// protects: the user's 11/28 design: every open question in one list by urgency then Vega's rank, so a blocking question from
//   before the last bulletin sits above the new ones; a question asked since the bulletin before this one tagged New (a quiet
//   label, no fill) in its ranked place; questions apart from notes, each its own slip, listed once; a digest posted in a series
//   replacing the one before it; a long note folded to its first line until Show all (in place, keeping the focus)
// fails_when: the questions split into new and still open again, a blocking old question sits under a normal new one, rank
//   doesn't order an urgency, an old question is tagged New, the question's New is filled like a note's, a note sits among the
//   questions, two digests of one series are both on the page, or a long note shows in full folded
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const DIGEST = d => `**Needs you:** nothing urgent ${d}.\n\n- Bin day moves to Thursday.\n- The dentist sent a reminder.`;
const texts = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => [...e.childNodes].filter(n => !n.hidden).map(n => n.textContent).join('').trim()))`;

test('the Bulletin: one list of questions in Vega\'s order, New a quiet label; notes after; a series note replaces its predecessor; a long note folds', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const tick = () => new Promise(r => setTimeout(r, 15));
  try {
    const b = app.bulletin;
    b.notify('Renew the insurance?', { project: 'Life Admin', choices: ['Renew', 'Shop around'], urgency: 'blocking' });
    b.note(DIGEST('on Monday'), { project: 'Life Admin', title: 'Email digest, Mon', series: 'email-digest' });
    await tick(); b.releaseNow({ brief: 'Morning.' }); await tick();
    b.notify('Merge #42?', { project: 'Agent 007', choices: ['Merge', 'Not yet'], rank: 1 });
    await tick(); b.releaseNow({ brief: 'Afternoon.' }); await tick();
    b.notify('Buy the domain?', { project: 'Finnamon', choices: ['Buy it', 'Not yet'] });
    b.note(DIGEST('on Tuesday'), { project: 'Life Admin', title: 'Email digest, Tue', series: 'email-digest' });
    for (const [width, mobile] of [[1440, false], [390, true]]) {
      await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width, height: 1400, mobile });
      await page.until('document.querySelectorAll(".projects .item").length === 4', 20000);
      const part = p => `.projects [data-part=${p}]`;
      assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects .part:not([hidden]) > .sec'))).map(t => t.replace(/\s*\d+$/, '')), ['Questions', 'Notes'], `${width}: two parts, no new / still open split`);
      assert.deepEqual(JSON.parse(await page.evaluate(texts(`${part('questions')} .item .kind`))), ['Q1, Blocking, Life Admin', 'Q2, New, Agent 007', 'Q3, New, Finnamon'],
        `${width}: the blocking one from before the last bulletin first; then Vega's rank (Q2) above the newer Q3; New only on the two asked since the bulletin before this one`);
      assert.deepEqual(JSON.parse(await page.evaluate(texts(`${part('notes')} .item .kind`))), ['Note · Email digest, Tue, New'], 'one digest, New since the bulletin: the series replaced Monday\'s');
      assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll(".projects .item:not(.note)")].map(li => [li.closest("[data-part]").dataset.part, li.matches(".qslip")]))`)),
        [['questions', true], ['questions', true], ['questions', true]], 'every question a slip, in the one part');
      const fill = JSON.parse(await page.evaluate(`JSON.stringify([".projects .qslip .new:not([hidden])", ".projects .note .new:not([hidden])"].map(s => getComputedStyle(document.querySelector(s)).backgroundColor))`));
      assert.deepEqual([fill[0], fill[1] !== fill[0]], ['rgba(0, 0, 0, 0)', true], 'a question\'s New is a label, no fill; a note\'s keeps its tag');
      // Folded to its first line: Show all opens it in place (the list shows) and keeps the focus; Show less folds it again
      const note = `${part('notes')} .item.note`;
      assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([document.querySelector("${note} .words").textContent, document.querySelector("${note} .more").textContent, document.querySelector("${note} .more").hidden])`)),
        ['Needs you: nothing urgent on Tuesday.', 'Show all', false]);
      await page.evaluate(`document.querySelector("${note} .more").click()`);
      assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([document.querySelectorAll("${note} .words li").length, document.querySelector("${note} .more").getAttribute("aria-expanded"), document.activeElement === document.querySelector("${note} .more")])`)),
        [2, 'true', true]);
      await page.evaluate(`document.querySelector("${note} .more").click()`);
      assert.equal(await page.evaluate(`document.querySelectorAll("${note} .words li").length`), 0);
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'nothing overflows');
    }
    assert.equal(app.chat.messages().find(m => m.note?.title === 'Email digest, Mon')?.note.status, 'replaced', 'Monday\'s digest is still in the Log');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
