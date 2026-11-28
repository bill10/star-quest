// Remove repeats… on a bank by file, in headless Chrome (test/chrome.js), on the real server with Finnamon's demo
// household plus a made-up bank by file holding one transaction several ways. Made-up rows only; scratch folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as imports from '../server/money/imports.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const foot = '[...document.querySelectorAll(".bk.bk-file")].find(b => /Wren/.test(b.textContent))?.querySelector(".bk-foot")?.textContent ?? ""';

// Value: protects=the quiet action shows only while repeats exist, its plate removes them through the route (backup
// first) and says how many; fails_when=the link is missing, shown with none, or the removal doesn't reach the store;
// seam=the real server, store and page
test('Backpack: a bank by file with repeats offers Remove N repeats…; the plate removes them; the action goes', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-repeats-page-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir));
  const db = store.connect(store.dbPath(dir));
  const acct = imports.addFileAccount(db, { name: 'Wren Everyday', institution: 'Wren Bank' });
  const clean = 'Date,Description,Amount,Balance\n10/02/2026,ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED,2100.00,3400.00\n10/05/2026,CARD PURCHASE BEAN CART REF11113 CARD,-4.00,3396.00\n';
  imports.commitImport(db, acct.item_id, acct.account_id, imports.parse(clean), { name: 'w.csv', sha256: 'w', format: 'csv' }, { now: '2026-11-20 09:00:00' });
  const ins = db.prepare("INSERT INTO transactions (transaction_id, account_id, date, amount, name, pending, raw_json) VALUES (?,?,?,?,?,0,'[]')");
  for (const r of imports.records(acct.account_id, imports.parse(clean.replace(/( CARD| SYSTEM GENERATED),/g, '$1 REF22222 SYSTEM GENERATED,')))) ins.run(r[0], acct.account_id, r[1], r[2], r[3]);
  db.close();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
    await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
    await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
    await page.evaluate('document.querySelector("#expand-all").click()');
    assert.match(await page.evaluate(foot), /Import a file… · Remove 2 repeats… · Remove this bank…/);
    await page.evaluate('[...document.querySelectorAll(".bk-foot .lnk-q")].find(b => /repeats/.test(b.textContent)).click()');
    await page.until('document.querySelector("#rm-bank").open');
    assert.equal(await page.evaluate('document.querySelector("#rm-h").textContent'), 'Remove 2 repeats at Wren Bank?');
    assert.equal(await page.evaluate('document.querySelector("#rm-bank button[value=keep]").hidden'), true);
    assert.match(await page.evaluate('document.querySelector("#rm-bank .lose").textContent'), /A backup is taken first/);
    await page.evaluate('document.querySelector("#rm-bank button[value=delete]").click()');
    await page.until('!document.querySelector("#rm-bank").open');
    await page.until(`!/repeats/.test(${foot})`);
    assert.match(await page.evaluate('document.querySelector(".ac-note")?.textContent ?? document.body.textContent'), /Removed 2 repeats at Wren Bank\./);
    const d2 = store.connect(store.dbPath(dir));
    assert.equal(Number(d2.prepare('SELECT count(*) AS n FROM transactions WHERE account_id=?').get(acct.account_id).n), 2);
    d2.close();
    assert.equal(readdirSync(join(store.moneyDir(dir), 'backups')).filter(f => /^finnamon-.*\.db$/.test(f)).length, 1, 'the backup came first');
  } finally {
    await page.close();
    await app.close();
  }
});
