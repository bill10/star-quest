// Budget math (server/money/budgets.js, docs/designs/money-v2.md M8): Finnamon's budgets.py ported with its SQL verbatim.
// First the figures against Finnamon's own: test/fixtures/money/make-budgets.py ran `finnamon budget overall`, `budget
// list` and `budget suggest` (and monthly_spent, uncategorized) on the demo household and on finnamon-budgets.db, and
// this runs the port on the same files. Then Finnamon's own budget tests (tests/test_budget_selectors.py,
// test_budget_period.py, test_budgets_more.py), ported, on a scratch store. Scratch folders only; never real Plaid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as detect from '../server/money/detect.js';
import * as budgets from '../server/money/budgets.js';
import * as taxonomy from '../server/money/taxonomy.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const EXPECTED = JSON.parse(readFileSync(join(FIX, 'finnamon-budgets.json'), 'utf8'));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-budgets-')));
const AS_OF = '2026-09-19 12:00:00';

function copyOf(name) {
  const dir = scratch();
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, name), store.dbPath(dir));
  return store.connect(store.dbPath(dir));
}

// --- the same figures as Finnamon's ------------------------------------------------------------------------------------

for (const name of ['finnamon-demo.db', 'finnamon-budgets.db']) {
  test(`${name}: Overall, every budget, month by month and Uncategorized equal Finnamon's`, () => {
    const db = copyOf(name);
    try {
      for (const run of EXPECTED[name].runs) {
        assert.deepEqual(budgets.overall(db, run.as_of), run.overall, `overall ${run.as_of}`);
        assert.deepEqual(budgets.budgetList(db, run.as_of), run.list, `list ${run.as_of}`);
        for (const b of budgets.budgetList(db, run.as_of)) assert.deepEqual(budgets.monthlySpent(db, b.id, 6, run.as_of), run.monthly[b.name], `monthly ${b.name} ${run.as_of}`);
        assert.deepEqual(budgets.uncategorized(db), run.uncategorized);
      }
    } finally { db.close(); }
  });
  test(`${name}: suggest equals Finnamon's`, () => {
    const db = copyOf(name);
    try {
      for (const s of EXPECTED[name].suggest) assert.deepEqual(budgets.suggest(db, s.months, s.as_of, true), s.out, `suggest ${s.months} ${s.as_of}`);
    } finally { db.close(); }
  });
}

test('done when: Overall counts a charge two budgets share once', () => {
  const db = copyOf('finnamon-budgets.db');
  try {
    const asOf = '2026-10-31 18:00:00';
    const rows = budgets.budgetList(db, asOf), o = budgets.overall(db, asOf);
    assert.equal(o.spent, EXPECTED['finnamon-budgets.db'].runs.find(r => r.as_of === asOf).overall.spent, 'as Finnamon counts it');
    const amazon = Number(db.prepare("SELECT sum(amount) AS s FROM tx_now WHERE canonical='mch_amazon' AND date >= '2026-10-01' AND date <= '2026-10-31' AND pending=0").get().s);
    assert.ok(amazon > 0, 'the fixture has Amazon charges in October');
    const shopping = rows.find(b => b.name === 'shopping'), subs = rows.find(b => b.name === 'subscriptions');
    assert.ok(shopping.spent >= amazon && subs.spent >= amazon, 'both budgets count the Amazon charges');
    // with only the monthly budgets on, Overall is their sum with the Amazon charges taken out once
    store.tx(db, () => { for (const n of ['car', 'travel', 'gym']) budgets.budgetRemove(db, n); });
    const monthly = budgets.budgetList(db, asOf), sum = monthly.reduce((s, b) => s + b.spent, 0);
    assert.equal(budgets.overall(db, asOf).spent, budgets.pyRound(sum - amazon, 2));
  } finally { db.close(); }
});

test('done when: a mid-month limit change shows in budget_limit_history, and counts for the whole month', () => {
  const db = copyOf('finnamon-budgets.db');
  try {
    const g = budgets.budgetList(db, '2026-11-20 12:00:00').find(b => b.name === 'groceries');
    assert.deepEqual(db.prepare('SELECT monthly_limit, effective_from FROM budget_limit_history WHERE budget_id=? ORDER BY rowid').all(g.id).map(r => ({ ...r })),
      [{ monthly_limit: 1100, effective_from: '2026-06-01 06:00:00' }, { monthly_limit: 1250, effective_from: '2026-10-15 09:00:00' }]);
    assert.deepEqual(budgets.monthlySpent(db, g.id, 3, '2026-11-20 12:00:00').map(r => [r[0], r[2]]), [['2026-09', 1100], ['2026-10', 1250], ['2026-11', 1250]]);
    // and one made now, through the port, is recorded by the 014 trigger
    store.tx(db, () => budgets.budgetSet(db, 'dining', 400));
    const hist = db.prepare('SELECT monthly_limit, effective_from FROM budget_limit_history WHERE budget_id=2 ORDER BY rowid').all();
    assert.equal(hist.at(-1).monthly_limit, 400);
    assert.equal(hist.at(-1).effective_from.slice(0, 10), store.nowLocal().slice(0, 10));
    budgets.budgetSet(db, 'dining', 400); // the same limit again: no new row
    assert.equal(db.prepare('SELECT count(*) AS n FROM budget_limit_history WHERE budget_id=2').get().n, hist.length);
  } finally { db.close(); }
});

test('the SQL strings are Finnamon\'s, character for character', () => {
  const py = readFileSync(join(FIX, '..', '..', '..', 'server', 'money', 'budgets.js'), 'utf8');
  assert.ok(py.includes("s.budget_id = :bid"));
  assert.equal(budgets.SPEND, "flow IN ('expense','refund','mortgage')");
  assert.equal(budgets.ANY_MONTHLY, budgets.MATCH.replace('s.budget_id = :bid', "s.budget_id IN (SELECT id FROM budgets WHERE active = 1 AND period = 'monthly')"));
  assert.equal(budgets.MATCH, "EXISTS (SELECT 1 FROM budget_selectors s WHERE s.budget_id = :bid AND ((s.kind = 'category' AND ((t.flow <> 'mortgage' AND s.value IN (t.category, t.category_primary)) "
    + "OR (t.flow = 'mortgage' AND s.value IN ('LOAN_PAYMENTS_MORTGAGE_PAYMENT', 'LOAN_PAYMENTS')))) "
    + "OR (s.kind = 'merchant' AND (lower(s.value) IN (lower(t.canonical), lower(t.display), lower(t.name)) OR lower(COALESCE(s.label, s.value)) IN (lower(t.canonical), lower(t.display), lower(t.name))))))");
  assert.equal(budgets.pyRound(2.675, 2), 2.67);
  assert.equal(budgets.pyRound(0.125, 2), 0.12);
  assert.equal(budgets.pyRound(0.375, 2), 0.38);
});

// --- Finnamon's own budget tests, ported (tests/conftest.py's seed and txn) ----------------------------------------------

function fresh() {
  const dir = scratch();
  store.ensureMoneyDir(store.moneyDir(dir));
  const db = store.connect(store.dbPath(dir));
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('alex', 111, 'Alex')");
  db.exec("INSERT OR IGNORE INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at, created_at) VALUES ('item1','ins_1','Chase','alex','2026-06-01 00:00:00','2026-09-19 12:00:00','2026-06-01 00:00:00')");
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk','item1','Chase Checking','depository','checking','4821','alex')");
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc','item1','Sapphire','credit','credit card','7710','alex')");
  return db;
}
const txn = (db, tid, account, date, amount, name, merchant = null, entity = null, primary = 'FOOD_AND_DRINK', detailed = 'FOOD_AND_DRINK_GROCERIES') => db.prepare(
  'INSERT OR REPLACE INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, merchant_entity_id, pfc_primary, pfc_detailed, pfc_confidence, pending, pending_transaction_id, raw_json) '
  + "VALUES (?,?,?,?,?,?,?,?,?,'HIGH',0,NULL,'{}')").run(tid, account, date, amount, name, merchant, entity, primary, detailed);
const PACE = detect.detectors().find(f => f.endsWith('/budget_pace.sql'));
function paceAlerts(db, asOf = AS_OF) {
  detect.runOne(db, PACE, asOf);
  return db.prepare("SELECT payload_json, key FROM alerts WHERE kind='budget_pace' ORDER BY id").all().map(r => ({ ...JSON.parse(r.payload_json), key: r.key }));
}
const stream = (db, sid, merchant, amount, account = 'chk') => db.prepare(
  'INSERT INTO recurring (stream_id, account_id, direction, merchant_name, description, frequency, avg_amount, last_amount, status, first_seen_at) '
  + "VALUES (?,?,'outflow',?,?,'MONTHLY',?,?,'MATURE','2026-07-01 00:00:00')").run(sid, account, merchant, merchant.toUpperCase(), amount, amount);
const one = (db, asOf = AS_OF) => budgets.budgetList(db, asOf)[0];
const W = ['RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_WATER'];
const T = ['TRAVEL', 'TRAVEL_FLIGHTS'];

test('a mortgage budget counts the checking payment once', () => {
  const db = fresh();
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('mtg','item1','Home Loan','loan','mortgage','5555','alex')");
  txn(db, 'pay', 'chk', '2026-09-01', 3200, 'LOAN SERVICER PMT', 'Mr. Cooper', null, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT');
  txn(db, 'loan', 'mtg', '2026-09-01', -3200, 'PAYMENT RECEIVED', null, null, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT');
  txn(db, 'sav', 'chk', '2026-09-02', 500, 'TO SAVINGS', null, null, 'TRANSFER_OUT', 'TRANSFER_OUT_SAVINGS');
  for (const cat of ['LOAN_PAYMENTS_MORTGAGE_PAYMENT', 'LOAN_PAYMENTS']) {
    budgets.budgetSet(db, 'mortgage', 3200, { categories: cat, fixed: true });
    const b = one(db);
    assert.deepEqual([b.spent, b.pace], [3200, 3200]);
  }
  assert.deepEqual(paceAlerts(db).map(a => a.key), ['budget:1:2026-09:over']);
  txn(db, 'pay2', 'chk', '2026-10-01', 3200, 'LOAN SERVICER WEB PMT', null, null, 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER');
  txn(db, 'loan2', 'mtg', '2026-10-01', -3200, 'PAYMENT RECEIVED', null, null, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT');
  assert.equal(one(db, '2026-10-05 12:00:00').spent, 3200);
  assert.equal(paceAlerts(db, '2026-10-05 12:00:00').at(-1).key, 'budget:1:2026-10:over');
  budgets.budgetSet(db, 'savings', 100, { categories: 'TRANSFER_OUT' });
  assert.deepEqual(budgets.budgetList(db, '2026-10-05 12:00:00').filter(b => b.name === 'savings').map(b => b.spent), [0]);
  budgets.budgetRemove(db, 'savings'); db.exec('DELETE FROM alerts');
  budgets.budgetSet(db, 'mortgage', 3300, { fixed: false });
  const b = one(db, '2026-10-10 12:00:00');
  assert.deepEqual([b.spent, b.recurring, b.pace], [3200, 3200, 3200]);
  assert.deepEqual(paceAlerts(db, '2026-10-10 12:00:00').filter(a => a.key.startsWith('budget:1:2026-10:pace')), []);
  const cats = Object.fromEntries(budgets.suggest(db, 6, '2026-11-15 12:00:00').categories.map(c => [c.category, c]));
  assert.deepEqual(cats.LOAN_PAYMENTS_MORTGAGE_PAYMENT.months, { '2026-09': 3200, '2026-10': 3200 });
  assert.ok(!('TRANSFER_OUT_ACCOUNT_TRANSFER' in cats));
});

test('a recurring bill is counted once, not projected', () => {
  const db = fresh();
  stream(db, 's-daycare', 'Little Sprouts', 1500);
  budgets.budgetSet(db, 'childcare', 1600, { categories: 'GENERAL_SERVICES_CHILDCARE' });
  txn(db, 'dc', 'chk', '2026-09-03', 1500, 'LITTLE SPROUTS', 'Little Sprouts', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  txn(db, 'camp', 'chk', '2026-09-04', 30, 'PARK DEPT', 'Park Dept', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  const b = one(db, '2026-09-06 12:00:00');
  assert.deepEqual([b.spent, b.recurring, b.pace], [1530, 1500, 1650]);
  assert.equal(paceAlerts(db, '2026-09-06 12:00:00')[0].projection, 1650);
  txn(db, 'x', 'chk', '2026-09-05', 400, 'LITTLE SPROUTS', 'Little Sprouts', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  assert.equal(one(db, '2026-09-06 12:00:00').recurring, 1500);
  db.exec("UPDATE recurring SET first_seen_at='2026-09-10 06:00:00'");
  assert.equal(one(db, '2026-09-06 12:00:00').recurring, 1500);
});

test('recurring needs a live monthly stream, and a refund never projects below spent', () => {
  const db = fresh();
  budgets.budgetSet(db, 'childcare', 1600, { categories: 'GENERAL_SERVICES_CHILDCARE' });
  stream(db, 's-dc', 'Little Sprouts', 1500);
  txn(db, 'dc', 'chk', '2026-09-03', 1500, 'LITTLE SPROUTS', 'Little Sprouts', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  txn(db, 'rf', 'chk', '2026-09-04', -300, 'PARK DEPT REFUND', 'Park Dept', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  const b = one(db, '2026-09-06 12:00:00');
  assert.deepEqual([b.spent, b.pace], [1200, 1200]);
  assert.deepEqual(paceAlerts(db, '2026-09-06 12:00:00'), []);
  txn(db, 'rv', 'chk', '2026-09-05', -1500, 'LITTLE SPROUTS REVERSAL', 'Little Sprouts', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  assert.equal(one(db, '2026-09-06 12:00:00').recurring, 0);
  for (const change of ['is_active=0', "status='TOMBSTONED'", "frequency='WEEKLY'", "frequency='SEMI_MONTHLY'", "frequency='UNKNOWN'"]) {
    db.exec("UPDATE recurring SET is_active=1, status='MATURE', frequency='MONTHLY'"); db.exec(`UPDATE recurring SET ${change}`);
    db.exec("DELETE FROM transactions WHERE transaction_id IN ('rf','rv')");
    assert.equal(one(db, '2026-09-06 12:00:00').recurring, 0, change);
  }
});

test('a fixed budget is never projected', () => {
  const db = fresh();
  budgets.budgetSet(db, 'hoa', 400, { categories: 'RENT_AND_UTILITIES_OTHER_UTILITIES', fixed: true });
  txn(db, 'h', 'chk', '2026-09-02', 350, 'HOA DUES', null, null, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_OTHER_UTILITIES');
  assert.equal(one(db, '2026-09-06 12:00:00').pace, 350);
  assert.deepEqual(paceAlerts(db, '2026-09-06 12:00:00'), []);
  budgets.budgetSet(db, 'hoa', 400);
  const b = one(db, '2026-09-06 12:00:00');
  assert.deepEqual([b.fixed, b.categories], [true, ['RENT_AND_UTILITIES_OTHER_UTILITIES']]);
  budgets.budgetSet(db, 'hoa', 400, { fixed: false });
  assert.equal(one(db, '2026-09-06 12:00:00').pace, 1750);
});

test('several categories and merchants count each transaction once', () => {
  const db = fresh();
  txn(db, 'r', 'cc', '2026-09-10', 40, 'CHIPOTLE', 'Chipotle', 'mch_chip', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT');
  txn(db, 'c', 'cc', '2026-09-11', 6, 'BLUE BOTTLE', 'Blue Bottle', 'mch_bb', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  txn(db, 'g', 'cc', '2026-09-12', 90, 'SAFEWAY', 'Safeway', 'mch_sw', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES');
  txn(db, 'w', 'chk', '2026-09-05', 120, 'CITY WATER UTIL', 'City Water', null, 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_WATER');
  txn(db, 't', 'chk', '2026-09-06', 45, 'TRASHCO', null, null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_OTHER_GENERAL_SERVICES');
  let b = budgets.budgetSet(db, 'Dining', 300, { categories: ['restaurant', 'FOOD_AND_DRINK_COFFEE'], merchants: ['Blue Bottle'] });
  assert.deepEqual([b.category, b.categories, b.merchants], ['FOOD_AND_DRINK_RESTAURANT', ['FOOD_AND_DRINK_RESTAURANT', 'FOOD_AND_DRINK_COFFEE'], ['Blue Bottle']]);
  budgets.budgetSet(db, 'water and trash', 200, { merchants: ['City Water', 'TRASHCO'] });
  b = budgets.budgetSet(db, 'food', 500, { categories: 'FOOD_AND_DRINK' });
  assert.deepEqual(b.overlaps, [{ budget: 'dining', charges: 2 }], 'the overlap is said');
  assert.deepEqual(Object.fromEntries(budgets.budgetList(db, AS_OF).map(x => [x.name, x.spent])), { dining: 46, 'water and trash': 165, food: 136 });
  const wt = budgets.budgetList(db, AS_OF).find(x => x.name === 'water and trash');
  assert.equal(wt.category, null); assert.deepEqual(wt.merchants, ['City Water', 'TRASHCO']);
  assert.equal(db.prepare("SELECT value FROM budget_selectors WHERE label='Blue Bottle'").get().value, 'mch_bb');
  assert.deepEqual(budgets.budgetSet(db, 'trash', 50, { merchants: ['trashco', 'Trashco'] }).matches, { Trashco: 1 });
  budgets.aliasSet(db, 'TRASHCO', 'trash pickup');
  assert.deepEqual(budgets.budgetList(db, AS_OF).filter(x => x.name === 'trash').map(x => x.spent), [45]);
  txn(db, 'c2', 'cc', '2026-09-13', 5, 'BLUE BOTTLE #2', 'Blue Bottle', null, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  assert.deepEqual(budgets.budgetSet(db, 'bb', 50, { merchants: ['Blue Bottle'] }).matches, { 'Blue Bottle': 2 });
  budgets.aliasSet(db, 'BLUE BOTTLE', 'my coffee place');
  assert.deepEqual(budgets.budgetSet(db, 'cafe', 50, { merchants: ['My Coffee Place'] }).matches, { 'My Coffee Place': 1 });
  const a = Object.fromEntries(paceAlerts(db, AS_OF).map(x => [x.budget, x]))['water and trash'];
  assert.deepEqual([a.spent, a.category], [165, null]);
  budgets.budgetRemove(db, 'dining');
  budgets.budgetSet(db, 'water and trash', 200, { fixed: true }); budgets.budgetRemove(db, 'water and trash');
  budgets.budgetSet(db, 'dining', 300);
  budgets.budgetSet(db, 'water and trash', 200);
  const back = Object.fromEntries(budgets.budgetList(db, AS_OF).map(x => [x.name, x]));
  assert.deepEqual(back.dining.covers, ['Restaurant', 'Coffee', 'Blue Bottle']);
  assert.equal(back['water and trash'].fixed, false);
});

test('no budgets: nothing to compute; a misspelled merchant is refused with what it meant, and nothing is written', () => {
  const db = fresh();
  assert.deepEqual(budgets.budgetList(db, '2026-10'), []);
  txn(db, 'c', 'cc', '2026-09-11', 6, 'BLUE BOTTLE', 'Blue Bottle', 'mch_bb', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  const out = budgets.budgetSet(db, 'dining', 300, { categories: ['restaurant', 'coffee'], merchants: ['Blue Bottle'], fixed: true });
  assert.deepEqual([out.categories, out.merchants, out.fixed], [['FOOD_AND_DRINK_RESTAURANT', 'FOOD_AND_DRINK_COFFEE'], ['Blue Bottle'], true]);
  assert.throws(() => budgets.budgetSet(db, 'dining', 300, { merchants: ['Blue Botle'] }), /did you mean Blue Bottle/);
  assert.deepEqual(one(db).merchants, ['Blue Bottle']);
});

test('a merchant is every canonical behind its name', () => {
  const db = fresh();
  txn(db, 'c', 'cc', '2026-09-11', 6, 'BLUE BOTTLE', 'Blue Bottle', 'mch_bb', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  txn(db, 'c2', 'cc', '2026-09-13', 5, 'BLUE BOTTLE #2', 'Blue Bottle', null, 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  let b = budgets.budgetSet(db, 'cafe', 50, { merchants: ['blue bottle'] });
  assert.deepEqual([b.merchants, b.matches], [['blue bottle'], { 'blue bottle': 2 }]);
  assert.deepEqual(db.prepare('SELECT value FROM budget_selectors').all().map(r => r.value).sort(), ['Blue Bottle', 'mch_bb']);
  assert.equal(one(db).spent, 11);
  b = budgets.budgetSet(db, 'cafe', 50, { merchants: ['BLUE BOTTLE #2'] });
  assert.deepEqual(b.matches, { 'BLUE BOTTLE #2': 2 });
  assert.equal(one(db).spent, 11);
});

test('covers labels categories for people, then merchants; new selectors replace old; a blank merchant is refused first', () => {
  const db = fresh();
  txn(db, 'r', 'cc', '2026-09-10', 40, 'CHIPOTLE', 'Chipotle', 'mch_chip', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT');
  txn(db, 'c', 'cc', '2026-09-11', 6, 'BLUE BOTTLE', 'Blue Bottle', 'mch_bb', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE');
  assert.deepEqual(budgets.budgetSet(db, 'mix', 300, { categories: ['FOOD_AND_DRINK_COFFEE', 'FOOD_AND_DRINK'], merchants: ['Blue Bottle'] }).covers, ['Coffee', 'Food and drink', 'Blue Bottle']);
  budgets.budgetRemove(db, 'mix');
  budgets.budgetSet(db, 'dining', 300, { categories: 'restaurant' });
  const b = budgets.budgetSet(db, 'dining', 300, { merchants: ['Blue Bottle'] });
  assert.deepEqual([b.category, b.categories, b.merchants], [null, [], ['Blue Bottle']]);
  assert.equal(budgets.budgetList(db, AS_OF).find(x => x.name === 'dining').spent, 6);
  assert.throws(() => budgets.budgetSet(db, 'dining', 300, { merchants: ['  '] }));
  assert.deepEqual(budgets.budgetList(db, AS_OF).find(x => x.name === 'dining').merchants, ['Blue Bottle']);
});

test('a limit edit keeps the selectors and fixed; fixed false clears it', () => {
  const db = fresh();
  txn(db, 'dc', 'chk', '2026-09-03', 1500, 'LITTLE SPROUTS', 'Little Sprouts', null, 'GENERAL_SERVICES', 'GENERAL_SERVICES_CHILDCARE');
  budgets.budgetSet(db, 'daycare', 1500, { merchants: ['Little Sprouts'], fixed: true });
  let out = budgets.budgetSet(db, 'daycare', 1600);
  assert.deepEqual([out.monthly_limit, out.merchants, out.fixed], [1600, ['Little Sprouts'], true]);
  out = budgets.budgetSet(db, 'daycare', 1600, { fixed: false });
  assert.deepEqual([out.merchants, out.fixed], [['Little Sprouts'], false]);
});

const WINDOWS = [
  ['monthly', null, '2026-09-19', ['2026-09-01', '2026-09-30']],
  ['monthly', null, '2028-02-29', ['2028-02-01', '2028-02-29']],
  ['bimonthly', null, '2026-01-01', ['2026-01-01', '2026-02-28']],
  ['bimonthly', null, '2026-02-28', ['2026-01-01', '2026-02-28']],
  ['bimonthly', null, '2026-03-01', ['2026-03-01', '2026-04-30']],
  ['bimonthly', 2, '2026-01-15', ['2025-12-01', '2026-01-31']],
  ['bimonthly', 2, '2026-02-01', ['2026-02-01', '2026-03-31']],
  ['quarterly', 11, '2026-01-10', ['2025-11-01', '2026-01-31']],
  ['quarterly', 1, '2026-12-31', ['2026-10-01', '2026-12-31']],
  ['yearly', null, '2026-09-19 12:00:00', ['2026-01-01', '2026-12-31']],
  ['yearly', 7, '2026-06-30', ['2025-07-01', '2026-06-30']],
  ['yearly', 7, '2026-07-01', ['2026-07-01', '2027-06-30']],
];
test('window: every period and anchor', () => {
  for (const [period, anchor, asOf, want] of WINDOWS) assert.deepEqual(budgets.window(period, anchor, asOf), want, `${period} ${anchor} ${asOf}`);
});

test("window agrees with budget_pace.sql's win CTE for every period, anchor and month of two years", () => {
  const db = fresh();
  const sql = "SELECT date(:as_of, 'start of month', '-' || ((CAST(strftime('%m', :as_of) AS INTEGER) - COALESCE(:anchor, 1) + 12) % :n) || ' months') AS a, "
    + "date(date(:as_of, 'start of month', '-' || ((CAST(strftime('%m', :as_of) AS INTEGER) - COALESCE(:anchor, 1) + 12) % :n) || ' months'), '+' || :n || ' months', '-1 day') AS b";
  assert.ok(readFileSync(PACE, 'utf8').includes("((CAST(strftime('%m', :as_of) AS INTEGER) - COALESCE(b.anchor, 1) + 12) % p.n)"));
  const q = db.prepare(sql);
  for (const [period, n] of Object.entries(budgets.PERIODS)) {
    for (const anchor of [null, ...Array.from({ length: 12 }, (_, i) => i + 1)]) {
      for (const y of [2025, 2026]) {
        for (let m = 1; m <= 12; m++) {
          const asOf = `${y}-${String(m).padStart(2, '0')}-15`, r = q.get({ as_of: asOf, anchor, n });
          assert.deepEqual([r.a, r.b], budgets.window(period, anchor, asOf));
        }
      }
    }
  }
});

test('anchor and period: what they take, and what they refuse', () => {
  assert.deepEqual(['3', 'March', 'mar', 'sept', null, ''].map(budgets.parseAnchor), [3, 3, 3, 9, null, null]);
  for (const bad of ['13', '0', 'ma', 'smarch']) assert.throws(() => budgets.parseAnchor(bad), /anchor/);
  const db = fresh();
  assert.throws(() => budgets.budgetSet(db, 'water', 130, { categories: [W[1]], period: 'weekly' }), /period/);
  assert.throws(() => budgets.budgetSet(db, 'water', 130, { categories: [W[1]], anchor: 'march' }), /monthly budget starts on the 1st/);
});

test('the default is monthly, and a set keeps the period', () => {
  const db = fresh();
  let b = budgets.budgetSet(db, 'water', 130, { categories: [W[1]] });
  assert.deepEqual([b.period, b.anchor, b.limit], ['monthly', null, 130]);
  b = budgets.budgetSet(db, 'water', 130, { period: 'bimonthly', anchor: 'Mar' });
  assert.deepEqual([b.period, b.anchor], ['bimonthly', 3]);
  b = budgets.budgetSet(db, 'water', 140);
  assert.deepEqual([b.period, b.anchor, b.limit, b.categories], ['bimonthly', 3, 140, [W[1]]]);
  b = budgets.budgetSet(db, 'water', 140, { period: 'monthly' });
  assert.deepEqual([b.period, b.anchor], ['monthly', null]);
});

test('a bimonthly bill counts over its window', () => {
  const db = fresh();
  budgets.budgetSet(db, 'water', 130, { categories: [W[1]], period: 'bimonthly', anchor: 3 });
  txn(db, 'w1', 'chk', '2026-01-20', 118, 'WATERCO', 'WATERCO', 'mch_waterco', ...W);
  txn(db, 'w2', 'chk', '2026-03-20', 120, 'WATERCO', 'WATERCO', 'mch_waterco', ...W);
  for (const [asOf, spent, start] of [['2026-03-25', 120, '2026-03-01'], ['2026-04-19', 120, '2026-03-01'], ['2026-05-02', 0, '2026-05-01']]) {
    const b = one(db, asOf);
    assert.deepEqual([b.spent, b.window_start, b.pace, b.left, b.monthly_share], [spent, start, spent, 130 - spent, 65]);
  }
});

test('a yearly budget shows what is left this year', () => {
  const db = fresh();
  budgets.budgetSet(db, 'travel', 6000, { categories: ['travel'], period: 'yearly' });
  txn(db, 'f', 'cc', '2026-03-11', 2400, 'DELTA', 'Delta', 'mch_delta', ...T);
  txn(db, 'h', 'cc', '2025-12-30', 900, 'HOTEL', 'Hotel', 'mch_h', 'TRAVEL', 'TRAVEL_LODGING');
  const b = one(db);
  assert.deepEqual([b.spent, b.left, b.window_start, b.window_end], [2400, 3600, '2026-01-01', '2026-12-31']);
  assert.equal(b.here, budgets.pyRound(262 / 365, 3));
});

test('Overall prorates, and lists every budget over its own limit', () => {
  const db = fresh();
  budgets.budgetSet(db, 'groceries', 400, { categories: 'FOOD_AND_DRINK_GROCERIES' });
  budgets.budgetSet(db, 'water', 130, { categories: [W[1]], period: 'bimonthly', anchor: 9 });
  budgets.budgetSet(db, 'travel', 1200, { categories: ['travel'], period: 'yearly' });
  txn(db, 'g', 'chk', '2026-09-05', 100, 'WF', 'Whole Foods', 'mch_wf');
  txn(db, 'w', 'chk', '2026-09-10', 150, 'WATERCO', 'WATERCO', 'mch_waterco', ...W);
  txn(db, 't', 'cc', '2026-02-11', 600, 'DELTA', 'Delta', 'mch_delta', ...T);
  const o = budgets.overall(db, AS_OF);
  assert.equal(o.limit, 400 + 65 + 100);
  assert.equal(o.spent, 100 + 75 + 50);
  assert.deepEqual(o.over, [{ budget: 'water', spent: 150, limit: 130, period: 'bimonthly' }]);
  assert.equal(budgets.overall(db, '2026-10-15').spent, 75 + 50);
});

test('Overall counts a charge a monthly budget shares in full', () => {
  const db = fresh();
  txn(db, 'c', 'chk', '2026-09-05', 300, 'COSTCO', 'Costco', 'mch_costco');
  budgets.budgetSet(db, 'groceries', 400, { categories: 'FOOD_AND_DRINK_GROCERIES' });
  budgets.budgetSet(db, 'costco', 1200, { merchants: ['Costco'], period: 'yearly' });
  assert.equal(budgets.overall(db, AS_OF).spent, 300);
});

test('suggest proposes a period and an anchor from the stream; the median counts months with no spending', () => {
  const db = fresh();
  db.prepare('INSERT INTO recurring (stream_id, account_id, direction, merchant_name, frequency, last_amount, last_date, status, first_seen_at) '
    + "VALUES ('s1','chk','outflow','WATERCO','BIMONTHLY',120,'2026-09-10','MATURE',?), ('s2','chk','outflow','Netflix','MONTHLY',15,'2026-09-02','MATURE',?)").run(AS_OF, AS_OF);
  const rec = Object.fromEntries(budgets.suggest(db, 3, AS_OF, true).recurring.map(r => [r.merchant, r]));
  assert.deepEqual([rec.WATERCO.period, rec.WATERCO.anchor], ['bimonthly', 9]);
  assert.ok(!('period' in rec.Netflix));
  assert.deepEqual(budgets.streamPeriod('UNKNOWN', '2026-08-12', '2026-11-10'), { period: 'quarterly', anchor: 8 });
  assert.deepEqual(budgets.streamPeriod('UNKNOWN', '2026-08-12', '2026-08-26'), {});
  txn(db, 'f1', 'chk', '2026-08-10', 642, 'DELTA', 'Delta', 'mch_delta', 'TRAVEL', 'TRAVEL_FLIGHTS');
  [['2026-04-05', 100], ['2026-05-05', 110], ['2026-06-05', 90], ['2026-07-05', 100], ['2026-08-05', 105], ['2026-09-05', 95]]
    .forEach(([d, amt], i) => txn(db, `g${i}`, 'chk', d, amt, 'WF', 'Whole Foods', 'mch_wf', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'));
  const cats = Object.fromEntries(budgets.suggest(db, 6, '2026-10-05').categories.map(c => [c.category, c]));
  assert.deepEqual([cats.TRAVEL_FLIGHTS.median, cats.TRAVEL_FLIGHTS.max, cats.TRAVEL_FLIGHTS.months_seen], [0, 642, 1]);
  assert.deepEqual([cats.FOOD_AND_DRINK_GROCERIES.median, cats.FOOD_AND_DRINK_GROCERIES.months_seen], [100, 6]);
  assert.equal(budgets.suggest(db).existing_budgets.length, 0);
  assert.equal(budgets.suggest(db, 1).months, 1);
});

test('remove is idempotent and keeps history; a name that is no category is refused with what to say instead', () => {
  const db = fresh();
  budgets.budgetSet(db, 'Dining ', 300);
  assert.equal(budgets.budgetRemove(db, 'dining'), true);
  assert.equal(budgets.budgetRemove(db, 'dining'), true);
  assert.equal(budgets.budgetRemove(db, 'never'), false);
  assert.deepEqual(budgets.budgetList(db, AS_OF), []);
  budgets.budgetSet(db, 'dining', 350);
  assert.equal(one(db).monthly_limit, 350);
  assert.deepEqual(db.prepare('SELECT monthly_limit FROM budget_limit_history ORDER BY rowid').all().map(r => r.monthly_limit), [300, 350]);
  txn(db, 'm', 'chk', '2026-09-11', 2400, 'Loan Payment Confirmation# 998877', null, null, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_OTHER_PAYMENT');
  budgets.aliasSet(db, 'Loan Payment Confirmation#%', 'Bank of America mortgage');
  budgets.categorySet(db, 'Bank of America mortgage', 'HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE');
  assert.equal(budgets.monthToDate(db, budgets.budgetSet(db, 'repairs', 3000, { categories: 'HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE' }).id, AS_OF)[0], 2400);
  txn(db, 'm0', 'chk', '2026-08-11', 2400, 'Loan Payment Confirmation# 112233', null, null, 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_OTHER_PAYMENT');
  const sug = Object.fromEntries(budgets.suggest(db, 3, AS_OF).categories.map(c => [c.category, c]));
  assert.equal(sug.HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE.months['2026-08'], 2400);
  assert.throws(() => budgets.budgetSet(db, 'other', 1, { categories: ['other'] }), e => e instanceof budgets.ResolveError && e.candidates.length > 0 && /matches/.test(e.message));
  assert.throws(() => budgets.budgetSet(db, 'other', 1), /'other' is not a category.*maybe "Other income" or .*, …\) or merchants/);
  assert.equal(taxonomy.listing().split('\n').includes('  FOOD_AND_DRINK_GROCERIES'), true);
});

// --- budget_pace notes, through M7's routing, with real budgets -----------------------------------------------------------

test('the over-budget note reads right with real budgets: how far over, the days to go, and the biggest merchants', async () => {
  const { render, budgetTop } = await import('../server/money/alerts.js');
  const db = copyOf('finnamon-budgets.db');
  try {
    db.exec('DELETE FROM alerts');
    detect.runOne(db, PACE, '2026-11-20 12:00:00');
    const rows = db.prepare("SELECT * FROM alerts WHERE kind='budget_pace' ORDER BY id").all();
    const shop = rows.find(a => JSON.parse(a.payload_json).budget === 'shopping');
    assert.ok(shop, 'shopping is over in November');
    const w = render(shop, { top: budgetTop(db, shop) });
    assert.equal(w.title, 'Over budget');
    assert.equal(w.text, 'Shopping is $414.75 over its $600.00 for November, with 10 days to go: $1,014.75 so far, mostly Best Buy ($899.99), Target ($86.83) and Amazon ($27.93). I won\'t mention it again this month.');
    // a budget at exactly its limit has reached it rather than gone $0.00 over
    const at = render({ ...shop, payload_json: JSON.stringify({ ...JSON.parse(shop.payload_json), spent: 600 }) });
    assert.match(at.text, /^Shopping has reached its \$600\.00 for November, with 10 days to go: \$600\.00 so far\. /);
    // every budget_pace alert renders with words, whatever its period or state
    for (const a of rows) assert.doesNotMatch(render(a, { top: budgetTop(db, a) }).text, /undefined|NaN|null/);
  } finally { db.close(); }
});
