// Home at desktop width: the open Log is the whole upper area, from under the menu down to the dialog box, as wide as the box, and
// Vega's portrait is hidden while it's open. Close or Esc brings Vega back. A phone keeps its own layout, Vega beside the paper.
// Headless Chrome (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: "on desktop: when the log is open, I want it to cover the whole upper portion, don't need to show the character" (user 11/22)
// fails_when: at 1280×800, 1440×900, 1496×648 or 1920×1080 the open Log's left or right edge is more than a few px off the box's, its
//   top is more than 3rem under the menu, it overlaps the box or ends more than 3rem above it, a portrait is visible while it's open,
//   or the portrait stays hidden after Esc; or at 390×844 the portrait is hidden while the Log is open
// seam=docs/mocks/mock.css: @media (min-width: 761px) .flow:not(.scene).reading .portrait / .papers / .logbook
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[1280, 800], [1440, 900], [1496, 648], [1920, 1080]];
const M = `(() => { const r = s => document.querySelector(s).getBoundingClientRect(), p = r('.dlg .plate'), l = r('.logbook');
  return { plate: { left: p.left, right: p.right, top: p.top }, log: { left: l.left, right: l.right, top: l.top, bottom: l.bottom }, nav: r('.bar .menu').bottom,
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    shown: [...document.querySelectorAll('.portrait')].filter(e => getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity > 0).length }; })()`;

test('Home\'s open Log fills the upper area at desktop widths, Vega hidden; Esc brings Vega back; a phone is unchanged', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-log-full-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  const page = await chrome();
  const size = (width, height, mobile = false) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const open = async () => {
    await page.evaluate('document.querySelector(".tool[aria-controls=log]").click()');
    await page.until('document.querySelector(".logbook").getClientRects().length > 0');
  };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('document.querySelector(".line").textContent.length > 0 && !document.body.classList.contains("typing")', 20000);
    await open();
    for (const [width, height] of SIZES) {
      await size(width, height);
      await sleep(400);
      const m = await page.evaluate(M), at = `${width}×${height}`;
      assert.equal(m.shown, 0, `${at}: no portrait shows while the Log is open`);
      assert.ok(Math.abs(m.log.left - m.plate.left) <= 4 && Math.abs(m.log.right - m.plate.right) <= 4, `${at}: the Log (${Math.round(m.log.left)}–${Math.round(m.log.right)}) spans the box (${Math.round(m.plate.left)}–${Math.round(m.plate.right)})`);
      assert.ok(m.log.top > m.nav && m.log.top - m.nav < 3 * m.rem, `${at}: the Log starts just under the menu (top ${Math.round(m.log.top)}, menu ${Math.round(m.nav)})`);
      assert.ok(m.log.bottom <= m.plate.top && m.plate.top - m.log.bottom < 3 * m.rem, `${at}: the Log ends just above the box (bottom ${Math.round(m.log.bottom)}, box ${Math.round(m.plate.top)})`);
    }
    assert.ok(await page.evaluate('(l => l.scrollHeight - l.scrollTop - l.clientHeight < 4)(document.querySelector(".logbook"))'), 'the Log opens at its newest line');
    await page.key('Escape');
    await page.until('!document.querySelector(".logbook").getClientRects().length');
    await sleep(300);
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).visibility'), 'visible', 'Esc brings Vega back');
    await size(390, 844, true);
    await sleep(300);
    await open();
    await sleep(600);
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector(".portrait")).visibility'), 'visible', 'a phone keeps Vega beside the open Log');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
