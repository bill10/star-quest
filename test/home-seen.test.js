// Vega's message types in once on Home: coming back from another tab (or a reload) shows it whole. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: a message you've watched type in staying typed out when you go to Party and come back, its question's
//   choices up at once; a newer message still typing in
// fails_when: Home types Vega's latest message again on every visit (its characters laid out one span each, body.typing),
//   or never types a new one
// seam=sessionStorage holds which message was typed out; a typed line has .ch spans, a line shown whole has none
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
const TYPED = '!!document.querySelector(".line .ch")'; // typeLine lays the line out a span per character
const TYPING = 'document.body.classList.contains("typing")';
const CHOICES = '[...document.querySelectorAll(".choices .choice")].filter(b => b.offsetParent).length';

test('a message Billion typed on Home is shown whole after going to another tab and back; a new one still types', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-seen-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('ask me something');
    await page.key('Enter');
    // The turn's reply comes first, with Next; the question it asked follows (unread(): a reply ends its group)
    await page.until(`${LINE}.includes("One thing needs you") && !document.querySelector(".next").hidden && !document.body.classList.contains("typing")`, 20000);
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.key('Enter');
    // Vega's question types in, then its choices show
    await page.until(`${LINE}.includes("Merge it?") && ${TYPED}`, 20000);
    await page.until(`!${TYPING} && ${CHOICES} === 2`, 20000);

    // Party, then back to Home: the same message, whole at once, its choices up
    await page.open(`${home}party`, { cookie: app.cookie });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("Merge it?")`);
    for (let i = 0; i < 5; i++) { // and it stays that way: nothing starts typing it a moment later
      assert.equal(await page.evaluate(TYPED), false, 'the message is shown, not typed again');
      assert.equal(await page.evaluate(TYPING), false);
      await sleep(100);
    }
    await page.until(`${CHOICES} === 2`, 2000);

    // A reload counts the same
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("Merge it?")`);
    assert.equal(await page.evaluate(TYPED), false, 'a reload shows it whole too');

    // A newer message from Vega still types in
    await sleep(500); // a control that just appeared ignores a press for a moment
    await page.evaluate('[...document.querySelectorAll(".choices .choice")].find(b => b.textContent.includes("Merge it")).click()');
    await page.until(`${LINE}.includes("Merge it: done") && ${TYPED}`, 20000);
    await page.until(`!${TYPING}`, 20000);

    // and once typed, it too is shown whole on the next visit
    await page.open(`${home}party`, { cookie: app.cookie });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.includes("Merge it: done")`);
    assert.equal(await page.evaluate(TYPED), false);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
