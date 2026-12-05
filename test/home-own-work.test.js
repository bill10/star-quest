// Vega busy on its own work (a cycle the heartbeat typed in), no message of the user's pinned: Home's conversation is as it was,
// with nothing on the live line, and the "What I'm doing" paper shows the cycle's reason and set_status steps (11/26); a message
// sent meanwhile waits on the Queue paper (a count for a screen reader, no sentence) and the live line shows what Vega is doing
// now, "then yours"; when the cycle ends that message is taken up and answered as before. Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: the paper saying what Vega is doing while it works on its own, the live line empty until you send, then responding (11/16, 11/26)
// fails_when: the live line shows the cycle's status with nothing of yours waiting, the paper misses the cycle's steps, or a message
//   sent then isn't on the Queue paper, withdrawable, with a status on the live line
// seam=billion-status.own ({ steps } of the turn of its own) read by public/billion.js view().own
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { WAKE_PROMPT } from '../server/wake.js';
import { REASON_CYCLE } from '../server/reasons.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = '(document.querySelector(".live").hidden ? "" : document.querySelector(".live .line").textContent)'; // the live line
const STATUS = '!document.querySelector(".live").hidden';
const LAST = '([...document.querySelectorAll(".convo .said.by")].at(-1)?.textContent ?? "")'; // Vega's newest entry
const WAITING = 'document.querySelector(".lineup .waiting").textContent';
const NOW = 'document.querySelector(".ledger:not([hidden]) li.now span")?.textContent'; // the paper's current step
const CHIPS = '[...document.querySelectorAll(".lineup li .text")].map(t => t.textContent)'; // the Queue paper's waiting messages
const env = { FAKE_STEP_MS: '3000', FAKE_CYCLE_STEPS: 'Reviewing the terminal link on quest cards|Trying it on a test copy', FAKE_STEPS: 'Reading it' };

test('during a cycle of its own the live line stays empty and the paper has the steps; a message sent then queues with a status, and is answered after', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LAST}.includes("by morning.")`, 20000); // the seed's last line

    app.billion.send(WAKE_PROMPT, { reason: REASON_CYCLE });
    // Working, nothing of yours waiting: the conversation as it was, the live line empty; the paper has the reason, then its set_status line, live
    await page.until(`${NOW} === "Checking on the quests"`, 10000);
    await page.until(`${NOW} === "Reviewing the terminal link on quest cards"`, 10000);
    assert.equal(await page.evaluate(STATUS), false, 'nothing on the live line');
    assert.match(await page.evaluate(LAST), /by morning\./);

    // A message sent meanwhile: on the Queue paper, withdrawable, and the paper says Vega answers once it finishes
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Is the link on the cards done?');
    await page.key('Enter');
    await page.until(`${CHIPS}.length === 1`, 5000);
    assert.deepEqual(await page.evaluate(CHIPS), ['Is the link on the cards done?']);
    assert.equal(await page.evaluate(WAITING), '1 waiting', 'a count for a screen reader, no sentence on the paper');
    assert.equal(await page.evaluate('!!document.querySelector(".lineup li .drop")'), true, 'it can still be withdrawn');
    assert.equal(await page.evaluate(STATUS), true, 'the live line shows what Vega is doing, yours next');
    assert.equal(await page.evaluate(LINE), 'Reviewing the terminal link on quest cards…');
    assert.match(await page.evaluate('document.querySelector(".live .sub").textContent'), /^\d+:\d\d · then yours$/);
    await page.until(`${LINE} === "Trying it on a test copy…"`, 10000);

    // The cycle ends: the queued message is given to Vega and answered as today
    await page.until(`${CHIPS}.length === 0 && ${LINE} === "Reading it…"`, 15000);
    await page.until(`${LAST}.includes("Is the link on the cards done?") && !${STATUS}`, 20000);
    const reply = app.chat.messages().findLast(m => m.from === 'billion');
    const asked = app.chat.messages().find(m => m.text === 'Is the link on the cards done?');
    assert.equal(reply.replyTo, asked.id);
    assert.deepEqual(asked.workDetails.map(s => s.text), ['Reading it'], 'the cycle\'s statuses stay out of its step log');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
