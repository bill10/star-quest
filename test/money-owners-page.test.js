// Whose each account is, on the Backpack's accounts window and an account's detail, in headless Chrome (test/chrome.js)
// on the real server: the demo household (Alex, Sam and joint accounts, from Finnamon's own Python) shows each row's
// owner, narrows to one owner, and changes an owner from the detail; the 0.12 database (Robin alone) shows nothing new.
// Scratch folders only. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
async function open(fixture) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-owners-page-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, fixture), store.dbPath(dir));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { tickMs: 3600e3 } });
  const page = await chrome();
  await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
  await page.until('!!document.querySelector("[data-accounts]")');
  await page.evaluate('document.querySelector("[data-accounts]").click()');
  await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
  await page.evaluate('document.querySelector("#expand-all").click()');
  await page.until('document.querySelectorAll(".ac-main").length > 0');
  return { dir, app, page };
}
const owners = 'Object.fromEntries([...document.querySelectorAll("#ac-list .ac-main")].map(a => [a.querySelector("b").textContent, a.querySelector(".own")?.textContent ?? null]))';

// Value: protects=the owner on each row, the filter and the change from the detail; fails_when=a row lacks its owner, the filter lets another owner's account through or Everyone doesn't bring them back, net worth moves with the filter, or the detail's choice isn't written to accounts.owner and redrawn; why_new=owners were unused on the page; seam=the real server, store and page; no_claim=the tools
test('two owners and joint accounts: each row says whose, the list narrows to one owner, the detail changes it', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { dir, app, page } = await open('finnamon-demo.db');
  try {
    const rows = await page.evaluate(owners);
    assert.equal(rows['Total Checking'], 'Joint');
    assert.equal(rows['Sapphire Preferred'], 'Alex');
    assert.equal(rows['Brokerage'], 'Sam');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#ac-who button")].map(b => b.textContent)'), ['Everyone', 'Alex', 'Sam', 'Joint']);
    const nw = await page.evaluate('document.querySelector("#purse [data-k=nw]")?.textContent ?? document.querySelector(".pb-n")?.textContent');
    await page.evaluate('[...document.querySelectorAll("#ac-who button")].find(b => b.textContent === "Sam").click()');
    await page.until('document.querySelector("#ac-who [aria-pressed=true]").textContent === "Sam"');
    assert.deepEqual(Object.values(await page.evaluate(owners)), ['Sam', 'Sam', 'Sam']);
    assert.match(await page.evaluate('document.querySelector("#ac-line").textContent'), /3 accounts are Sam's/);
    assert.equal(await page.evaluate('document.querySelector("#purse [data-k=nw]")?.textContent ?? document.querySelector(".pb-n")?.textContent'), nw, 'net worth stays the household\'s');
    await page.evaluate('[...document.querySelectorAll("#ac-who button")].find(b => b.textContent === "Everyone").click()');
    await page.until('document.querySelectorAll("#ac-list .ac-main .own").length === 7');
    // The detail: Owner, changed to Alex
    await page.evaluate('document.querySelector(".ac-main[href=\\"#account=demo-401k\\"]").click()');
    await page.until('document.querySelector("#acct").open && !!document.querySelector("#acct .own-pick select")');
    assert.equal(await page.evaluate('document.querySelector("#acct .own-pick select").value'), 'sam');
    await page.evaluate('const s = document.querySelector("#acct .own-pick select"); s.value = "alex"; s.dispatchEvent(new Event("change"))');
    await page.until('(() => { const s = document.querySelector("#acct .own-pick select"); return !!s && !s.disabled && s.value === "alex"; })()');
    const db = new DatabaseSync(store.dbPath(dir), { readOnly: true });
    try { assert.equal(db.prepare("SELECT owner FROM accounts WHERE account_id='demo-401k'").get().owner, 'alex'); } finally { db.close(); }
    assert.equal((await page.evaluate(owners))['401(k)'], 'Alex', 'the list behind redrew');
  } finally { await page.close(); await app.close(); }
});

// Value: protects=a one-owner store looking exactly as before; fails_when=a row names its owner, the owner filter shows, or the detail offers an owner; why_new=new; seam=the real server and page on Finnamon's 0.12 database; no_claim=none
test('one owner, no joint account: no owner on the rows, no filter, no owner in the detail', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const { app, page } = await open('finnamon-012.db');
  try {
    assert.equal(await page.evaluate('document.querySelectorAll("#ac-list .own").length'), 0);
    assert.equal(await page.evaluate('document.querySelector("#ac-who").hidden'), true);
    await page.evaluate('document.querySelector("#ac-list .ac-main").click()');
    await page.until('document.querySelector("#acct").open && !!document.querySelector("#acct .facts dt")');
    assert.equal(await page.evaluate('[...document.querySelectorAll("#acct .facts dt")].some(d => d.textContent === "Owner")'), false);
  } finally { await page.close(); await app.close(); }
});
