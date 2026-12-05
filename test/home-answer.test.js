// A question answered in your own words, on Home in a real page: headless Chrome (test/chrome.js), the real
// server and the scripted Vega. No Claude usage.
// protects: your typed answer staying on the stage, marked as your answer to Qn and led by the question, while Vega works and
//   over Vega's reply to it (as a message's box stays over its reply); a reload bringing it back; an answer given on the
//   Bulletin to an older question (not Vega's latest line) showing the same way
// fails_when: the answer's box is dropped after a moment (it used to go after 1.3s, leaving the question as if unanswered),
//   loses its Qn or its question, doesn't come back on a reload, goes when Vega replies (the reply alone, 11/28), or an answer
//   to an older question never shows (view's answer only knew said's question)
// seam=FAKE_STEP_MS slows the scripted Vega's reply so there is a gap to look in
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE = 'document.querySelector(".line").textContent';
const BOXES = 'JSON.stringify([...document.querySelectorAll(".yours .you:not(.leaving)")].map(el => [el.querySelector("small")?.textContent ?? "", el.querySelector("p").textContent]))';
const LEAD = 'Your answer to Q1 · Done, and it was the expired session check.'; // the question, as the Log quotes it (qAbout)

test("a question answered in your own words stays on Home as your answer to Qn, and over Billion's reply", { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-answer-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '6000'; // Vega takes 6s to reply to the answer
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0');
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('ask me something');
    await page.key('Enter');
    // The turn's reply comes first, with Next; the question it asked follows (unread(): a reply ends its group)
    await page.until(`${LINE}.includes("One thing needs you") && !document.querySelector(".next").hidden && !document.body.classList.contains("typing")`, 20000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('Enter');
    const own = '[...document.querySelectorAll(".also .btn")].find(b => b.textContent.includes("own words") && b.offsetParent)';
    await page.until(`!!${own}`, 20000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate(`${own}.click()`);
    await sleep(100);
    await page.type('Show me the diff first');
    await page.key('Enter');
    await sleep(2500); // well past the moment a tapped choice's box shows for
    assert.deepEqual(JSON.parse(await page.evaluate(BOXES)), [[LEAD, 'Show me the diff first']], 'your answer is still on the stage, as your answer to Q1');
    assert.equal(app.chat.messages().find(m => m.q)?.q.status, 'answered');
    // A reload: the thread brings it back
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${BOXES}.includes("Show me the diff first")`);
    assert.deepEqual(JSON.parse(await page.evaluate(BOXES)), [[LEAD, 'Show me the diff first']]);
    assert.equal(await page.evaluate('[...document.querySelectorAll(".said")].some(li => li.textContent.includes("You, to Q1"))'), true, 'the Log marks it as the answer to Q1');
    // Vega replies: your answer stays over the reply to it
    await page.until('document.querySelector(".line").textContent.includes("Show me the diff first: done")', 15000);
    await sleep(1000);
    assert.deepEqual(JSON.parse(await page.evaluate(BOXES)), [[LEAD, 'Show me the diff first']], 'over the reply');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// The user's report (11/28): an answer typed on the Bulletin ("your own words") to Q-older, with another question asked since, then
// Home. The Bulletin's send is chat-send with answers, as here (userSays); its page then goes to '/'
test('an answer given on the Bulletin to an older question shows on Home while Vega works, and over its reply', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-answer-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '3000'; // a gap to look in while Vega works on the answer
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const open = () => app.chat.messages().filter(m => m.q?.status === 'open');
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0');
    for (const words of ['ask me something', 'ask me another']) {
      const had = open().length;
      app.chat.userSays(words);
      for (let i = 0; i < 300 && (open().length === had || app.chat.status().working); i++) await sleep(100);
    }
    const [older, newer] = open();
    assert.ok(older && newer, 'two questions open');
    assert.deepEqual(app.chat.userSays('Not before Friday', { answers: older.q.id }), { ok: true });
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie }); // the Bulletin goes home
    await page.until(`${BOXES}.includes("Not before Friday")`, 5000);
    const lead = `Your answer to Q${older.q.n} · Done, and it was the expired session check.`;
    assert.deepEqual(JSON.parse(await page.evaluate(BOXES)), [[lead, 'Not before Friday']], 'while Vega works on it');
    await page.until('document.querySelector(".line").textContent.includes("Not before Friday: done")', 15000);
    await sleep(1000);
    assert.deepEqual(JSON.parse(await page.evaluate(BOXES)), [[lead, 'Not before Friday']], 'over its reply');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
