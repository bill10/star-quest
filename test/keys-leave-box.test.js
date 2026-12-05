// Esc leaves a text box so the menu's letter keys work, and Enter or / goes back to it (docs/mocks/mock.js). Headless
// Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: a way from Home's message box (and the Bulletin's own-words box, whose Esc closes it) to the menu by keyboard alone, with the draft kept
// fails_when: letters typed in a box go to the menu, Esc in a box does nothing, or Enter / "/" don't bring the box back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const LINE = 'document.querySelector(".convo").textContent'; // the conversation
const ON = sel => `document.activeElement === document.querySelector(${JSON.stringify(sel)})`;

test('Esc leaves the box and the menu keys work; Enter or / goes back to it, the draft kept', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-keys-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const base = `http://127.0.0.1:${app.port}/`;
  const settled = async () => { await page.until(`${LINE}.length > 0`); await page.until('!document.body.classList.contains("typing")'); };
  try {
    // Home: letters in the box are text
    await page.open(base, { cookie: app.cookie });
    await settled();
    await page.evaluate('document.querySelector("#say").focus()');
    await page.key('b');
    await page.key('q');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'bq', 'letters typed in the box are text, not menu keys');
    assert.equal(await page.evaluate('location.pathname'), '/');
    assert.match(await page.evaluate('document.querySelector(".menu [aria-keyshortcuts=Q]").title'), /\(Q; in a text box, Esc first\)/);

    // Esc: out of the box, the draft as it was, the menu's keys lit
    await page.key('Escape');
    assert.equal(await page.evaluate(ON('#say')), false, 'Esc left the box');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'bq', 'the draft is kept');
    assert.equal(await page.evaluate('document.body.classList.contains("menu-keys")'), true);
    assert.equal(await page.evaluate('location.pathname'), '/', 'that Esc only left the box: it did not go anywhere');

    // Q now goes to Quests
    await page.key('q');
    await page.until('location.pathname === "/quests.html"');

    // Back on Home: Enter puts you in the box, caret at the end of the draft
    await page.open(base, { cookie: app.cookie });
    await settled();
    await page.evaluate('document.activeElement.blur()');
    await page.key('Enter');
    await page.until(ON('#say'));
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'bq', 'the draft is back in the box');
    assert.equal(await page.evaluate('document.querySelector("#say").selectionStart'), 2, 'the caret is at the end');

    // and / likewise, without typing a slash
    await page.key('Escape');
    assert.equal(await page.evaluate(ON('#say')), false);
    await page.key('/');
    await page.until(ON('#say'));
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'bq', 'the slash is not typed into the box');

    // Closing the terminal doesn't put the focus back in a box you left with Esc
    await page.key('Escape');
    await page.key('t');
    await page.until('document.querySelector("#term").open');
    await page.evaluate('document.querySelector("#term").close()');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await page.evaluate(ON('#say')), false, 'the box stays left after the terminal closes');

    // The Bulletin's box for your own words, under its item: letters are text; Esc closes it (it is a draft for one
    // item, not the page's box), the focus back on the button, and the menu's letters work again
    app.bulletin.notify('Merge PR #42?', { project: 'Agent 007', choices: ['Merge', 'Not yet'] });
    await page.open(`${base}bulletin.html`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".projects .opt.own")');
    await page.evaluate('document.querySelector(".projects .opt.own").click()');
    await page.until(ON('.answer textarea'));
    await page.key('q');
    assert.equal(await page.evaluate('document.querySelector(".answer textarea").value'), 'q', 'a letter in the Bulletin\'s box is text');
    await page.key('Escape');
    assert.equal(await page.evaluate('!!document.querySelector(".answer")'), false, 'Esc closed the box');
    assert.equal(await page.evaluate(ON('.projects .opt.own')), true, 'the focus is back on Your own words');
    assert.equal(await page.evaluate('location.pathname'), '/bulletin.html', 'that Esc did not also take the page Home');
    await page.key('q');
    await page.until('location.pathname === "/quests.html"');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
