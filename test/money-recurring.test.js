// Recurring streams worked out from the stored transactions (server/money/recurring.js), in place of Plaid's paid
// /transactions/recurring/get. Made-up household and merchants only; scratch folders only (never ~/.star-quest or
// ~/.finnamon). The dates are relative to today, because money_recurring and budgets.STREAM_ENDED read the real clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as detect from '../server/money/detect.js';
import * as budgets from '../server/money/budgets.js';
import * as recurring from '../server/money/recurring.js';
import * as timer from '../server/money/timer.js';
import * as imports from '../server/money/imports.js';
import { createMoneyTools } from '../server/money/tools.js';

// --- dates ---------------------------------------------------------------------------------------
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const local = new Date();
const TODAY = new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
const days = k => iso(new Date(TODAY.getTime() + k * 864e5));
function months(k, from = TODAY) { // k months on (negative: back), clamped to the month's end
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + k, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(from.getUTCDate(), last)));
}
const AS_OF = `${iso(TODAY)} 12:00:00`;

// --- the store -------------------------------------------------------------------------------------
function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-recurring-')));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  const db = store.connect(store.dbPath(dir));
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('sam', 111, 'Sam')");
  db.prepare("INSERT INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at, created_at) VALUES ('item1','ins_1','Harbor Bank','sam',?,?,?)")
    .run(`${days(-1500)} 00:00:00`, AS_OF, `${days(-1500)} 00:00:00`);
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk','item1','Harbor Checking','depository','checking','1111','sam')");
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc','item1','Harbor Card','credit','credit card','2222','sam')");
  return { dir, db, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}
let seq = 0;
const txn = (db, account, date, amount, name, merchant = null, entity = null, cat = ['GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE']) => db.prepare(
  'INSERT INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, merchant_entity_id, pfc_primary, pfc_detailed, pfc_confidence, pending, raw_json) '
  + "VALUES (?,?,?,?,?,?,?,?,?,'HIGH',0,'{}')").run(`t${++seq}`, account, date, amount, name, merchant, entity, cat[0], cat[1]);
const TV = ['ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES'];

// The household's history: every case the detector must get right
const STREAMLY_LAST = days(-2);
function household(db) {
  // a monthly subscription, 12.99 for eight months, then 14.99 (two days ago)
  const last = new Date(`${STREAMLY_LAST}T00:00:00Z`);
  for (let k = 8; k >= 1; k--) txn(db, 'cc', iso(months(-k, last)), 12.99, 'STREAMLY.TV', 'Streamly', null, TV);
  txn(db, 'cc', STREAMLY_LAST, 14.99, 'STREAMLY.TV', 'Streamly', null, TV);
  // a yearly charge, three years running (a few days' drift), the last two months ago
  const y = months(-2);
  for (const [k, drift, amt] of [[-24, 3, 18], [-12, -2, 18], [0, 0, 20]]) txn(db, 'cc', days((months(k, y) - TODAY) / 864e5 + drift), amt, 'NORTHWIND DOMAINS', 'Northwind Domains', 'ent_northwind');
  // a biweekly paycheck (money in), one a day early for a holiday
  for (let k = 10; k >= 0; k--) txn(db, 'chk', days(-3 - 14 * k - (k === 4 ? 1 : 0)), -2100, 'ACME WIDGETS PAYROLL', null, null, ['INCOME', 'INCOME_WAGES']);
  // an irregular merchant: nothing regular about it
  let d = -200;
  for (const [gap, amt] of [[3, 4.5], [9, 5.25], [1, 4.75], [15, 6], [6, 4.5], [22, 5], [2, 5.5], [11, 4.25], [5, 6.25], [30, 5], [4, 4.75], [17, 5.5]]) txn(db, 'cc', days(d += gap), amt, 'CORNER CAFE', 'Corner Cafe');
  // a cancelled subscription: six charges, the last five months ago
  for (let k = 10; k >= 5; k--) txn(db, 'cc', iso(months(-k, new Date(`${days(-3)}T00:00:00Z`))), 30, 'FITBOX MONTHLY', 'FitBox');
  // near-duplicate merchants: one merchant worded two ways (one stream), and two merchants that read alike (two streams)
  for (let k = 6; k >= 0; k--) txn(db, 'chk', iso(months(-k, new Date(`${days(-6)}T00:00:00Z`))), 9.99, k % 2 ? 'SPOTLIGHT MUSIC #1234 NY' : 'Spotlight Music 5678');
  for (let k = 5; k >= 0; k--) txn(db, 'chk', iso(months(-k, new Date(`${days(-9)}T00:00:00Z`))), 40, 'ACME GYM');
  for (let k = 5; k >= 0; k--) txn(db, 'chk', iso(months(-k, new Date(`${days(-11)}T00:00:00Z`))), 25, 'ACME GYM KIDS CLUB');
}
const streams = db => db.prepare('SELECT * FROM recurring ORDER BY merchant_name, description').all();
const byName = db => Object.fromEntries(streams(db).map(r => [r.merchant_name ?? r.description, r]));

// Value: protects=the detection rules; fails_when=a regular stream is missed, an irregular one is found, a cancelled one stays active, or near-duplicates split or merge wrongly; why_new=recurring.js is new; seam=refresh on a real store; no_claim=Plaid's own detection
test('the streams: monthly with a price change, yearly, a biweekly paycheck, a cancelled one, near-duplicates; not the irregular cafe', () => {
  const { db, cleanup } = setup();
  try {
    household(db);
    const r = recurring.refresh(db, AS_OF);
    const s = byName(db);
    assert.deepEqual(Object.keys(s).sort(), ['ACME GYM', 'ACME GYM KIDS CLUB', 'ACME WIDGETS PAYROLL', 'FitBox', 'Northwind Domains', 'Spotlight Music 5678', 'Streamly'], 'the cafe is not a stream; Spotlight is one');
    assert.deepEqual([r.streams, r.active], [7, 6]);
    const st = s.Streamly;
    assert.deepEqual([st.direction, st.frequency, st.last_amount, st.last_date, st.status, st.is_active, st.account_id], ['outflow', 'MONTHLY', 14.99, STREAMLY_LAST, 'MATURE', 1, 'cc']);
    assert.equal(st.avg_amount, Math.round(((12.99 * 8 + 14.99) / 9) * 100) / 100);
    assert.equal(st.predicted_next_date, iso(months(1, new Date(`${STREAMLY_LAST}T00:00:00Z`))));
    assert.match(st.stream_id, /^sq:[0-9a-f]{20}$/);
    assert.deepEqual([s['Northwind Domains'].frequency, s['Northwind Domains'].merchant_entity_id, s['Northwind Domains'].last_amount], ['ANNUALLY', 'ent_northwind', 20]);
    const pay = s['ACME WIDGETS PAYROLL'];
    assert.deepEqual([pay.direction, pay.frequency, pay.last_amount, pay.is_active, pay.first_date], ['inflow', 'BIWEEKLY', -2100, 1, days(-143)]);
    assert.deepEqual([s.FitBox.is_active, s.FitBox.status, s.FitBox.frequency], [0, 'TOMBSTONED', 'MONTHLY']);
    assert.deepEqual([s['Spotlight Music 5678'].frequency, s['Spotlight Music 5678'].first_date], ['MONTHLY', iso(months(-6, new Date(`${days(-6)}T00:00:00Z`)))]);
    assert.notEqual(s['ACME GYM'].stream_id, s['ACME GYM KIDS CLUB'].stream_id);

    // the same transactions, the same streams and ids; first_seen_at never moves
    const before = streams(db);
    recurring.refresh(db, `${days(1)} 12:00:00`);
    assert.deepEqual(streams(db).map(x => [x.stream_id, x.first_seen_at]), before.map(x => [x.stream_id, x.first_seen_at]));
  } finally { cleanup(); }
});

// Value: protects=the frequency table's edges; fails_when=weekly, semi-monthly or quarterly is misread, two charges a year apart count as yearly, or a big jump stays one stream; why_new=new; seam=streamOf; no_claim=none
test('weekly, semi-monthly, quarterly and the minimum count', () => {
  const at = n => ({ day: n, amount: 10 });
  const asOf = 20000;
  assert.equal(recurring.streamOf([at(19958), at(19965), at(19972), at(19979), at(19987)], asOf).frequency, 'WEEKLY');
  // the 1st and the 15th
  const semi = ['2026-07-01', '2026-07-15', '2026-08-01', '2026-08-14', '2026-09-01', '2026-09-15'].map(d => ({ day: Date.parse(d) / 864e5, amount: 1500 }));
  const s = recurring.streamOf(semi, Date.parse('2026-09-20') / 864e5);
  assert.deepEqual([s.frequency, s.predicted_next_date, s.active], ['SEMI_MONTHLY', '2026-10-01', true]);
  const q = ['2026-01-10', '2026-04-12', '2026-07-09', '2026-10-10'].map(d => ({ day: Date.parse(d) / 864e5, amount: 80 }));
  assert.equal(recurring.streamOf(q, Date.parse('2026-11-01') / 864e5).frequency, 'QUARTERLY');
  const two = ['2025-03-01', '2026-03-02'].map(d => ({ day: Date.parse(d) / 864e5, amount: 99 }));
  assert.equal(recurring.streamOf(two, Date.parse('2026-04-01') / 864e5), null, 'two yearly charges are not enough');
  const jump = ['2026-06-05', '2026-07-05', '2026-08-05'].map((d, i) => ({ day: Date.parse(d) / 864e5, amount: i === 2 ? 40 : 10 }));
  assert.equal(recurring.streamOf(jump, Date.parse('2026-08-10') / 864e5), null, 'a charge four times the size is not the same bill');
  // a skipped month inside a run is allowed; a one-off purchase after the last bill does not hide it
  const skip = ['2026-03-05', '2026-04-05', '2026-06-05', '2026-07-05'].map(d => ({ day: Date.parse(d) / 864e5, amount: 10 }));
  assert.equal(recurring.streamOf(skip, Date.parse('2026-07-10') / 864e5).count, 4);
  const extra = [...skip, { day: Date.parse('2026-07-09') / 864e5, amount: 63 }];
  assert.equal(recurring.streamOf(extra, Date.parse('2026-07-10') / 864e5).last_date, '2026-07-05');
  // a one-off charge of about the bill's size, off its day, between two bills: passed over, the bill stays monthly
  const stray = ['2026-03-05', '2026-04-05', '2026-04-20', '2026-05-05', '2026-06-05'].map(d => ({ day: Date.parse(d) / 864e5, amount: 10 }));
  const m = recurring.streamOf(stray, Date.parse('2026-06-06') / 864e5);
  assert.deepEqual([m.frequency, m.last_date, m.predicted_next_date, m.count], ['MONTHLY', '2026-06-05', '2026-07-05', 4]);
  assert.equal(recurring.merchantKey('NETFLIX.COM 866-555-0100 CA'), recurring.merchantKey('Netflix.com #4821'));
  assert.notEqual(recurring.merchantKey('BP #1234 SPRINGFIELD'), recurring.merchantKey('QT 55 SPRINGFIELD'), 'the leading short word is the merchant');
  assert.equal(recurring.merchantKey('電気  料金'), '電気 料金', 'never an empty key');
  assert.notEqual(recurring.merchantKey('電気'), recurring.merchantKey('ガス'));
  assert.notEqual(recurring.merchantKey('Acme Gym'), recurring.merchantKey('Acme Gym Kids'));
});

// Value: protects=the readers; fails_when=money_recurring lists the wrong streams, new_recurring is silent or fires twice, recurring_price misses the price change, or budget pace counts a bill twice; why_new=the streams come from here now; seam=the real tools module, detect.runOne on the copied detectors, budgets.budgetList; no_claim=the Bulletin's wording (unchanged)
test('the readers: money_recurring, new_recurring once, recurring_price on the change, budget pace counts the bill once', () => {
  const { dir, db, cleanup } = setup();
  try {
    household(db);
    recurring.refresh(db, AS_OF);
    const money = createMoneyTools({ configDir: dir });
    const answer = r => (typeof r === 'string' ? JSON.parse(r.slice(r.indexOf('\n') + 1)) : r);
    const live = answer(money.call('money_recurring', {}));
    assert.deepEqual(live.recurring.map(r => r.merchant).sort(), ['ACME GYM', 'ACME GYM KIDS CLUB', 'Northwind Domains', 'Spotlight Music 5678', 'Streamly'], 'outflows only; the paycheck and the ended one are not bills');
    assert.deepEqual([live.active, live.ended], [5, 1]);
    const streamly = live.recurring.find(r => r.merchant === 'Streamly');
    assert.deepEqual([streamly.every, streamly.amount, streamly.last], ['monthly', 14.99, STREAMLY_LAST]);
    assert.ok(answer(money.call('money_recurring', { include_ended: true })).recurring.some(r => r.merchant === 'FitBox' && r.ended));

    const rule = name => detect.detectors().find(f => f.endsWith(`/${name}.sql`));
    const alerts = kind => db.prepare('SELECT key, payload_json FROM alerts WHERE kind=? ORDER BY id').all(kind).map(r => ({ key: r.key, ...JSON.parse(r.payload_json) }));
    // the first refresh is the switch-over: nothing reads as new
    detect.runOne(db, rule('new_recurring'), AS_OF);
    assert.deepEqual(alerts('new_recurring'), []);
    // the price change, on the charge two days ago
    detect.runOne(db, rule('recurring_price'), AS_OF);
    const price = alerts('recurring_price');
    assert.deepEqual(price.map(p => [p.merchant, p.old_amount, p.amount, p.date]), [['Streamly', 12.99, 14.99, STREAMLY_LAST]]);
    // a new subscription: its third charge makes it a stream, and new_recurring says so once
    for (const k of [-60, -30, -1]) txn(db, 'cc', days(k), 7.5, 'PIXEL CLOUD STORAGE', 'Pixel Cloud');
    recurring.refresh(db, AS_OF);
    for (let i = 0; i < 2; i++) { detect.runOne(db, rule('new_recurring'), AS_OF); recurring.refresh(db, AS_OF); }
    const fresh = alerts('new_recurring');
    assert.deepEqual(fresh.map(a => [a.merchant, a.amount, a.frequency]), [['Pixel Cloud', 7.5, 'MONTHLY']]);
    assert.equal(fresh[0].key, `recurring:${byName(db)['Pixel Cloud'].stream_id}`);
    // a cancelled subscription never reads as skipped
    detect.runOne(db, rule('recurring_changed'), AS_OF);
    assert.ok(!alerts('anomaly:recurring_changed').some(a => a.merchant === 'FitBox'));

    // budget pace: the bill counts once and is never projected; the rest is
    budgets.budgetSet(db, 'shows', 40, { categories: 'ENTERTAINMENT_TV_AND_MOVIES' });
    txn(db, 'cc', STREAMLY_LAST, 6, 'MOVIE RENTAL', 'Reel Rentals', null, TV);
    const b = budgets.budgetList(db, `${STREAMLY_LAST} 23:00:00`)[0];
    assert.deepEqual([b.spent, b.recurring], [20.99, 14.99]);
  } finally { cleanup(); }
});

// Value: protects=the switch from Plaid's streams; fails_when=a Plaid stream survives (shown twice), a carried stream announces itself again, or an "I cancelled it" rule is lost; why_new=new; seam=refresh on a store holding Plaid rows; no_claim=none
test('Plaid\'s old streams are replaced: first_seen_at and suppressions carried to the local stream, the rest deleted', () => {
  const { db, cleanup } = setup();
  try {
    household(db);
    const ins = db.prepare('INSERT INTO recurring (stream_id, account_id, direction, merchant_entity_id, merchant_name, description, frequency, avg_amount, last_amount, first_date, last_date, predicted_next_date, status, is_active, first_seen_at) '
      + "VALUES (?,?,?,?,?,?,'MONTHLY',?,?,?,?,?,'MATURE',1,?)");
    ins.run('PlaidStreamA1', 'cc', 'outflow', null, 'Streamly', 'STREAMLY.TV', 12.99, 12.99, days(-200), days(-32), days(-2), '2025-01-01 09:00:00');
    ins.run('PlaidStreamB2', 'cc', 'outflow', null, 'Lost Magazine', 'LOST MAG', 5, 5, days(-300), days(-100), days(-70), '2025-02-01 09:00:00');
    db.prepare("INSERT INTO suppressions (kind, canonical, stream_id, created_at) VALUES ('anomaly:recurring_changed', 'Streamly', 'PlaidStreamA1', ?)").run(AS_OF);
    const r = recurring.refresh(db, AS_OF);
    assert.deepEqual([r.plaid_replaced, r.carried], [2, 1]);
    assert.equal(db.prepare("SELECT count(*) n FROM recurring WHERE stream_id NOT LIKE 'sq:%'").get().n, 0);
    const s = byName(db);
    assert.equal(s.Streamly.first_seen_at, '2025-01-01 09:00:00', 'the oldest first_seen_at');
    assert.equal(db.prepare('SELECT stream_id FROM suppressions').get().stream_id, s.Streamly.stream_id);
    assert.equal(s['ACME GYM'].first_seen_at, `${s['ACME GYM'].first_date} 00:00:00`, 'a stream Plaid never had counts as seen since its first charge');
    assert.equal(db.prepare("SELECT count(*) n FROM recurring WHERE merchant_name='Streamly'").get().n, 1, 'shown once');
    // a merchant alias added later changes the stream's id: the new one keeps first_seen_at and the "I cancelled it"
    const gym = s['ACME GYM'];
    db.prepare("INSERT INTO suppressions (kind, canonical, stream_id, created_at) VALUES ('anomaly:recurring_changed', 'ACME GYM', ?, ?)").run(gym.stream_id, AS_OF);
    db.prepare("INSERT INTO merchant_alias (name, canonical, created_at) VALUES ('ACME GYM', 'Acme Fitness', ?)").run(`${days(-1)} 00:00:00`);
    assert.equal(recurring.refresh(db, AS_OF).carried, 1);
    const moved = db.prepare("SELECT * FROM recurring WHERE description='ACME GYM'").get();
    assert.notEqual(moved.stream_id, gym.stream_id);
    assert.equal(moved.first_seen_at, gym.first_seen_at);
    assert.deepEqual(Object.values(db.prepare("SELECT stream_id, canonical FROM suppressions WHERE kind='anomaly:recurring_changed' AND canonical<>'Streamly'").get()), [moved.stream_id, 'ACME GYM']);
    // a Plaid stream's suppression naming its merchant follows the heir's merchant
    db.exec("DELETE FROM recurring WHERE merchant_name='Streamly'");
    db.prepare("INSERT INTO recurring (stream_id, account_id, direction, merchant_name, description, frequency, first_seen_at, status) VALUES ('PlaidStreamC3','cc','outflow','STREAMLY INC','STREAMLY.TV','MONTHLY','2025-01-01 09:00:00','MATURE')").run();
    db.prepare("INSERT INTO suppressions (kind, canonical, stream_id, created_at) VALUES ('anomaly:recurring_changed', 'STREAMLY INC', 'PlaidStreamC3', ?)").run(AS_OF);
    recurring.refresh(db, AS_OF);
    const heir = byName(db).Streamly;
    assert.deepEqual(Object.values(db.prepare("SELECT stream_id, canonical FROM suppressions WHERE id=(SELECT max(id) FROM suppressions)").get()), [heir.stream_id, 'Streamly']);
    // refreshIfStale: nothing to do now; a Plaid row coming back (an old backup) or a day passing runs it again
    assert.equal(recurring.refreshIfStale(db, AS_OF), null);
    assert.notEqual(recurring.refreshIfStale(db, `${days(2)} 12:00:00`), null);
  } finally { cleanup(); }
});

// Value: protects=running after every count and after a file import, for banks by file too; fails_when=the cycle or an import leaves the table stale; why_new=new; seam=timer.cycle with no Plaid bank, imports.commitImport; no_claim=the startup run (createMoneyTimer.ensure, same refreshIfStale)
test('the count and a file import both work the streams out, for a bank by file too', async () => {
  const { dir, db, cleanup } = setup();
  try {
    db.exec("PRAGMA foreign_keys=OFF; DELETE FROM accounts; DELETE FROM items; PRAGMA foreign_keys=ON");
    db.exec("INSERT INTO items (item_id, institution, owner, source, created_at) VALUES ('import:harbor', 'Harbor Bank', 'sam', 'manual', '2024-01-01 00:00:00')");
    db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('fchk','import:harbor','Harbor Checking','depository','checking','3333','sam')");
    for (let k = 4; k >= 0; k--) txn(db, 'fchk', iso(months(-k, new Date(`${days(-4)}T00:00:00Z`))), 55, 'CITY WATER UTILITY');
    const res = await timer.cycle(db, { configDir: dir, plaid: { env: 'sandbox', post: () => { throw new Error('no Plaid call'); } } });
    assert.equal(res.error, null);
    assert.deepEqual(streams(db).map(s => [s.description, s.frequency]), [['CITY WATER UTILITY', 'MONTHLY']]);

    const csv = ['Date,Description,Amount', ...[3, 2, 1].map(k => `${iso(months(-k, new Date(`${days(-8)}T00:00:00Z`)))},HILLTOP INTERNET,-60.00`)].join('\n');
    const s = imports.commitImport(db, 'import:harbor', 'fchk', imports.parse(csv), { name: 'harbor.csv', sha256: 'x', format: 'csv' });
    assert.equal(s.added, 3);
    assert.deepEqual(streams(db).map(x => x.description).sort(), ['CITY WATER UTILITY', 'HILLTOP INTERNET']);
  } finally { cleanup(); }
});

// A bill that moved to another account or card: the household paid it from checking …1111, then from …2222; a card
// bill went from card …3333 to card …4444. Made-up payees and amounts.
function moves(db) {
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk2','item1','Harbor Joint Checking','depository','checking','2222','sam')");
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc3','item1','Harbor Rewards','credit','credit card','3333','sam')");
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc4','item1','Harbor Travel','credit','credit card','4444','sam')");
  const on = (from, k) => iso(months(-k, new Date(`${days(from)}T00:00:00Z`)));
  // a monthly Zelle from …1111 for eight months, then from …2222 (eleven days ago); a new Conf# and memo every time
  for (let k = 8; k >= 1; k--) txn(db, 'chk', on(-11, k), 221.02, `Zelle payment to Pat Lee Conf# Q${k}X7${k}K; rent ${k}`);
  txn(db, 'chk2', days(-11), 221.02, 'ZELLE PAYMENT TO PAT LEE CONF# M4N8P2', 'Zelle'); // the bank names the merchant just "Zelle"
  // an insurer on card …3333 for six months, then on card …4444 (nine days ago)
  for (let k = 6; k >= 1; k--) txn(db, 'cc3', on(-9, k), 227.31, 'HARBORLINE INSURANCE 800-555-0199', 'Harborline Insurance');
  txn(db, 'cc4', days(-9), 227.31, 'HARBORLINE INS #5521', 'Harborline Insurance');
  // a real skip: internet on …1111, nothing this month, anywhere
  for (let k = 6; k >= 1; k--) txn(db, 'chk', on(-10, k), 60, 'BRIGHTWAVE INTERNET');
  // a near-match that is not one: a Zelle of the same amount to someone else, from …2222, the day it was due
  for (let k = 6; k >= 1; k--) txn(db, 'chk', on(-12, k), 150, `Zelle payment to Jordan Kim Conf# J${k}Z; lessons`, 'Zelle');
  txn(db, 'chk2', days(-12), 150, 'Zelle payment to Casey Park Conf# C9Z; lessons', 'Zelle');
}

// Value: protects=recurring_changed's "skipped"; fails_when=a bill paid from another account or card reads as skipped, shows twice, loses first_seen_at, a real skip goes quiet, or another payee of the same amount counts as the bill; why_new=the household's own moves were flagged; seam=refresh on a real store, then the copied recurring_changed and new_recurring detectors and money_recurring; no_claim=Plaid's streams
test('a bill that moved to another account or card is not skipped; a real skip, and another payee of the same amount, still are', () => {
  const { dir, db, cleanup } = setup();
  try {
    moves(db);
    // before the move: the streams on the old accounts
    recurring.refresh(db, `${days(-15)} 12:00:00`);
    const before = Object.fromEntries(streams(db).map(r => [r.account_id + ':' + (r.merchant_name ?? r.description).slice(0, 18), r]));
    const zelle = Object.values(before).find(r => r.account_id === 'chk' && /pat lee/i.test(r.description));
    const ins = Object.values(before).find(r => r.merchant_name === 'Harborline Insurance');
    assert.ok(zelle && ins, 'both streams found before the move');
    assert.equal(ins.account_id, 'cc3');

    // an "I cancelled it" made from an alert on the old account
    db.prepare("INSERT INTO suppressions (kind, canonical, account_id, stream_id, created_at) VALUES ('anomaly:recurring_changed', NULL, 'cc3', ?, ?)").run(ins.stream_id, AS_OF);

    recurring.refresh(db, AS_OF);
    const all = streams(db);
    assert.equal(db.prepare('SELECT account_id FROM suppressions WHERE stream_id=?').get(ins.stream_id).account_id, 'cc4', 'the suppression moves with its stream');
    const pat = all.filter(r => /pat lee/i.test(r.description));
    assert.equal(pat.length, 1, 'the Zelle is one stream');
    assert.deepEqual([pat[0].stream_id, pat[0].account_id, pat[0].is_active, pat[0].last_date, pat[0].frequency, pat[0].first_seen_at],
      [zelle.stream_id, 'chk2', 1, days(-11), 'MONTHLY', zelle.first_seen_at], 'on the new account, the same stream, still seen since its start');
    assert.equal(pat[0].merchant_name, null, 'a bank\'s bare "Zelle" is no merchant: the description names the payee');
    assert.equal(pat[0].predicted_next_date, iso(months(1, new Date(`${days(-11)}T00:00:00Z`))));
    const hl = all.filter(r => r.merchant_name === 'Harborline Insurance');
    assert.deepEqual(hl.map(r => [r.stream_id, r.account_id, r.is_active, r.last_date, r.first_seen_at]), [[ins.stream_id, 'cc4', 1, days(-9), ins.first_seen_at]]);
    assert.ok(!all.some(r => /casey park/i.test(r.description)), 'one Zelle to someone else is not a stream');

    const rule = name => detect.detectors().find(f => f.endsWith(`/${name}.sql`));
    const alerts = kind => db.prepare('SELECT payload_json FROM alerts WHERE kind=? ORDER BY id').all(kind).map(r => JSON.parse(r.payload_json));
    detect.runOne(db, rule('recurring_changed'), AS_OF);
    const skipped = alerts('anomaly:recurring_changed');
    assert.deepEqual(skipped.map(a => [a.change, a.mask, a.last_amount]).sort(), [['skipped', '1111', 150], ['skipped', '1111', 60]],
      'the internet bill and Jordan Kim skipped; Pat Lee and the insurer moved');
    assert.ok(skipped.some(a => a.merchant === 'BRIGHTWAVE INTERNET'));
    assert.ok(skipped.some(a => /jordan kim/i.test(a.merchant)));
    detect.runOne(db, rule('new_recurring'), AS_OF);
    assert.deepEqual(alerts('new_recurring'), [], 'a moved bill is not a new one');

    const money = createMoneyTools({ configDir: dir });
    const answer = r => (typeof r === 'string' ? JSON.parse(r.slice(r.indexOf('\n') + 1)) : r);
    const shown = answer(money.call('money_recurring', { include_ended: true })).recurring;
    assert.equal(shown.filter(r => /pat lee/i.test(r.merchant)).length, 1, 'shown once');
    assert.equal(shown.filter(r => r.merchant === 'Harborline Insurance').length, 1, 'shown once');

    // the same again: nothing moves back
    recurring.refresh(db, `${days(1)} 12:00:00`);
    assert.deepEqual(streams(db).map(r => [r.stream_id, r.account_id, r.first_seen_at]), all.map(r => [r.stream_id, r.account_id, r.first_seen_at]));
  } finally { cleanup(); }
});

// Value: protects=the Zelle payee as the merchant; fails_when=two payees share a key, or the Conf#/memo/case splits one; why_new=new; seam=merchantKey; no_claim=other banks' wording beyond these
test('a Zelle line is its payee: the Conf# and memo left out, short names kept', () => {
  const k = recurring.merchantKey;
  assert.equal(k('Zelle payment to Pat Lee Conf# A1B2C3; rent'), 'zelle pat lee');
  assert.equal(k('ZELLE PAYMENT TO PAT LEE CONF# Z9Y8'), 'zelle pat lee');
  assert.equal(k('Zelle to Pat Lee Memo: October'), 'zelle pat lee');
  assert.notEqual(k('Zelle payment to Al Wu Conf# 1'), k('Zelle payment to Bo Li Conf# 2'));
  assert.notEqual(k('Zelle payment to Pat Lee Conf# 1'), k('Zelle payment to Pat Leeds Conf# 1'));
  assert.equal(k('Zelle'), 'zelle', 'no payee: the name as before');
  assert.equal(k('Zelle payment to: Al Wu'), 'zelle al wu');
  assert.equal(k('Zelle Recurring payment to Pat Lee Conf# ab12cd'), 'zelle pat lee');
  assert.notEqual(k('Zelle payment to: Al Wu'), k('Zelle payment to: Bo Li'));
  assert.equal(k('Zelle payment to Pat Lee for October rent'), 'zelle pat lee');
  assert.equal(k('ZELLE TO LEE PAT ON 10/12 REF # PP0A1B'), 'zelle lee pat');
});

// Value: protects=moves telling real stops apart; fails_when=a cancelled policy hides behind a second one just started on another card, or a bill moving back to its first card reads as skipped; why_new=movedTo; seam=refresh and recurring_changed on a real store; no_claim=none
test('not a move: a second policy started before the first stopped; a move back to the first card is one', () => {
  const { db, cleanup } = setup();
  try {
    db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc3','item1','Harbor Rewards','credit','credit card','3333','sam')");
    db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc4','item1','Harbor Travel','credit','credit card','4444','sam')");
    const on = (from, k) => iso(months(-k, new Date(`${days(from)}T00:00:00Z`)));
    // policy one on …3333, cancelled after last month; policy two on …4444, started three weeks before that
    for (let k = 6; k >= 1; k--) txn(db, 'cc3', on(-9, k), 227.31, 'HARBORLINE INSURANCE', 'Harborline Insurance');
    txn(db, 'cc4', days(-60), 231.5, 'HARBORLINE INSURANCE', 'Harborline Insurance');
    txn(db, 'cc4', days(-30), 231.5, 'HARBORLINE INSURANCE', 'Harborline Insurance');
    txn(db, 'cc4', days(-1), 231.5, 'HARBORLINE INSURANCE', 'Harborline Insurance');
    // a streaming plan: …3333, then …4444, then back to …3333 this month
    for (let k = 8; k >= 5; k--) txn(db, 'cc3', on(-8, k), 15.49, 'STREAMLY.TV', 'Streamly');
    for (let k = 4; k >= 1; k--) txn(db, 'cc4', on(-8, k), 15.49, 'STREAMLY.TV', 'Streamly');
    txn(db, 'cc3', days(-8), 15.49, 'STREAMLY.TV', 'Streamly');
    recurring.refresh(db, AS_OF);
    const rows = streams(db);
    const hl = rows.filter(r => r.merchant_name === 'Harborline Insurance').map(r => [r.account_id, r.last_amount]).sort();
    assert.deepEqual(hl, [['cc3', 227.31], ['cc4', 231.5]], 'two policies, not one that moved');
    const st = rows.filter(r => r.merchant_name === 'Streamly');
    assert.deepEqual(st.map(r => [r.account_id, r.is_active, r.last_date]), [['cc3', 1, days(-8)]], 'one stream, back on …3333');
    const rule = detect.detectors().find(f => f.endsWith('/recurring_changed.sql'));
    detect.runOne(db, rule, AS_OF);
    const skipped = db.prepare("SELECT payload_json FROM alerts WHERE kind='anomaly:recurring_changed'").all().map(r => JSON.parse(r.payload_json));
    assert.deepEqual(skipped.map(a => [a.merchant, a.mask]), [['Harborline Insurance', '3333']], 'the cancelled policy is a real skip; Streamly is not');
  } finally { cleanup(); }
});

// Value: protects=the upgrade for stores holding Zelle streams keyed the old way; fails_when=the first refresh after the payee key gives an existing Zelle bill a fresh first_seen_at, so new_recurring announces it as new; why_new=merchantKey reads Zelle payees now; seam=refresh on a store seeded as the previous code wrote it, then the copied new_recurring detector; no_claim=none
test('Zelle streams stored the old way keep first_seen_at: no new_recurring for an existing Zelle bill', () => {
  const { db, cleanup } = setup();
  try {
    const on = (from, k) => iso(months(-k, new Date(`${days(from)}T00:00:00Z`)));
    for (let k = 6; k >= 0; k--) txn(db, 'chk', on(-5, k), 221.02, `Zelle Recurring payment to Pat Lee Conf# ab${k}2cd`);
    for (let k = 6; k >= 0; k--) txn(db, 'chk', on(-7, k), 80, `Zelle payment to Al Wu Conf# x${k}9`, 'Zelle');
    // the rows as the previous code wrote them: group key "n:" + its merchantKey ("zelle pat lee"; "zelle" from the bank's
    // bare "Zelle"), its stream_id hash, merchant_name from the charges, the last raw name as the description
    const oldId = key => 'sq:' + createHash('sha1').update(`chk|outflow|${key}|MONTHLY`).digest('hex').slice(0, 20);
    const ins = db.prepare('INSERT INTO recurring (stream_id, account_id, direction, merchant_entity_id, merchant_name, description, frequency, avg_amount, last_amount, first_date, last_date, predicted_next_date, status, is_active, first_seen_at) '
      + "VALUES (?, 'chk', 'outflow', NULL, ?, ?, 'MONTHLY', ?, ?, ?, ?, ?, 'MATURE', 1, ?)");
    const SEEN = `${days(-150)} 08:00:00`;
    ins.run(oldId('n:zelle pat lee'), null, 'Zelle Recurring payment to Pat Lee Conf# ab12cd', 221.02, 221.02, on(-5, 6), on(-5, 1), on(-5, 0), SEEN);
    ins.run(oldId('n:zelle'), 'Zelle', 'Zelle payment to Al Wu Conf# x19', 80, 80, on(-7, 6), on(-7, 1), on(-7, 0), SEEN);
    store.setState(db, 'recurring_refreshed_at', `${days(-1)} 12:00:00`); // not the first refresh: nothing is excused as the switch-over

    recurring.refresh(db, AS_OF);
    const rows = streams(db);
    assert.deepEqual(rows.map(r => [r.description.replace(/ Conf#.*/, ''), r.first_seen_at]).sort(),
      [['Zelle Recurring payment to Pat Lee', SEEN], ['Zelle payment to Al Wu', SEEN]], 'one row each, first seen when they were');
    assert.equal(rows.find(r => /pat lee/i.test(r.description)).stream_id, oldId('n:zelle pat lee'), 'a payee the old key already read keeps its id');
    detect.runOne(db, detect.detectors().find(f => f.endsWith('/new_recurring.sql')), AS_OF);
    assert.deepEqual(db.prepare("SELECT payload_json FROM alerts WHERE kind='new_recurring'").all(), []);
  } finally { cleanup(); }
});

// A Zelle bill that moved to another account under a reworded payee: monthly from checking …1111 on about the 16th,
// then from …2222 a day later each month, the bank writing the payee another way. Made-up payees and amounts.
const PLUS = (s, n) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5));
function reworded(db, wording, amount = 150, oldName = k => `Zelle Recurring payment to JANE DOE Conf# ab${k}c12`) {
  db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk2','item1','Harbor Joint Checking','depository','checking','2222','sam')");
  // on a day of the month no later than the 28th, so no month clamps it and the run keeps to the interval on any run date
  const start = new Date(`${days(-16)}T00:00:00Z`), base = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), Math.min(start.getUTCDate(), 28)));
  const on = k => iso(months(-k, base));
  for (let k = 8; k >= 3; k--) txn(db, 'chk', on(k), 150, oldName(k));
  for (let k = 2; k >= 0; k--) txn(db, 'chk2', PLUS(on(k), 1), amount, wording(k));
  // month 2 (a week and more after the first due date missed on …1111, paid from …2222), month 3, and today
  return [PLUS(on(2), 9), PLUS(on(2), 20), PLUS(on(1), 9), PLUS(on(1), 20), PLUS(on(0), 9), days(0)];
}
function skippedEachMonth(db, asOfs) {
  const rule = detect.detectors().find(f => f.endsWith('/recurring_changed.sql'));
  for (const d of asOfs) {
    recurring.refresh(db, `${d} 12:00:00`);
    detect.runOne(db, rule, `${d} 12:00:00`);
  }
  return db.prepare("SELECT key, payload_json FROM alerts WHERE kind='anomaly:recurring_changed' ORDER BY key").all()
    .map(r => [r.key.slice(-7), JSON.parse(r.payload_json).change, JSON.parse(r.payload_json).mask]);
}
const AS_WORDED = {
  'the memo after "for", a hyphen, lower case, a new Conf#': k => `Zelle Recurring payment to jane-doe for "Gym for J and K"; Conf# xy${k}z78`,
  'the name run together': k => `Zelle Recurring payment to janedoe for "Gym for J and K"; Conf# xy${k}z78`,
  'a quoted memo with no "for"': k => `ZELLE RECURRING PAYMENT TO JANE-DOE "Gym for J and K"; CONF# XY${k}Z78`,
  'the earlier exact name': k => `Zelle Recurring payment to JANE DOE Conf# xy${k}z78`,
};

// Value: protects=recurring_changed's "skipped" for a Zelle bill whose payee the new account words another way; fails_when=the move is missed and the old account's stream reads as skipped every month (the key is per month), or the move holds in month 2 and not month 3; why_new=a moved Zelle bill under a reworded payee was flagged each month; seam=refresh then the copied recurring_changed detector on a real store, month by month; no_claim=other banks' wording beyond these
for (const [how, wording] of Object.entries(AS_WORDED)) {
  test(`a Zelle bill that moved to another account, its payee worded another way (${how}), is not skipped in month 2 or 3`, () => {
    const { db, cleanup } = setup();
    try {
      const asOfs = reworded(db, wording);
      assert.deepEqual(skippedEachMonth(db, asOfs), [], 'moved, not skipped, every month');
      const rows = streams(db);
      assert.deepEqual(rows.map(r => [r.account_id, r.is_active, r.frequency]), [['chk2', 1, 'MONTHLY']], 'one stream, on the new account');
    } finally { cleanup(); }
  });
}

// Value: protects=the move staying conservative; fails_when=a reworded payee of another amount, or another payee of the same amount, hides a real skip; why_new=payeeOf; seam=refresh then recurring_changed on a real store; no_claim=none
test('a reworded payee of another amount, or another payee, on the other account is still a skip', () => {
  for (const [label, wording, amount, oldName] of [
    ['another amount', AS_WORDED['the name run together'], 165],
    ['another payee', k => `Zelle Recurring payment to john-roe for "Gym for J and K"; Conf# xy${k}z78`, 150],
  ]) {
    const { db, cleanup } = setup();
    try {
      const asOfs = reworded(db, wording, amount, oldName);
      const got = skippedEachMonth(db, asOfs);
      assert.ok(got.length >= 1 && got.every(([, change, mask]) => change === 'skipped' && mask === '1111'), `${label}: skipped on …1111 (${JSON.stringify(got)})`);
    } finally { cleanup(); }
  }
});

// Value: protects=the payee a move compares; fails_when=case, a hyphen, a Conf#, or a quoted memo splits one payee, or two payees share one; why_new=payeeOf; seam=payeeOf; no_claim=other banks' wording beyond these
test('payeeOf: case, hyphens, the Conf# and a quoted memo left out; two payees kept apart', () => {
  const p = recurring.payeeOf;
  for (const s of ['Zelle Recurring payment to JANE DOE Conf# abc123', 'Zelle Recurring payment to jane-doe for "Gym for J and K"; Conf# xyz789',
    'Zelle payment to JaneDoe; Conf# 1', 'ZELLE TO JANE DOE "rent"', 'Zelle payment to Jane Doe for “Gym”', 'Zelle payment to "Jane Doe" for Gym']) assert.equal(p(s), 'janedoe', s);
  assert.notEqual(p('Zelle payment to Jane Doe'), p('Zelle payment to John Roe'));
  assert.equal(p('ACME GYM'), null, 'not a Zelle line');
  assert.equal(p('Zelle payment to Al'), null, 'too short a name to tell anyone apart');
});

// Value: protects=a same-name Zelle bill keeping AMOUNT_STEP's leeway when it moves; fails_when=a share bill a few cents more the month it moved reads as skipped; why_new=payeeOf's exact-cent rule must hold only for a reworded payee; seam=refresh then recurring_changed on a real store, month by month; no_claim=none
test('a Zelle bill under the same payee name that moves with a 12-cent change is moved, not skipped', () => {
  const { db, cleanup } = setup();
  try {
    const asOfs = reworded(db, k => `Zelle Recurring payment to JANE DOE Conf# sh${k}r34`, 150.12);
    assert.deepEqual(skippedEachMonth(db, asOfs), [], 'moved, not skipped, every month');
    assert.deepEqual(streams(db).map(r => [r.account_id, r.is_active]), [['chk2', 1]], 'one stream, on the new account');
  } finally { cleanup(); }
});
