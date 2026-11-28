// The Bulletin's three parts (public/bulletin.js render), on the real server: New questions, Still open, Notes.
// protects: the user's 11/24 ask: questions apart from notes, each question its own slip, the ones still open from before the
//   last bulletin quieter than the new ones, a question listed once, a digest posted in a series replacing the one before it on
//   the page, and a long note folded to its first line until Show all (which opens it where it is and keeps the focus)
// fails_when: a note sits among the questions, an old question shows under New questions again or in both parts, the still-open
//   slips look the same as the new ones, two digests of one series are both on the page, or a long note shows in full folded
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const DIGEST = d => `**Needs you:** nothing urgent ${d}.\n\n- Bin day moves to Thursday.\n- The dentist sent a reminder.`;
const texts = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => [...e.childNodes].filter(n => !n.hidden).map(n => n.textContent).join('').trim()))`;

test('the Bulletin in three parts: new questions, still open (quieter), notes; a series note replaces its predecessor; a long note folds', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const tick = () => new Promise(r => setTimeout(r, 15));
  try {
    const b = app.bulletin;
    b.notify('Renew the insurance?', { project: 'Life Admin', choices: ['Renew', 'Shop around'] });
    b.note(DIGEST('on Monday'), { project: 'Life Admin', title: 'Email digest, Mon', series: 'email-digest' });
    await tick(); b.releaseNow({ brief: 'Morning.' }); await tick();
    b.notify('Merge #42?', { project: 'Agent 007', choices: ['Merge', 'Not yet'] });
    await tick(); b.releaseNow({ brief: 'Afternoon.' }); await tick();
    b.notify('Buy the domain?', { project: 'Finnamon', choices: ['Buy it', 'Not yet'] });
    b.note(DIGEST('on Tuesday'), { project: 'Life Admin', title: 'Email digest, Tue', series: 'email-digest' });
    for (const [width, mobile] of [[1440, false], [390, true]]) {
      await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width, height: 1400, mobile });
      await page.until('document.querySelectorAll(".projects .item").length === 4', 20000);
      const part = p => `.projects [data-part=${p}]`;
      assert.deepEqual(JSON.parse(await page.evaluate(texts(`${part('asked')} .item .kind`))), ['Q3, Finnamon', 'Q2, Agent 007'], `${width}: new since the bulletin before this one (Q2 came after the morning one)`);
      assert.deepEqual(JSON.parse(await page.evaluate(texts(`${part('waiting')} .item .kind`))), ['Q1, Life Admin'], 'still open from before that, listed once, its project named');
      assert.deepEqual(JSON.parse(await page.evaluate(texts(`${part('notes')} .item .kind`))), ['Note · Email digest, TueNew'], 'one digest, New since the bulletin: the series replaced Monday\'s');
      assert.deepEqual(JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll(".projects .item:not(.note)")].map(li => [li.closest("[data-part]").dataset.part, li.matches(".qslip"), li.matches(".quiet")]))`)),
        [['asked', true, false], ['asked', true, false], ['waiting', true, true]], 'every question a slip; the still-open ones quiet');
      const look = JSON.parse(await page.evaluate(`JSON.stringify([".projects [data-part=asked] .qslip", ".projects [data-part=waiting] .qslip"].map(s => getComputedStyle(document.querySelector(s)).borderTopColor))`));
      assert.notEqual(look[0], look[1], 'the still-open slip is visibly quieter (its frame)');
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
