// Home at desktop width: the paper column (the Queue, What I'm doing) starts just under the menu, at any window height, now that
// Vega is a small avatar on the box's edge (owner 12/7) and there is no tall figure's hair to line up with; on a phone it stays in
// the stack. Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: the column riding up under the nav, or floating at a height left from the tall figure (11/17, 12/7)
// fails_when: the column's top is not 4.75rem (a little under the nav) at 1280×800, 1440×900, 1280×650 or 1920×1080, it slides
//   under the nav, or the phone layout moves
// seam=docs/mocks/mock.css: [data-view="home"] .papers --top
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const env = { FAKE_STEP_MS: '2000', FAKE_STEPS: 'Reading the login code|Running the tests|Checking the logs|Writing the fix|Running the tests again|Checking the logs again|Opening the PR|Waiting for CI' }; // What I'm doing shows finished steps: up from step 2
const M = `(() => { const p = document.querySelector('.papers').getBoundingClientRect();
  return { top: p.top, nav: document.querySelector('.bar').getBoundingClientRect().bottom, static: getComputedStyle(document.querySelector('.papers')).position }; })()`;

test('the paper column starts just under the menu at any desktop height; a phone keeps the stack', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-papers-top-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('!!document.querySelector(".say .msg:not(:empty)")', 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Fix the login bug'); await page.key('Enter');
    await page.until('document.querySelectorAll(".ledger li").length >= 1 && !document.querySelector(".papers").hidden', 30000);
    for (const [width, height] of [[1280, 800], [1440, 900], [1280, 650], [1920, 1080]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      const m = await page.evaluate(M);
      assert.ok(Math.abs(m.top - 76) <= 2, `${width}×${height}: the column's top (${m.top}) is 4.75rem down`);
      assert.ok(m.top > m.nav, `${width}×${height}: the column is below the nav`);
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await sleep(300);
    assert.equal((await page.evaluate(M)).static, 'relative', 'a phone keeps the column in the stack');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
