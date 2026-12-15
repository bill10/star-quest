// Home's Terminal tool: Vega's terminal (public/term.js, Party's) opened over Home in a real
// page, headless Chrome (test/chrome.js), on the real server with the scripted Vega. No Claude usage.
// protects: T and the tool opening Vega's screen in place, keys reaching Vega's pty, the chat's draft surviving open and close
// fails_when: the tool or T opens nothing or another agent, keys don't reach Vega, T fires while typing, closing loses the draft or leaves it watching
// seam=none (the fake Vega prints GOT INPUT for what reaches its pty)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { KOKORO_PAGE } from './kokoro-page.js';

test('Terminal tool: T opens Billion\'s terminal over Home, keys reach its pty, the draft survives', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-hometerm-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  try {
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: KOKORO_PAGE }); // Kokoro set up, so the Read tool is there
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".say .msg:not(:empty)") && !document.querySelector(".tool[aria-pressed]").hidden');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".tools .tool")].map(b => b.textContent.trim())'),
      ['LogConversation log', 'Terminal', 'Read this message aloud', 'Read new messages aloud'], 'Log · Terminal · Read this · Read');
    assert.equal(await page.evaluate('document.querySelector(".tool[aria-haspopup=dialog]").ariaLabel'), 'Vega\'s terminal');
    // A draft in the chat: T typed into it is a letter, not the shortcut
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('half a thought ');
    await page.key('t');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'half a thought t');
    assert.equal(await page.evaluate('document.querySelector("#term").open'), false);
    // Out of the input, T opens Vega's terminal on Home, with the keys on it
    await page.evaluate('document.activeElement.blur()');
    await page.key('T');
    await page.until('document.querySelector("#term").open');
    assert.equal(await page.evaluate('location.pathname'), '/', 'no page switch');
    assert.equal(await page.evaluate('document.querySelector("#th").textContent'), 'Vega');
    assert.equal(await page.evaluate('document.activeElement.matches("#term .typein")'), true);
    await page.until('document.querySelector("#term .screen").textContent.includes("Fake Vega is ready")');
    await page.type('z');
    await page.key('Escape'); // Esc is Vega's while the keys are on it
    const seen = re => app.billion.screen.lines(200).some(l => re.test(l));
    await new Promise(r => setTimeout(r, 400));
    assert.ok(seen(/GOT INPUT "z"/), 'the key reached Vega\'s pty');
    assert.ok(seen(/GOT INPUT "\\u001b"/), 'Esc too');
    assert.equal(await page.evaluate('document.querySelector("#term").open'), true, 'and did not close it');
    await page.until('document.querySelector("#term .screen").textContent.includes(\'GOT INPUT "z"\')');
    // Ctrl-] puts the focus on Back; Enter there closes it, back to the chat as it was
    await page.key(']', { ctrl: true });
    assert.equal(await page.evaluate('document.activeElement.textContent.trim()'), 'Back');
    await page.key('Enter');
    await page.until('!document.querySelector("#term").open');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'half a thought t', 'the draft survived');
    await page.until('document.activeElement.id === "say"'); // back to the chat, opened from nowhere with T
    // The tool opens it too, and a click outside closes it
    await page.evaluate('document.querySelector(".tool[aria-haspopup=dialog]").click()');
    await page.until('document.querySelector("#term").open');
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 5, y: 600, button: 'left', clickCount: 1 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 5, y: 600, button: 'left', clickCount: 1 });
    await page.until('!document.querySelector("#term").open');
    assert.equal(await page.evaluate('document.querySelector("#say").value'), 'half a thought t');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
