// Banks by file (server/money/imports.js), ported from Finnamon's finnamon/imports.py. The first part runs Finnamon's
// own tests (tests/test_import.py in the finnamon repo, v0.58.0.1) that cover parse, apply and the accounts: the
// assertions are Finnamon's. Those about its CLI, the browser fetch, detectors (M7) and charts aren't here. The second
// part proves the ids against Finnamon's Python (test/fixtures/money/finnamon-import.json, made by make-imports.py) and
// covers what Star Quest adds: OFX/QFX, the column mapping, the preview, the file log and the stale-file hook.
// Made-up data only; scratch folders only: never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as imports from '../server/money/imports.js';
import { netWorth } from '../server/money/networth.js';
import { accounts } from '../server/money/purse.js';
import * as detect from '../server/money/detect.js';
import * as alerts from '../server/money/alerts.js';

const AS_OF = '2026-09-19 12:00:00';
const HSBC = 'Date,Description,Amount\n09/16/2026,PAYROLL ACME,3200.00\n09/16/2026,STARBUCKS,-5.25\n09/16/2026,STARBUCKS,-5.25\n09/15/2026,COSTCO WHSE #123,-142.17\n';
const FILES = new URL('./fixtures/money/files/', import.meta.url);
const file = name => readFileSync(new URL(name, FILES), 'utf8');
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-imports-')));
const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const count = (db, sql, ...a) => Number(Object.values(one(db, sql, ...a))[0]);

function fresh() { return store.connect(store.dbPath(scratch())); }
// tests/conftest.py seed(): one owner, one Plaid Item, a checking account and a credit card
function seed(db) {
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('alex', 111, 'Alex')");
  db.prepare("INSERT OR IGNORE INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at, created_at) VALUES ('item1','ins_1','Chase','alex',?,?,?)")
    .run('2026-06-01 00:00:00', AS_OF, '2026-06-01 00:00:00');
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk','item1','Chase Checking','depository','checking','4821','alex')");
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc','item1','Sapphire','credit','credit card','7710','alex')");
}
function txn(db, tid, account, date, amount, name, { primary = 'FOOD_AND_DRINK', detailed = 'FOOD_AND_DRINK_GROCERIES' } = {}) {
  db.prepare("INSERT OR REPLACE INTO transactions (transaction_id, account_id, date, amount, name, pfc_primary, pfc_detailed, pfc_confidence, pending, raw_json) VALUES (?,?,?,?,?,?,?,'HIGH',0,'{}')")
    .run(tid, account, date, amount, name, primary, detailed);
}
function manual(db, name = 'HSBC Checking', kind = 'checking') {
  seed(db);
  return imports.addAccount(db, name, 'HSBC', kind, 'alex').account_id;
}
const rowsOf = p => p.rows.map(r => [r.date, r.amount, r.name]);

// --- tests/test_import.py ----------------------------------------------------------------------

test('test_parse_headered_headerless_debit_credit_and_money_forms', () => {
  let p = imports.parse(HSBC);
  assert.ok(p.header);
  assert.deepEqual(p.columns, { date: 'Date', name: 'Description', amount: 'Amount' });
  assert.equal(p.skipped, 0);
  assert.deepEqual(rowsOf(p).slice(0, 2), [['2026-09-16', 3200, 'PAYROLL ACME'], ['2026-09-16', -5.25, 'STARBUCKS']]);
  p = imports.parse('2026-09-15,COSTCO WHSE,-142.17,1057.83\n2026-09-16,PAYROLL,"3,200.00",4257.83\n');
  assert.ok(!p.header);
  assert.deepEqual(p.columns, { date: 0, amount: 2, balance: 3, name: 1 });
  assert.equal(p.rows[1].amount, 3200);
  assert.equal(p.rows[1].balance, 4257.83);
  p = imports.parse('Posting Date,Details,Debit Amount,Credit Amount,Running Balance\n09/15/2026,COSTCO,142.17,,900.00\n09/16/2026,PAYROLL,,3200.00,4100.00\n09/17/2026,junk,,,\n');
  assert.deepEqual(p.columns, { date: 'Posting Date', name: 'Details', debit: 'Debit Amount', credit: 'Credit Amount', balance: 'Running Balance' });
  assert.deepEqual(p.rows.map(r => r.amount), [-142.17, 3200]);
  assert.equal(p.skipped, 1);
  assert.deepEqual(['$1,234.56', '(12.00)', '12.00 DR', '12.00 CR', '-', '', 'abc', ' 7 '].map(imports.parseMoney), [1234.56, -12, -12, 12, null, null, null, 7]);
  assert.equal(imports.parseDate('15 Sep 2026'), '2026-09-15');
  assert.equal(imports.parseDate('09/15/26'), '2026-09-15');
  assert.equal(imports.parseDate('2026-13-01'), null);
});

for (const text of ['', '\n\n', 'Description,Amount\nfoo,1\n', 'a,b\nc,d\n']) {
  test(`test_parse_refuses_without_quoting_the_file[${JSON.stringify(text)}]`, () => {
    assert.throws(() => imports.parse(text), e => e instanceof imports.ImportError && !e.message.includes('foo') && !e.message.includes('c,d'));
  });
}

test('test_add_account_and_import_are_idempotent_and_keep_plaids_sign', () => {
  const db = fresh();
  const acct = manual(db);
  let item = one(db, "SELECT * FROM items WHERE item_id='manual:hsbc'");
  assert.equal(acct, 'manual:hsbc:hsbc-checking');
  assert.deepEqual([item.source, item.status, item.first_synced_at], ['manual', 'good', null]);
  assert.throws(() => imports.addAccount(db, 'hsbc checking', 'HSBC', 'savings', 'alex'), imports.ImportError); // one row per name, whatever the case
  assert.throws(() => imports.addAccount(db, 'HSBC Card', 'HSBC', 'amex', 'alex'), imports.ImportError);
  let r = imports.apply(db, acct, imports.parse(HSBC), { balance: 1200, now: AS_OF });
  assert.deepEqual([r.added, r.already, r.from, r.to, r.money_out, r.money_in, r.balance], [4, 0, '2026-09-15', '2026-09-16', 152.67, 3200, 1200]);
  const rows = db.prepare('SELECT transaction_id, date, amount, name, pending FROM transactions WHERE account_id=? ORDER BY date, amount').all(acct);
  assert.deepEqual(rows.map(x => [x.date, x.amount, x.name]), [['2026-09-15', 142.17, 'COSTCO WHSE #123'], ['2026-09-16', -3200, 'PAYROLL ACME'], ['2026-09-16', 5.25, 'STARBUCKS'], ['2026-09-16', 5.25, 'STARBUCKS']]);
  assert.ok(rows.every(x => x.transaction_id.startsWith('import:') && x.pending === 0));
  assert.equal(new Set(rows.map(x => x.transaction_id)).size, 4); // two coffees are two rows
  item = one(db, "SELECT * FROM items WHERE item_id='manual:hsbc'");
  assert.deepEqual([item.first_synced_at, item.last_synced_at], [AS_OF, AS_OF]);
  r = imports.apply(db, acct, imports.parse(HSBC), { now: '2026-09-20 12:00:00' }); // the same file again, and an overlapping one
  assert.deepEqual([r.added, r.already], [0, 4]);
  assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', acct), 4);
  r = imports.apply(db, acct, imports.parse(`${HSBC}09/17/2026,NETFLIX,-15.49\n`), { now: '2026-09-20 12:00:00' });
  assert.deepEqual([r.added, r.already], [1, 4]);
  assert.equal(one(db, "SELECT first_synced_at FROM items WHERE item_id='manual:hsbc'").first_synced_at, AS_OF); // the baseline is the first import
  assert.deepEqual({ ...one(db, 'SELECT current, available FROM balances WHERE account_id=? ORDER BY as_of DESC LIMIT 1', acct) }, { current: 1200, available: 1200 });
  assert.equal(netWorth(db).cash, 1200);
});

test('test_sample_says_spending_or_money_in_and_flip_reverses_it', () => {
  const db = fresh();
  const card = manual(db, 'Amex', 'credit');
  const parsed = imports.parse('Date,Description,Amount\n09/16/2026,PAYMENT,-300.00\n09/15/2026,COSTCO,42.00\n'); // an Amex file: purchases positive
  const asIs = imports.apply(db, card, parsed, { dryRun: true }).sample;
  assert.deepEqual(asIs.map(x => [x.name, x.reads_as]), [['PAYMENT', 'spending'], ['COSTCO', 'money in']]); // the default reads it backwards
  const flipped = imports.apply(db, card, parsed, { flip: true, dryRun: true }).sample;
  assert.deepEqual(flipped.map(x => [x.name, x.reads_as]), [['PAYMENT', 'money in'], ['COSTCO', 'spending']]);
  const seven = ['Date,Description,Amount', ...[1, 2, 3, 4, 5, 6, 7].map(i => `09/0${i}/2026,X${i},1`)].join('\n');
  assert.equal(imports.apply(db, card, imports.parse(seven), { dryRun: true }).sample.length, 5);
});

test('test_flip_balance_column_and_credit_accounts', () => {
  const db = fresh();
  const card = manual(db, 'HSBC Card', 'credit');
  let r = imports.apply(db, card, imports.parse('Date,Description,Amount,Balance\n09/16/2026,PAYMENT THANK YOU,-500.00,-250.00\n09/15/2026,COSTCO,142.17,-750.00\n'), { flip: true, now: AS_OF });
  assert.deepEqual(r.sample.map(s => [s.amount, s.name]), [[-500, 'PAYMENT THANK YOU'], [142.17, 'COSTCO']]); // charges positive in the file, so flip keeps them
  assert.equal(r.balance, 250); // newest-first file: the first row with the latest date; what is owed, as a positive number
  assert.deepEqual({ ...one(db, 'SELECT current, available FROM balances WHERE account_id=?', card) }, { current: 250, available: null });
  assert.equal(netWorth(db).liabilities, 250);
  r = imports.apply(db, card, imports.parse('Date,Description,Amount,Balance\n09/15/2026,A,1,10\n09/16/2026,B,1,20\n09/16/2026,C,1,30\n'), { dryRun: true });
  assert.ok(r.dry_run);
  assert.equal(r.balance, 30); // oldest-first: the last row
  assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', card), 2); // dry run wrote nothing
});

test('test_category_is_copied_from_a_plaid_row_with_the_same_name', () => {
  const db = fresh();
  const acct = manual(db);
  txn(db, 't1', 'chk', '2026-09-01', 80, 'COSTCO WHSE #123', { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_SUPERSTORES' });
  imports.apply(db, acct, imports.parse(HSBC), { now: AS_OF });
  const got = Object.fromEntries(db.prepare('SELECT * FROM transactions WHERE account_id=?').all(acct).map(r => [r.name, [r.pfc_primary, r.pfc_detailed, r.pfc_confidence]]));
  assert.deepEqual(got['COSTCO WHSE #123'], ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES', 'LOW']);
  assert.deepEqual(got.STARBUCKS, [null, null, null]);
});

test('test_imports_never_touch_plaid_accounts (the sync half is in money-sync.test.js)', () => {
  const db = fresh();
  const acct = manual(db);
  assert.throws(() => imports.findAccount(db, 'Chase Checking'), imports.ImportError);
  assert.throws(() => imports.apply(db, 'chk', imports.parse(HSBC)), imports.ImportError);
  assert.throws(() => imports.findAccount(db, 'nope'), imports.ImportError);
  assert.equal(imports.findAccount(db, 'hsbc checking').account_id, acct);
  assert.equal(imports.findAccount(db, acct).account_id, acct);
});

test('test_add_account_normalises_names_shares_the_item_and_refuses_slug_collisions', () => {
  const db = fresh();
  seed(db);
  const r = imports.addAccount(db, '  HSBC   Savings ', ' HSBC ', 'savings', 'jane', 'XXXX-5678');
  assert.deepEqual([r.name, r.institution, r.account_id], ['HSBC Savings', 'HSBC', 'manual:hsbc:hsbc-savings']);
  assert.deepEqual({ ...one(db, 'SELECT mask, owner FROM accounts WHERE account_id=?', r.account_id) }, { mask: '5678', owner: 'jane' });
  assert.ok(one(db, "SELECT 1 FROM owners WHERE owner='jane'"), 'an unknown owner is created');
  const r2 = imports.addAccount(db, 'HSBC Card', 'hsbc', 'credit', 'alex');
  assert.equal(r2.item_id, 'manual:hsbc');
  assert.equal(count(db, "SELECT count(*) FROM items WHERE source='manual'"), 1, 'one Item per institution');
  assert.equal(one(db, "SELECT owner FROM items WHERE item_id='manual:hsbc'").owner, 'jane', "the first account's owner keeps the Item");
  for (const [name, inst] of [['', 'HSBC'], ['x'.repeat(81), 'HSBC'], ['HSBC Loan', ''], ['HSBC Loan', 'y'.repeat(81)], ['   ', 'HSBC']]) {
    assert.throws(() => imports.addAccount(db, name, inst, 'loan', 'alex'), imports.ImportError);
  }
  assert.throws(() => imports.addAccount(db, 'HSBC-Savings', 'HSBC', 'checking', 'alex'), /punctuation/); // a different name, the same slug
  assert.equal(imports.slug('!!!'), 'x');
  assert.equal(imports.slug('A'.repeat(60)), 'a'.repeat(40));
});

test('test_parse_edges_bom_ragged_rows_no_description_negative_debit_and_headerless_without_money', () => {
  let p = imports.parse('﻿Date,Description,Amount\n2026-09-15,,-1.00\n2026-09-16\n2026-09-17,SHOP\n');
  assert.equal(p.columns.date, 'Date');
  assert.equal(p.skipped, 2, 'a BOM does not hide the header; short rows are skipped, not crashed');
  assert.equal(p.rows[0].name, '(no description)');
  p = imports.parse('Date,Details,Debit,Credit\n2026-09-15,COSTCO,-142.17,\n2026-09-16,PAYROLL,,3200\n2026-09-17,REFUND,-10,25\n');
  assert.deepEqual(p.rows.map(r => r.amount), [-142.17, 3200, 15], 'a debit is money out whatever sign the bank gives it');
  assert.throws(() => imports.parse('2026-09-15,just a date and words\n'), /could not find/); // headerless with a date but no money cell
  p = imports.parse('2026-09-15,-5.00\n');
  assert.deepEqual(p.columns, { date: 0, amount: 1 });
  assert.equal(p.rows[0].name, '(no description)');
});

test('test_apply_with_every_row_unreadable_writes_nothing_and_is_not_an_import', () => {
  const db = fresh();
  const acct = manual(db);
  const r = imports.apply(db, acct, imports.parse('Date,Description,Amount\nnot a date,STARBUCKS,-5.25\n'), { now: AS_OF });
  assert.deepEqual([r.rows, r.added, r.skipped, r.from, r.to, r.sample, r.balance], [0, 0, 1, null, null, [], null]);
  assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', acct), 0);
  assert.equal(count(db, 'SELECT count(*) FROM balances WHERE account_id=?', acct), 0, 'no balance column and no balance: no balance row');
  assert.equal(one(db, "SELECT last_synced_at FROM items WHERE item_id='manual:hsbc'").last_synced_at, null);
  assert.throws(() => imports.apply(db, 'no-such-account', imports.parse(HSBC)), imports.ImportError);
});

test('test_a_second_account_reports_the_bank_the_first_one_spelled', () => {
  const db = fresh();
  const first = imports.addAccount(db, 'HSBC Checking', 'HSBC', 'checking', 'alex');
  const second = imports.addAccount(db, 'HSBC Savings', 'hsbc', 'savings', 'alex'); // same slug, different case
  assert.equal(first.item_id, second.item_id);
  assert.equal(second.institution, 'HSBC');
});

test('an import closes the bank\'s open sync_health alert at once (test_sync_health_nags_after_import_max_age_days_only, its last step)', () => {
  const db = fresh();
  const acct = manual(db);
  db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('health', 'sync_health', 'health:manual:hsbc', ?, ?)")
    .run(JSON.stringify({ item_id: 'manual:hsbc', last_synced_at: null }), '2026-09-26 12:00:00');
  imports.apply(db, acct, imports.parse(HSBC), { now: '2026-09-27 13:00:00' });
  assert.equal(one(db, "SELECT resolution FROM alerts WHERE kind='sync_health'").resolution, 'recovered');
});

// --- the ids, against Finnamon's own Python ------------------------------------------------------

const FIN = JSON.parse(readFileSync(new URL('./fixtures/money/finnamon-import.json', import.meta.url), 'utf8'));

// Value: protects=the done-when "re-importing a CSV that Finnamon already imported into the same account adds 0 rows"; fails_when=the port's ids, amounts, names or raw_json differ by one character from Finnamon's for any row (the csv reader, the dates, the sign, the n-th duplicate, -0.00 against 0.00, a quoted comma, an accent, a BOM, a summary block); why_new=imports.js is new in M10; seam=imports.parse and apply on a real store; no_claim=Finnamon's CLI or browser fetch
test('a CSV Finnamon already imported adds 0 rows here: the same ids, amounts and raw rows as Finnamon\'s Python', () => {
  for (const f of FIN.files) {
    const db = fresh();
    db.exec("INSERT INTO owners (owner) VALUES ('me')");
    const acct = imports.addAccount(db, f.account.name, f.account.institution, f.account.subtype === 'credit card' ? 'credit' : f.account.subtype, 'me');
    assert.deepEqual(acct, f.account);
    const text = file(f.file);
    const parsed = imports.parse(text);
    assert.deepEqual(parsed.columns, f.columns);
    assert.equal(parsed.skipped, f.skipped);
    const mine = imports.records(acct.account_id, parsed, f.flip).map(([tid, date, amount, name, raw]) => ({ transaction_id: tid, date, amount: amount + 0, name, pfc_primary: null, raw_json: raw })) // JSON has no -0: the id says -0.00 where Python's did
      .sort((a, b) => (a.transaction_id < b.transaction_id ? -1 : 1));
    assert.deepEqual(mine, f.transactions, `${f.file}: the rows Star Quest would write are Finnamon's`);

    // The database copied from the other Mac: Finnamon's rows already in. The same file through Star Quest adds nothing.
    const ins = db.prepare('INSERT INTO transactions (transaction_id, account_id, date, amount, name, pending, raw_json) VALUES (?,?,?,?,?,0,?)');
    for (const t of f.transactions) ins.run(t.transaction_id, acct.account_id, t.date, t.amount, t.name, t.raw_json);
    const r = imports.apply(db, acct.account_id, parsed, { flip: f.flip, now: '2026-11-20 09:00:00' });
    assert.deepEqual([r.added, r.already, r.skipped], [0, f.summary.rows, f.summary.skipped]);
    assert.deepEqual([r.from, r.to, r.money_out, r.money_in, r.balance], [f.summary.from, f.summary.to, f.summary.money_out, f.summary.money_in, f.summary.balance]);
    assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', acct.account_id), f.transactions.length);
  }
});

// --- the csv reader and strptime ------------------------------------------------------------------

test('pyCsv reads as Python\'s csv.reader does: quotes, doubled quotes, line breaks in quotes, CRLF, a stray quote', () => {
  assert.deepEqual(imports.pyCsv('a,"b,c",d\r\n"x ""y""",\n'), [['a', 'b,c', 'd'], ['x "y"', '']]);
  assert.deepEqual(imports.pyCsv('"line\none",2\nab"c,3'), [['line\none', '2'], ['ab"c', '3']]);
  assert.deepEqual(imports.pyCsv('a\n\nb'), [['a'], [], ['b']]);
  assert.deepEqual(imports.pyCsv('"a"b,c\n'), [['ab', 'c']]);
  assert.deepEqual(imports.parseDate(' 5/3/2026'), '2026-05-03');
  assert.equal(imports.parseDate('02/30/2026'), null);
  assert.equal(imports.parseDate('Feb 29, 2028'), '2028-02-29');
  assert.equal(imports.parseDate('29-feb-2027'), null);
  assert.equal(imports.parseDate('03/10/2026', imports.DATE_FORMATS_DMY), '2026-10-03');
});

// --- OFX and QFX -----------------------------------------------------------------------------------

function fileAccount(db, name = 'Coral Everyday', kind = 'checking') {
  db.exec("INSERT OR IGNORE INTO owners (owner) VALUES ('me')");
  return imports.addFileAccount(db, { name, institution: 'Coral Bank', kind });
}

// Value: protects=the done-when "OFX/QFX samples import, and a statement with overlapping dates adds only the new rows"; fails_when=an SGML or XML statement doesn't parse, an entity isn't decoded, the sign or the card's balance is wrong, or the overlapping November file adds a row the October one already had; why_new=Finnamon has no OFX; seam=imports.parseOfx and commitImport on a real store; no_claim=every bank's OFX dialect (only the 1.02 SGML and 2.2 XML shapes)
test('OFX and QFX import; an overlapping statement adds only the new rows; the card\'s balance is owed', () => {
  const db = fresh();
  const a = fileAccount(db);
  const oct = imports.parseOfx(file('coral-oct.ofx'));
  assert.deepEqual(rowsOf(oct), [['2026-10-28', -54.2, 'HARBOURSIDE MKT 0412'], ['2026-10-30', -4.6, 'TIDEPOOL COFFEE'], ['2026-10-30', -4.6, 'TIDEPOOL COFFEE'], ['2026-11-04', 2310, 'PAYROLL NORTHWIND'], ['2026-11-05', -38.9, 'SEA & SALT DELI']]);
  assert.deepEqual([oct.balance, oct.balance_date, oct.account_last4, oct.card], [4120.15, '2026-11-05', '4410', false]);
  let r = imports.commitImport(db, a.item_id, a.account_id, oct, { name: 'coral-oct.ofx', sha256: 'x', format: 'ofx' }, { now: '2026-11-06 09:00:00' });
  assert.deepEqual([r.added, r.already, r.balance], [5, 0, 4120.15]);
  const ids = db.prepare('SELECT transaction_id FROM transactions WHERE account_id=?').all(a.account_id).map(x => x.transaction_id);
  assert.ok(ids.every(id => /^ofx:[0-9a-f]{20}$/.test(id)), 'an OFX row is known by its FITID');
  const nov = imports.parseOfx(file('coral-nov.ofx'));
  const pv = imports.previewImport(db, a.account_id, nov);
  assert.deepEqual([pv.added, pv.already, pv.skipped, pv.from, pv.to, pv.balance], [2, 2, 0, '2026-11-04', '2026-11-19', 3720.17]);
  assert.deepEqual(pv.rows.map(x => [x.date, x.already]), [['2026-11-19', false], ['2026-11-12', false], ['2026-11-05', true], ['2026-11-04', true]], 'newest first, the overlap marked');
  r = imports.commitImport(db, a.item_id, a.account_id, nov, { name: 'coral-nov.ofx', sha256: 'y', format: 'ofx' }, { now: '2026-11-20 09:00:00' });
  assert.deepEqual([r.added, r.already], [2, 2]);
  assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', a.account_id), 7);
  assert.equal(one(db, 'SELECT current FROM balances WHERE account_id=? ORDER BY as_of DESC LIMIT 1', a.account_id).current, 3720.17);
  assert.deepEqual(db.prepare('SELECT file_name, format, rows_new, rows_skipped, first_date, last_date, closing_balance FROM sq_imports ORDER BY id').all().map(x => ({ ...x })), [
    { file_name: 'coral-oct.ofx', format: 'ofx', rows_new: 5, rows_skipped: 0, first_date: '2026-10-28', last_date: '2026-11-05', closing_balance: 4120.15 },
    { file_name: 'coral-nov.ofx', format: 'ofx', rows_new: 2, rows_skipped: 2, first_date: '2026-11-04', last_date: '2026-11-19', closing_balance: 3720.17 },
  ]);

  const card = fileAccount(db, 'Coral Card', 'credit');
  const q = imports.parseOfx(file('coral-card.qfx'));
  assert.deepEqual([q.card, q.account_last4, q.rows.length, q.rows[2].name, q.rows[3].name], [true, '9021', 4, 'LINEN & CO', 'PARCELHUB']);
  r = imports.commitImport(db, card.item_id, card.account_id, q, { name: 'coral-card.qfx', sha256: 'z', format: 'qfx' });
  assert.deepEqual([r.added, r.balance], [4, 612.3], 'what is owed on a card is positive, as Plaid has it');
  assert.equal(one(db, "SELECT amount FROM transactions WHERE account_id=? AND name='AUTOPAY THANK YOU'", card.account_id).amount, -500, 'a payment is money in');
  r = imports.commitImport(db, card.item_id, card.account_id, q, { name: 'coral-card.qfx', sha256: 'z', format: 'qfx' });
  assert.equal(r.added, 0, 'the same QFX twice adds nothing');
  assert.throws(() => imports.parseOfx('<OFX><BANKMSGSRSV1></BANKMSGSRSV1></OFX>'), /no bank or card statement/);
  assert.throws(() => imports.parseOfx(`<OFX>${'<STMTRS><STMTTRN></STMTTRN></STMTRS>'.repeat(2)}</OFX>`), /2 accounts/);
  assert.ok(imports.isOfx(file('coral-card.qfx')) && imports.isOfx(file('coral-oct.ofx')) && !imports.isOfx(HSBC));
});

// Value: protects=the done-when "a statement with overlapping dates adds only the new rows" for a CSV; fails_when=a second CSV that repeats the first's last days adds those rows again, or a new row on a day already seen is dropped; why_new=the doc's overlap rule for files; seam=parse, previewImport and commitImport; no_claim=a bank that rewrites a row's description between files (that row comes in twice, as in Finnamon)
test('a CSV with overlapping dates adds only the new rows', () => {
  const db = fresh();
  const a = fileAccount(db, 'HSBC Checking');
  const first = 'Date,Description,Amount\n11/01/2026,A,-1.00\n11/02/2026,B,-2.00\n11/03/2026,C,-3.00\n11/03/2026,C,-3.00\n';
  imports.commitImport(db, a.item_id, a.account_id, imports.parse(first), { name: 'oct.csv', sha256: 'a', format: 'csv' });
  const second = 'Date,Description,Amount\n11/03/2026,C,-3.00\n11/03/2026,C,-3.00\n11/03/2026,D,-4.00\n11/04/2026,E,-5.00\n';
  const pv = imports.previewImport(db, a.account_id, imports.parse(second));
  assert.deepEqual([pv.added, pv.already], [2, 2]);
  const r = imports.commitImport(db, a.item_id, a.account_id, imports.parse(second), { name: 'nov.csv', sha256: 'b', format: 'csv' });
  assert.deepEqual([r.added, r.already], [2, 2]);
  assert.equal(count(db, 'SELECT count(*) FROM transactions WHERE account_id=?', a.account_id), 6);
});

// --- the column mapping ----------------------------------------------------------------------------

// Value: protects=the done-when "a changed header asks for the columns again", and that a saved mapping equal to the guess reads exactly Finnamon's rows; fails_when=the signature ignores a renamed or added column, a saved mapping is not found again for the same header, a mapping changes rows it shouldn't, or day/month dates read month-first; why_new=sq_import_mappings is Star Quest's; seam=layout, saveMapping, savedMapping, parse with a mapping; no_claim=the page's matching step (money-file-page.test.js)
test('a saved mapping is found by header; a changed header has none; a mapping equal to the guess reads Finnamon\'s rows', () => {
  const db = fresh();
  const a = fileAccount(db);
  const text = file('coral-checking.csv');
  const l = imports.layout(text);
  assert.equal(l.header, true);
  assert.equal(l.sig, '["posting date","details","paid out","paid in","balance"]', 'the summary block above the header is not the header');
  assert.deepEqual(l.guess, { date: 0, name: 1, debit: 2, credit: 3, balance: 4 });
  assert.deepEqual(l.columns[1], { index: 1, header: 'Details', examples: ['HARBOURSIDE MKT 0412', 'TIDEPOOL COFFEE', 'TIDEPOOL COFFEE'] });
  assert.equal(imports.savedMapping(db, a.item_id, l.sig), null, 'the first file of this layout asks');
  imports.saveMapping(db, a.item_id, l.sig, { columns: l.guess, flip: false }, { date: 'Posting Date', name: 'Details', debit: 'Paid Out', credit: 'Paid In', balance: 'Balance' });
  const m = imports.savedMapping(db, a.item_id, l.sig);
  assert.deepEqual([m.columns, m.amount_mode, m.flip, m.date_format], [l.guess, 'two', false, null]);
  assert.deepEqual(imports.parse(text, m).rows, imports.parse(text).rows, 'the guess, saved, reads exactly what Finnamon reads');
  assert.equal(imports.layout(text.replace('10/25/2026', '10/26/2026')).sig, l.sig, 'new rows, the same header: remembered');
  const renamed = text.replace('Paid Out,Paid In', 'Money Out,Money In');
  assert.notEqual(imports.layout(renamed).sig, l.sig);
  assert.equal(imports.savedMapping(db, a.item_id, imports.layout(renamed).sig), null, 'a changed header asks again');
  const added = text.replace('Balance\n', 'Balance,Type\n');
  assert.equal(imports.savedMapping(db, a.item_id, imports.layout(added).sig), null, 'so does an added column');
  assert.deepEqual(imports.bankFiles(db, [a.item_id]).columns, ['Posting Date', 'Details', 'Paid Out', 'Paid In', 'Balance']);

  // A header Finnamon can't guess, and day-first dates: the mapping reads it
  const uk = 'Fecha,Concepto,Importe\n03/10/2026,MERCADO,-54.20\n25/10/2026,NOMINA,2310.00\n';
  assert.throws(() => imports.parse(uk), /could not find/);
  const ul = imports.layout(uk);
  assert.deepEqual([ul.header, ul.guess, ul.date_format], [true, {}, 'dmy']);
  const p = imports.parse(uk, { columns: { date: 0, name: 1, amount: 2 }, date_format: 'dmy' });
  assert.deepEqual(rowsOf(p), [['2026-10-03', -54.2, 'MERCADO'], ['2026-10-25', 2310, 'NOMINA']]);
  assert.deepEqual(p.columns, { date: 'Fecha', name: 'Concepto', amount: 'Importe' });
  const headless = imports.layout('2026-09-15,COSTCO,-142.17\n');
  assert.equal(headless.sig, 'headerless:3');
});

// --- the accounts modal and the stale-file hook ----------------------------------------------------

test('a file bank in the modal: By file, last imported, the newest row and the remembered columns; Finnamon\'s own CSV banks count too', () => {
  const db = fresh();
  const a = fileAccount(db);
  imports.commitImport(db, a.item_id, a.account_id, imports.parse(file('coral-checking.csv')), { name: 'coral-checking.csv', sha256: 'h', format: 'csv' }, { now: '2026-11-01 10:00:00' });
  // A manual bank from a copied Finnamon database has no sq_items row: it is by file too
  db.prepare("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:hsbc', 'HSBC', 'me', 'manual')").run();
  db.prepare("INSERT INTO accounts (account_id, item_id, name, type, subtype, owner) VALUES ('manual:hsbc:chk', 'manual:hsbc', 'HSBC Checking', 'depository', 'checking', 'me')").run();
  const v = accounts(db);
  const coral = v.banks.find(b => b.name === 'Coral Bank'), hsbc = v.banks.find(b => b.name === 'HSBC');
  assert.equal(coral.provider, 'file');
  assert.equal(hsbc.provider, 'file');
  assert.deepEqual([coral.file.last_import.file_name, coral.file.last_import.at, coral.file.newest], ['coral-checking.csv', '2026-11-01 10:00:00', '2026-10-25']);
  assert.deepEqual([hsbc.file.last_import, hsbc.file.newest, hsbc.file.can_import], [null, null, true]);
  assert.equal(coral.logins[0].id, a.item_id);
  assert.equal(v.counts.files, 2);
});

// Value: protects=the doc's file_stale note through M7's routing; fails_when=an import doesn't stamp the Item, Finnamon's sync_health doesn't raise it for a bank by file, or alerts.js renders or filters it as something else; why_new=M10 relies on M7 for the note; seam=commitImport, detect.run, alerts.postable/render; no_claim=the Bulletin's drawing
test('a bank by file with no import in import_max_age_days: Finnamon\'s sync_health raises it, M7 posts it as "A file to import", an import clears it', () => {
  const db = fresh();
  const a = fileAccount(db);
  db.prepare("INSERT INTO state (key, value) VALUES ('sq_alerts_from', '0') ON CONFLICT(key) DO UPDATE SET value='0'").run();
  imports.commitImport(db, a.item_id, a.account_id, imports.parse('Date,Description,Amount\n10/21/2026,A,-1.00\n'), { name: 'a.csv', sha256: 'a', format: 'csv' }, { now: '2026-10-21 09:00:00' });
  const health = () => db.prepare("SELECT key, resolved_at FROM alerts WHERE kind='sync_health' AND key LIKE ?").all(`health:${a.item_id}:%`).map(r => ({ ...r }));
  detect.run(db, '2026-11-20 09:00:00');
  assert.deepEqual(health(), [], '30 days is inside the 35');
  detect.run(db, '2026-11-26 09:00:00');
  assert.deepEqual(health().map(r => [r.key, r.resolved_at]), [[`health:${a.item_id}:import:2026-10-21 09:00:00`, null]]);
  const fam = alerts.postable(db).find(f => f.alerts.some(x => x.key.startsWith(`health:${a.item_id}:import`)));
  assert.ok(fam, 'routed to the Bulletin');
  const al = alerts.best(fam.alerts);
  assert.equal(alerts.routeOf(al), 'note');
  assert.equal(alerts.render(al).title, 'A file to import');
  assert.match(alerts.render(al).text, /^Coral Bank hasn't had a file since/);
  imports.commitImport(db, a.item_id, a.account_id, imports.parse('Date,Description,Amount\n11/25/2026,B,-2.00\n'), { name: 'b.csv', sha256: 'b', format: 'csv' }, { now: '2026-11-26 10:00:00' });
  detect.run(db, '2026-11-26 11:00:00');
  assert.ok(health()[0].resolved_at, 'an import closes it');
});

test('addFileAccount marks the bank By file; a SimpleFIN or by-hand bank of the same name is refused; Plaid banks are never a file bank', () => {
  const db = fresh();
  const a = fileAccount(db);
  assert.equal(one(db, 'SELECT provider FROM sq_items WHERE item_id=?', a.item_id).provider, 'file');
  assert.ok(imports.fileBank(db, a.item_id));
  db.exec("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:harbor', 'Harbor', 'me', 'manual')");
  db.exec("INSERT INTO sq_items (item_id, provider) VALUES ('manual:harbor', 'simplefin')");
  assert.throws(() => imports.addFileAccount(db, { name: 'Harbor Checking', institution: 'Harbor' }), /another way/);
  assert.equal(imports.fileBank(db, 'manual:harbor'), null);
  seed(db);
  assert.equal(imports.fileBank(db, 'item1'), null);
});
