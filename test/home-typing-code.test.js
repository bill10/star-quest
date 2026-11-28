// Inline code in Vega's message types in with its box: the box shows when its first character does. Headless Chrome
// (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: a `code` span in a typing message staying invisible until its first character is on, then showing; whole once typing ends
// fails_when: the code box (background, border) is drawn empty ahead of its text while the line types
// seam=the fake Vega's reply quotes the start of what you said, so a `code` span in it is typed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

test('an inline code box shows when its first character types, not before', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-code-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const home = `http://127.0.0.1:${app.port}/`;
  try {
    await page.open(home, { cookie: app.cookie });
    await page.until('document.querySelector(".line")?.textContent.length > 0');
    // Sample every few ms: a code element must be hidden exactly while none of its characters is on
    await page.evaluate(`window.seen = { early: 0, hiddenBefore: 0, shownAfter: 0 };
      setInterval(() => document.querySelectorAll('.line:not(.vh) code').forEach(c => {
        if (!c.querySelector('.ch')) return;
        const on = !!c.querySelector('.ch.on'), shown = getComputedStyle(c).visibility === 'visible';
        if (on && shown) seen.shownAfter++; else if (!on && !shown) seen.hiddenBefore++; else seen.early++;
      }), 5); 0`);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('use `npm test` before you merge');
    await page.key('Enter');
    await page.until('document.querySelector(".line code .ch") && document.body.classList.contains("typing")', 20000);
    await page.until('!document.body.classList.contains("typing") && document.querySelector(".line code")', 20000);
    const seen = await page.evaluate('seen');
    assert.equal(seen.early, 0, 'the code box never shows ahead of its first character, nor hides after it');
    assert.ok(seen.hiddenBefore > 0, 'the code box was seen hidden before its text started');
    assert.ok(seen.shownAfter > 0, 'and shown once it typed');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".line code")).visibility'), 'visible', 'whole when typing ends');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
