// Home at desktop width: the paper column (the Queue, What I'm doing) starts level with the top of Vega's hair, at any window height,
// and on a phone it stays in the stack. Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: the column riding ~100px above Vega's head, up by the nav (11/17: top: 6.5rem whatever the window's height)
// fails_when: the column's top is more than a few px off the hair line at 1280×800, 1440×900, 1280×650 or 1920×1080, it slides under
//   the nav, or the phone layout moves
// seam=docs/mocks/mock.css: .papers --top (.088 of --ph below --py: the hair's top in billion.svg's working pose)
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
const HAIR = 106 / 1206; // the top of the hair's rim in billion.svg#work, as a fraction of the image's height
const M = `(() => { const p = document.querySelector('.papers').getBoundingClientRect(), i = document.querySelector('.portrait').getBoundingClientRect();
  return { top: p.top, hair: i.top + ${HAIR} * i.height, nav: document.querySelector('.bar').getBoundingClientRect().bottom, static: getComputedStyle(document.querySelector('.papers')).position }; })()`;

test('the paper column starts level with the top of Billion\'s hair at any desktop height; a phone keeps the stack', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-papers-top-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('document.querySelector(".line").textContent.length > 0 && !document.body.classList.contains("typing")', 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Fix the login bug'); await page.key('Enter');
    await page.until('document.querySelectorAll(".ledger li").length >= 1 && !document.querySelector(".papers").hidden', 30000);
    for (const [width, height] of [[1280, 800], [1440, 900], [1280, 650], [1920, 1080]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      const m = await page.evaluate(M);
      assert.ok(Math.abs(m.top - m.hair) <= 4, `${width}×${height}: the column's top (${m.top}) is level with the hair (${Math.round(m.hair)})`);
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
