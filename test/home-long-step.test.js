// A step of Vega's that is one long unbroken string (a browser step's URL) stays inside the step paper on Home: it wraps in
// its own cell, the clock stays on the right, and the fold still counts whole rows. Headless Chrome (test/chrome.js), the real
// server and the scripted Vega. No Claude usage.
// protects: a long URL in a ledger step running out of the paper's right edge over the background (1fr grid cell with min-width auto)
// fails_when: a ledger span's right edge passes the paper's, a clock isn't at the paper's right edge, or a visible row is cut in half
// seam=public/home.js renderLedger(); `.ledger li span` in docs/mocks/mock.css
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const URL1 = 'https://mail.example.com/mail/u/3/#search/from%3Aexample.com+OR+someverylongsearchterm+OR+%22another%22';
const env = { FAKE_STEP_MS: '1500', FAKE_STEPS: ['Reading the page', `Opening ${URL1}`, 'Checking the result', 'Writing it up', 'Done'].join('|') };
const LAYOUT = `(() => {
  const shown = el => el.getClientRects().length > 0, ledger = document.querySelector('.papers > .ledger'), p = ledger.getBoundingClientRect();
  const rows = [...ledger.querySelectorAll('li')].filter(shown);
  return {
    rows: rows.length,
    spanOut: rows.filter(li => li.querySelector('span').getBoundingClientRect().right > p.right + 0.5).length,
    timeOff: rows.filter(li => Math.abs(li.querySelector('time').getBoundingClientRect().right - li.getBoundingClientRect().right) > 1).length,
    cut: rows.filter(li => { const r = li.getBoundingClientRect(); return r.top < p.top - 1 || r.bottom > p.bottom + 1; }).length,
    wrapped: rows.some(li => li.querySelector('span').textContent.includes('example.com') && li.offsetHeight > 40),
    scroll: document.documentElement.scrollWidth <= innerWidth,
  };
})()`;

test('a long unbroken step stays inside the ledger paper, at a phone and a desktop width', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-long-step-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 900 });
    await page.until('!!document.querySelector(".say .msg:not(:empty)")', 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    await page.type('Look something up');
    await page.key('Enter');
    await page.until('[...document.querySelectorAll(".ledger li span")].some(s => s.textContent.includes("example.com"))', 30000);
    for (const [w, h, mobile] of [[1280, 900, false], [1280, 640, false], [1024, 600, false]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
      await sleep(300);
      const l = await page.evaluate(LAYOUT);
      assert.equal(l.spanOut, 0, `${w}×${h}: no step runs past the paper`);
      assert.equal(l.timeOff, 0, `${w}×${h}: the clocks stay on the right edge`);
      assert.equal(l.cut, 0, `${w}×${h}: no row cut in half`);
      assert.ok(l.scroll, `${w}×${h}: the page doesn't scroll sideways`);
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    assert.ok((await page.evaluate(LAYOUT)).wrapped, 'the URL wraps onto a second line');
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
