// Home in a short window: 8 messages wait on the Queue paper while Vega is 6+ steps into the first. The paper column ends above
// your box, each sheet shows only whole rows, the Queue folds its last waiting ones behind "+n more" (which opens them in place) and
// What I'm doing its oldest steps behind "+n earlier steps". A resize refolds; a phone keeps its own "n more". Headless Chrome
// (test/chrome.js), the real server and the scripted Vega. No Claude usage.
// protects: rows cut through the middle by the column's max-height (11/16, at 1280×640: "8 waiting" over one row, What I'm doing cut
//   mid-row, the YOU bubble touching the column)
// fails_when: a visible li runs past its sheet, the column runs into your box or Vega's, "+n more" doesn't open the rest, the
//   oldest steps aren't summarized, a resize leaves the old fold, or a phone loses "n more"
// seam=public/home.js: fold() measures the space above .dlg and adds .cut to whole rows; .papers.fitted in docs/mocks/mock.css
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const env = { FAKE_STEP_MS: '1500', FAKE_STEPS: Array.from({ length: 14 }, (_, i) => `Step number ${i + 1}`).join('|') };
// Every visible li of each sheet lies inside it; the column's lowest sheet ends above your box and Vega's tag
const LAYOUT = `(() => {
  const shown = el => el.getClientRects().length > 0, clipped = [];
  const sheets = [...document.querySelectorAll('.papers > .lineup, .papers > .ledger')].filter(shown);
  for (const sheet of sheets) {
    const s = sheet.getBoundingClientRect();
    for (const li of sheet.querySelectorAll('li')) if (shown(li)) { const r = li.getBoundingClientRect(); if (r.top < s.top - 1 || r.bottom > s.bottom + 1) clipped.push(li.textContent.trim()); }
  }
  const bottom = Math.max(...sheets.map(s => s.getBoundingClientRect().bottom));
  const floor = Math.min(...[...document.querySelectorAll('.dlg, .plate .tag')].filter(shown).map(e => e.getBoundingClientRect().top));
  const q = document.querySelector('.lineup'), more = q.querySelector('.more-q');
  return {
    clipped, clear: bottom <= floor, gap: floor - bottom,
    waiting: q.querySelector('.waiting').textContent,
    rows: [...q.querySelectorAll('li')].filter(shown).length, all: q.querySelectorAll('li').length,
    more: shown(more) ? more.textContent : null, expanded: more.getAttribute('aria-expanded'),
    ledger: shown(document.querySelector('.papers > .ledger')),
    steps: [...document.querySelectorAll('.ledger li')].filter(shown).length, stepsAll: document.querySelectorAll('.ledger li').length,
    now: (n => !!n && shown(n))(document.querySelector('.ledger li.now')),
    earlier: (b => shown(b) ? b.textContent : null)(document.querySelector('.ledger .before')),
  };
})()`;

test('a short window shows whole rows only: "+n more" on the Queue, "+n earlier steps" on What I\'m doing, clear of your box', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-fold-'));
  const saved = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 } });
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  const page = await chrome();
  const size = async (width, height, mobile = false) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile }); await sleep(300); };
  try {
    await page.open(`http://127.0.0.1:${app.port}/`, { cookie: app.cookie, width: 1280, height: 800 });
    await page.until('!!document.querySelector(".say .msg:not(:empty)")', 20000);
    await page.evaluate('document.querySelector("#say").focus()');
    for (let i = 0; i <= 8; i++) { await page.type(i ? `Waiting message number ${i}` : 'First: fix the login bug'); await page.key('Enter'); await sleep(150); }
    await page.until('document.querySelectorAll(".lineup li").length === 8 && document.querySelectorAll(".ledger li").length >= 7', 30000);

    // 1280×800 (Vega's box holds a scrolling conversation now: at 720 the ledger gives way, its last rule): some waiting rows and "+n more" for the rest; the newest finished steps and "+n earlier steps" (the current one is on the live line)
    let l = await page.evaluate(LAYOUT);
    assert.deepEqual(l.clipped, [], 'no row cut in half');
    assert.ok(l.clear, `the column ends above your box (${l.gap}px)`);
    assert.equal(l.waiting, '8 waiting', 'the count stays truthful');
    assert.ok(l.rows < 8, `not all 8 waiting fit (${l.rows})`);
    assert.equal(l.more, `+${8 - l.rows} more`);
    assert.ok(l.ledger && l.steps >= 1 && !l.now, 'What I\'m doing keeps its newest finished step; the current one is said on the live line, not again here');
    assert.equal(l.earlier, `+${l.stepsAll - l.steps} earlier steps`);

    // "+n more" opens the rest in place (the list scrolls inside the paper), and Fewer folds them again
    await page.evaluate('document.querySelector(".lineup .more-q").click()');
    await sleep(100);
    l = await page.evaluate(LAYOUT);
    assert.equal(l.rows, 8, 'all eight waiting are open');
    assert.equal(l.more, 'Fewer');
    assert.equal(l.expanded, 'true');
    assert.ok(l.clear, 'open, the column still ends above your box');
    // the open list scrolls inside the paper when it is taller than its room (with Vega small on a desktop, 12/7, the column starts
    // under the menu and eight rows may fit whole)
    assert.equal(await page.evaluate('(o => o.scrollHeight <= o.clientHeight + 1 ? o.getBoundingClientRect().bottom <= o.closest(".lineup").getBoundingClientRect().bottom + 1 : getComputedStyle(o).overflowY === "auto")(document.querySelector(".lineup ol"))'), true, 'the open list scrolls inside the paper, or fits');
    await page.evaluate('document.querySelector(".lineup .more-q").click()');
    await sleep(100);
    assert.match((await page.evaluate(LAYOUT)).more, /^\+\d more$/);

    // A resize refolds, at every size checked
    for (const [w, h] of [[1440, 900], [1280, 640], [1024, 600], [1280, 720]]) {
      await size(w, h);
      l = await page.evaluate(LAYOUT);
      assert.deepEqual(l.clipped, [], `${w}×${h}: no row cut in half`);
      assert.ok(l.clear, `${w}×${h}: the column ends above your box (${l.gap}px)`);
      assert.equal(l.more, l.rows < 8 ? `+${8 - l.rows} more` : null, `${w}×${h}: "+n more" counts what's folded`);
      if (l.ledger) assert.equal(l.earlier, l.steps < l.stepsAll ? `+${l.stepsAll - l.steps} earlier steps` : null, `${w}×${h}: "+n earlier steps" counts what's folded`);
    }

    // A phone keeps its own fold: the first waiting and "7 more", no measured column
    await size(390, 844, true);
    l = await page.evaluate(LAYOUT);
    assert.equal(l.more, '7 more');
    assert.equal(l.rows, 1);
    assert.equal(await page.evaluate('document.querySelector(".papers").matches(".fitted") || !!document.querySelector(".papers").style.maxHeight'), false);
  } finally { await page.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
