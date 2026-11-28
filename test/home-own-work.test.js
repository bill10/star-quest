// Vega busy on its own work (a cycle the heartbeat typed in), no message of the user's pinned: Home's box keeps Vega's last line
// and the "What I'm doing" paper shows the cycle's reason and set_status steps (11/26); a message sent meanwhile waits on the Queue
// paper (a count for a screen reader, no sentence) and the box shows what Vega is doing now, "then yours"; when the cycle ends that
// message is pinned and answered as before. Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: the paper saying what Vega is doing while it works on its own, the box unchanged until you send, then responding (11/16, 11/26)
// fails_when: the box shows the cycle's status with nothing of yours waiting, the paper misses the cycle's steps, or a message sent
//   then isn't on the Queue paper, withdrawable, with a status in the box
// seam=billion-status.own ({ steps } of the turn of its own) read by public/billion.js view().own
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'fs';
import { startServer } from '../server/index.js';
import { WAKE_PROMPT } from '../server/wake.js';
import { REASON_CYCLE } from '../server/reasons.js';
import { fakeBillion, seededDir, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".line").textContent';
const STATUS = 'document.querySelector(".line").matches(".status")';
const WAITING = 'document.querySelector(".lineup .waiting").textContent';
const NOW = 'document.querySelector(".ledger:not([hidden]) li.now span")?.textContent'; // the paper's current step
const CHIPS = '[...document.querySelectorAll(".lineup li .text")].map(t => t.textContent)'; // the Queue paper's waiting messages
const env = { FAKE_STEP_MS: '3000', FAKE_CYCLE_STEPS: 'Reviewing the terminal link on quest cards|Trying it on a test copy', FAKE_STEPS: 'Reading it' };

test('during a cycle of its own the box keeps its line and the paper has the steps; a message sent then queues with a status, and is answered after', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = seededDir();
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("by morning.")`, 20000); // the seed's last line, typed in
    await page.until('!document.body.classList.contains("typing")', 20000);

    app.billion.send(WAKE_PROMPT, { reason: REASON_CYCLE });
    // Working, nothing of yours waiting: the box keeps Vega's line; the paper has the reason, then its set_status line, live
    await page.until(`${NOW} === "Checking on the quests"`, 10000);
    await page.until(`${NOW} === "Reviewing the terminal link on quest cards"`, 10000);
    assert.equal(await page.evaluate(STATUS), false, 'no status in the box');
    assert.match(await page.evaluate(LINE), /by morning\./);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".yours .you:not(.leaving) p")].map(p => p.textContent)'), ['Ship dark mode for the settings page, and fix the login bug.'], 'your box over its reply, as it was: nothing of yours is pinned');

    // A message sent meanwhile: on the Queue paper, withdrawable, and the paper says Vega answers once it finishes
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Is the link on the cards done?');
    await page.key('Enter');
    await page.until(`${CHIPS}.length === 1`, 5000);
    assert.deepEqual(await page.evaluate(CHIPS), ['Is the link on the cards done?']);
    assert.equal(await page.evaluate(WAITING), '1 waiting', 'a count for a screen reader, no sentence on the paper');
    assert.equal(await page.evaluate('!!document.querySelector(".lineup li .drop")'), true, 'it can still be withdrawn');
    assert.equal(await page.evaluate(STATUS), true, 'the box shows what Vega is doing, yours next');
    assert.equal(await page.evaluate(LINE), 'Reviewing the terminal link on quest cards…');
    assert.match(await page.evaluate('document.querySelector(".sub").textContent'), /^\d+:\d\d · then yours$/);
    await page.until(`${LINE} === "Trying it on a test copy…"`, 10000);

    // The cycle ends: the queued message is given to Vega, pinned, and answered as today
    await page.until(`${CHIPS}.length === 0 && ${LINE} === "Reading it…"`, 15000);
    await page.until('document.querySelectorAll(".yours .you:not(.leaving)").length === 1', 5000); // yours, pinned over the box
    await page.until(`${LINE}.includes("Is the link on the cards done?") && !${STATUS}`, 20000);
    const reply = app.chat.messages().findLast(m => m.from === 'billion');
    const asked = app.chat.messages().find(m => m.text === 'Is the link on the cards done?');
    assert.equal(reply.replyTo, asked.id);
    assert.deepEqual(asked.workDetails.map(s => s.text), ['Reading it'], 'the cycle\'s statuses stay out of its step log');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
