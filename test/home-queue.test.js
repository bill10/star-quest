// Three messages sent quickly on Home: the second and third wait on the Queue paper, numbered, and the one Vega is on is
// not there: it is in your box over Vega's, once (11/25). Vega's reply to the first keeps the box until Enter, while What I've
// done shows it working on the second (the message, in your words, its steps and clock); the third is withdrawn from the
// paper. Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: reading a reply while Vega takes up the next queued message (11/16: "the reply I am reading is replaced by
//   the status before I finish reading it"); the queue as a paper of waiting messages only (11/25: "my first message is
//   being processed right now, why does it still show up in QUEUE")
// fails_when: the box swaps reply 1 for message 2's status before Enter, the paper shows while nothing waits, the message
//   Vega is on is listed on the Queue paper or shown twice, × on the paper doesn't withdraw, or nothing says what Vega is on
//   while reply 1 holds the box
// seam=public/home.js: unread() and acked hold Vega's reply; renderQueue draws .lineup from view().queue; renderLedger the steps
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
const STATUS = 'document.querySelector(".line").matches(".status")';
const PAPER = '!document.querySelector(".lineup").hidden';
const WAITING = '[...document.querySelectorAll(".lineup li .text")].map(t => t.textContent)';
const QUEUE_TEXT = 'document.querySelector(".lineup").textContent';
const FOR = '(f => f.hidden ? null : f.textContent)(document.querySelector(".ledger .for"))';
const AT_STEP = 'document.querySelector(".ledger .at-step").textContent';
const NOW = '(n => n && n.textContent)(document.querySelector(".ledger li.now"))';
const HINT = '(b => b.hidden ? "" : b.querySelector(".pg").textContent)(document.querySelector(".next"))';
const PINNED = '[...document.querySelectorAll(".yours .you:not(.leaving) p")].map(p => p.textContent)';
const env = { FAKE_STEP_MS: '2500', FAKE_STEPS: 'Reading it|Checking it|Writing it down' };

test('the Queue lists only waiting messages; reply 1 stays until Enter while message 2\'s steps are on What I\'m doing; message 3 is withdrawn', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-queue-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0 && !document.body.classList.contains("typing")`, 20000);
    assert.equal(await page.evaluate(PAPER), false, 'no paper while nothing is queued');
    assert.equal(await page.evaluate('!!document.querySelector(".reply .queue, .reply .memo:not(.picked .memo)")'), false, 'nothing queued under the box');

    // Working on one with nothing waiting: no paper; the message is in your box, once
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('First: fix the login bug'); await page.key('Enter');
    await page.until(`${STATUS} && ${PINNED}.length === 1`, 10000);
    await sleep(600);
    assert.equal(await page.evaluate(PAPER), false, 'nothing waits: no Queue paper');
    assert.deepEqual(await page.evaluate(PINNED), ['First: fix the login bug']);

    // Two more: they wait on the paper, numbered; the one Vega is on is not among them, and is on screen once
    for (const t of ['Second: rename the tab', 'Third: check the backup']) { await page.type(t); await page.key('Enter'); await sleep(150); }
    await page.until(`${PAPER} && ${WAITING}.length === 2`, 10000);
    assert.deepEqual(await page.evaluate(WAITING), ['Second: rename the tab', 'Third: check the backup']);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".lineup li .n")].map(n => n.textContent)'), ['1', '2']);
    assert.equal(await page.evaluate(`${QUEUE_TEXT}.includes("First")`), false, 'the message Vega is on is not queued');
    assert.equal(await page.evaluate('!!document.querySelector(".lineup .on")'), false);
    assert.equal(await page.evaluate('document.body.innerText.split("First: fix the login bug").length - 1'), 1, 'said once on the screen');
    assert.equal(await page.evaluate('document.querySelector(".lineup .waiting").textContent'), '2 waiting', 'a count for a screen reader, no sentence');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".lineup .waiting")).position'), 'absolute', 'visually hidden: the numbers say it');

    // Reply 1 arrives; Vega takes up the second at once: it leaves the Queue, and What I'm doing says it is the one being done
    await page.until(`${LINE}.includes("First: fix the login bug") && !${STATUS}`, 30000);
    await page.until(`${FOR} === "Second: rename the tab"`, 10000);
    assert.deepEqual(await page.evaluate(WAITING), ['Third: check the backup']);
    // Withdraw the third from the paper: it leaves, and Vega never gets it; the box stays on reply 1
    await page.evaluate('document.querySelector(".lineup li .drop").click()');
    await page.until(`${WAITING}.length === 0`, 5000);
    assert.equal(app.chat.messages().find(m => m.text === 'Third: check the backup').cancelled, true);
    // While Vega works through the second's steps, the box keeps reply 1: no status, nothing of the second pinned over it, Next to move on
    const seen = new Set();
    while (await page.evaluate(`${FOR} === "Second: rename the tab"`)) {
      assert.equal(await page.evaluate(`${LINE}.includes("First: fix the login bug") && !${STATUS}`), true, 'reply 1 is still in the box');
      assert.deepEqual(await page.evaluate(PINNED), ['First: fix the login bug'], 'the second is on the paper, not pinned over reply 1: over it stands the first, the message it answers (11/23)');
      const now = await page.evaluate(NOW);
      if (now) assert.match(now, /\d+:\d\d$/, 'the current step, with its clock, on the paper');
      seen.add(await page.evaluate(AT_STEP));
      if (await page.evaluate(`${FOR} !== null`)) assert.equal(await page.evaluate('document.querySelector("#say").placeholder'), 'I\'ll answer this once I finish', 'Vega is busy: what you send waits');
      await sleep(200);
    }
    assert.ok(seen.has('Step 2') && seen.has('Step 3'), `message 2's progress showed on What I'm doing: ${[...seen]}`);
    // The second answered too, and nothing waits: the paper folds away, and still reply 1 holds the box, with no timeout
    await page.until(`!${PAPER}`, 10000);
    await page.until(`!document.body.classList.contains("typing") && ${HINT} === "Next"`, 15000);
    await sleep(1500);
    assert.equal(await page.evaluate(`${LINE}.includes("First: fix the login bug")`), true);

    // Enter moves on: the second's reply takes the box. Every reply is in the Log
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until(`${LINE}.includes("Second: rename the tab") && !${STATUS}`, 10000);
    await page.until('!document.body.classList.contains("typing")', 15000);
    const log = await page.evaluate('[...document.querySelectorAll("#log .entries .by .body")].map(b => b.textContent)');
    assert.ok(log.some(t => t.includes('First: fix the login bug')) && log.some(t => t.includes('Second: rename the tab')));
    assert.equal(await page.evaluate(HINT), '', 'the latest reply, with nothing after it, has no Next');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});

// protects: a reply never jumping past one you haven't read: replies that came while you were away show oldest first
// fails_when: the box shows only Vega's latest line, so reply 1 is never on screen
test('replies that came while you were reading show oldest first, each until Enter or you start typing', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-queue-'));
  const saved = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (saved === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = saved;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0 && !document.body.classList.contains("typing")`, 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    for (const t of ['Alpha one', 'Bravo two', 'Charlie three']) { await page.type(t); await page.key('Enter'); await sleep(150); }
    // Both answered (the fake is quick): the box is still on reply 1, with Next
    await page.until('(() => { const m = [...document.querySelectorAll("#log .entries .by .body")].map(b => b.textContent); return m.some(t => t.includes("Charlie three")); })()', 30000);
    await page.until(`${LINE}.includes("Alpha one") && ${HINT} === "Next"`, 15000);
    await sleep(500); // a Next that just appeared ignores a press meant for what was there before
    await page.key('Enter');
    await page.until(`${LINE}.includes("Bravo two")`, 10000);
    await page.until(`!document.body.classList.contains("typing") && ${HINT} === "Next"`, 15000);
    await sleep(500);
    // Starting to type is moving on too: the last reply comes up, and the words stay in the input
    await page.type('So');
    await page.until(`${LINE}.includes("Charlie three")`, 10000);
    await page.until(`!document.body.classList.contains("typing") && ${HINT} === ""`, 15000);
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'So');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
