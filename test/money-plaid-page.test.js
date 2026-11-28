// Add an account → Plaid on the Backpack, in headless Chrome (test/chrome.js), on the real server with the fake Plaid
// (test/fake-plaid.js) serving its stand-in page on loopback: the plate must reach Done whenever THIS link session
// finishes, whoever finished it (the plate's own poll, or the count timer's tick while the plate was waiting), and
// whatever banks were already there (a new institution, one kept as by file with hidden accounts after a Remove,
// keep history, or one with a live Plaid login). While the server is counting the new bank, the plate says so instead
// of "Waiting for you on Plaid's page…". Scratch folders only; never the real Plaid; no real money data.
// SHOTS=<dir> also saves screenshots there, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as plaidLink from '../server/money/plaid-link.js';
import { createPlaid } from '../server/money/plaid.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { createFakePlaid } from './fake-plaid.js';

const CLIENT_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2', SECRET = 'f0e1d2c3b4a5968778695a4b3c2d1e';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;
const clickText = (sel, t) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(t)})).click()`;

// A made-up brokerage (test data only): the old login's accounts, and a new login with one account of the same name and
// last four digits under a new account_id, as in the report
const BROKER = { institution_id: 'ins_fake_broker', name: 'Lumen Invest' };
const OLD_LOGIN = { institution_id: BROKER.institution_id, accounts: [
  { suffix: 'brk', name: 'Brokerage Account', mask: '4321', type: 'investment', subtype: 'brokerage', balances: { current: 1000 } },
  { suffix: 'ira', name: 'Traditional IRA', mask: '8765', type: 'investment', subtype: 'ira', balances: { current: 2000 } },
  { suffix: 'mm', name: 'Settlement Fund', mask: '1111', type: 'depository', subtype: 'money market', balances: { current: 300 } },
] };
const NEW_LOGIN = { institution_id: BROKER.institution_id, accounts: [
  { suffix: 'brk2', name: 'Brokerage Account', mask: '4321', type: 'investment', subtype: 'brokerage', balances: { current: 1100 } },
  { suffix: 'roth', name: 'Roth IRA', mask: '2468', type: 'investment', subtype: 'roth', balances: { current: 500 } },
] };
const OTHER_BANK = { institution_id: 'ins_fake_cu', accounts: [
  { suffix: 'chk', name: 'Everyday Checking', mask: '0042', type: 'depository', subtype: 'checking', balances: { current: 250 } },
] };

async function setup() {
  const configDir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-plaid-page-')));
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const fp = createFakePlaid({ client_id: CLIENT_ID, secret: SECRET, institutions: { [BROKER.institution_id]: BROKER.name, ins_fake_cu: 'Harbor Credit Union' } });
  const listening = await fp.listen(); // Plaid's page is the fake's, on loopback: the new tab never leaves this machine
  process.env.STAR_QUEST_PLAID_URL = listening.url;
  const plaid = createPlaid({ configDir, fetch: fp.fetch, env: 'sandbox' });
  const app = await startServer({ skills: NO_SKILLS, configDir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { plaid, tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (path, body) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { ...own, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return r.json();
  };
  assert.equal((await call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' })).keys.ready, true);
  // The count timer's tick, as timer.js's linkChecks runs it: its own connection, no exclusive, skipIfBusy
  const tick = async () => {
    const db = store.connect(store.dbPath(configDir));
    try { return await plaidLink.checkPending(db, { configDir, plaid, skipIfBusy: true }); } finally { db.close(); }
  };
  const close = async () => { await app.close(); await listening.close(); delete process.env.STAR_QUEST_PLAID_URL; };
  return { configDir, fp, plaid, app, base, call, tick, close };
}

// The household from the report: a brokerage linked through Plaid, then removed with "keep history", so it stays as a
// bank by file with three hidden accounts
async function keptHistory(s) {
  await s.call('/api/money/plaid/link', {});
  const { item_id: itemId } = s.fp.login(s.fp.lastLink(), OLD_LOGIN);
  assert.equal((await s.call('/api/money/plaid/link/check', {})).state, 'linked');
  const r = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/remove`, { history: 'keep' });
  assert.deepEqual([r.removed.history, r.accounts.banks[0].provider, r.accounts.banks[0].hidden], ['kept', 'file', 3]);
}

async function startOnPlate(page, url, cookie, phone) {
  await page.open(url, { cookie, ...(phone ? { width: 390, height: 844, mobile: true } : {}) });
  await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
  await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
  await page.until('document.querySelector("#accts").open');
  await page.evaluate('document.querySelector("#add-account").click()');
  await page.until('document.querySelector("#add").open && !!document.querySelector(".providers .choice")');
  await page.evaluate(clickText('.providers .choice strong', 'Plaid'));
  await page.until(`[...document.querySelectorAll("#add .ab-foot .btn")].some(b => b.textContent.trim() === "Log in to your bank on Plaid")`);
  // The new tab: a stand-in window (headless Chrome blocks a pop-up from a scripted click); the URL it gets is the fake's
  await page.evaluate('window.open = () => ({ closed: false, opener: null, location: {}, close() {} })');
  await page.evaluate(clickText('#add .ab-foot .btn', 'Log in to your bank on Plaid'));
  await page.until(`${JSON.stringify(text('#add .waiting'))} && document.querySelector("#add .waiting")?.textContent.includes("Waiting for you on Plaid")`);
}

// Value: protects=the reported case: a new login at an institution kept as by file (hidden accounts) whose link the count timer finishes while the plate waits must still take the plate to Done, naming the bank and its two accounts; fails_when=the plate stays on "Waiting for you on Plaid's page…" or an "expired" line once the tick has exchanged and counted the link; why_new=the 2026-11-26 report; seam=the real server and page, plaid-link.js's checkPending run as the timer runs it, the fake Plaid; no_claim=real Plaid's Hosted Link timing
test('Plaid plate: reaches Done when the timer finishes the link, at an institution kept as by file', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  for (const phone of [false, true]) {
    const s = await setup();
    const page = await chrome();
    const sfx = phone ? '-phone' : '';
    const shot = async name => { if (process.env.SHOTS) { await sleep(200); writeFileSync(join(process.env.SHOTS, `${name}${sfx}.png`), await page.shot()); } };
    try {
      await keptHistory(s);
      await startOnPlate(page, `${s.base}/backpack.html`, s.app.cookie, phone);
      // The person logs in on Plaid's page; the timer's tick happens to poll first and finishes the link
      s.fp.login(s.fp.lastLink(), NEW_LOGIN);
      const r = await s.tick();
      assert.equal(r?.state, 'linked', 'the tick exchanged and counted it');
      try {
        await page.until('!!document.querySelector("#add .won")', 12000);
      } catch (e) { await shot('plaid-tick-stuck'); throw e; }
      assert.equal(await page.evaluate(text('#add .won h3')), 'Lumen Invest is in Financial accounts');
      assert.match(await page.evaluate(text('#add .won p')), /^2 accounts and \d+ transactions? so far/);
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#add .newp .ac-main b")].map(b => b.textContent)'), ['Brokerage Account', 'Roth IRA']);
      await shot('plaid-tick-done');
      // The accounts window: one Lumen Invest row for the live login; the kept-history remainder only with its hidden accounts
      await page.evaluate(clickText('#add .ab-foot .btn', 'See all accounts'));
      await page.until('document.querySelector("#accts").open && !document.querySelector("#add").open');
      await page.evaluate('document.querySelector("#expand-all").click()');
      assert.equal(await page.evaluate('document.querySelectorAll(".bk").length'), 1, 'one Lumen Invest, no second row for the kept history');
      assert.equal(await page.evaluate('document.querySelector(".bk .bk-name").textContent'), 'Lumen Invest');
      assert.equal(await page.evaluate('document.querySelector(".bk .bk-n").textContent'), '2 accounts · 3 hidden');
      assert.equal(await page.evaluate('[...document.querySelectorAll(".ac-div")].some(d => /By file/.test(d.textContent))'), false, 'a bank with a live Plaid login is not filed under By file');
      assert.equal(await page.evaluate('!!document.querySelector(".bk .file-tag")'), false);
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".bk .ac-main b")].map(b => b.textContent)'), ['Brokerage Account', 'Roth IRA']);
      await shot('plaid-accounts');
      await page.evaluate('document.querySelector("#hid-toggle").click()'); // show hidden: the kept history's three, on the same bank
      assert.equal(await page.evaluate('document.querySelectorAll(".bk").length'), 1);
      assert.equal(await page.evaluate('document.querySelectorAll(".bk .ac.is-hidden").length'), 3);
      await shot('plaid-accounts-hidden');
    } finally { await page.close(); await s.close(); }
  }
});

// Value: protects=the plain case and a second login at an institution with a live Plaid login, each finished by the plate's own poll or by the tick; and an honest wait: once Plaid's page is done and the server is counting, the plate never says "Waiting for you on Plaid's page…"; fails_when=either case leaves the plate waiting, or the counting phase keeps the waiting line; why_new=the 2026-11-26 report; seam=the real server and page over the fake Plaid; no_claim=real Plaid
test('Plaid plate: a new institution, then a second login at the same one; the wait says when it is counting', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = await setup();
  const page = await chrome();
  try {
    // A new institution, finished by the plate's own poll; the first count is held, so the plate shows the counting phase
    let release;
    const gate = new Promise(r => { release = r; });
    let held = 0;
    s.fp.on('/accounts/get', async (b, item) => { held++; await gate; return { accounts: item.accounts, item: { item_id: item.item_id } }; });
    await startOnPlate(page, `${s.base}/backpack.html`, s.app.cookie, false);
    s.fp.login(s.fp.lastLink(), OTHER_BANK);
    await page.until('!!document.querySelector("#add .waiting") && !document.querySelector("#add .waiting").textContent.includes("Waiting for you")', 15000);
    assert.ok(held >= 1, 'the count is under way');
    assert.equal(await page.evaluate(text('#add .waiting')), 'Counting the new accounts…');
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'plaid-counting.png'), await page.shot());
    release();
    s.fp.on('/accounts/get', (b, item) => ({ accounts: item.accounts, item: { item_id: item.item_id } }));
    await page.until('!!document.querySelector("#add .won")', 15000);
    assert.equal(await page.evaluate(text('#add .won h3')), 'Harbor Credit Union is in Financial accounts');
    assert.match(await page.evaluate(text('#add .won p')), /^1 account and/);

    // A second login at an institution with a live Plaid login (the brokerage, twice), finished by the tick
    await page.evaluate('document.querySelector("#add").close()');
    await s.call('/api/money/plaid/link', {});
    s.fp.login(s.fp.lastLink(), OLD_LOGIN);
    assert.equal((await s.call('/api/money/plaid/link/check', {})).state, 'linked');
    await startOnPlate(page, `${s.base}/backpack.html`, s.app.cookie, false);
    s.fp.login(s.fp.lastLink(), NEW_LOGIN);
    assert.equal((await s.tick())?.state, 'linked');
    await page.until('!!document.querySelector("#add .won")', 12000);
    assert.equal(await page.evaluate(text('#add .won h3')), 'Lumen Invest is in Financial accounts');
    assert.match(await page.evaluate(text('#add .won p')), /^2 accounts and/);

    // No word of this add (its pending row gone and no outcome remembered): a label and Check again, not "Waiting…"
    await page.evaluate('document.querySelector("#add").close()');
    await startOnPlate(page, `${s.base}/backpack.html`, s.app.cookie, false);
    const db = store.connect(store.dbPath(s.configDir));
    try { store.setState(db, 'pending_link', null); } finally { db.close(); }
    await page.until(`document.querySelector("#add .waiting")?.textContent.trim() === "Can't tell how Plaid's page ended."`, 12000);
    assert.deepEqual(await page.evaluate('[...document.querySelectorAll("#add .ab-foot .btn")].filter(b => !b.hidden).map(b => b.textContent.trim())'), ['Check again']);
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, 'plaid-unknown.png'), await page.shot());
    await page.evaluate(clickText('#add .ab-foot .btn', 'Check again'));
    assert.equal(await page.evaluate(text('#add .waiting')), 'Waiting for you on Plaid\'s page…', 'Check again asks again');
    await page.until(`document.querySelector("#add .waiting")?.textContent.trim() === "Can't tell how Plaid's page ended."`, 12000);
  } finally { await page.close(); await s.close(); }
});
