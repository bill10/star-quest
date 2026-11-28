// Repeats in a bank by file: one transaction stored two to four times because overlapping CSV exports worded it
// differently (its own text, and the same text with another row's reference appended). Three parts:
//   1. the file shapes tried as the cause: in today's parser each row's name is its own cell, never another row's
//   2. imports.alreadyIn: a file overlapping rows worded differently adds nothing; identical rows in one file stay two
//   3. repeats.js: find, summary, remove (carry the category and rename, idempotent, balances untouched), and
//      Vega's money_repeats tool
// Made-up banks and rows only; scratch folders only: never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as imports from '../server/money/imports.js';
import * as repeats from '../server/money/repeats.js';
import * as budgets from '../server/money/budgets.js';
import { netWorth } from '../server/money/networth.js';
import { accounts } from '../server/money/purse.js';
import { createMoneyTools } from '../server/money/tools.js';

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-repeats-')));
const NOW = '2026-11-20 09:00:00';
const count = (db, acct) => Number(db.prepare('SELECT count(*) AS n FROM transactions WHERE account_id=?').get(acct).n);
const names = (db, acct) => db.prepare('SELECT date, amount, name FROM transactions WHERE account_id=? ORDER BY date, amount, name').all(acct).map(r => [r.date, r.amount, r.name]);

// A store with a bank by file (Wren Bank, made up) and one account in it
function bank(dir = scratch()) {
  const db = store.connect(store.dbPath(dir));
  const acct = imports.addFileAccount(db, { name: 'Wren Everyday', institution: 'Wren Bank' });
  return { db, dir, acct: acct.account_id, item: acct.item_id };
}
const csv = rows => `Date,Description,Amount,Balance\n${rows.map(r => r.join(',')).join('\n')}\n`;
const NEWEST_FIRST = [
  ['11/03/2026', 'TRANSFER TO SAVINGS REF11114 INTERNET BANKING', '-500.00', '2837.80'],
  ['10/05/2026', 'CARD PURCHASE BEAN CART REF11113 CARD', '-4.00', '3337.80'],
  ['10/05/2026', 'CARD PURCHASE BEAN CART REF11113 CARD', '-4.00', '3341.80'],
  ['10/05/2026', 'CARD PURCHASE HARBOR GROCER REF11112 CARD', '-54.20', '3345.80'],
  ['10/02/2026', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED', '2100.00', '3400.00'],
];
// Each name with a fragment appended, as the store holds them
const tailed = (rows, tail) => rows.map(([d, n, a, b]) => [d, `${n} ${tail}`, a, b]);
const commit = (b, text, name = 'wren.csv') => imports.commitImport(b.db, b.item, b.acct, imports.parse(text), { name, sha256: name, format: 'csv' }, { now: NOW });
// What an older importer left: rows with an appended fragment, stored under their own (different) ids
function storeOld(b, rows) {
  const ins = b.db.prepare("INSERT INTO transactions (transaction_id, account_id, date, amount, name, pending, raw_json) VALUES (?,?,?,?,?,0,'[]')");
  for (const r of imports.records(b.acct, imports.parse(csv(rows)))) ins.run(r[0], b.acct, r[1], r[2], r[3]);
}

// --- 1. the cause: file shapes tried --------------------------------------------------------------

// Value: protects=each candidate shape for "another row's reference at the end of a name" was tried against today's
// parser and none moves text between rows; fails_when=a change to frame/columns/infer/pyCsv lets a row's name take a
// cell from another row; why_new=the quest asked for the cause; seam=imports.parse; no_claim=what the older files
// really looked like (no real file was available)
test('the shapes tried as the cause: every parsed name is text from its own row, never another row\'s reference', () => {
  const own = (p, want) => assert.deepEqual(p.rows.map(r => r.name), want);
  // a description split over continuation lines: the continuation has no date and is skipped, not appended anywhere
  let p = imports.parse('Date,Description,Amount\n06/20/2026,CARD PURCHASE BEAN CART,-4.00\n,REF22222 SYSTEM GENERATED,\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED,100.00\n');
  own(p, ['CARD PURCHASE BEAN CART', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED']);
  assert.equal(p.skipped, 1);
  // the description split over two columns (the second unnamed): the named one is read, per row
  own(imports.parse('Date,Description,,Amount\n06/20/2026,CARD PURCHASE BEAN CART,REF22222 SYSTEM GENERATED,-4.00\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL,REF11111 SYSTEM GENERATED,100.00\n'),
    ['CARD PURCHASE BEAN CART', 'ACH DEPOSIT FROM ACME-PAYROLL']);
  // a trailing reference column present on only some rows
  own(imports.parse('Date,Description,Amount,Reference\n06/20/2026,CARD PURCHASE BEAN CART,-4.00,REF22222 SYSTEM GENERATED\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED,100.00\n'),
    ['CARD PURCHASE BEAN CART', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED']);
  // a summary block above the header, one of its lines a reference
  own(imports.parse('Account,Wren Bank\nBeginning balance,400.00\nDescription,REF22222 SYSTEM GENERATED\nDate,Description,Amount\n06/20/2026,CARD PURCHASE BEAN CART,-4.00\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED,100.00\n'),
    ['CARD PURCHASE BEAN CART', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED']);
  // a quoted description over two lines: both lines are the row's own
  own(imports.parse('Date,Description,Amount\n06/20/2026,"CARD PURCHASE BEAN CART\nREF22222 CARD",-4.00\n06/18/2026,"ACH DEPOSIT FROM ACME-PAYROLL\nREF11111 SYSTEM GENERATED",100.00\n'),
    ['CARD PURCHASE BEAN CART REF22222 CARD', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED']);
  // a ragged first row in a headerless file (the newest row carries an extra trailing reference cell): Finnamon's
  // guess takes that cell as the description column, so the other rows read "(no description)", never the newest
  // row's text. A different fault from the one seen, and Finnamon's own behaviour, so left as it is.
  own(imports.parse('06/20/2026,CARD PURCHASE BEAN CART,-4.00,500.00,REF22222 SYSTEM GENERATED\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED,100.00,504.00\n'),
    ['REF22222 SYSTEM GENERATED', '(no description)']);
  // a saved mapping read the same way: one cell per row
  own(imports.parse('Date,Description,Amount,Reference\n06/20/2026,CARD PURCHASE BEAN CART,-4.00,REF22222\n06/18/2026,ACH DEPOSIT FROM ACME-PAYROLL,100.00,REF11111\n', { columns: { date: 0, name: 1, amount: 2 } }),
    ['CARD PURCHASE BEAN CART', 'ACH DEPOSIT FROM ACME-PAYROLL']);
});

// --- 2. overlap on import -------------------------------------------------------------------------

// Value: protects=a file overlapping rows the store holds under a longer (or shorter) wording adds nothing and counts
// them as already in, in the preview and the result; fails_when=the overlap is matched on the id only, or a prefix
// that isn't on a word boundary matches; why_new=the quest; seam=imports.apply, previewImport, commitImport
test('prefix repeats across two files collapse: a file whose rows the store holds with a fragment appended adds nothing', () => {
  const b = bank();
  storeOld(b, tailed(NEWEST_FIRST, 'REF22222 SYSTEM GENERATED'));
  assert.equal(count(b.db, b.acct), 5);
  const pv = imports.previewImport(b.db, b.acct, imports.parse(csv(NEWEST_FIRST)));
  assert.equal(pv.added, 0);
  assert.equal(pv.already, 5);
  assert.ok(pv.rows.every(r => r.already));
  const s = commit(b, csv(NEWEST_FIRST));
  assert.deepEqual([s.added, s.already], [0, 5]);
  assert.equal(count(b.db, b.acct), 5);
  // the other way round: clean rows stored, a file with the fragment appended
  const c = bank();
  commit(c, csv(NEWEST_FIRST));
  const s2 = commit(c, csv(tailed(NEWEST_FIRST, 'REF33333 INTERNET BANKING')), 'older.csv');
  assert.deepEqual([s2.added, s2.already], [0, 5]);
  assert.equal(count(c.db, c.acct), 5);
  // case and spacing aside
  const s3 = commit(c, csv(NEWEST_FIRST.map(([d, n, a, x]) => [d, `${n.toLowerCase()}  REF44444`, a, x])), 'lower.csv');
  assert.equal(s3.added, 0);
});

test('only whole trailing words match, and only on the same date and amount', () => {
  const b = bank();
  commit(b, csv([['10/05/2026', 'CARD PURCHASE BEAN', '-4.00', '100.00']]));
  // "BEAN" + "CART" is a different word, not "BEAN" plus a trailing word
  let s = commit(b, csv([['10/05/2026', 'CARD PURCHASE BEANCART', '-4.00', '96.00']]), 'b.csv');
  assert.equal(s.added, 1);
  // another day, another amount: not the same transaction
  s = commit(b, csv([['10/06/2026', 'CARD PURCHASE BEAN REF1', '-4.00', '92.00'], ['10/05/2026', 'CARD PURCHASE BEAN REF1', '-4.50', '87.50']]), 'c.csv');
  assert.equal(s.added, 2);
});

// Value: protects=two identical rows in one file are two transactions, also when the store holds them worded
// differently; fails_when=one existing row satisfies two file rows, or a store with copies of one transaction swallows a
// genuine second one; why_new=the quest's "be careful" rule; seam=imports.alreadyIn
test('identical rows inside one file stay two transactions, and copies of one transaction never swallow a second', () => {
  const b = bank();
  const coffee = (n, tail = '') => ['10/05/2026', `CARD PURCHASE BEAN CART${tail}`, '-4.00', String(n)];
  let s = commit(b, csv([coffee(96), coffee(92)]));
  assert.equal(s.added, 2, 'two coffees in one file are two');
  assert.equal(commit(b, csv([coffee(96), coffee(92)]), 'again.csv').added, 0, 'the same file again adds nothing');
  // an older file worded them with a fragment: both already in
  s = commit(b, csv([coffee(96, ' REF9'), coffee(92, ' REF9')]), 'old.csv');
  assert.deepEqual([s.added, s.already], [0, 2]);
  // a store holding one coffee three ways (one clean, two tailed) and a file with two coffees: the second is new
  const c = bank();
  commit(c, csv([coffee(96)]));
  storeOld(c, [coffee(96, ' REF2')]);
  storeOld(c, [coffee(96, ' REF3')]);
  s = commit(c, csv([coffee(96), coffee(92)]), 'two.csv');
  assert.deepEqual([s.added, s.already], [1, 1]);
  // a file naming the clean and a tailed wording on one day is two rows: one is the stored row, the other is new
  const d = bank();
  storeOld(d, [coffee(96, ' REF2')]);
  s = commit(d, csv([coffee(96), coffee(92, ' REF5')]), 'mixed.csv');
  assert.deepEqual([s.added, s.already], [1, 1]);
});

test('OFX rows keep their own FITID matching; a CSV of the same days is not merged with them', () => {
  const b = bank();
  const ofx = '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261005<TRNAMT>-4.00<FITID>F1<NAME>CARD PURCHASE BEAN CART</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>';
  imports.commitImport(b.db, b.item, b.acct, imports.parseOfx(ofx), { name: 'a.ofx', sha256: 'o', format: 'ofx' }, { now: NOW });
  const s = commit(b, csv([['10/05/2026', 'CARD PURCHASE BEAN CART REF1', '-4.00', '96.00']]));
  assert.equal(s.added, 1, 'only CSV rows are matched by wording');
});

// Value: protects=the extra words must carry a reference, so generic texts on one day for one amount stay two; fails_when=
// sameRow matches any trailing words; seam=imports.sameRow, alreadyIn, repeats.find
test('extra words without a digit are another transaction: AMAZON and AMAZON PRIME, TRANSFER and TRANSFER TO SAVINGS', () => {
  assert.equal(imports.sameRow('AMAZON', 'AMAZON PRIME'), false);
  assert.equal(imports.sameRow('TRANSFER TO SAVINGS', 'TRANSFER'), false);
  assert.equal(imports.sameRow('ACH FROM ACME REF1', 'ACH FROM ACME REF1 REF22222 SYSTEM GENERATED'), true);
  const b = bank();
  commit(b, csv([['10/05/2026', 'AMAZON', '-9.99', '1'], ['10/05/2026', 'TRANSFER', '-100.00', '1']]));
  const s = commit(b, csv([['10/05/2026', 'AMAZON PRIME', '-9.99', '1'], ['10/05/2026', 'TRANSFER TO SAVINGS', '-100.00', '1']]), 'b.csv');
  assert.equal(s.added, 2);
  assert.deepEqual(repeats.find(b.db), []);
});

// --- 3. the repair --------------------------------------------------------------------------------

// The store the quest describes: one transaction four ways (clean, and three tails from three older files)
function messy() {
  const b = bank();
  commit(b, csv(NEWEST_FIRST));
  for (const t of ['REF22222 SYSTEM GENERATED', 'REF33333 INTERNET BANKING', 'REF44444 SYSTEM GENERATED']) storeOld(b, tailed(NEWEST_FIRST, t));
  return b;
}

// Value: protects=find groups copies by account, date and amount with prefix wordings, keeps as many rows as the most
// repeated wording, the shortest first; summary counts by account and month; fails_when=true repeats are grouped, or
// the clean row is removed; why_new=the quest; seam=repeats.find/summary
test('find and summary: groups by account and month; the shortest wording is kept; two coffees keep two rows', () => {
  const b = messy();
  assert.equal(count(b.db, b.acct), 20);
  const groups = repeats.find(b.db);
  assert.equal(groups.length, 4, 'payroll, grocer, coffee and transfer');
  const coffee = groups.find(g => g.amount === 4);
  assert.equal(coffee.keep.length, 2);
  assert.ok(coffee.keep.every(k => k.name === 'CARD PURCHASE BEAN CART REF11113 CARD'));
  assert.equal(coffee.remove.length, 6);
  const s = repeats.summary(groups);
  assert.deepEqual([s.groups, s.rows], [4, 15]);
  assert.deepEqual(s.by.map(x => [x.month, x.groups, x.rows]), [['2026-10', 3, 12], ['2026-11', 1, 3]]);
  // a bank with only true repeats has none
  const c = bank();
  commit(c, csv([['10/05/2026', 'CARD PURCHASE BEAN CART', '-4.00', '96.00'], ['10/05/2026', 'CARD PURCHASE BEAN CART', '-4.00', '92.00']]));
  assert.deepEqual(repeats.find(c.db), []);
});

// Value: protects=remove takes the backup first, keeps one of each, carries a one-time category edit, a merchant rule's
// category and a rename from a removed copy to the row kept, leaves balances and net worth alone, and a second run finds
// nothing; fails_when=any of those is lost or a run removes more; why_new=the quest; seam=repeats.remove on a real store
test('remove: backup first; a category edit and a rename survive; balances untouched; idempotent', () => {
  const b = messy();
  const id = name => b.db.prepare('SELECT transaction_id FROM transactions WHERE account_id=? AND name=?').get(b.acct, name).transaction_id;
  // the user had set things on the copies, not the clean rows
  budgets.txCategorySet(b.db, id('ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED REF33333 INTERNET BANKING'), 'INCOME_WAGES');
  budgets.categorySet(b.db, 'CARD PURCHASE HARBOR GROCER REF11112 CARD REF22222 SYSTEM GENERATED', 'Groceries');
  budgets.aliasSet(b.db, 'TRANSFER TO SAVINGS REF11114 INTERNET BANKING REF44444 SYSTEM GENERATED', 'To savings');
  const worth = netWorth(b.db).net_worth;
  const balances = b.db.prepare('SELECT count(*) AS n FROM balances').get().n;

  const r = repeats.remove(b.db, b.dir);
  assert.deepEqual([r.groups, r.rows], [4, 15]);
  assert.match(r.backup, /^finnamon-before-repeats-\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d\.db$/);
  assert.ok(existsSync(join(store.moneyDir(b.dir), 'backups', r.backup)));
  assert.equal(count(b.db, b.acct), 5);
  assert.deepEqual(names(b.db, b.acct), [
    ['2026-10-02', -2100, 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED'],
    ['2026-10-05', 4, 'CARD PURCHASE BEAN CART REF11113 CARD'],
    ['2026-10-05', 4, 'CARD PURCHASE BEAN CART REF11113 CARD'],
    ['2026-10-05', 54.2, 'CARD PURCHASE HARBOR GROCER REF11112 CARD'],
    ['2026-11-03', 500, 'TRANSFER TO SAVINGS REF11114 INTERNET BANKING'],
  ]);
  const cat = name => b.db.prepare('SELECT category, display FROM tx_now WHERE account_id=? AND name=?').get(b.acct, name);
  assert.equal(cat('ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED').category, 'INCOME_WAGES', 'the one-time edit moved to the row kept');
  assert.equal(cat('CARD PURCHASE HARBOR GROCER REF11112 CARD').category, 'FOOD_AND_DRINK_GROCERIES', 'the merchant rule\'s category moved too');
  assert.equal(cat('TRANSFER TO SAVINGS REF11114 INTERNET BANKING').display, 'To savings', 'the rename moved');
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM tx_category_override WHERE transaction_id NOT IN (SELECT transaction_id FROM transactions)').get().n, 0, 'no edit left on a removed row');
  assert.equal(netWorth(b.db).net_worth, worth, 'net worth is the balances\', unchanged');
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM balances').get().n, balances);

  // a second removal the same day keeps the first one's backup
  storeOld(b, [['10/02/2026', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED REF66666 CARD', '2100.00', '1']]);
  const second = repeats.remove(b.db, b.dir);
  assert.equal(second.rows, 1);
  assert.notEqual(second.backup, r.backup);
  assert.ok(existsSync(join(store.moneyDir(b.dir), 'backups', r.backup)), 'the first backup is still there');
  const again = repeats.remove(b.db, b.dir);
  assert.deepEqual([again.groups, again.rows, again.backup], [0, 0, null], 'a second run finds nothing and takes no backup');
  assert.equal(count(b.db, b.acct), 5);
  // and the next import of an old overlapping file adds nothing
  assert.equal(commit(b, csv(tailed(NEWEST_FIRST, 'REF55555 CARD')), 'later.csv').added, 0);
});

test('remove never touches a Plaid account, another bank by file, or rows outside the account asked for', () => {
  const b = messy();
  // a Plaid account with the same shape of rows
  b.db.exec("INSERT OR IGNORE INTO owners (owner) VALUES ('me')");
  b.db.exec("INSERT INTO items (item_id, institution, owner) VALUES ('p1','Plaidbank','me')");
  b.db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, owner) VALUES ('pa','p1','Plaid Checking','depository','checking','me')");
  for (const [tid, n] of [['import:aaa', 'X'], ['import:bbb', 'X REF2']]) b.db.prepare("INSERT INTO transactions (transaction_id, account_id, date, amount, name, pending) VALUES (?,?,?,?,?,0)").run(tid, 'pa', '2026-10-01', 5, n);
  const other = imports.addFileAccount(b.db, { name: 'Wren Savings', institution: 'Wren Bank' });
  storeOld({ ...b, acct: other.account_id }, [['10/02/2026', 'INTEREST', '1.00', '1'], ['10/02/2026', 'INTEREST REF7', '1.00', '1']]);
  const r = repeats.remove(b.db, b.dir, { only: b.acct, backup: false });
  assert.equal(r.rows, 15);
  assert.equal(count(b.db, 'pa'), 2);
  assert.equal(count(b.db, other.account_id), 2);
  assert.equal(repeats.find(b.db).length, 1, 'the savings account\'s group is still there');
});

test('a carried rename never becomes a pattern: a kept text with a % keeps no alias', () => {
  const b = bank();
  commit(b, csv([['10/02/2026', 'INTEREST 2.5% APY', '1.00', '1']]));
  storeOld(b, [['10/02/2026', 'INTEREST 2.5% APY REF7', '1.00', '1']]);
  budgets.aliasSet(b.db, 'INTEREST 2.5% APY REF7', 'Interest');
  repeats.remove(b.db, b.dir, { backup: false });
  assert.equal(b.db.prepare("SELECT count(*) AS n FROM merchant_alias WHERE name='INTEREST 2.5% APY'").get().n, 0);
  assert.equal(count(b.db, b.acct), 1);
});

// Value: protects=the modal's bank carries the count only while repeats exist, and the route removes them after a
// backup; fails_when=the count is missing, wrong, or stays after the removal; seam=purse.accounts, repeats.remove
test('the accounts modal\'s bank by file carries its repeat count, gone after the removal', () => {
  const b = messy();
  const wren = () => accounts(b.db).banks.find(x => x.name === 'Wren Bank');
  assert.deepEqual(wren().file.repeats, { groups: 4, rows: 15 });
  assert.deepEqual(wren().file.items, [b.item], 'the logins the route removes from: this bank\'s own');
  repeats.remove(b.db, b.dir, { backup: false });
  assert.deepEqual(wren().file.repeats, { groups: 0, rows: 0 });
});

// Value: protects=Vega's money_repeats: view counts by account and month with examples and removes nothing; remove backs
// up and reports; a non-file account is refused; fails_when=view writes, remove skips the backup, or an answer carries
// a path; seam=createMoneyTools().call
test('money_repeats: view counts and changes nothing; remove backs up and says what it removed', () => {
  const b = messy();
  writeFileSync(join(b.dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  b.db.close();
  const tools = createMoneyTools({ configDir: b.dir });
  assert.ok(tools.tools().some(t => t.name === 'money_repeats'));
  const parse = t => JSON.parse(t.slice(t.indexOf('\n') + 1));
  const v = parse(tools.call('money_repeats', {}));
  assert.deepEqual([v.groups, v.rows], [4, 15]);
  assert.deepEqual(v.by.map(x => [x.account, x.month, x.rows]), [['Wren Everyday', '2026-10', 12], ['Wren Everyday', '2026-11', 3]]);
  assert.equal(v.examples.length, 4);
  assert.match(v.next, /until the user says so/);
  const db = store.connect(store.dbPath(b.dir));
  assert.equal(count(db, b.acct), 20, 'view removed nothing');
  db.close();
  const r = parse(tools.call('money_repeats', { action: 'remove', account: 'Wren Everyday' }));
  assert.deepEqual([r.done, r.removed, r.groups], [true, 15, 4]);
  assert.match(r.backup, /^finnamon-.*\.db, in the money store's backups folder$/);
  assert.ok(!/\/Users|\/private|\/var/.test(JSON.stringify(r)), 'no path in the answer');
  assert.equal(readdirSync(join(store.moneyDir(b.dir), 'backups')).filter(f => f.endsWith('.db')).length, 1);
  assert.equal(parse(tools.call('money_repeats', { action: 'remove' })).removed, 0, 'again: nothing');
  const e = tools.call('money_repeats', { action: 'nuke' });
  assert.match(e.error, /view or remove/);
});

// --- 4. siblings: copies with no bare text, each a different borrowed reference ------------------

const PAY = 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED';
// The rows whose own references the copies borrowed: the newest row of each older export, on other dates
const LENDERS = [
  ['11/01/2026', 'CARD PURCHASE BEAN CART REF22222 SYSTEM GENERATED', '-4.00', '1'],
  ['11/02/2026', 'TRANSFER TO SOMEONE REF33333 INTERNET BANKING', '-50.00', '1'],
  ['11/03/2026', 'CARD PURCHASE HARBOR GROCER REF44444 SYSTEM GENERATED', '-20.00', '1'],
  ['11/04/2026', 'CARD PURCHASE LANTERN BOOKS REF55555 SYSTEM GENERATED', '-12.00', '1'],
];
const SIBS = ['REF22222 SYSTEM GENERATED', 'REF33333 INTERNET BANKING', 'REF44444 SYSTEM GENERATED', 'REF55555 SYSTEM GENERATED']
  .map(t => ['10/02/2026', `${PAY} ${t}`, '2100.00', '1']);
// The quest's store: the payroll four ways, none of them bare, plus the rows the references came from
function sibStore() {
  const b = bank();
  commit(b, csv(LENDERS));
  for (const r of SIBS) storeOld(b, [r]);
  return b;
}

// Value: protects=the four copies with different borrowed references are one transaction, the shortest (first stored)
// kept; fails_when=families joins only prefixes, or the evidence lookup misses the lender rows; why_new=the quest's gap;
// seam=imports.siblings, repeats.find
test('siblings: four copies each with a different borrowed reference collapse to one', () => {
  const b = sibStore();
  const groups = repeats.find(b.db);
  assert.equal(groups.length, 1);
  const [g] = groups;
  assert.equal(g.siblings, true);
  assert.deepEqual(g.keep.map(k => k.name), [SIBS[0][1]], 'all are as long but one: the shortest, on a tie the first stored');
  assert.equal(g.remove.length, 3);
  const r = repeats.remove(b.db, b.dir, { backup: false });
  assert.equal(r.rows, 3);
  assert.equal(b.db.prepare('SELECT count(*) AS n FROM transactions WHERE account_id=? AND amount=-2100').get(b.acct).n, 1);
  assert.deepEqual(repeats.find(b.db), [], 'again: nothing');
  assert.equal(repeats.remove(b.db, b.dir, { backup: false }).rows, 0, 'idempotent');
});

// Value: protects=without the borrowed-reference evidence, same-day same-amount rows that differ only in a reference
// stay separate transactions; fails_when=siblings drops the evidence check; seam=imports.siblings, repeats.find, alreadyIn
test('siblings need evidence: CHECK 101 / CHECK 102 and two Zelle payments stay two; tails nobody lent stay apart', () => {
  const b = bank();
  storeOld(b, [['10/02/2026', 'CHECK 101', '-80.00', '1'], ['10/02/2026', 'CHECK 102', '-80.00', '1'],
    ['10/03/2026', 'ZELLE TO SAM REF1', '-25.00', '1'], ['10/03/2026', 'ZELLE TO SAM REF2', '-25.00', '1']]);
  for (const r of SIBS) storeOld(b, [r]); // the payroll copies, but no row elsewhere carries their references
  assert.deepEqual(repeats.find(b.db), []);
  assert.equal(imports.siblings('CHECK 101', 'CHECK 102', () => false), false);
  assert.equal(imports.siblings('X REF1 REF2 A', 'X REF1 REF3 B', () => true), true);
  assert.equal(imports.siblings('X REF2 A', 'X REF3 B', () => true), false, 'the shared text must hold its own reference');
  assert.equal(imports.siblings('X REF1 REF2 A', 'X REF1 PAID B', () => true), false, 'a remainder must start with a reference');
  assert.equal(imports.siblings('X REF1 REF2 A B C', 'X REF1 REF3 B', () => true), false, 'a fragment is a reference and one or two words');
  assert.equal(imports.siblings('X REF1', 'X REF1 REF3 B', () => true), false, 'a bare copy is sameRow\'s case');
  // one tail lent, the other not: still two
  storeOld(b, [LENDERS[1]]);
  assert.deepEqual(repeats.find(b.db), []);
  // a new file with a third Zelle to Sam is new, and so is a third check
  const s = commit(b, csv([['10/03/2026', 'ZELLE TO SAM REF3', '-25.00', '1'], ['10/02/2026', 'CHECK 103', '-80.00', '1']]), 'z.csv');
  assert.equal(s.added, 2);
});

// Value: protects=a group with a bare copy and siblings is one family, the bare kept; a category edit on a sibling moves
// to it; fails_when=the union splits mixed groups or carry misses sibling rows; seam=repeats.find/remove
test('siblings: a bare copy plus siblings collapses to one, the bare kept, and a category edit is carried', () => {
  const b = sibStore();
  // stored as an older importer left them (an import now sees the bare row as already in)
  storeOld(b, [['10/02/2026', PAY, '2100.00', '1'], ['10/02/2026', 'CHECK 101', '-80.00', '1'], ['10/02/2026', 'CHECK 102', '-80.00', '1']]);
  const id = name => b.db.prepare('SELECT transaction_id FROM transactions WHERE account_id=? AND name=?').get(b.acct, name).transaction_id;
  budgets.txCategorySet(b.db, id(SIBS[2][1]), 'INCOME_WAGES');
  const groups = repeats.find(b.db);
  assert.equal(groups.length, 1, 'the checks are not a group');
  assert.deepEqual(groups[0].keep.map(k => k.name), [PAY]);
  assert.equal(groups[0].siblings, false, 'a bare copy is there');
  assert.equal(repeats.remove(b.db, b.dir, { backup: false }).rows, 4);
  assert.equal(b.db.prepare('SELECT category FROM tx_now WHERE account_id=? AND name=?').get(b.acct, PAY).category, 'INCOME_WAGES');
  assert.equal(count(b.db, b.acct), LENDERS.length + 3);
});

// Value: protects=a future overlapping file whose payroll row carries yet another borrowed reference is already in,
// whether the evidence is in the store or in the file's own rows; fails_when=alreadyIn matches prefixes only;
// seam=imports.alreadyIn via commitImport
test('siblings on import: a fifth wording with another borrowed reference counts as already in', () => {
  const b = sibStore();
  repeats.remove(b.db, b.dir, { backup: false });
  const before = count(b.db, b.acct);
  // the file's own newest row lends the reference
  const s = commit(b, csv([['11/20/2026', 'CARD PURCHASE TIDE CAFE REF66666 INTERNET BANKING', '-6.00', '1'],
    ['10/02/2026', `${PAY} REF66666 INTERNET BANKING`, '2100.00', '1']]), 'fifth.csv');
  assert.deepEqual([s.added, s.already], [1, 1]);
  assert.equal(count(b.db, b.acct), before + 1);
  // the stored rows lend it (REF33333 is a lender's own): already in too
  const p = imports.previewImport(b.db, b.acct, imports.parse(csv([['10/02/2026', `${PAY} REF33333 INTERNET BANKING`, '2100.00', '1']])));
  assert.equal(p.already, 1);
  // a reference nobody holds: a new transaction
  const q = imports.previewImport(b.db, b.acct, imports.parse(csv([['10/02/2026', `${PAY} REF77777 CARD`, '2100.00', '1']])));
  assert.equal(q.added, 1);
});

// Value: protects=Vega's view shows a sibling-only group among its examples when any exist; fails_when=examples are
// only the first five and the sibling groups come later; seam=money_repeats view
test('money_repeats view: a sibling-only group is among the examples', () => {
  const b = messy(); // four prefix groups in October and November
  for (let d = 10; d <= 13; d++) storeOld(b, [[`09/${d}/2026`, `RENT ${d} PAID`, '-9.00', '1'], [`09/${d}/2026`, `RENT ${d} PAID REF9${d} X`, '-9.00', '1']]);
  commit(b, csv(LENDERS), 'lenders.csv');
  for (const r of SIBS.slice(0, 2)) storeOld(b, [[r[0].replace('10/02', '12/02'), r[1], r[2], r[3]]]);
  writeFileSync(join(b.dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  b.db.close();
  const tools = createMoneyTools({ configDir: b.dir });
  const v = JSON.parse((t => t.slice(t.indexOf('\n') + 1))(tools.call('money_repeats', {})));
  assert.equal(v.groups, 9);
  assert.equal(v.examples.length, 5);
  assert.ok(v.examples.some(e => e.date === '2026-12-02' && e.remove.length === 1), 'the sibling group is shown');
});

// Value: protects=numbers that recur on other rows (card last-4s, account numbers) are not borrowed references, and two
// real rows whose own references were lent elsewhere stay two; fails_when=the evidence is any digit word seen elsewhere,
// or the shared text needn't hold its own reference; why_new=the review of this change; seam=imports.siblings via find/alreadyIn
test('siblings: recurring card and account numbers, and two real lender rows, are never joined', () => {
  const b = bank();
  // card and account numbers on many rows, other days and amounts
  storeOld(b, [['09/01/2026', 'DEBIT CARD 1234 STARBUCKS', '-3.00', '1'], ['09/02/2026', 'DEBIT CARD 5678 SHELL', '-40.00', '1'],
    ['09/03/2026', 'PAYMENT TO CREDIT CARD 4321 ONLINE', '-100.00', '1'], ['09/04/2026', 'PAYMENT TO CREDIT CARD 8765 ONLINE', '-90.00', '1'],
    ['09/05/2026', 'ONLINE TRANSFER TO 1111', '-10.00', '1'], ['09/06/2026', 'ONLINE TRANSFER TO 2222', '-20.00', '1'], ['09/07/2026', 'ONLINE TRANSFER TO 3333', '-30.00', '1']]);
  // the same numbers on one day for one amount: different transactions
  storeOld(b, [['10/02/2026', 'DEBIT CARD 1234 STARBUCKS', '-4.50', '1'], ['10/02/2026', 'DEBIT CARD 5678 SHELL', '-4.50', '1'],
    ['10/03/2026', 'PAYMENT TO CREDIT CARD 4321 ONLINE', '-50.00', '1'], ['10/03/2026', 'PAYMENT TO CREDIT CARD 8765 ONLINE', '-50.00', '1'],
    ['10/04/2026', 'ONLINE TRANSFER TO 1111', '-25.00', '1'], ['10/04/2026', 'ONLINE TRANSFER TO 2222', '-25.00', '1']]);
  // two real coffees, each the newest row of an older export, their references appended to rows on other days
  storeOld(b, [['10/05/2026', 'CARD PURCHASE BEAN CART REF22222 CARD', '-4.00', '1'], ['10/05/2026', 'CARD PURCHASE BEAN CART REF22223 CARD', '-4.00', '1'],
    ['09/20/2026', 'ACH DEPOSIT FROM ACME-PAYROLL REF11111 SYSTEM GENERATED REF22222 CARD', '2100.00', '1'],
    ['09/21/2026', 'ACH DEPOSIT FROM ACME-PAYROLL REF11112 SYSTEM GENERATED REF22223 CARD', '2100.00', '1']]);
  assert.deepEqual(repeats.find(b.db), []);
  const s = commit(b, csv([['10/04/2026', 'ONLINE TRANSFER TO 3333', '-25.00', '1'], ['10/02/2026', 'DEBIT CARD 9999 SHELL', '-4.50', '1']]), 'more.csv');
  assert.equal(s.added, 2, 'a third transfer and another card purchase are new');
});
