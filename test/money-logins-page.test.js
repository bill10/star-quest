// A bank with more than one login in the Financial accounts window, in headless Chrome (test/chrome.js), on the real
// server with the fake Plaid (test/fake-plaid.js): (1) a live Plaid login beside the kept history of an old one
// (Remove, keep history, then a new link at the same institution), hidden accounts not shown: it reads like any linked
// bank, one "Remove this bank…" and nothing about the remainder; (2) the same with hidden shown: the kept accounts sit
// under a "Kept history" label with their own "Import a file…" and "Delete kept history…"; (3) two live logins at one
// bank, told apart by whose they are (or by their account counts when the owners don't tell them apart). Removing the
// live login with keep history while a remainder exists, and deleting the remainder, both work from the plate.
// Scratch folders only; never the real Plaid; made-up accounts. SHOTS=<dir> saves screenshots, desktop and phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import { createPlaid } from '../server/money/plaid.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';
import { createFakePlaid } from './fake-plaid.js';

const CLIENT_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2', SECRET = 'f0e1d2c3b4a5968778695a4b3c2d1e';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`;
const clickText = (sel, t) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(t)})).click()`;
const feet = '[...document.querySelectorAll(".bk .bk-foot")].map(f => f.textContent.trim())';

// A made-up brokerage: the old login (kept as history), and the new one, as in the report (3 and 4 accounts)
const BROKER = { institution_id: 'ins_fake_broker', name: 'Lumen Invest' };
const acct = (suffix, name, mask, current, type = 'investment', subtype = 'brokerage') => ({ suffix, name, mask, type, subtype, balances: { current } });
const OLD_LOGIN = { institution_id: BROKER.institution_id, accounts: [acct('brk', 'Brokerage Account', '4321', 1000), acct('ira', 'Traditional IRA', '8765', 2000, 'investment', 'ira'), acct('mm', 'Settlement Fund', '1111', 300, 'depository', 'money market')] };
const NEW_LOGIN = { institution_id: BROKER.institution_id, accounts: [acct('brk2', 'Brokerage Account', '4321', 1100), acct('roth', 'Roth IRA', '2468', 500, 'investment', 'roth'), acct('hsa', 'HSA Investments', '1357', 700), acct('mm2', 'Cash Plus', '9090', 50, 'depository', 'money market')] };
const SAM_LOGIN = { institution_id: BROKER.institution_id, accounts: [acct('sbrk', 'Individual Brokerage', '5555', 900), acct('sira', 'Rollover IRA', '6666', 1200, 'investment', 'ira')] };

async function setup() {
  const configDir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-logins-page-')));
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const fp = createFakePlaid({ client_id: CLIENT_ID, secret: SECRET, institutions: { [BROKER.institution_id]: BROKER.name } });
  const plaid = createPlaid({ configDir, fetch: fp.fetch, env: 'sandbox' });
  const app = await startServer({ skills: NO_SKILLS, configDir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys }, money: { plaid, tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (path, body) => (await fetch(`${base}${path}`, { method: 'POST', headers: { ...own, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  assert.equal((await call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' })).keys.ready, true);
  const link = async login => {
    const open = await call('/api/money/plaid/link', {});
    const { item_id: itemId } = fp.login(fp.lastLink(), login);
    assert.equal((await call('/api/money/plaid/link/check', { session: open.session })).state, 'linked');
    return itemId;
  };
  const db = fn => { const d = store.connect(store.dbPath(configDir)); try { return fn(d); } finally { d.close(); } };
  return { configDir, fp, app, base, call, link, db, close: () => app.close() };
}

// The report's state: an old login removed with keep history (3 hidden), then a new login at the same institution (4)
async function plaidWithKept(s) {
  const old = await s.link(OLD_LOGIN);
  const r = await s.call(`/api/money/banks/${encodeURIComponent(old)}/remove`, { history: 'keep' });
  assert.equal(r.removed.history, 'kept');
  const live = await s.link(NEW_LOGIN);
  return { old, live };
}

// Two people's logins at one bank; owners named Alex and Sam (made up), or both Alex's
async function twoLogins(s, { sameOwner = false } = {}) {
  const alex = await s.link(NEW_LOGIN), sam = await s.link(SAM_LOGIN);
  s.db(d => {
    d.exec("INSERT OR IGNORE INTO owners (owner, display_name) VALUES ('alex', 'Alex'), ('sam', 'Sam')");
    d.prepare("UPDATE accounts SET owner='alex' WHERE item_id=?").run(alex);
    d.prepare('UPDATE accounts SET owner=? WHERE item_id=?').run(sameOwner ? 'alex' : 'sam', sam);
  });
  return { alex, sam };
}

async function openAccounts(page, s, phone) {
  await page.open(`${s.base}/backpack.html`, { cookie: s.app.cookie, ...(phone ? { width: 390, height: 844, mobile: true } : {}) });
  await page.until('!document.querySelector("#purse").hidden && !!document.querySelector(".keys .bankkey")');
  await page.evaluate('document.querySelector(".bankkey .keyrow").click()');
  await page.until('document.querySelector("#accts").open && document.querySelectorAll(".bk").length > 0');
  await page.evaluate('document.querySelector("#expand-all").click()');
  await page.until('!!document.querySelector(".bk .bk-foot")');
}
const shooter = (page, sfx) => async name => { if (process.env.SHOTS) { await sleep(250); writeFileSync(join(process.env.SHOTS, `${name}${sfx}.png`), await page.shot()); } };
const noSideScroll = page => page.evaluate('(d => d.scrollWidth <= d.clientWidth + 1)(document.querySelector("#ac-list"))');

// Value: protects=the 2026-11-26 report: a Plaid bank whose other login is kept history reads like any linked bank with hidden accounts not shown (one Remove, no Import, no numbered logins), and with hidden shown the kept accounts sit under "Kept history" with their own Import a file and Delete kept history; fails_when="login 1/login 2" or "Import a file…" shows for hidden accounts that aren't on screen, or the remainder's accounts and actions aren't visibly together; why_new=the report; seam=the real server, store and page over the fake Plaid; no_claim=real Plaid
test('a Plaid bank with kept history: like any linked bank; shown hidden, a Kept history group with its own actions', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  for (const phone of [false, true]) {
    const s = await setup();
    const page = await chrome();
    const shot = shooter(page, phone ? '-phone' : '');
    try {
      await plaidWithKept(s);
      await openAccounts(page, s, phone);
      await shot('logins-kept-hidden-off');
      assert.equal(await page.evaluate('document.querySelectorAll(".bk").length'), 1);
      assert.equal(await page.evaluate(text('.bk .bk-n')), '4 accounts · 3 hidden');
      assert.deepEqual(await page.evaluate(feet), ['Remove this bank…'], 'like every other linked bank');
      assert.equal(await page.evaluate('!!document.querySelector(".bk-kept")'), false, 'nothing about the remainder');
      assert.doesNotMatch(await page.evaluate(text('#ac-list')), /login \d|Import|Kept history/);

      await page.evaluate('document.querySelector("#hid-toggle").click()');
      await page.until('!!document.querySelector(".bk-kept")');
      await shot('logins-kept-hidden-on');
      assert.equal(await page.evaluate(text('.bk-kept .bk-kept-h')), 'Kept history');
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".bk-kept .ac-main b")].map(b => b.textContent)'), ['Brokerage Account', 'Settlement Fund', 'Traditional IRA'], 'the three kept accounts, under their label');
      assert.equal(await page.evaluate('document.querySelectorAll(".bk > .ac-rows .ac.is-hidden").length'), 0, 'not mixed in with the live login\'s');
      assert.deepEqual(await page.evaluate(feet), ['Remove the Plaid login…', 'Import a file… · Delete kept history…']);
      assert.equal(await page.evaluate('!!document.querySelector(".bk-kept .bk-foot")'), true, 'the remainder\'s actions are in its group');
      assert.equal(await noSideScroll(page), true, 'nothing runs off the side');
      if (phone) continue;
      // An account's detail steps through them in the list's order: the live login's, then the kept history
      await page.evaluate('document.querySelector(".bk > .ac-rows .ac-main").click()');
      await page.until('document.querySelector("#acct").open');
      assert.equal(await page.evaluate(text('#acct .at')), '1 of 7 at Lumen Invest');
      for (const want of ['Cash Plus', 'HSA Investments', 'Roth IRA', 'Brokerage Account']) {
        await page.key('ArrowRight');
        await page.until(`document.querySelector("#acct-h").textContent === ${JSON.stringify(want)}`);
      }
      assert.equal(await page.evaluate(text('#acct .at')), '5 of 7 at Lumen Invest', 'the first kept account comes after the live ones');
    } finally { await page.close(); await s.close(); }
  }
});

// Value: protects=two live logins at one bank are told apart by whose they are, the plate names the login it removes, and owners that don't tell them apart fall back to account counts; fails_when=bare numbers come back, the plate says "Remove Lumen Invest?" for one of two logins, or keep history mislabels where the accounts go; why_new=the report; seam=the real server, store and page; no_claim=real Plaid
test('two live logins at one bank: named by whose they are; by count when the owners are the same', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  for (const phone of [false, true]) {
    const s = await setup();
    const page = await chrome();
    const shot = shooter(page, phone ? '-phone' : '');
    try {
      await twoLogins(s);
      await openAccounts(page, s, phone);
      await shot('logins-two-live');
      assert.deepEqual(await page.evaluate(feet), ['Remove Alex\'s login… · Remove Sam\'s login…']);
      assert.equal(await noSideScroll(page), true);
      if (phone) continue;
      // The plate names the login; keep history leaves Alex's accounts at this bank as Kept history
      await page.evaluate(clickText('.bk-foot .lnk-q', 'Remove Alex'));
      await page.until('document.querySelector("#rm-bank").open');
      assert.equal(await page.evaluate(text('#rm-h')), 'Remove Alex\'s login at Lumen Invest?');
      assert.equal(await page.evaluate(text('#rm-p')), 'Its 4 accounts leave the purse and your net worth.');
      assert.match(await page.evaluate(text('#rm-bank .lose')), /keep it \(its accounts stay, hidden, under Kept history at Lumen Invest, out of net worth\)/);
      assert.notEqual(await page.evaluate('getComputedStyle(document.querySelector("#rm-bank .go")).display'), 'none', 'keep history is offered');
      await page.evaluate('document.querySelector("#rm-bank .go").click()');
      await page.until('!document.querySelector("#rm-bank").open');
      await page.until('document.querySelector(".bk .bk-n")?.textContent === "2 accounts · 4 hidden"');
      assert.equal(await page.evaluate(text('#ac-note')), 'Removed Alex\'s login at Lumen Invest. Its 4 accounts and their history stay, hidden, under Kept history at Lumen Invest. Plaid no longer bills for it.');
      assert.deepEqual(await page.evaluate(feet), ['Remove this bank…'], 'one live login left, the rest hidden: like any linked bank');
    } finally { await page.close(); await s.close(); }
  }
  const s = await setup();
  const page = await chrome();
  try {
    await twoLogins(s, { sameOwner: true });
    await openAccounts(page, s, false);
    assert.deepEqual(await page.evaluate(feet), ['Remove the login with 4 accounts… · Remove the login with 2 accounts…']);
  } finally { await page.close(); await s.close(); }
});

// Value: protects=the two removes on a bank with a kept remainder: Delete kept history deletes only the remainder (the live login stays, Plaid isn't told), and Remove this bank with keep history files the whole bank under By file with every account hidden, then Remove deletes it all; fails_when=either remove fails, the wrong login goes, Plaid is told about the remainder, or the bank reads wrong after; why_new=the report; seam=the real server, store and page; no_claim=real Plaid
test('a Plaid bank with kept history: delete the kept history; remove the live login keeping history; then remove it all', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const s = await setup();
  const page = await chrome();
  const shot = shooter(page, '');
  try {
    const { old } = await plaidWithKept(s);
    await openAccounts(page, s, false);
    await page.evaluate('document.querySelector("#hid-toggle").click()');
    await page.until('!!document.querySelector(".bk-kept")');
    await page.evaluate(clickText('.bk-kept .lnk-q', 'Delete kept history'));
    await page.until('document.querySelector("#rm-bank").open');
    await shot('logins-delete-kept-plate');
    assert.equal(await page.evaluate(text('#rm-h')), 'Delete Lumen Invest\'s kept history?');
    assert.equal(await page.evaluate(text('#rm-p')), 'Its 3 hidden accounts and their history are deleted. The Plaid login stays.');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector("#rm-bank .go")).display'), 'none', 'nothing to keep: only delete');
    assert.equal(await page.evaluate('getComputedStyle(document.querySelector("#rm-bank .alt-hide")).display'), 'none');
    assert.equal(await page.evaluate(text('#rm-bank button[value=delete]')), 'Delete history');
    const told = s.fp.removed.length;
    await page.evaluate('document.querySelector("#rm-bank button[value=delete]").click()');
    await page.until('!document.querySelector("#rm-bank").open');
    await page.until('!document.querySelector(".bk-kept")');
    assert.equal(await page.evaluate(text('#ac-note')), 'Deleted Lumen Invest\'s kept history.');
    assert.equal(await page.evaluate(text('.bk .bk-n')), '4 accounts');
    assert.deepEqual(await page.evaluate(feet), ['Remove this bank…']);
    assert.equal(s.fp.removed.length, told, 'Plaid is not told about the remainder');
    assert.equal(s.db(d => d.prepare('SELECT count(*) n FROM items WHERE item_id=?').get(old).n), 0);
    // The same plate, opened for the live login next: keep history and the Hide line are back
    await page.evaluate(clickText('.bk-foot .lnk-q', 'Remove this bank'));
    await page.until('document.querySelector("#rm-bank").open');
    assert.notEqual(await page.evaluate('getComputedStyle(document.querySelector("#rm-bank .go")).display'), 'none');
    assert.notEqual(await page.evaluate('getComputedStyle(document.querySelector("#rm-bank .alt-hide")).display'), 'none');
    assert.equal(await page.evaluate(text('#rm-bank button[value=delete]')), 'Remove and delete history');
    await page.evaluate('document.querySelector("#rm-bank button[value=cancel]").click()');
    await page.until('!document.querySelector("#rm-bank").open');
    // The other remove, on a fresh store
    await page.close(); await s.close();
  } catch (e) { await page.close(); await s.close(); throw e; }

  const t = await setup();
  const p2 = await chrome();
  try {
    const { old, live } = await plaidWithKept(t);
    await openAccounts(p2, t, false);
    await p2.evaluate(clickText('.bk-foot .lnk-q', 'Remove this bank'));
    await p2.until('document.querySelector("#rm-bank").open');
    assert.equal(await p2.evaluate(text('#rm-h')), 'Remove Lumen Invest?');
    assert.equal(await p2.evaluate(text('#rm-p')), 'Its 4 accounts leave the purse and your net worth.');
    assert.match(await p2.evaluate(text('#rm-bank .lose')), /Plaid forgets the login/);
    assert.match(await p2.evaluate(text('#rm-bank .lose')), /keep it \(its accounts stay, hidden, under By file, out of net worth\)/);
    await p2.evaluate('document.querySelector("#rm-bank .go").click()');
    await p2.until('!document.querySelector("#rm-bank").open');
    await p2.until('[...document.querySelectorAll(".ac-div")].some(d => /By file/.test(d.textContent))');
    assert.equal(await p2.evaluate(text('#ac-note')), 'Removed Lumen Invest. Its 4 accounts and their history stay, hidden, under By file. Plaid no longer bills for it.');
    assert.equal(await p2.evaluate(text('.bk .bk-n')), '0 accounts · 7 hidden');
    assert.deepEqual(await p2.evaluate(feet), ['Import a file… · Remove this bank…'], 'two kept logins, one bank by file: one Remove');
    assert.deepEqual(t.fp.removed, [old, live], 'Plaid told once per live login');
    await p2.evaluate(clickText('.bk-foot .lnk-q', 'Remove this bank'));
    await p2.until('document.querySelector("#rm-bank").open');
    assert.equal(await p2.evaluate(text('#rm-p')), 'Its 7 accounts leave the purse and your net worth.');
    assert.match(await p2.evaluate(text('#rm-bank .lose')), /Nothing to disconnect: it isn't linked\./);
    await p2.evaluate('document.querySelector("#rm-bank button[value=delete]").click()');
    await p2.until('!document.querySelector("#rm-bank").open');
    await p2.until('!document.querySelector(".bk")');
    assert.equal(await p2.evaluate(text('#ac-note')), 'Removed Lumen Invest. Its accounts and history are deleted.');
    assert.equal(t.db(d => d.prepare('SELECT count(*) n FROM items').get().n), 0);
  } finally { await p2.close(); await t.close(); }

  // "Remove this bank…" with the kept history not on screen is the whole bank: delete history deletes it all
  const u = await setup();
  const p3 = await chrome();
  try {
    const { live } = await plaidWithKept(u);
    await openAccounts(p3, u, false);
    await p3.evaluate(clickText('.bk-foot .lnk-q', 'Remove this bank'));
    await p3.until('document.querySelector("#rm-bank").open');
    await p3.evaluate('document.querySelector("#rm-bank button[value=delete]").click()');
    await p3.until('!document.querySelector("#rm-bank").open');
    await p3.until('!document.querySelector(".bk")');
    assert.equal(await p3.evaluate(text('#ac-note')), 'Removed Lumen Invest. Its accounts and history are deleted. Plaid no longer bills for it.');
    assert.equal(u.db(d => d.prepare('SELECT count(*) n FROM items').get().n), 0, 'the kept history went too');
    assert.deepEqual(u.fp.removed.slice(-1), [live]);
  } finally { await p3.close(); await u.close(); }
});
