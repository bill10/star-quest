// Ledger modals and things you own or owe by hand (docs/designs/money-v2.md, M9; journeys 15 and 16): properties.js
// (Finnamon's properties.py ported, plus sq_property_meta and the value history from migration 102), cash and loans as
// 'manual:by-hand' accounts, /ledger/:kind over tx_now, the category picker's write, the yearly asset_stale note and
// Vega's money_value tool. Finnamon's demo household is the store (test/fixtures/money/finnamon-demo.db, made by
// Finnamon's own Python). Scratch folders only; never real Plaid; no Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import * as P from '../server/money/properties.js';
import * as ledger from '../server/money/ledger.js';
import * as stale from '../server/money/asset-stale.js';
import * as detect from '../server/money/detect.js';
import { netWorth } from '../server/money/networth.js';
import { accounts, accountDetail } from '../server/money/purse.js';
import { render, routeOf, postable } from '../server/money/alerts.js';
import { createMoneyTools } from '../server/money/tools.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const NW = JSON.parse(readFileSync(join(FIX, 'finnamon-networth.json'), 'utf8'))['finnamon-demo.db'].net_worth;

function moneyDir({ finance = true, db = 'finnamon-demo.db' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-byhand-'));
  if (finance) writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  if (db) {
    store.ensureMoneyDir(store.moneyDir(dir));
    copyFileSync(join(FIX, db), store.dbPath(dir));
    store.connect(store.dbPath(dir)).close();
  }
  return dir;
}
const open = dir => store.connect(store.dbPath(dir));

// Value: protects=properties.py's behaviour in the port (NOCASE names, was, the refusals, listing order, total, remove); fails_when=the port drifts from Finnamon's set_value/remove/listing/total; why_new=properties.js is new; seam=the real store; no_claim=the UI
test('properties.js: Finnamon\'s set_value, remove, listing and total', () => {
  const db = open(moneyDir());
  try {
    assert.deepEqual(P.listing(db).map(p => [p.name, p.value]), [['House', 685000], ['Car', 21500]], 'value desc, as Finnamon lists them');
    assert.equal(P.total(db), 706500);
    assert.deepEqual(P.setValue(db, '  house ', '$700,000'), { name: 'House', value: 700000, was: 685000 }, '"house" is "House"; the spelling kept is the first');
    assert.deepEqual(P.setValue(db, 'Boat', 9200), { name: 'Boat', value: 9200 });
    for (const [n, v, m] of [['', 1, /name of 1 to 80/], ['x'.repeat(81), 1, /name of 1 to 80/], ['Boat', 'lots', /like 21500 or \$21,500/], ['Boat', -1, /zero or more/]]) assert.throws(() => P.setValue(db, n, v), m);
    assert.equal(P.remove(db, 'BOAT'), true);
    assert.equal(P.remove(db, 'Boat'), false);
    assert.equal(P.total(db), 721500);
  } finally { db.close(); }
});

// Value: protects=the doc's first done-when: a value set through Star Quest, or one already in Finnamon's properties table, shows in the history; fails_when=the Finnamon value is missing from the history, a new value or its note doesn't land, or a kind isn't kept; why_new=M9; seam=migration 102's triggers on the real store; no_claim=the page
test('done when: a value already in Finnamon\'s properties, and one set here, both show in the history', () => {
  const db = open(moneyDir());
  try {
    const house = () => P.byHand(db).things.find(t => t.name === 'House');
    assert.deepEqual(house().history.map(h => h.value), [685000], 'Finnamon\'s value is the first in the history (102 seeds it)');
    assert.equal(house().kind, 'home', 'a Finnamon property with no kind yet reads one from its name');
    const r = P.setThing(db, 'property:house', { value: '$700,000', note: 'Two sales on our street', now: '2027-02-01 10:00:00' });
    assert.equal(r.was, 685000);
    assert.deepEqual(house().history.map(h => [h.value, h.note]), [[685000, null], [700000, 'Two sales on our street']]);
    assert.equal(house().set_at, '2027-02-01 10:00:00');
    // set by Finnamon's own code path, as on the other Mac: the trigger records it too
    P.setValue(db, 'Car', 20000, '2027-03-01 09:00:00');
    assert.deepEqual(P.byHand(db).things.find(t => t.name === 'Car').history.map(h => h.value), [21500, 20000]);
    // a new property, with its kind and the meta table
    const boat = P.addThing(db, { kind: 'other', name: 'Sailboat', value: 9200, note: 'Insured value', about: 'Moored at the marina' });
    assert.equal(boat.id, 'property:Sailboat');
    assert.deepEqual({ ...db.prepare('SELECT kind, note FROM sq_property_meta WHERE name=?').get('sailboat') }, { kind: 'other', note: 'Moored at the marina' });
    assert.throws(() => P.addThing(db, { kind: 'home', name: 'house', value: 1 }), /already have something called house/);
    assert.throws(() => P.addThing(db, { kind: 'boat', name: 'x', value: 1 }), /one of home, car, other, cash, loan/);
    // the history survives the property's removal, as a removed budget keeps its history
    assert.equal(P.removeThing(db, 'property:Sailboat'), true);
    assert.ok(db.prepare("SELECT count(*) AS n FROM sq_property_values WHERE name='Sailboat'").get().n >= 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM sq_property_meta WHERE name='Sailboat'").get().n, 0);
  } finally { db.close(); }
});

// Value: protects=the doc's second and third done-whens: cash lands in Cash, a family loan in Liabilities, and with nothing by hand net worth is still Finnamon's; fails_when=either lands in the wrong row, the by-hand item is counted as a bank, or the untouched figure differs from Finnamon's; why_new=M9; seam=networth.js and the accounts view on the real store; no_claim=the page
test('done when: cash lands in Cash and a family loan in Liabilities; untouched, net worth is Finnamon\'s', () => {
  const db = open(moneyDir());
  try {
    const before = netWorth(db);
    assert.equal(before.net_worth, NW.net_worth, 'nothing by hand: Finnamon\'s own figure');
    const banks = accounts(db).counts.banks;
    const cash = P.addThing(db, { kind: 'cash', name: 'Cash at home', value: '$1,200', note: 'In the desk' });
    const loan = P.addThing(db, { kind: 'loan', name: 'Loan from Aunt Rosa', value: 5000 });
    assert.equal(cash.id, 'manual:by-hand:cash-at-home');
    const after = netWorth(db);
    assert.equal(after.cash, Math.round((before.cash + 1200) * 100) / 100, 'cash in Cash');
    assert.equal(after.liabilities, Math.round((before.liabilities + 5000) * 100) / 100, 'the loan in Liabilities');
    assert.equal(after.investments, before.investments);
    assert.equal(after.net_worth, Math.round((before.net_worth + 1200 - 5000) * 100) / 100);
    assert.deepEqual({ ...db.prepare("SELECT source FROM items WHERE item_id='manual:by-hand'").get() }, { source: 'manual' }, 'source=manual, as every non-Plaid item');
    assert.deepEqual({ ...db.prepare("SELECT provider FROM sq_items WHERE item_id='manual:by-hand'").get() }, { provider: 'byhand' });
    assert.equal(accounts(db).counts.banks, banks, 'things by hand are no bank');
    assert.ok(ledger.ledger(db, 'cash').accounts.some(a => a.id === cash.id));
    assert.ok(ledger.ledger(db, 'liabilities').accounts.some(a => a.id === loan.id && a.owed));
    // a new value is a new balances row: its history
    const r = P.setThing(db, loan.id, { value: 4000, note: 'Paid back 1,000', now: '2027-01-02 10:00:00' });
    assert.deepEqual([r.value, r.was], [4000, 5000]);
    const t = P.byHand(db).things.find(x => x.id === loan.id);
    assert.deepEqual([t.kind, t.owed, t.history.map(h => h.value), t.note], ['loan', true, [5000, 4000], 'Paid back 1,000']);
    assert.equal(netWorth(db).liabilities, Math.round((before.liabilities + 4000) * 100) / 100);
    assert.equal(P.setThing(db, 'demo-chk', { value: 1 }), null, 'a Plaid account is not a thing set by hand');
    assert.equal(P.removeThing(db, cash.id), true);
    assert.equal(netWorth(db).cash, before.cash);
    assert.equal(db.prepare('SELECT count(*) AS n FROM balances WHERE account_id=?').get(cash.id).n, 0);
  } finally { db.close(); }
});

// Value: protects=the ledger modal's data: each row's accounts and total as net worth counts them, tx_now newest first, search over the year, Uncategorized by Finnamon's rule, Property's things; fails_when=a total disagrees with the purse, hidden accounts show, the order or count is wrong, search misses a merchant, category, amount or last 4; why_new=M9; seam=ledger.js on the real store; no_claim=the page
test('ledger.js: each row\'s accounts, total and transactions over tx_now; search; Uncategorized; Property', () => {
  const db = open(moneyDir());
  try {
    const nw = netWorth(db), today = '2026-11-20';
    const cash = ledger.ledger(db, 'cash', { today });
    assert.equal(cash.total, nw.cash);
    assert.deepEqual(cash.accounts.map(a => a.id).sort(), ['demo-chk', 'demo-sav']);
    assert.ok(cash.transactions.length <= ledger.LIMIT && cash.transactions.length > 10);
    assert.ok(cash.transactions.every((t, i, a) => i === 0 || a[i - 1].date >= t.date), 'newest first');
    assert.ok(cash.transactions.every(t => ['demo-chk', 'demo-sav'].includes(t.account_id)));
    assert.equal(cash.count, db.prepare("SELECT count(*) AS n FROM tx_now WHERE account_id IN ('demo-chk','demo-sav') AND date >= '2026-01-01'").get().n);
    assert.equal(cash.share, Math.round(nw.cash / (nw.assets + nw.property) * 1000) / 1000);
    const liab = ledger.ledger(db, 'liabilities', { today });
    assert.equal(liab.total, nw.liabilities);
    assert.ok(liab.accounts.every(a => a.owed));
    assert.equal(ledger.ledger(db, 'investments', { today }).total, nw.investments);
    // search: a merchant, a category's words, an amount, a last 4
    const shell = ledger.ledger(db, 'cash', { q: 'shell', today });
    assert.ok(shell.transactions.length && shell.transactions.every(t => /shell/i.test(t.name)));
    assert.ok(ledger.ledger(db, 'liabilities', { q: 'groceries', today }).transactions.every(t => /groceries/i.test(t.category_label) || /groceries/i.test(t.name)));
    const amt = Math.abs(cash.transactions[0].amount).toFixed(2);
    assert.ok(ledger.ledger(db, 'cash', { q: `$${amt}`, today }).transactions.some(t => t.id === cash.transactions[0].id));
    assert.ok(ledger.ledger(db, 'cash', { q: '1190', today }).transactions.every(t => t.mask === '1190'));
    // hidden accounts are out, as from net worth
    db.prepare("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES ('demo-sav', datetime('now'))").run();
    assert.deepEqual(ledger.ledger(db, 'cash', { today }).accounts.map(a => a.id), ['demo-chk']);
    // Uncategorized: Finnamon's rule over every account
    const t = cash.transactions.find(x => x.flow === 'expense');
    db.prepare("INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed) VALUES (?, 'X', 'X')").run('nothing'); // a stray edit changes nothing
    const un = ledger.ledger(db, 'all', { uncategorized: true, today });
    assert.equal(un.count, db.prepare("SELECT count(*) AS n FROM tx_now WHERE category IS NULL AND pending = 0 AND flow IN ('expense', 'refund', 'income')").get().n);
    assert.ok(un.transactions.every(x => x.category === null));
    // Property: the things, each with its history
    const prop = ledger.ledger(db, 'property');
    assert.equal(prop.total, 706500);
    assert.deepEqual(prop.things.map(x => x.name), ['House', 'Car']);
    assert.equal(ledger.ledger(db, 'pets'), null);
    assert.ok(t);
  } finally { db.close(); }
});

// Value: protects=the category picker's write: this charge only through tx_category_set, every charge from the merchant through tx_merchant_rule; fails_when=the one-time edit leaks to other charges, the rule doesn't cover them, a refused category changes anything, or an unknown id isn't a 404; why_new=the picker is M9's; seam=budgets.js's ported writes and tx_now; no_claim=the page
test('the category picker: this charge (tx_category_set) or every charge from the merchant (tx_merchant_rule)', () => {
  const db = open(moneyDir());
  try {
    const shells = db.prepare("SELECT transaction_id AS id FROM tx_now WHERE display='Shell' ORDER BY date DESC").all().map(r => r.id);
    assert.ok(shells.length >= 2);
    const cat = id => db.prepare('SELECT category FROM tx_now WHERE transaction_id=?').get(id).category;
    const other = cat(shells[1]);
    const one = ledger.setCategory(db, shells[0], { category: 'coffee' });
    assert.equal(one.rule, false);
    assert.equal(cat(shells[0]), 'FOOD_AND_DRINK_COFFEE');
    assert.equal(cat(shells[1]), other, 'only that charge');
    const all = ledger.setCategory(db, shells[0], { category: 'Gas', every_from_merchant: true });
    assert.equal(all.rule, true);
    assert.ok(shells.every(id => cat(id) === 'TRANSPORTATION_GAS'), 'every Shell charge, and the picked one follows the rule');
    assert.throws(() => ledger.setCategory(db, shells[0], { category: 'not a category at all' }), e => e.status === 400);
    assert.ok(shells.every(id => cat(id) === 'TRANSPORTATION_GAS'), 'a refusal changes nothing');
    assert.throws(() => ledger.setCategory(db, 'no-such-id', { category: 'coffee' }), e => e.status === 404);
    // the account's detail carries the code the picker ticks
    const d = accountDetail(db, 'demo-cc');
    assert.ok(d.transactions.every(x => 'category_code' in x));
  } finally { db.close(); }
});

// Value: protects=the yearly asset_stale note: a Star Quest detector, kept out of Finnamon's hash-checked folder, one note for the week, not repeated, closed by new values, asked again a year after; fails_when=it lives among Finnamon's detectors, fires early, fires twice, misses a thing due later that week, isn't a note, or never closes; why_new=M9; seam=the real store and alerts.js; no_claim=Finnamon's detectors (M7's test)
test('asset_stale: Star Quest\'s yearly note, one per week of anniversaries, closed by a new value', () => {
  const db = open(moneyDir());
  try {
    assert.ok(!readdirSync(detect.DETECTORS, { recursive: true }).some(f => /asset/.test(String(f))), 'not in Finnamon\'s detectors folder');
    assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../server/money/finnamon-detectors.sha256', import.meta.url)), 'utf8'), /asset/);
    P.setThing(db, 'property:House', { value: 690000, now: '2026-11-20 09:00:00' });
    P.setThing(db, 'property:Car', { value: 21000, now: '2026-11-24 09:00:00' }); // due four days after the house
    P.addThing(db, { kind: 'loan', name: 'Loan from Aunt Rosa', value: 5000, now: '2027-03-01 09:00:00' }); // not due this year
    assert.deepEqual(stale.run(db, '2027-11-19 12:00:00'), [], 'a day early: nothing');
    const [id] = stale.run(db, '2027-11-20 12:00:00');
    assert.ok(id);
    const a = db.prepare('SELECT * FROM alerts WHERE id=?').get(id);
    assert.deepEqual(JSON.parse(a.payload_json).things.map(t => t.name), ['House', 'Car'], 'the week ahead in one note');
    assert.deepEqual([a.tier, a.kind, a.account_id], ['rule', 'asset_stale', null]);
    assert.equal(routeOf(a), 'note');
    const w = render(a);
    assert.equal(w.title, 'Update your values?');
    assert.match(w.text, /^It's been a year since you set House \(\$690,000\) and Car \(\$21,000\)\. Still about right\? Open Property in the purse to change any of them, or tell me "House is about 690,000 now"\. If nothing's changed, clear this and I'll ask again next November\.$/);
    assert.ok(postable(db).some(f => f.alerts.some(x => x.id === id)), 'it reaches the Bulletin like any rule');
    assert.deepEqual(stale.run(db, '2027-11-21 12:00:00'), [], 'covered: not again the next day');
    assert.deepEqual(stale.run(db, '2027-11-25 12:00:00'), [], 'the car was in this week\'s note');
    assert.equal(stale.resolveUpdated(db), 0, 'still open until both have a new value');
    P.setThing(db, 'property:House', { value: 700000, now: '2027-11-22 10:00:00' });
    assert.equal(stale.resolveUpdated(db), 0);
    P.setThing(db, 'property:Car', { value: 20000, now: '2027-11-22 10:05:00' });
    assert.equal(stale.resolveUpdated(db), 1, 'every value it named is new: closed');
    assert.equal(db.prepare('SELECT resolution FROM alerts WHERE id=?').get(id).resolution, 'updated');
    // cleared without a new value: asked again a year later
    const [loanNote] = stale.run(db, '2028-03-01 12:00:00');
    assert.ok(loanNote);
    db.prepare("UPDATE alerts SET resolved_at=datetime('now') WHERE id=?").run(loanNote);
    assert.deepEqual(stale.run(db, '2028-06-01 12:00:00'), [], 'cleared: not again this year');
    const again = stale.run(db, '2029-03-02 12:00:00');
    assert.equal(again.length, 1);
    assert.match(render(db.prepare('SELECT * FROM alerts WHERE id=?').get(again[0])).text, /Loan from Aunt Rosa \(\$5,000 owed\)/, 'and the house and car, a year past their last values');
    const loanOnly = { kind: 'asset_stale', tier: 'rule', as_of: '2028-03-01 12:00:00', payload_json: JSON.stringify({ things: [{ name: 'Loan from Aunt Rosa', kind: 'loan', value: 5000, owed: true }], as_of: '2028-03-01 12:00:00' }) };
    assert.match(render(loanOnly).text, /set Loan from Aunt Rosa \(\$5,000 owed\)\. Still about right\? Open Financial accounts, under By hand, to change it, or tell me/);
  } finally { db.close(); }
});

// Value: protects=Vega's money_value: list with history, set by name (the yearly note's "the house is about 655 now"), closing the note, refusals in words; fails_when=it writes without a name match, returns no history, or the note stays open; why_new=the doc's note asks Vega to take a new value; seam=createMoneyTools on the real store; no_claim=Vega's reading of the user's words
test('money_value: Vega lists things by hand and sets a new value by name', () => {
  const dir = moneyDir();
  const tools = createMoneyTools({ configDir: dir });
  assert.ok(tools.tools().some(t => t.name === 'money_value'));
  const list = JSON.parse(tools.call('money_value', { action: 'list' }).split('\n').slice(1).join('\n'));
  assert.deepEqual(list.things.map(t => t.name), ['House', 'Car']);
  assert.equal(list.things[0].history.length, 1);
  const db = open(dir);
  P.setThing(db, 'property:House', { value: 640000, now: '2025-11-01 10:00:00' });
  const [id] = stale.run(db, '2026-11-01 12:00:00'); // the house alone: the car's value is from today
  db.close();
  const out = tools.call('money_value', { action: 'set', thing: 'house', value: 655000, note: 'The user said so' });
  assert.match(out, /"thing":"House".*"value":655000.*"was":640000.*"counts_in":"Property","closed_yearly_note":true/s);
  const db2 = open(dir);
  try {
    assert.equal(db2.prepare('SELECT value FROM properties WHERE name=?').get('House').value, 655000);
    assert.ok(id && db2.prepare('SELECT resolution FROM alerts WHERE id=?').get(id).resolution === 'updated', 'the yearly note it answered is closed');
  } finally { db2.close(); }
  assert.match(tools.call('money_value', { action: 'set', thing: 'the boat', value: 1 }).error, /nothing set by hand is called 'the boat' \(there is 'House', 'Car'\)\. Nothing was changed\.$/);
  assert.match(tools.call('money_value', { action: 'set', thing: 'Car', value: -5 }).error, /zero or more dollars/);
});

// Value: protects=the M9 routes' gates and writes; fails_when=a read works without the header or from another site, a write works from another site, a write doesn't redraw (no fresh purse), a missing thing isn't a 404, or a read makes a store; why_new=M9; seam=the real server and store; no_claim=the page
test('the ledger, category and by-hand routes: gated, Origin-checked, answering with the fresh purse', async () => {
  const dir = moneyDir();
  const app = await startServer({ configDir: dir, port: 0, billion: false, money: { tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`, own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (method, path, body, headers = own) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  try {
    assert.equal((await call('GET', '/api/money/ledger/cash', undefined, { cookie: app.cookie })).status, 403);
    assert.equal((await call('GET', '/api/money/ledger/cash', undefined, { ...own, origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('POST', '/api/money/assets', { kind: 'cash', name: 'x', value: 1 }, { ...own, origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('PUT', '/api/money/transactions/x/category', { category: 'coffee' }, { cookie: app.cookie, 'X-Star-Quest': '1' })).status, 403);
    assert.equal((await call('GET', '/api/money/ledger/pets')).status, 404);
    const cash = await call('GET', '/api/money/ledger/cash');
    assert.equal(cash.status, 200);
    assert.ok(cash.body.transactions.length > 0);
    const s = await call('GET', '/api/money/ledger/cash?q=shell');
    assert.ok(s.body.transactions.every(t => /shell/i.test(t.name)) && s.body.scope === 'search');
    const tid = cash.body.transactions.find(t => t.flow === 'expense').id;
    const put = await call('PUT', `/api/money/transactions/${encodeURIComponent(tid)}/category`, { category: 'coffee', every_from_merchant: false });
    assert.equal(put.status, 200);
    assert.equal(put.body.result.category, 'FOOD_AND_DRINK_COFFEE');
    assert.ok(put.body.purse.ledger);
    assert.equal((await call('PUT', `/api/money/transactions/${encodeURIComponent(tid)}/category`, { category: 'zzz nothing' })).status, 400);
    assert.equal((await call('PUT', '/api/money/transactions/nope/category', { category: 'coffee' })).status, 404);
    // by hand: add a loan, set a value, remove it
    const add = await call('POST', '/api/money/assets', { kind: 'loan', name: 'Loan from Aunt Rosa', value: '$5,000', note: 'Roof' });
    assert.equal(add.status, 200);
    assert.equal(add.body.purse.ledger.liabilities, Math.round((NW.liabilities + 5000) * 100) / 100);
    assert.ok(add.body.accounts.by_hand.things.some(t => t.name === 'Loan from Aunt Rosa' && t.owed));
    assert.equal(add.body.property.kind, 'property');
    assert.equal((await call('POST', '/api/money/assets', { kind: 'loan', name: 'loan from aunt rosa', value: 1 })).status, 400);
    assert.match((await call('POST', '/api/money/assets', { kind: 'home', name: 'Cabin', value: 'a lot' })).body.error, /^A property value is a number of dollars/);
    const id = encodeURIComponent(add.body.thing.id);
    const val = await call('POST', `/api/money/assets/${id}/value`, { value: 4000 });
    assert.equal(val.status, 200);
    assert.equal(val.body.thing.was, 5000);
    const home = await call('POST', `/api/money/assets/${encodeURIComponent('property:House')}/value`, { value: 700000, note: 'Two sales' });
    assert.equal(home.body.property.things.find(t => t.name === 'House').history.at(-1).note, 'Two sales');
    assert.equal((await call('POST', `/api/money/assets/${encodeURIComponent('property:Nope')}/value`, { value: 1 })).status, 404);
    assert.equal((await call('DELETE', `/api/money/assets/${id}`)).status, 200);
    assert.equal((await call('DELETE', `/api/money/assets/${id}`)).status, 404);
    assert.equal((await call('GET', '/api/money/purse')).body.net_worth, Math.round((NW.net_worth + 15000) * 100) / 100, 'only the house moved');
  } finally { await app.close(); }
  // Finance installed, no store: a read makes nothing; the first thing by hand makes the store
  const bare = moneyDir({ db: null });
  const app2 = await startServer({ configDir: bare, port: 0, billion: false, money: { tickMs: 3600e3 } });
  const base2 = `http://127.0.0.1:${app2.port}`, own2 = { cookie: app2.cookie, origin: base2, 'X-Star-Quest': '1' };
  try {
    const r = await fetch(`${base2}/api/money/ledger/property`, { headers: own2 }).then(x => x.json());
    assert.deepEqual(r.things, []);
    assert.equal(existsSync(store.dbPath(bare)), false, 'a read never makes a store');
    const add = await fetch(`${base2}/api/money/assets`, { method: 'POST', headers: { ...own2, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'home', name: 'Home', value: 400000 }) });
    assert.equal(add.status, 200);
    assert.equal((await add.json()).purse.net_worth, 400000);
  } finally { await app2.close(); }
});
