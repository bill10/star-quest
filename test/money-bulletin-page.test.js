// Money alerts on the Bulletin page (docs/designs/money-v2.md M7, docs/mocks/money-v2-bulletin.html): headless Chrome
// (test/chrome.js), the real server and the scripted Vega, on a scratch store holding the M7 fixture
// (test/fixtures/money/make-alerts.py) detected and judged. Never real Plaid, never the real Bulletin.
// protects: the alerts drawn under the Money tag as the mock draws them (a big charge and a bank's login as Qn questions
//   with their titles and choices, the rest as notes with theirs), It was me on the page resolving the alert, and Done on
//   a note dismissing its alert
// fails_when: an alert isn't under Money, a question lacks its title or choices, a note gets choices, or a tap on the
//   page doesn't reach the alert's resolution
// SHOTS=<dir> saves the Bulletin, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as detect from '../server/money/detect.js';
import * as triage from '../server/money/triage.js';
import { fakeBillion, NO_SKILLS } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const AS_OF = JSON.parse(readFileSync(join(FIX, 'finnamon-alerts.json'), 'utf8')).runs.filter(r => !r.again).map(r => r.as_of);
const texts = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => e.textContent.trim()))`;
const shown = sel => `JSON.stringify([...document.querySelectorAll(${JSON.stringify(sel)})].map(e => [...e.childNodes].filter(n => !n.hidden).map(n => n.textContent).join('').trim()))`;

test('money alerts on the Bulletin page: questions and notes under Money; It was me and Done resolve them', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-page-')));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-alerts.db'), store.dbPath(dir));
  const db = store.connect(store.dbPath(dir));
  for (const asOf of AS_OF) detect.run(db, asOf);
  triage.setVerdict(db, 'fx-cafe-big', 'promote', 'high', 'Five times what you usually spend at Corner Cafe.');
  triage.setVerdict(db, 'fx-xfer', 'promote', 'low', 'No other half on any of your accounts within five days.');
  // A shorter paper for the picture: the older budget and two of the stale banks are already resolved
  db.exec("UPDATE alerts SET resolved_at = '2026-11-02 09:00:00', resolution = 'dismissed' WHERE key IN ('budget:2:2026-10:pace', 'health:demo-fid:stale:2026-11-01 08:00:00', 'health:demo-rocket:stale:2026-11-01 08:00:00')");
  db.close();

  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, money: { tickMs: 3600e3 } });
  const page = await chrome();
  const shot = async name => { if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, name), await page.shot()); };
  const alertOf = key => { const d = store.connect(store.dbPath(dir)); try { return d.prepare('SELECT resolution FROM alerts WHERE key=?').get(key); } finally { d.close(); } };
  try {
    const posted = app.moneyAlerts.route();
    assert.ok(posted.length >= 8, `posted ${posted.length}`);
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, height: 2000 });
    await page.until(`document.querySelectorAll(".projects .item").length === ${posted.length}`, 20000);
    assert.deepEqual([...new Set(JSON.parse(await page.evaluate(texts('.projects .quest h4'))))], ['Money'], 'the notes under Money');
    assert.deepEqual([...new Set(JSON.parse(await page.evaluate(texts('.projects .item .proj'))))], [', Money'], 'each question labelled Money');
    const kinds = JSON.parse(await page.evaluate(shown('.projects .item .kind')));
    assert.match(kinds[0], /^Q\d+ · A big charge, Blocking, Money$/, 'the big charge leads, marked Blocking');
    assert.ok(kinds.some(k => /^Q\d+ · A bank needs a new login(, Blocking)?, Money$/.test(k)));
    for (const t of ['Low balance', 'A possible duplicate', 'Over budget', 'A price went up', 'A new subscription', 'A transfer']) assert.ok(kinds.includes(`Note · ${t}`), `${t} in ${kinds.join(' | ')}`);
    const big = '.projects [data-part=questions] .item:first-child';
    assert.deepEqual(JSON.parse(await page.evaluate(texts(`${big} .opt`))), ['It was me', 'Not me', 'Not sure yet', 'Your own words']);
    assert.deepEqual(JSON.parse(await page.evaluate(texts('.projects .item:not(.note) .opt.rec'))), ['Reconnect Recommended']);
    await shot('money-bulletin-desktop.png');
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie, width: 390, height: 844, mobile: true });
    await page.until(`document.querySelectorAll(".projects .item").length === ${posted.length}`, 20000);
    await shot('money-bulletin-phone.png');
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until(`document.querySelectorAll(".projects .item").length === ${posted.length}`, 20000);

    // It was me on the page: the alert is dismissed, the question answered
    const id = await page.evaluate(`document.querySelector("${big}").dataset.id`);
    await page.evaluate(`[...document.querySelectorAll("${big} .opt")].find(b => b.textContent === "It was me").click()`);
    await page.until('location.pathname === "/"', 10000); // a choice, once the server has it, goes Home to the dialogue
    await page.open(`http://127.0.0.1:${app.port}/bulletin.html`, { cookie: app.cookie });
    await page.until(`document.querySelector('.since .item[data-id="${id}"]')?.classList.contains("closed")`, 10000); // folded away at the bottom of the paper
    assert.equal(alertOf('anom:outlier:fx-cafe-big').resolution, 'dismissed');

    // Done on the low-balance note: dismissed too
    const low = '[...document.querySelectorAll(".projects .item.note")].find(li => /Low balance/.test(li.querySelector(".kind").textContent))';
    await page.evaluate(`${low}.querySelector(".done input").click()`);
    await page.until(`${low}.classList.contains("closed")`, 10000);
    assert.equal(alertOf('lowbal:demo-chk:2026-10-25 06:00:00').resolution, 'dismissed');
    await shot('money-bulletin-answered.png');
  } finally {
    await page.close();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
