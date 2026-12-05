// What you type on Home and don't send is still in the input after going to another tab and back. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: an unsent draft surviving a trip to Party (and a reload); a sent message not coming back as a draft
// fails_when: Home's input starts empty on every load, or keeps text that was already sent
// seam=sessionStorage holds the draft (sq.home.draft)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".convo").textContent'; // the conversation
const VALUE = 'document.querySelector("#say").value';

test('unsent text in Home\'s input is still there after another tab and back; sent text is not', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-draft-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('half a thought');

    await page.open(`${home}party`, { cookie: app.cookie });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    assert.equal(await page.evaluate(VALUE), 'half a thought', 'the draft is back in the input');

    await page.open(home, { cookie: app.cookie }); // a reload counts the same
    await page.until(`${LINE}.length > 0`);
    assert.equal(await page.evaluate(VALUE), 'half a thought');

    // Sent: gone from the input, and it stays gone on the next visit
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('Enter');
    await page.until(`${VALUE} === ""`);
    await new Promise(r => setTimeout(r, 500));
    await page.open(`${home}party`, { cookie: app.cookie });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    assert.equal(await page.evaluate(VALUE), '', 'a sent message does not come back as a draft');

    // Emptied by hand: nothing comes back either
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('x');
    await page.evaluate('(() => { const i = document.querySelector("#say"); i.value = ""; i.dispatchEvent(new Event("input")); })()');
    await page.open(`${home}party`, { cookie: app.cookie });
    await page.open(home, { cookie: app.cookie });
    await page.until(`${LINE}.length > 0`);
    assert.equal(await page.evaluate(VALUE), '');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
