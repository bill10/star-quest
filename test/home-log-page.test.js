// With the Log open on Home, Vega's box still pages forward: a click on it, and Enter; Esc closes the Log.
// protects: "when the log is open, I cannot click on your reply box and show the next part of the message" (user 11/22)
// fails_when: with the Log open, a click on the box or Enter leaves the box on the same part of the message, or either closes the Log,
//   or Esc leaves the Log open
// seam=public/home.js: the Enter keydown guard and the .say pointerup handler (both used to skip while reading())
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
const TYPING = 'document.body.classList.contains("typing")';
const HINT = '(b => b.hidden ? "" : b.querySelector(".pg").textContent)(document.querySelector(".next"))';
const SEND = t => `(() => { const i = document.querySelector("#say"); i.value = ${JSON.stringify(t)}; i.closest("form").requestSubmit(); })()`;
const OPEN = 'document.querySelector(".logbook").getClientRects().length > 0';

test('with the Log open, a click on Vega\'s box and Enter show the next part; Esc closes the Log', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-log-page-'));
  const step = process.env.FAKE_STEP_MS;
  process.env.FAKE_STEP_MS = '300';
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  if (step === undefined) delete process.env.FAKE_STEP_MS; else process.env.FAKE_STEP_MS = step;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until(`${LINE}.length > 0 && !${TYPING}`, 20000);
    // A long reply, with a second message queued behind it, so the box has parts to page through
    await page.evaluate(SEND('long'));
    await sleep(150);
    await page.evaluate(SEND('Alpha one'));
    await page.until('[...document.querySelectorAll("#log .entries .by .body")].some(b => b.textContent.includes("Alpha one"))', 30000);
    await page.until(`(finishLine?.(), !${TYPING} && ${HINT} !== "")`, 30000);
    await sleep(600);
    const where = () => page.evaluate(`JSON.stringify([${LINE}, document.querySelector(".line").scrollTop, ${HINT}])`);
    const open = async () => {
      await page.evaluate('document.querySelector(".tool[aria-controls=log]").click(); document.activeElement.blur()');
      await page.until(OPEN);
    };
    await open();
    const a = await where();
    const box = await page.evaluate('(r => ({ x: r.left + 12, y: r.top + 10 }))(document.querySelector(".line").getBoundingClientRect())');
    assert.equal(await page.evaluate(`document.elementFromPoint(${box.x}, ${box.y}).closest(".say") !== null`), true, 'the box is reachable with the Log open');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await sleep(500);
    const b = await where();
    assert.notEqual(b, a, 'a click on the box moves to the next part');
    assert.equal(await page.evaluate(OPEN), true, 'the Log stays open after the click');
    await page.key('Enter');
    await sleep(500);
    assert.equal(await page.evaluate(OPEN), true, 'the Log stays open after Enter');
    assert.notEqual(await where(), b, 'Enter moves to the next part too');
    await page.key('Escape');
    await page.until(`!(${OPEN})`);
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
