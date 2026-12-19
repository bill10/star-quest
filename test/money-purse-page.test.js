// The Purse, the Financial accounts key, the accounts modal and an account's detail on the Backpack, in headless
// Chrome (test/chrome.js), on the real server with Finnamon's demo household as the money store (a fixture from
// Finnamon's own Python). Scratch folders only. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const NW = JSON.parse(readFileSync(join(FIX, 'finnamon-networth.json'), 'utf8'))['finnamon-demo.db'].net_worth.net_worth;
const whole = n => `$${Math.round(n).toLocaleString('en-US')}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;
const CHOICES = '[...document.querySelectorAll(".providers .choice")].map(c => `${c.querySelector("kbd").textContent} ${c.querySelector("strong").textContent}`)';
const WAYS = ['SimpleFIN Bridge', 'Plaid', 'Import a file', 'Something you own or owe'];
const numbered = names => names.map((n, i) => `${i + 1} ${n}`);

// Value: protects=Finance uninstalled or no money folder hides the purse and the key and leaves the Backpack as it was; fails_when=the purse or the key shows, or the page breaks, without Finance; why_new=the purse is new on this page; seam=the real server and page; no_claim=the import
test('Backpack without Finance: no purse, no Financial accounts key', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-purse-off-'));
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('document.querySelectorAll(".keys li").length > 0');
    await sleep(300);
    assert.equal(await page.evaluate('document.querySelector("#purse").hidden'), true);
    assert.equal(await page.evaluate('!!document.querySelector(".keys .bankkey")'), false);
    assert.doesNotMatch(await page.evaluate(text('.meta')), /purse/);
  } finally { await page.close(); await app.close(); }
});

// Value: protects=the empty purse's two ways in, Add an account (opens the plate) and the Finnamon database (Settings, Money); fails_when=the button does nothing (put() clones, so a listener of its own is lost) or the link goes elsewhere; why_new=the empty purse had no test; seam=the real server and page; no_claim=the flows behind each choice
test('Backpack with Finance and no banks: the empty purse adds an account or points to Settings', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-purse-none-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  store.connect(store.dbPath(dir)).close();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  try {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('!!document.querySelector("#purse.empty")');
    assert.equal(await page.evaluate(text('#purse [data-k=chg]')), 'Add an account with SimpleFIN or Plaid, or bring your Finnamon database over in Settings.');
    assert.equal(await page.evaluate('document.querySelector("#purse [data-k=chg] a").getAttribute("href")'), 'settings.html#money-h');
    await page.evaluate('document.querySelector("#purse [data-k=chg] button").click()');
    await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
    assert.deepEqual(await page.evaluate(CHOICES), numbered(['Bring over from Finnamon', ...WAYS]), 'an empty store: bringing over is offered first');
    await page.key('2');
    await page.until('!!document.querySelector("#sf-tok")');
    await page.evaluate('document.querySelector("#eye").click()'); // any redraw replaces the opening button
    await page.evaluate('document.querySelector("#add").close()');
    await page.until('document.activeElement === document.querySelector("#purse [data-add-account]")');
    await page.evaluate('document.querySelector("#purse [data-k=chg] a").click()');
    await page.until('location.hash === "#money-h"');
    await page.until('document.readyState === "complete" && !!document.querySelector(".money b")');
    await sleep(1000);
    const top = await page.evaluate('document.querySelector("#money-h").getBoundingClientRect().top');
    assert.ok(top >= 0 && top < 900, `the Money heading is on screen (top ${top})`);
  } finally { await page.close(); await app.close(); }
});

// Value: protects=once the money store holds anything, Add an account stops offering Bring over from Finnamon (it would replace the store) and the rest are numbered 1 to 4, digits and clicks alike; fails_when=the choice is drawn on a store with accounts (or with a bank that has none yet), a kbd cap or digit key is off by one, or the empty purse beside such a bank still points to the bring-over; why_new=the plate drew five choices whatever the store held; seam=the real server, store and page; no_claim=Settings' own Money plate, which still offers it and says it replaces
test('Backpack with a store that has data: Add an account has no bring-over, numbered 1 to 4', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const start = async prep => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-purse-data-'));
    writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
    store.ensureMoneyDir(store.moneyDir(dir));
    prep(store.dbPath(dir));
    const db = store.connect(store.dbPath(dir));
    return { db, app: await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { tickMs: 3600e3 } }) };
  };
  const page = await chrome();
  const visit = async app => {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".keys .bankkey .sum")?.textContent');
  };
  let s;
  try {
    s = await start(path => copyFileSync(join(FIX, 'finnamon-demo.db'), path));
    s.db.close();
    await visit(s.app);
    await page.evaluate('document.querySelector("#add-account").click()');
    await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
    assert.deepEqual(await page.evaluate(CHOICES), numbered(WAYS));
    await page.key('5');
    assert.equal(await page.evaluate(text('#add h2')), 'Add an account');
    assert.deepEqual(await page.evaluate(CHOICES), numbered(WAYS), '5 picks nothing');
    await page.key('4');
    await page.until('!!document.querySelector("#add input") && !document.querySelector(".providers")');
    await page.evaluate('[...document.querySelectorAll("#add .ab-foot .btn")].find(b => b.textContent.trim() === "Back").click()');
    await page.key('1');
    await page.until('!!document.querySelector("#sf-tok")');
    await s.app.close(); s = null;

    // A bank with no account yet: the purse is still empty, but there is something to replace
    s = await start(() => {});
    s.db.exec("INSERT OR IGNORE INTO owners (owner) VALUES ('sam'); INSERT INTO items (item_id, institution, owner, status, created_at, source) VALUES ('demo-new', 'Harbor Credit Union', 'sam', 'good', '2026-11-20 08:00:00', 'plaid')");
    s.db.close();
    await visit(s.app);
    await page.until('!!document.querySelector("#purse.empty")');
    assert.equal(await page.evaluate(text('#purse [data-k=chg]')), 'Add an account with SimpleFIN or Plaid.');
    await page.evaluate('document.querySelector("#purse [data-k=chg] button").click()');
    await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
    assert.deepEqual(await page.evaluate(CHOICES), numbered(WAYS));
    await s.app.close(); s = null;

    // A bank that arrives after the page loaded (the count timer, another tab): the plate asks again before offering
    s = await start(() => {});
    await visit(s.app);
    await page.until('!!document.querySelector("#purse.empty")');
    s.db.exec("INSERT OR IGNORE INTO owners (owner) VALUES ('sam'); INSERT INTO items (item_id, institution, owner, status, created_at, source) VALUES ('demo-late', 'Coral Bank', 'sam', 'good', '2026-11-20 08:00:00', 'plaid')");
    s.db.close();
    await page.evaluate('document.querySelector("#purse [data-k=chg] button").click()');
    await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
    assert.deepEqual(await page.evaluate(CHOICES), numbered(WAYS));
  } finally { await page.close(); await s?.app.close(); }
});

// Value: protects=the purse closed and open with Finnamon's figure, G, the eye hiding every amount (remembered), the key's line, the modal's banks, search, hide (net worth moves) and the detail view; fails_when=the figure isn't Finnamon's, G or the fold doesn't open it, a sum shows while hidden, the modal lists other banks, search doesn't filter, hiding doesn't move net worth, or the detail doesn't open on the account; why_new=all of it is new; seam=the real server, store and page; no_claim=Reconnect and Add an account (M5 and later)
test('Backpack with the demo household: the purse, G, the eye, the key, the accounts modal, hide and the detail', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sq-purse-on-'));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir));
  store.connect(store.dbPath(dir)).close();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/backpack.html`;
  try {
    await page.open(url, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden');
    assert.equal(await page.evaluate(text('[data-k=nw0]')), whole(NW), 'the closed purse: Finnamon\'s net worth');
    assert.equal(await page.evaluate('document.querySelector("#purse-body").hidden'), true, 'closed by default');
    assert.match(await page.evaluate(text('#purse [data-k=chg]')), /^down \$402 \(0\.1%\) since 31 Oct$/, 'the 1-day change names the day before');
    await page.key('g');
    assert.equal(await page.evaluate('document.querySelector("#purse-body").hidden'), false, 'G opens it');
    assert.equal(await page.evaluate(text('[data-k=nw]')), whole(NW));
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".nw-ledger tbody th .lr")].map(t => t.firstChild.nextSibling.textContent)'), ['Cash', 'Investments', 'Property', 'Liabilities']);
    assert.match(await page.evaluate(text('.owed-row .amt')), /^\$[\d,]+ owed$/);
    assert.equal(await page.evaluate('!!document.querySelector(".owed-row .hatch")'), false, 'the word alone says it is a debt');
    assert.ok(await page.evaluate('document.querySelectorAll(".trend .hit").length') > 2, 'the trend has its weeks');
    await page.evaluate('document.querySelector(".range [data-r=\'13\']").click()');
    // The key on the ring
    await page.until('!!document.querySelector(".keys .bankkey")');
    assert.equal(await page.evaluate(text('.bankkey .sum')), '4 banks, 7 accounts · synced 1 Nov');
    assert.equal(await page.evaluate(text('.bankkey .state')), 'Paused', 'Plaid banks and no Plaid keys in this store: nothing is counted, so not "Works"');
    // Remembered per browser: open, 3M
    await page.open(url, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
    assert.equal(await page.evaluate('document.querySelector("#purse-body").hidden'), false);
    assert.equal(await page.evaluate('document.querySelector(".range [aria-pressed=true]").dataset.r'), '13');
    // The eye: every amount the same dots, remembered
    await page.evaluate('document.querySelector("#eye").click()');
    const shown = await page.evaluate('document.querySelector("#purse").textContent');
    assert.doesNotMatch(shown, /\$\d/, 'no amount shows while hidden');
    assert.equal(await page.evaluate(text('.owed-row .amt')), '$•••• owed', 'a hidden debt still reads as one');
    await page.open(url, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden');
    assert.equal(await page.evaluate(text('[data-k=nw0]')), '$••••');
    await page.evaluate('document.querySelector("#eye").click()');
    // The accounts modal: Finnamon's banks, collapsed, then search
    await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
    await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".bk:not(:last-child) .bk-name")].map(b => b.textContent)'), ['American Express', 'Chase', 'Fidelity', 'Rocket Mortgage']);
    assert.equal(await page.evaluate('document.querySelectorAll(".ac").length'), 0, 'collapsed by default');
    await page.evaluate('document.querySelector("#expand-all").click()');
    assert.equal(await page.evaluate('document.querySelectorAll(".ac:not(.hand)").length'), 7);
    assert.match(await page.evaluate('[...document.querySelectorAll(".bk-tot")].map(t => t.textContent).join("|")'), /\$[\d,]+ owed/, 'a bank that is owed says so');
    assert.ok(await page.evaluate('[...document.querySelectorAll(".ac-bal")].some(a => /\\.\\d\\d owed$/.test(a.textContent))'), 'so does an owed account');
    assert.equal(await page.evaluate('document.querySelectorAll("#accts .hatch").length'), 0, 'with no block before any sum');
    await page.evaluate('document.querySelector("#expand-all").click(); var q = document.querySelector("#acq"); q.value = "3005"; q.dispatchEvent(new Event("input"))');
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".ac-main b")].map(b => b.textContent)'), ['Blue Cash Preferred']);
    assert.match(await page.evaluate(text('#ac-line')), /1 account matches/);
    // Hide the 401(k): net worth moves, "1 hidden", Undo
    await page.evaluate('var q = document.querySelector("#acq"); q.value = "401"; q.dispatchEvent(new Event("input")); document.querySelector(".hide-btn").click()');
    await page.until('document.querySelector("#hid-toggle").textContent === "1 hidden"');
    assert.equal(await page.evaluate(text('[data-k=nw0]')), whole(NW - 152400));
    assert.match(await page.evaluate(text('#ac-note')), /Hid 401\(k\)\. It is out of net worth/);
    await page.evaluate('document.querySelector("#ac-note .lnk").click()');
    await page.until(`document.querySelector("[data-k=nw0]").textContent === ${JSON.stringify(whole(NW))}`);
    // The detail view
    // A real click: Chrome groups dialogs opened without a user's gesture between them, and one Esc closes the group
    await page.evaluate('var q = document.querySelector("#acq"); q.value = "total checking"; q.dispatchEvent(new Event("input"))');
    const at = await page.evaluate('(r => ({ x: r.x + 10, y: r.y + 10 }))(document.querySelector(".ac-main").getBoundingClientRect())');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await page.until('document.querySelector("#acct").open');
    assert.equal(await page.evaluate(text('#acct-h')), 'Total Checking');
    assert.equal(await page.evaluate(text('#acct .at')), '3 of 3 at Chase');
    assert.equal(await page.evaluate(text('#f30')), '30 days to 1 Nov');
    assert.ok(await page.evaluate('document.querySelectorAll("#acct .tx li:not(.day)").length') > 5);
    assert.match(await page.evaluate(text('#acct .facts')), /Balance\$1,842\.17/);
    assert.doesNotMatch(await page.evaluate(text('#acct .facts')), /Available/, 'the demo bank sends available equal to the balance: said once');
    assert.match(await page.evaluate(text('#acct .facts')), /Paused · through Plaid/, 'the bank says what the key says');
    await page.key('ArrowLeft');
    await page.until('document.querySelector("#acct-h").textContent === "Sapphire Preferred"');
    // A card: its balance once, as owed; no "Credit left" when the bank sends the amount owed again as available
    assert.match(await page.evaluate(text('#acct .facts')), /^Balance\$2,310\.55 owed/);
    assert.doesNotMatch(await page.evaluate(text('#acct .facts')), /Credit left|Owed/);
    await page.key('Escape');
    await page.until('!document.querySelector("#acct").open');
    assert.equal(await page.evaluate('document.querySelector("#accts").open'), true, 'Esc goes back to the accounts');
  } finally { await page.close(); await app.close(); }
});

// Value: protects=the Financial accounts key reads as one button that opens the accounts (name "Financial accounts, open", Enter opens), and the line under it is a different action named as that action (Add an account, Reconnect <bank>, N banks need a new login) or nothing; fails_when=the row isn't one focusable button, Enter doesn't open the accounts, "Open accounts" comes back, a healthy key shows a line, or the line doesn't name the bank or go to its plate; why_new=the row button and the action line replace the "Open accounts" link; seam=the real server, store and page; no_claim=what Reconnect does on Plaid
test('Backpack: the Financial accounts key is one button that opens on Enter; its line is Add an account or the bank to fix, else nothing', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const start = async (prep, plaidKeys = false) => {
    const dir = mkdtempSync(join(tmpdir(), 'sq-purse-key-'));
    writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
    store.ensureMoneyDir(store.moneyDir(dir));
    if (prep) { copyFileSync(join(FIX, 'finnamon-demo.db'), store.dbPath(dir)); const db = store.connect(store.dbPath(dir)); prep(db); db.close(); }
    else store.connect(store.dbPath(dir)).close();
    if (plaidKeys) secrets.setPlaidKeys(dir, { client_id: 'clientfixture0001', secret: 'secretfixture0001', environment: 'production' }); // never used: the timer's tick is an hour off
    return startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { tickMs: 3600e3 } });
  };
  const line = '(p => p.hidden ? null : p.textContent.trim())(document.querySelector(".bankkey .pair"))';
  const page = await chrome();
  const visit = async app => {
    await page.open(`http://127.0.0.1:${app.port}/backpack.html`, { cookie: app.cookie });
    await page.until('!!document.querySelector(".keys .bankkey .sum")?.textContent');
  };
  let app;
  try {
    // Healthy banks: the row is one button, named for what it does; no line under it; Enter opens the accounts
    app = await start(() => {}, true);
    await visit(app);
    assert.equal(await page.evaluate(text('.bankkey .state')), 'Works', 'with Plaid keys, counting is on');
    assert.equal(await page.evaluate('document.querySelectorAll(".bankkey button.keyrow").length'), 1);
    assert.equal(await page.evaluate('document.querySelector(".bankkey .keyrow").getAttribute("aria-label")'), 'Financial accounts, open');
    assert.ok(await page.evaluate('!!document.querySelector(".bankkey .keyrow .chev")'), 'a chevron says it opens');
    assert.equal(await page.evaluate(line), null, 'every bank well: no line');
    assert.equal(await page.evaluate('document.querySelector(".ring").textContent.includes("Open accounts")'), false);
    await page.evaluate('document.querySelector(".bankkey .keyrow").focus()');
    assert.equal(await page.evaluate('document.activeElement === document.querySelector(".bankkey .keyrow")'), true, 'focusable');
    await page.key('Enter');
    await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
    await app.close(); app = null;

    // One bank needs a new login: the line names it and goes to its Reconnect plate
    // (a second, healthy login at the same bank synced since: the plate gives the failing login's date and its own accounts)
    app = await start(db => db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_synced_at='2026-10-29 08:00:00' WHERE item_id='demo-rocket'; INSERT INTO items (item_id, institution_id, institution, owner, status, first_synced_at, last_synced_at, created_at, source) SELECT 'demo-rocket-2', institution_id, institution, 'sam', 'good', first_synced_at, '2026-11-20 08:00:00', created_at, source FROM items WHERE item_id='demo-rocket'"));
    await visit(app);
    await page.until(`${line} === "Reconnect Rocket Mortgage"`);
    assert.match(await page.evaluate(text('.bankkey .state')), /1 needs you/);
    await page.evaluate('document.querySelector(".bankkey .pair .btn").click()');
    await page.until('document.querySelector("#add").open');
    assert.match(await page.evaluate(text('#add')), /Reconnect Rocket Mortgage/);
    // The plate says each thing once: one line from Vega, one quiet line, the button; no facts table repeating them
    assert.match(await page.evaluate(text('#add .vline p')), /^Rocket Mortgage needs you to log in again, on Plaid's page\. Your (account and its|\d+ accounts and their) history stay, and I never see the login\.$/);
    assert.equal(await page.evaluate(text('#add .ab-foot .grow')), 'Last synced 29 Oct. Nothing new is billed.');
    assert.equal(await page.evaluate('document.querySelectorAll("#add .dl-note").length'), 0, 'no table under the line');
    assert.equal(await page.evaluate(text('#add .ab-foot .send')), 'Log in to Rocket Mortgage on Plaid');
    await app.close(); app = null;

    // Two: one line for both, to the accounts with them open
    app = await start(db => db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED' WHERE item_id IN ('demo-rocket', 'demo-fid')"));
    await visit(app);
    await page.until(`${line} === "2 banks need a new login"`);
    await app.close(); app = null;

    // No banks yet: Add an account, straight to the Add an account plate
    app = await start(null);
    await visit(app);
    assert.equal(await page.evaluate(text('.bankkey .sum')), 'No banks yet');
    assert.equal(await page.evaluate(line), 'Add an account');
    await page.evaluate('document.querySelector(".bankkey .pair .btn").click()');
    await page.until('document.querySelector("#add").open && !!document.querySelector("#add .providers")');
  } finally { await page.close(); await app?.close(); }
});
