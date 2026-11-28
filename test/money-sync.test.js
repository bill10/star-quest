// Plaid sync, ported from Finnamon (server/money/plaid.js, sync-plaid.js, networth.js syncHoldings, backup.js,
// timer.js), against a fake Plaid (test/fake-plaid.js) reached through the real client's own fetch path: never real
// Plaid. Each test names the Finnamon test it ports (tests/test_sync.py, test_sync_more.py, test_backup_hygiene.py in
// the finnamon repo, v0.58.0.0); the assertions are Finnamon's, the scripted pages and errors are Finnamon's.
// Scratch folders only: never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as sync from '../server/money/sync-plaid.js';
import * as backup from '../server/money/backup.js';
import * as timer from '../server/money/timer.js';
import { netWorth, syncHoldings } from '../server/money/networth.js';
import { resolveRecovered } from '../server/money/detect.js';
import { createPlaid, PlaidError, fakeBase } from '../server/money/plaid.js';
import { createFakePlaid, page, plaidTxn } from './fake-plaid.js';

const AS_OF = '2026-09-19 12:00:00';
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-sync-')));
const mode = f => statSync(f).mode & 0o777;
const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const vals = (db, sql, ...a) => Object.values(one(db, sql, ...a));
const count = (db, sql) => Number(Object.values(one(db, sql))[0]);
const noSleep = async () => {};
const pe = (code, message = 'x', type = null) => new PlaidError({ error_code: code, error_message: message, ...(type ? { error_type: type } : {}) });

// tests/conftest.py seed(): one owner, one Item, a checking account and a credit card. The test_sync `item` fixture
// clears first_synced_at, last_synced_at and the cursor.
function seeded({ fresh = true } = {}) {
  const configDir = scratch();
  const db = store.connect(store.dbPath(configDir));
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('alex', 111, 'Alex')");
  db.prepare("INSERT OR IGNORE INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at, created_at) VALUES ('item1','ins_1','Chase','alex',?,?,?)")
    .run('2026-06-01 00:00:00', AS_OF, '2026-06-01 00:00:00');
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk','item1','Chase Checking','depository','checking','4821','alex')");
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc','item1','Sapphire','credit','credit card','7710','alex')");
  if (fresh) db.exec("UPDATE items SET first_synced_at=NULL, last_synced_at=NULL, cursor=NULL WHERE item_id='item1'");
  secrets.write(configDir, { plaid: { client_id: 'client-test', sandbox_secret: 'secret-test' }, items: { item1: 'tok' } });
  const fp = createFakePlaid({ client_id: 'client-test', secret: 'secret-test', items: { tok: { item_id: 'item1', accounts: [] } } });
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  return { configDir, db, fp, plaid };
}
// test_sync.py run(): script the pages, run sync_transactions
async function run(t, pages, retries = 0) {
  t.fp.script('/transactions/sync', pages);
  const before = t.fp.calls.length;
  const n = await sync.syncTransactions(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid, notReadyRetries: retries, sleep: noSleep });
  return { n, cursors: t.fp.calls.slice(before).filter(c => c.endpoint === '/transactions/sync').map(c => c.cursor) };
}
const throwing = err => async () => { throw err; };

// --- tests/test_sync.py ------------------------------------------------------------------------

test('test_first_page_with_rows_sets_baseline_and_keeps_sign', async () => {
  const t = seeded();
  const { n } = await run(t, [page({ added: [
    plaidTxn('t1', 'chk', '2026-09-11', 5.4, 'Uber 063015 SF**POOL**', { merchant: 'Uber', entity: 'mch_u', primary: 'TRANSPORTATION', detailed: 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES' }),
    plaidTxn('t2', 'chk', '2026-09-09', -500, 'United Airlines', { merchant: 'United Airlines', entity: 'mch_ua', primary: 'TRAVEL', detailed: 'TRAVEL_FLIGHTS' })] })]);
  assert.equal(n, 2);
  assert.deepEqual(vals(t.db, "SELECT amount, merchant_name, pfc_detailed FROM transactions WHERE transaction_id='t2'"), [-500, 'United Airlines', 'TRAVEL_FLIGHTS']); // refund stays negative
  assert.deepEqual(vals(t.db, "SELECT cursor, first_synced_at, last_synced_at, status FROM items WHERE item_id='item1'"), ['c1', AS_OF, AS_OF, 'good']);
});

test('test_empty_first_page_does_not_set_baseline', async () => {
  const t = seeded();
  await run(t, [page({ cursor: 'c0' })]);
  assert.equal(one(t.db, 'SELECT first_synced_at FROM items').first_synced_at, null);
});

test('test_fresh_item_empty_no_cursor_is_retried', async () => {
  const t = seeded();
  const fresh = { added: [], modified: [], removed: [], next_cursor: '', has_more: false };
  const { n, cursors } = await run(t, [fresh, fresh, page({ added: [plaidTxn('t1', 'chk', '2026-09-11', 5.4, 'x')] })], 5);
  assert.equal(n, 1);
  assert.equal(cursors.length, 3);
});

test('test_pagination_commits_cursor_per_page', async () => {
  const t = seeded();
  const { n, cursors } = await run(t, [page({ added: [plaidTxn('a', 'chk', '2026-09-01', 1, 'a')], cursor: 'c1', more: true }), page({ added: [plaidTxn('b', 'chk', '2026-09-02', 2, 'b')], cursor: 'c2' })]);
  assert.deepEqual(cursors, [null, 'c1']);
  assert.equal(n, 2);
  assert.equal(one(t.db, 'SELECT cursor FROM items').cursor, 'c2');
});

test('test_modified_and_removed', async () => {
  const t = seeded();
  await run(t, [page({ added: [plaidTxn('a', 'chk', '2026-09-01', 10, 'a'), plaidTxn('b', 'chk', '2026-09-01', 11, 'b')] })]);
  await run(t, [page({ modified: [plaidTxn('a', 'chk', '2026-09-01', 12, 'a-mod')], removed: ['b'], cursor: 'c2' })]);
  assert.deepEqual(Object.fromEntries(t.db.prepare('SELECT transaction_id, amount FROM transactions').all().map(r => [r.transaction_id, r.amount])), { a: 12 });
});

// Done-when: a posted row replacing its pending twin, with its category edit
test('test_pending_replaced_by_posted (the posted row replaces its pending twin and carries its one-time category edit)', async () => {
  const t = seeded();
  await run(t, [page({ added: [plaidTxn('p1', 'chk', '2026-09-01', 10, 'coffee', { pending: true })] })]);
  t.db.exec("INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed) VALUES ('p1', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_COFFEE')");
  await run(t, [page({ added: [plaidTxn('x1', 'chk', '2026-09-02', 10, 'coffee', { pendingId: 'p1' })], cursor: 'c2' })]);
  assert.deepEqual(t.db.prepare('SELECT transaction_id, pending FROM transactions').all().map(r => ({ ...r })), [{ transaction_id: 'x1', pending: 0 }]);
  assert.deepEqual(t.db.prepare('SELECT transaction_id, pfc_detailed FROM tx_category_override').all().map(r => [r.transaction_id, r.pfc_detailed]), [['x1', 'FOOD_AND_DRINK_COFFEE']]); // the one-time edit follows it
  t.db.exec("INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed) VALUES ('p1', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES')");
  await run(t, [page({ added: [plaidTxn('x1', 'chk', '2026-09-02', 10, 'coffee', { pendingId: 'p1' })], cursor: 'c3' })]); // a replay: the posted one's edit wins
  assert.equal(one(t.db, "SELECT pfc_detailed FROM tx_category_override WHERE transaction_id='x1'").pfc_detailed, 'FOOD_AND_DRINK_COFFEE');
});

// Done-when: the mutation restart from cursor_at_start
test('test_mutation_during_pagination_restarts_from_run_start_cursor', async () => {
  const t = seeded();
  t.db.exec("UPDATE items SET cursor='c0'");
  const err = t.fp.error('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION', 'x', { type: 'TRANSACTIONS_ERROR' });
  const { cursors } = await run(t, [page({ added: [plaidTxn('a', 'chk', '2026-09-01', 1, 'a')], cursor: 'c1', more: true }), err,
    page({ added: [plaidTxn('a', 'chk', '2026-09-01', 1, 'a'), plaidTxn('b', 'chk', '2026-09-02', 2, 'b')], cursor: 'c3' })]);
  assert.deepEqual(cursors, ['c0', 'c1', 'c0']); // restarted from the cursor at run start
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), 2); // upserts converge
  assert.equal(one(t.db, 'SELECT cursor FROM items').cursor, 'c3');
});

// Done-when: ITEM_LOGIN_REQUIRED stored
test('test_item_login_required_sets_status', async () => {
  const t = seeded();
  t.fp.script('/accounts/get', [t.fp.error('ITEM_LOGIN_REQUIRED', 'the login details of this item have changed (credentials, MFA, or required user action) and a user login is required to update this information', { type: 'ITEM_ERROR' })]);
  const res = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', sleep: noSleep });
  assert.equal(res.error, 'ITEM_LOGIN_REQUIRED');
  const it = one(t.db, 'SELECT status, last_error FROM items');
  assert.equal(it.status, 'ITEM_LOGIN_REQUIRED');
  assert.match(it.last_error, /login/);
});

// Done-when: a transient outage leaving status good
test('test_a_transient_error_keeps_the_item_good_but_records_why_until_the_next_good_sync', async () => {
  const t = seeded();
  const outage = () => t.fp.error('INSTITUTION_NOT_RESPONDING', 'this institution is not currently responding to this request. please try again soon', { type: 'INSTITUTION_ERROR' });
  t.fp.script('/accounts/get', [outage()]);
  assert.equal((await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok' })).transient, true);
  assert.deepEqual(vals(t.db, 'SELECT status, last_error FROM items'), ['good', 'INSTITUTION_NOT_RESPONDING: this institution is not currently responding to this request. please try again soon']);
  sync.applyPage(t.db, 'item1', page({ cursor: 'c1' }), '2026-10-13 09:00:00');
  assert.equal(one(t.db, 'SELECT last_error FROM items').last_error, null);
  t.db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_error='the login details changed'");
  t.fp.script('/accounts/get', [outage()]);
  await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok' }); // an Item already broken keeps the reason that matters
  assert.deepEqual(vals(t.db, 'SELECT status, last_error FROM items'), ['ITEM_LOGIN_REQUIRED', 'the login details changed']);
  t.db.exec("UPDATE items SET status='good', last_error=NULL");
  const err = pe('INSTITUTION_NOT_RESPONDING', 'this institution is not currently responding');
  await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps: { // the transactions synced; only the holdings call hit the outage
    syncAccounts: async () => [], syncTransactions: async (db, item, tok, now) => sync.applyPage(db, item, page({ cursor: 'c2' }), now), syncHoldings: throwing(err) } });
  assert.equal(one(t.db, 'SELECT last_error FROM items').last_error, null);
  // An HTTP 5xx with no Plaid body and a network failure are outages too
  t.fp.script('/accounts/get', [{ __error: true, http: 503, body: 'down' }, t.fp.NETWORK]);
  for (const code of ['HTTP_503', 'NETWORK_ERROR']) {
    const r = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok' });
    assert.deepEqual([r.error, r.transient, one(t.db, 'SELECT status FROM items').status], [code, true, 'good']);
  }
});

test('test_accounts_and_balances_append_only', async () => {
  const t = seeded();
  const resp = { accounts: [{ account_id: 'chk', name: 'Chase Checking', type: 'depository', subtype: 'checking', mask: '4821', balances: { current: 100.0, available: 90.0 } }] };
  t.fp.on('/accounts/get', () => resp);
  await sync.syncAccounts(t.db, 'item1', 'tok', '2026-09-19 06:00:00', { plaid: t.plaid });
  resp.accounts[0].balances.current = 120.0;
  await sync.syncAccounts(t.db, 'item1', 'tok', '2026-09-19 12:00:00', { plaid: t.plaid });
  assert.equal(count(t.db, "SELECT count(*) FROM balances WHERE account_id='chk'"), 2);
});

// Finnamon raises the sync_health alert with detect.run(only=["sync_health"]) (M7 here); this inserts the same row by hand
test('test_a_good_sync_closes_the_re_login_alert_without_waiting_for_detect', async () => {
  const t = seeded();
  t.fp.script('/accounts/get', [t.fp.error('ITEM_LOGIN_REQUIRED', 'the login details of this item have changed')]);
  await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok' });
  const it = one(t.db, 'SELECT status, last_synced_at FROM items');
  t.db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health','health:item1:ITEM_LOGIN_REQUIRED', json_object('item_id','item1','status',?,'last_synced_at',?), ?)").run(it.status, it.last_synced_at, AS_OF);
  assert.deepEqual(vals(t.db, "SELECT json_extract(payload_json, '$.status'), resolved_at FROM alerts"), ['ITEM_LOGIN_REQUIRED', null]);
  const rate = pe('RATE_LIMIT', 'slow down', 'RATE_LIMIT_EXCEEDED');
  const steps = { syncAccounts: async () => [], syncTransactions: async (db, item, tok, now) => { sync.applyPage(db, item, page({ cursor: 'c1' }), now); throw rate; } };
  assert.equal((await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps })).error, 'RATE_LIMIT'); // a page applied; a later one hit a limit
  assert.deepEqual(vals(t.db, 'SELECT status, last_error FROM items'), ['good', null]);
  assert.equal(one(t.db, 'SELECT resolution FROM alerts').resolution, 'recovered');
  const locked = () => { throw Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR', errcode: 5 }); };
  assert.equal((await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps: { ...steps, resolveRecovered: locked } })).error, 'RATE_LIMIT'); // closing alerts failed: the result stands
});

// --- Star Quest: no Plaid recurring add-on (recurring.js works the streams out from the transactions) ---------------
function quietBank(t) {
  t.fp.on('/accounts/get', () => ({ accounts: [{ account_id: 'chk', name: 'Chase Checking', type: 'depository', subtype: 'checking', mask: '4821', balances: { current: 1234.5, available: 1200 } }] }));
  let n = 0;
  t.fp.on('/transactions/sync', b => (b.cursor ? page({ cursor: b.cursor }) : page({ cursor: 'c1', added: [plaidTxn(`t${++n}`, 'chk', '2026-09-18', 12.5, 'Corner Grocer')] })));
}
const recurringCalls = t => t.fp.calls.filter(c => c.endpoint === '/transactions/recurring/get').length;

test('the sync never calls Plaid\'s recurring endpoint, and the client has no wrapper for it', async () => {
  const t = seeded();
  quietBank(t);
  const r = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', now: AS_OF });
  await sync.syncAll(t.db, { configDir: t.configDir, plaid: t.plaid });
  assert.deepEqual([r.error, r.accounts, r.transactions, 'recurring' in r], [null, 1, 1, false]);
  assert.ok(t.fp.calls.length >= 4, 'the bank was asked for accounts and transactions');
  assert.equal(recurringCalls(t), 0);
  assert.equal(t.plaid.recurring_get, undefined);
});

test('a bank an earlier run marked failing only for a refused recurring call shows good after the next sync', async () => {
  const t = seeded({ fresh: false });
  quietBank(t);
  t.db.exec("UPDATE items SET status='CREDITS_EXHAUSTED', last_error='Free usage exhausted, please request full Production access to continue using this product', cursor='c1'");
  t.db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health','health:item1:CREDITS_EXHAUSTED', json_object('item_id','item1','status','CREDITS_EXHAUSTED','last_synced_at',?), ?)").run(AS_OF, AS_OF);
  const r = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', now: '2026-09-20 07:00:00' });
  assert.equal(r.error, null);
  assert.deepEqual(vals(t.db, 'SELECT status, last_error FROM items'), ['good', null]);
  assert.equal(one(t.db, 'SELECT resolution FROM alerts').resolution, 'recovered');
  // even when no transactions page ran (a step stood in), the recurring-only status is cleared
  t.db.exec("UPDATE items SET status='PRODUCTS_NOT_SUPPORTED', last_error='x'");
  await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', now: '2026-09-20 08:00:00',
    steps: { syncAccounts: async () => [], syncTransactions: async () => 0 } });
  assert.deepEqual(vals(t.db, 'SELECT status, last_error FROM items'), ['good', null]);
  assert.equal(recurringCalls(t), 0);
});

test('test_sync_all_uses_tokens_and_never_raises', async () => {
  const t = seeded();
  t.fp.script('/accounts/get', [t.fp.error('API_ERROR', 'boom', { type: 'API_ERROR', http: 500 })]);
  const res = await sync.syncAll(t.db, { configDir: t.configDir, plaid: t.plaid });
  assert.equal(res[0].error, 'API_ERROR');
  assert.equal(t.fp.calls[0].token, 'tok', 'the token from secrets.toml');
});

test('test_sync_item_pulls_holdings_and_a_holdings_error_is_not_the_items_health', async () => {
  const t = seeded({ fresh: false });
  const quiet = { syncAccounts: async () => [], syncTransactions: async () => 0 };
  assert.equal((await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps: { ...quiet, syncHoldings: async () => 3 } })).holdings, 3);
  const r = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps: { ...quiet, syncHoldings: throwing(pe('INVESTMENTS_LIMIT')) } });
  assert.equal(r.error, null);
  assert.equal(r.holdings, 0);
  assert.equal(one(t.db, "SELECT status FROM items WHERE item_id='item1'").status, 'good');
});

test('test_sync_item_skips_a_removed_item_and_isolates_unexpected_errors', async () => {
  const t = seeded({ fresh: false });
  assert.equal((await sync.syncItem(t.db, 'gone', { plaid: t.plaid, token: 'tok' })).error, 'REMOVED');
  const r = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, token: 'tok', steps: { syncAccounts: throwing(new TypeError("float() argument must be a string or a real number, not 'NoneType'")) } });
  assert.equal(r.error, 'SYNC_ERROR');
  assert.equal(one(t.db, "SELECT status FROM items WHERE item_id='item1'").status, 'SYNC_ERROR');
  // and a manual item is never pulled, its status put back to good (sync_item's MANUAL branch)
  t.db.exec("INSERT INTO items (item_id, institution, owner, source, status) VALUES ('manual:hsbc', 'HSBC', 'alex', 'manual', 'NO_TOKEN')");
  assert.equal((await sync.syncItem(t.db, 'manual:hsbc', { plaid: t.plaid })).error, 'MANUAL');
  assert.equal(one(t.db, "SELECT status FROM items WHERE item_id='manual:hsbc'").status, 'good');
});

test('test_first_pull_waits_longer_for_product_not_ready', async () => {
  const t = seeded({ fresh: false });
  const sleeps = [];
  const nr = () => t.fp.error('PRODUCT_NOT_READY', 'the requested product is not yet ready', { type: 'ITEM_ERROR' });
  const ok = { added: [], modified: [], removed: [], has_more: false, next_cursor: 'c1', accounts: [] };
  t.fp.script('/transactions/sync', [...Array.from({ length: sync.FIRST_PULL_NOT_READY_RETRIES }, nr), ok]);
  // the whole first-pull budget of not-ready answers is fine
  assert.equal(await sync.syncTransactions(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid, sleep: async s => { sleeps.push(s); } }), 0);
  assert.ok(t.fp.calls.length === sync.FIRST_PULL_NOT_READY_RETRIES + 1 && t.fp.calls.length > sync.MAX_RESTARTS);
  assert.equal(sleeps.length, sync.FIRST_PULL_NOT_READY_RETRIES);
  assert.equal(one(t.db, "SELECT status FROM items WHERE item_id='item1'").status, 'good');
});

// The household's type outlives every sync (Finnamon's `account kind` is the CLI; here the same columns are set directly)
test('test_account_type_override_survives_sync_and_clears', async () => {
  const t = seeded();
  t.fp.on('/accounts/get', () => ({ accounts: [{ account_id: 'cma', name: 'MANAGED CMA', type: 'depository', subtype: 'cash management', mask: '1234', balances: { current: 5000.0 } }] }));
  await sync.syncAccounts(t.db, 'item1', 'tok', '2026-09-19 06:00:00', { plaid: t.plaid });
  assert.equal(netWorth(t.db).cash, 5000);
  t.db.exec("UPDATE accounts SET type_override='investment', type='investment', subtype='brokerage' WHERE account_id='cma'"); // imports.set_type
  await sync.syncAccounts(t.db, 'item1', 'tok', '2026-09-19 12:00:00', { plaid: t.plaid }); // Plaid still says depository
  const nw = netWorth(t.db);
  assert.deepEqual([nw.cash, nw.investments], [0, 5000]);
  assert.deepEqual(vals(t.db, "SELECT type, subtype, type_override, source_type, source_subtype FROM accounts WHERE account_id='cma'"), ['investment', 'brokerage', 'investment', 'depository', 'cash management']);
});

// --- tests/test_sync_more.py -------------------------------------------------------------------

test('test_product_not_ready_retried_then_exhausted', async () => {
  const t = seeded();
  const nr = () => t.fp.error('PRODUCT_NOT_READY', 'not ready');
  let r = await run(t, [nr(), nr(), page({ added: [plaidTxn('t1', 'chk', '2026-09-11', 5, 'x')] })], 2);
  assert.equal(r.n, 1);
  assert.deepEqual(r.cursors, [null, null, null]);
  // retries exhausted: the error escapes and sync_item records it on the Item
  t.db.exec("UPDATE items SET cursor='c1'");
  t.fp.script('/transactions/sync', [nr()]);
  await assert.rejects(sync.syncTransactions(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid, notReadyRetries: 0, sleep: noSleep }), PlaidError);
  // MUTATION_DURING_PAGINATION three times in a row: gives up quietly with what it has, cursor untouched
  const mut = () => t.fp.error('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION', 'x');
  r = await run(t, [mut(), mut(), mut()], 10);
  assert.equal(r.n, 0);
  assert.deepEqual(r.cursors, ['c1', 'c1', 'c1']);
});

test('test_apply_page_transactional_and_missing_token', async () => {
  const t = seeded();
  const good = plaidTxn('ok', 'chk', '2026-09-11', 5, 'x');
  const bad = { ...plaidTxn('bad', 'chk', '2026-09-11', 5, 'x') };
  delete bad.amount;
  assert.throws(() => sync.applyPage(t.db, 'item1', page({ added: [good, bad], cursor: 'c9' }), AS_OF), { name: 'KeyError' });
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), 0); // 'ok' rolled back with the page
  assert.equal(one(t.db, 'SELECT cursor FROM items').cursor, null); // cursor never advanced
  assert.throws(() => sync.applyPage(t.db, 'item1', page({ added: [good, plaidTxn('fk', 'nope', '2026-09-11', 5, 'x')], cursor: 'c9' }), AS_OF), e => ((e.errcode ?? 0) & 0xff) === 19); // FK violation: IntegrityError
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), 0);
  assert.equal(t.db.isTransaction, false);
  // a page of only removals still moves the cursor but never sets the baseline
  assert.equal(sync.applyPage(t.db, 'item1', page({ removed: ['ghost'], cursor: 'c2' }), AS_OF), 1);
  assert.deepEqual(vals(t.db, 'SELECT cursor, first_synced_at FROM items'), ['c2', null]);
  // sync_accounts: a bad account rolls the batch back too (balances are append-only, so this matters)
  t.fp.script('/accounts/get', [{ accounts: [{ account_id: 'chk', balances: { current: 1 } }, { name: 'no id' }] }]);
  await assert.rejects(sync.syncAccounts(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid }), { name: 'KeyError' });
  assert.equal(count(t.db, 'SELECT count(*) FROM balances'), 0);
  assert.equal(t.db.isTransaction, false);
  // no token in secrets.toml: recorded on the Item like any other Plaid error, never raised (so sync_all keeps going)
  secrets.write(t.configDir, { plaid: { client_id: 'client-test', sandbox_secret: 'secret-test' }, items: {} });
  const res = await sync.syncItem(t.db, 'item1', { plaid: t.plaid, configDir: t.configDir });
  assert.equal(res.error, 'NO_TOKEN');
  assert.equal(one(t.db, "SELECT status FROM items WHERE item_id='item1'").status, 'NO_TOKEN');
  assert.equal((await sync.syncAll(t.db, { plaid: t.plaid, configDir: t.configDir }))[0].error, 'NO_TOKEN');
});

test('test_consent_expiry_within_a_week_warns_once', async () => {
  const t = seeded();
  const soon = '2026-09-25T12:00:00Z', later = '2026-10-20T12:00:00Z'; // noon UTC: the same local date in any US/EU zone
  const resp = { accounts: [{ account_id: 'chk', balances: { current: 1 } }], item: { consent_expiration_time: later } };
  t.fp.on('/accounts/get', () => resp);
  const warned = () => t.db.prepare("SELECT key FROM alerts WHERE kind='consent_expiring'").all().map(r => r.key);
  await sync.syncAccounts(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid });
  assert.deepEqual(warned(), []); // a month out: quiet
  resp.item.consent_expiration_time = soon;
  await sync.syncAccounts(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid });
  resp.item.consent_expiration_time = '2026-09-25T12:00:00.000+00:00'; // the same instant, spelled differently
  await sync.syncAccounts(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid });
  assert.deepEqual(warned(), ['health:item1:consent:2026-09-25']); // once, not every run
  resp.item = { consent_expiration_time: null };
  await sync.syncAccounts(t.db, 'item1', 'tok', AS_OF, { plaid: t.plaid }); // most institutions send none
  assert.equal(warned().length, 1);
});

test('test_consent_expiry_past_naive_or_garbage_is_quiet_or_utc', () => {
  const t = seeded();
  for (const exp of ['2026-09-18T12:00:00Z', 'not-a-date', '2026-09-22T12:00:00']) sync.warnConsent(t.db, 'item1', exp, AS_OF); // past, garbage, naive (read as UTC)
  const rows = t.db.prepare("SELECT key, payload_json FROM alerts WHERE kind='consent_expiring'").all();
  assert.deepEqual(rows.map(r => r.key), ['health:item1:consent:2026-09-22']);
  assert.ok(rows[0].payload_json.includes('"institution": "Chase"'), 'Python json.dumps spacing');
  assert.ok(rows[0].payload_json.includes('"duplicate": false'));
  t.db.exec("INSERT INTO items (item_id, institution, owner, status) SELECT 'item2', institution, owner, 'good' FROM items");
  sync.warnConsent(t.db, 'item1', '2026-09-23T12:00:00Z', AS_OF); // a second login at Chase: the alert says which one
  const p = JSON.parse(one(t.db, "SELECT payload_json FROM alerts WHERE key='health:item1:consent:2026-09-23'").payload_json);
  assert.equal(p.duplicate, true);
  assert.ok(p.owner);
});

// --- investments.py sync_holdings ------------------------------------------------------------

test('sync_holdings: the latest snapshot per account, and an Item with no investments asked once', async () => {
  const t = seeded({ fresh: false });
  t.db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, owner) VALUES ('ira','item1','IRA','investment','ira','alex')");
  t.fp.script('/investments/holdings/get', [{ accounts: [{ account_id: 'ira' }], securities: [{ security_id: 's1', name: 'Total Market', ticker_symbol: 'VTI' }],
    holdings: [{ account_id: 'ira', security_id: 's1', quantity: 10, institution_price: 250, institution_value: 2500 }] },
  { accounts: [{ account_id: 'ira' }], securities: [], holdings: [] }]); // sold everything: no rows, not a stale one
  assert.equal(await syncHoldings(t.db, 'item1', 'tok', { plaid: t.plaid, now: AS_OF }), 1);
  assert.deepEqual(vals(t.db, 'SELECT ticker, quantity, value FROM holdings'), ['VTI', 10, 2500]);
  assert.equal(await syncHoldings(t.db, 'item1', 'tok', { plaid: t.plaid }), 0);
  assert.equal(count(t.db, 'SELECT count(*) FROM holdings'), 0);
  // PRODUCTS_NOT_SUPPORTED (the fake's default): remembered, never asked again
  assert.equal(await syncHoldings(t.db, 'item1', 'tok', { plaid: t.plaid }), 0);
  const asked = t.fp.calls.filter(c => c.endpoint === '/investments/holdings/get').length;
  assert.equal(store.getState(t.db, 'holdings_unsupported:item1'), 'PRODUCTS_NOT_SUPPORTED');
  assert.equal(await syncHoldings(t.db, 'item1', 'tok', { plaid: t.plaid }), 0);
  assert.equal(t.fp.calls.filter(c => c.endpoint === '/investments/holdings/get').length, asked);
});

// --- tests/test_backup_hygiene.py --------------------------------------------------------------

test('test_backup_is_made_0600_in_a_0700_dir_and_pruned', () => {
  const t = seeded({ fresh: false });
  const d = backup.backupDir(t.configDir);
  store.ensureMoneyDir(d);
  for (let i = 1; i < 10; i++) writeFileSync(join(d, `finnamon-2026-01-0${i}.db`), 'old'); // nine older copies
  writeFileSync(join(d, 'finnamon-before-import-2026-01-01-000000.db'), 'M2'); // never pruned
  const dest = backup.maybe(t.db, t.configDir);
  assert.ok(dest && existsSync(dest));
  assert.equal(mode(dest), 0o600);
  assert.equal(mode(d), 0o700);
  const copy = new DatabaseSync(dest, { readOnly: true });
  assert.equal(count(copy, 'SELECT count(*) FROM accounts'), 2);
  copy.close();
  const kept = backup.backups(t.configDir);
  assert.equal(kept.length, backup.KEEP);
  assert.equal(kept.at(-1), dest);
  assert.match(kept[0], /finnamon-2026-01-03\.db$/);
  assert.ok(existsSync(join(d, 'finnamon-before-import-2026-01-01-000000.db')));
  assert.ok(store.getState(t.db, 'last_backup_at'));
  assert.equal(store.getState(t.db, 'backup_error'), null);
  assert.equal(backup.maybe(t.db, t.configDir), null); // a week has not passed
  store.setState(t.db, 'last_backup_at', '2020-01-01 00:00:00');
  assert.equal(backup.maybe(t.db, t.configDir), dest); // same day: replaced, not duplicated
  assert.equal(backup.backups(t.configDir).length, backup.KEEP);
});

test('test_failed_backup_is_recorded_and_never_raises', () => {
  const t = seeded({ fresh: false });
  writeFileSync(backup.backupDir(t.configDir), 'a file where the directory should be');
  assert.equal(backup.maybe(t.db, t.configDir), null);
  assert.ok(store.getState(t.db, 'backup_error'));
  assert.equal(store.getState(t.db, 'last_backup_at'), null);
  rmSync(backup.backupDir(t.configDir));
  assert.equal(backup.maybe(t.db, t.configDir), null, 'a recent failure waits RETRY_HOURS');
  store.setState(t.db, 'backup_error', '2020-01-01 00:00:00 OSError: disk full');
  assert.ok(backup.maybe(t.db, t.configDir));
  assert.equal(store.getState(t.db, 'backup_error'), null);
});

test('test_cycle_backs_up', async () => {
  const t = seeded({ fresh: false });
  t.db.exec("DELETE FROM accounts; DELETE FROM items"); // nothing to sync (Finnamon stubs sync_all)
  await timer.cycle(t.db, { configDir: t.configDir, plaid: t.plaid });
  assert.equal(backup.backups(t.configDir).length, 1);
});

test('test_a_failed_rerun_keeps_the_days_good_copy', () => {
  const t = seeded({ fresh: false });
  const good = backup.run(t.db, t.configDir);
  const before = statSync(good).mtimeMs;
  const fsync = backup.io.fsync;
  backup.io.fsync = () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
  try { assert.throws(() => backup.run(t.db, t.configDir), /disk full/); } finally { backup.io.fsync = fsync; }
  assert.equal(statSync(good).mtimeMs, before);
  assert.deepEqual(readdirSync(backup.backupDir(t.configDir)).filter(f => f.endsWith('.tmp')), []);
});

// --- the client (plaid_api.py) and the timer (daemon.py, run.py) -------------------------------

test('the client: keys from secrets.toml in the body only, Plaid\'s error shape, and no key or token in an error', async () => {
  const t = seeded();
  const seen = [];
  const plaid = createPlaid({ configDir: t.configDir, env: 'sandbox', fetch: async (url, init) => { seen.push({ url, body: JSON.parse(init.body), headers: init.headers }); return t.fp.fetch(url, init); } });
  await plaid.accounts_get('tok');
  assert.equal(seen[0].url, 'https://sandbox.plaid.com/accounts/get');
  assert.deepEqual([seen[0].body.client_id, seen[0].body.secret, seen[0].body.access_token], ['client-test', 'secret-test', 'tok']);
  assert.ok(!JSON.stringify(seen[0].headers).includes('secret-test'));
  // An error whose words echo a key or the token never carries them
  t.fp.script('/accounts/get', [t.fp.error('INVALID_FIELD', 'client-test secret-test tok-not-short', { type: 'INVALID_REQUEST' })]);
  const err = await plaid.accounts_get('tok').catch(e => e);
  assert.ok(err instanceof PlaidError);
  assert.equal(err.code, 'INVALID_FIELD');
  assert.equal(err.type, 'INVALID_REQUEST');
  assert.equal(err.http, 400);
  assert.ok(!/client-test|secret-test/.test(`${err} ${err.message} ${err.stack}`), String(err));
  // Wrong keys: what Plaid answers, through the same path
  secrets.write(t.configDir, { plaid: { client_id: 'client-test', sandbox_secret: 'other' }, items: { item1: 'tok' } });
  assert.equal((await plaid.accounts_get('tok').catch(e => e)).code, 'INVALID_API_KEYS');
  // No keys at all: NO_CREDENTIALS, and nothing sent
  const n = seen.length;
  secrets.write(t.configDir, { plaid: {}, items: { item1: 'tok' } });
  assert.equal((await plaid.accounts_get('tok').catch(e => e)).code, 'NO_CREDENTIALS');
  assert.equal(seen.length, n);
  // A fake Plaid's URL must be this machine
  assert.equal(fakeBase('http://127.0.0.1:9/'), 'http://127.0.0.1:9');
  assert.throws(() => fakeBase('https://evil.example'), /loopback/);
});

test('the timer\'s cadence is Finnamon\'s: sync_interval_hours since last_run, 15 minutes since last_attempt', () => {
  const t = seeded({ fresh: false });
  assert.equal(timer.syncDue(t.db), true, 'never run: due');
  store.setState(t.db, 'last_run', store.nowLocal());
  assert.equal(timer.syncDue(t.db), false);
  store.setState(t.db, 'last_run', store.nowLocal(new Date(Date.now() - 7 * 3600e3)));
  assert.equal(timer.syncDue(t.db), true, 'six hours by default');
  store.setState(t.db, 'last_attempt', store.nowLocal(new Date(Date.now() - 5 * 60e3)));
  assert.equal(timer.syncDue(t.db), false, 'a failed cycle waits 15 minutes');
  store.setSetting(t.db, 'sync_interval_hours', '12', '*', true);
  store.setState(t.db, 'last_attempt', null);
  assert.equal(timer.syncDue(t.db), false, 'the store\'s own interval');
  const last = store.nowLocal(new Date(Date.now() - 3600e3));
  store.setState(t.db, 'last_run', last);
  assert.equal(timer.nextCount(t.db), one(t.db, "SELECT datetime(?, '+12 hours') AS t", last).t);
});

test('the timer starts only with Finance installed and a store, and stops when either goes', async () => {
  const configDir = scratch();
  let installed = false;
  const tm = timer.createMoneyTimer({ configDir, installed: () => installed, tickMs: 3600e3 });
  assert.equal(tm.ensure(), false);
  installed = true;
  assert.equal(tm.ensure(), false, 'no store yet');
  assert.ok(!existsSync(store.moneyDir(configDir)), 'nothing created');
  store.connect(store.dbPath(configDir)).close();
  assert.equal(tm.ensure(), true);
  installed = false;
  await tm.tick();
  assert.equal(tm.running, false, 'a tick that finds Finance gone stops it');
});

test('pauseFor: a running count stops between banks and is waited for before the import runs', async () => {
  const t = seeded({ fresh: false });
  t.db.exec("INSERT INTO items (item_id, institution, owner, created_at) VALUES ('item2', 'Amex', 'alex', '2026-07-01 00:00:00')");
  secrets.write(t.configDir, { plaid: { client_id: 'client-test', sandbox_secret: 'secret-test' }, items: { item1: 'tok', item2: 'tok2' } });
  t.fp.items.tok2 = { item_id: 'item2', accounts: [] };
  let release;
  const gate = new Promise(r => { release = r; });
  t.fp.on('/accounts/get', (b, item) => ({ accounts: item.accounts }));
  const slow = { ...t.plaid, accounts_get: async tok => { await gate; return t.plaid.accounts_get(tok); } };
  const tm = timer.createMoneyTimer({ configDir: t.configDir, plaid: slow, installed: () => true, tickMs: 3600e3 });
  const order = [];
  const ticking = tm.tick(); // due: never run
  await new Promise(r => setTimeout(r, 20));
  assert.equal(tm.counting, true);
  const paused = tm.pauseFor(async () => { order.push(`import (counting: ${tm.counting})`); });
  order.push('asked');
  release();
  await paused;
  await ticking;
  assert.deepEqual(order, ['asked', 'import (counting: false)']);
  const synced = t.fp.calls.filter(c => c.endpoint === '/accounts/get').map(c => c.item_id);
  assert.deepEqual(synced, ['item1'], 'the count stopped before the second bank');
});

test('no Plaid keys: the cycle leaves every bank as it was', async () => {
  const t = seeded({ fresh: false });
  secrets.write(t.configDir, { plaid: {}, items: { item1: 'tok' } });
  const res = await timer.cycle(t.db, { configDir: t.configDir, plaid: t.plaid, env: 'sandbox' });
  assert.equal(res.skipped, 'NO_CREDENTIALS');
  assert.deepEqual(vals(t.db, 'SELECT status FROM items'), ['good']);
  assert.equal(t.fp.calls.length, 0);
  assert.equal(timer.counting(t.db, t.configDir, 'sandbox'), 'no_keys');
});

test('resolve_recovered closes a superseded alert too', () => {
  const t = seeded({ fresh: false });
  t.db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED'");
  for (const k of ['a', 'b']) t.db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health',?, json_object('item_id','item1','last_synced_at',?), ?)").run(`health:item1:${k}`, AS_OF, AS_OF);
  assert.equal(resolveRecovered(t.db), 1);
  assert.deepEqual(t.db.prepare('SELECT resolution FROM alerts ORDER BY id').all().map(r => r.resolution), ['superseded', null]);
});
