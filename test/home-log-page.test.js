// With the Log open on Home, Vega's box still moves on: a click on it, and Enter, are Next; Esc closes the Log.
// protects: "when the log is open, I cannot click on your reply box and show the next part of the message" (user 11/22)
// fails_when: with the Log open, a click on the box or Enter leaves the box on the same message, or either closes the Log,
//   or Esc leaves the Log open
// seam=public/home.js: the Enter keydown and the .say click handlers (Next)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SHOWN = 'document.querySelector(".say .msg").textContent';
const OPEN = 'document.querySelector(".logbook").getClientRects().length > 0';

test('with the Log open, a click on Vega\'s box and Enter show the next message; Esc closes the Log', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-log-page-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const mcp = (name, args) => fetch(`http://127.0.0.1:${app.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${app.billion.token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then(r => r.json());
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until(`${SHOWN}.length > 0`, 20000);
    // Two messages of Vega's own wait behind Next
    await mcp('tell_user', { text: 'Alpha one: the backup finished.' });
    await mcp('tell_user', { text: 'Beta two: the certificate renews Friday.' });
    await page.until('document.querySelector(".say .next").dataset.count === "2"', 10000);
    await page.evaluate('document.querySelector(".tool[aria-controls=log]").click(); document.activeElement.blur()');
    await page.until(OPEN);
    assert.ok(await page.evaluate('[...document.querySelectorAll("#log .entries .by .body")].some(b => b.textContent.includes("Beta two"))'), 'the Log has what the box hasn\'t shown');
    const box = await page.evaluate('(r => ({ x: r.left + 12, y: r.top + 10 }))(document.querySelector(".say .msg").getBoundingClientRect())');
    assert.equal(await page.evaluate(`document.elementFromPoint(${box.x}, ${box.y}).closest(".say") !== null`), true, 'the box is reachable with the Log open');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await page.until(`${SHOWN}.startsWith("Alpha one")`, 5000);
    assert.equal(await page.evaluate(OPEN), true, 'the Log stays open after the click');
    await page.key('Enter');
    await page.until(`${SHOWN}.startsWith("Beta two")`, 5000);
    assert.equal(await page.evaluate(OPEN), true, 'the Log stays open after Enter');
    await page.key('Escape');
    await page.until(`!(${OPEN})`);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
