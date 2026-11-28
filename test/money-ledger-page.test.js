// The ledger modals, the category picker and things you own or owe by hand on the Backpack (docs/designs/money-v2.md,
// journeys 15 and 16), in headless Chrome (test/chrome.js), on the real server with Finnamon's demo household as the
// money store. Scratch folders only; never real Plaid. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const NW = JSON.parse(readFileSync(join(FIX, 'finnamon-networth.json'), 'utf8'))['finnamon-demo.db'].net_worth;
const whole = n => `$${Math.round(n).toLocaleString('en-US')}`;
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;

// Value: protects=a ledger row opening its accounts and transactions, the picker writing a one-time category, Property's value history with the pencil saving a new value, and Add an account's fifth choice landing a family loan in Liabilities; fails_when=a row doesn't open, the totals aren't the purse's, the picker doesn't save or saves a rule when unticked, the history or the pencil doesn't work, or the loan lands elsewhere; why_new=M9; seam=the real server, store and page; no_claim=the yearly note (money-byhand.test.js)
test('Backpack: a ledger row opens; the picker sets a category; Property\'s pencil; a family loan by hand', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-ledger-page-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir));
  store.connect(store.dbPath(dir)).close();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { tickMs: 3600e3 } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden');
    await page.key('g');
    // Cash opens its modal: the accounts, their total, the transactions
    await page.evaluate('document.querySelector(".nw-ledger [data-ledger=cash] .lr").click()');
    await page.until('document.querySelector("#ledger").open && document.querySelectorAll(".ltx li:not(.ltx-head)").length > 5');
    assert.equal(await page.evaluate(text('#lg-h')), 'Cash');
    assert.match(await page.evaluate(text('#lg-sum')), new RegExp(`^\\${whole(NW.cash)} across 2 accounts`));
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".lg-rows .ac-main b")].map(b => b.textContent).sort()'), ['Premier Savings', 'Total Checking']);
    // search narrows to this year's matches
    await page.evaluate('document.querySelector("#lgq").focus()');
    await page.type('shell');
    await page.until('document.querySelector(".lg-txh span")?.textContent.includes("shell")');
    assert.ok(await page.evaluate('[...document.querySelectorAll(".ltx .mer")].every(m => /shell/i.test(m.textContent))'));
    // the picker: untick "every", pick Coffee: this charge only
    await page.evaluate('document.querySelectorAll(".ltx .cat-btn")[0].click()');
    await page.until('!!document.querySelector(".catpick li[role=option]")');
    assert.equal(await page.evaluate('document.querySelector(".catpick .cp-all input").checked'), true, 'every charge from the merchant, by default');
    await page.evaluate('document.querySelector(".catpick .cp-all input").click()');
    await page.evaluate('document.querySelector(".catpick input[type=search]").value = "coffee"; document.querySelector(".catpick input[type=search]").dispatchEvent(new Event("input"))');
    await page.evaluate('document.querySelector(".catpick li[data-code=FOOD_AND_DRINK_COFFEE]").click()');
    await page.until('!document.querySelector(".catpick") && /under Coffee now/.test(document.querySelector("#lg-note").textContent)');
    await page.until('[...document.querySelectorAll(".ltx .cat-btn")].some(b => b.textContent === "Coffee")');
    const db = store.connect(store.dbPath(dir));
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM tx_category_override WHERE pfc_detailed='FOOD_AND_DRINK_COFFEE'").get().n, 1, 'a one-time edit');
      assert.equal(db.prepare("SELECT count(*) AS n FROM category_override WHERE pfc_detailed='FOOD_AND_DRINK_COFFEE'").get().n, 0, 'no merchant rule');
    } finally { db.close(); }
    await page.evaluate('document.querySelector("#ledger").close()');
    // Property: the things, their history, the pencil
    await page.evaluate('document.querySelector(".nw-ledger [data-ledger=property] .lr").click()');
    await page.until('document.querySelector("#ledger").open && document.querySelectorAll(".lg-rows .ac.hand").length === 2');
    assert.equal(await page.evaluate(text('#lg-h')), 'Property');
    assert.match(await page.evaluate(text('#lg-sum')), /^\$706,500 across 2 things/);
    await page.evaluate('document.querySelector(".lg-rows .pen[data-thing=\'property:House\']").click()');
    await page.until('document.activeElement?.matches(".ac-edit input")');
    await page.type('700000');
    await page.key('Enter');
    await page.until('/Saved: House is \\$700,000/.test(document.querySelector("#lg-note").textContent)');
    assert.equal(await page.evaluate(text('[data-k=nw]')), whole(NW.net_worth + 15000), 'the purse moved with it');
    assert.match(await page.evaluate(text('.lg-rows .ac.hand .ac-meta')), /set today/);
    await page.evaluate('document.querySelector(".lg-rows .pen[data-thing=\'property:House\']").click()');
    await page.until('!!document.querySelector(".ve-hist")');
    assert.match(await page.evaluate(text('.ve-hist')), /^2 values: \$700,000 today \$685,000 /, 'Finnamon\'s value and the new one');
    await page.evaluate('document.querySelector("#ledger").close()');
    // Add an account → Something you own or owe → a loan someone holds: it counts in Liabilities
    await page.evaluate('document.querySelector(".pt-foot [data-accounts]").click()');
    await page.until('document.querySelector("#accts").open');
    await page.evaluate('document.querySelector("#add-account").click()');
    await page.until('!!document.querySelector(".providers .choice")');
    assert.equal(await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "Something you own or owe").getAttribute("aria-disabled")'), null, 'by hand is enabled');
    await page.evaluate('[...document.querySelectorAll(".providers .choice")].find(c => c.querySelector("strong").textContent === "Something you own or owe").click()');
    await page.until('!!document.querySelector(".kinds")');
    await page.evaluate('document.querySelector(".kinds input[value=loan]").click()');
    assert.match(await page.evaluate(text('.counts-as')), /^Counts in Liabilities, owed\./);
    await page.evaluate('document.querySelector("#bh-name").focus()');
    await page.type('Loan from Aunt Rosa');
    await page.evaluate('document.querySelector("#bh-value").focus()');
    await page.type('5,000');
    await page.key('Enter');
    await page.until('!!document.querySelector("#add .vline") && /counts in Liabilities, as owed now/.test(document.querySelector("#add .vline p").textContent)');
    const L = await page.evaluate('[...document.querySelectorAll(".nw-ledger tbody tr")].map(r => r.querySelector(".amt").textContent)');
    assert.match(L[3], new RegExp(`^\\${whole(NW.liabilities + 5000)} owed$`));
    await page.evaluate('document.querySelector("#add").close()');
    // the accounts modal's By hand group lists it with its pencil
    await page.evaluate('document.querySelector("#expand-all").click()');
    await page.until('!!document.querySelector(".ac-list .pen[data-thing=\'manual:by-hand:loan-from-aunt-rosa\']")');
    assert.match(await page.evaluate(text('.ac-list .ac.hand:last-child .ac-meta')), /^A loan someone holds · set today/);
    // Remove it… (M12): the same plate and choice as a bank's; keep history and it leaves the list and Liabilities
    await page.evaluate('document.querySelector(".ac-list .pen[data-thing=\'manual:by-hand:loan-from-aunt-rosa\']").click()');
    await page.until('!!document.querySelector(".ac-edit")');
    await page.evaluate('[...document.querySelectorAll(".ac-edit .lnk-q")].find(b => b.textContent === "Remove it…").click()');
    await page.until('document.querySelector("#rm-bank").open');
    assert.equal(await page.evaluate(text('#rm-h')), 'Remove Loan from Aunt Rosa?');
    assert.match(await page.evaluate(text('#rm-bank .lose')), /^Nothing to disconnect: you set its value yourself\.Its history: keep it \(its values stay in the money store, out of the list and net worth\) or delete it with Loan from Aunt Rosa\.$/);
    assert.deepEqual(await page.evaluate('[document.querySelector("#rm-bank .alt-hide").hidden, [...document.querySelectorAll("#rm-bank .acts button")].map(b => b.textContent)]'),
      [true, ['Cancel', 'Remove and delete history', 'Remove, keep history']], 'the same buttons as a bank\'s; no Hide line for a thing');
    await page.evaluate('document.querySelector(\'#rm-bank [value="keep"]\').click()');
    await page.until('!document.querySelector("#rm-bank").open && !document.querySelector(".ac-list .pen[data-thing=\'manual:by-hand:loan-from-aunt-rosa\']")');
    assert.match(await page.evaluate('document.querySelector("#accts").textContent'), /Removed Loan from Aunt Rosa\. Liabilities no longer counts it\. Its past values stay in the money store\./);
  } finally { await page.close(); await app.close(); }
});
