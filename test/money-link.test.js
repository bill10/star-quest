// Linking, renewing and removing Plaid banks, ported from Finnamon (server/money/plaid-link.js, a port of link.py),
// against a fake Plaid (test/fake-plaid.js) reached through the real client's own fetch path: never real Plaid. Each
// test names the Finnamon test it ports (tests/test_relogin.py and tests/test_link_more.py in the finnamon repo,
// v0.58.0.0). The assertions are Finnamon's, minus Telegram (the design drops it: the plate opens the URL), its CLI and
// its file lock (here the count timer's pauseFor, tested at the end). Scratch folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as link from '../server/money/plaid-link.js';
import * as sync from '../server/money/sync-plaid.js';
import * as purse from '../server/money/purse.js';
import { createMoneyTimer } from '../server/money/timer.js';
import { createPlaid, PlaidError } from '../server/money/plaid.js';
import { createFakePlaid } from './fake-plaid.js';

const T0 = 1_800_000_000;
const AS_OF = '2026-09-19 12:00:00';
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-link-')));
const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const vals = (db, sql, ...a) => Object.values(one(db, sql, ...a));
const count = (db, sql, ...a) => Number(Object.values(one(db, sql, ...a))[0]);
const state = (db, k) => store.getState(db, k);
const pe = (code, type = null) => new PlaidError({ error_code: code, error_message: 'x', ...(type ? { error_type: type } : {}) });
const throws = e => () => { throw e; };
const ok = item => ({ item_id: item, accounts: 1, transactions: 0, holdings: 0, error: null });

// tests/conftest.py seed() and test_relogin.py's env fixture: one owner, item1 (Chase) with a checking account and a
// card, its token in secrets.toml, broken (ITEM_LOGIN_REQUIRED). link_token_create answers lt1, lt2, … with
// https://hosted.plaid.com/1, …, and records which access token it was made for (made). link_token_get: nobody yet.
function env({ broken = true } = {}) {
  const configDir = scratch();
  const db = store.connect(store.dbPath(configDir));
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('alex', 111, 'Alex')");
  db.prepare("INSERT OR IGNORE INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at, created_at) VALUES ('item1','ins_1','Chase','alex',?,?,?)")
    .run('2026-06-01 00:00:00', AS_OF, '2026-06-01 00:00:00');
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk','item1','Chase Checking','depository','checking','4821','alex')");
  db.exec("INSERT OR IGNORE INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('cc','item1','Sapphire','credit','credit card','7710','alex')");
  secrets.write(configDir, { plaid: { client_id: 'c', sandbox_secret: 's' }, items: { item1: 'access-sandbox-x' } });
  const fp = createFakePlaid({ client_id: 'c', secret: 's', items: { 'access-sandbox-x': { item_id: 'item1', institution_id: 'ins_1', accounts: [] } } });
  const made = [];
  fp.on('/link/token/create', b => { made.push(b.access_token ?? null); return { link_token: `lt${made.length}`, hosted_link_url: `https://hosted.plaid.com/${made.length}`, expiration: 'e' }; });
  fp.on('/link/token/get', () => ({ link_sessions: [] })); // opened by nobody yet; tests that need more say so
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  if (broken) db.prepare("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_error='login', last_synced_at=? WHERE item_id='item1'").run(AS_OF); // broken again later
  const t = { configDir, db, fp, plaid, made, opts: (o = {}) => ({ configDir, plaid, ...o }) };
  t.sessions = s => fp.on('/link/token/get', typeof s === 'function' ? s : () => ({ link_sessions: s }));
  return t;
}
function alert(db, key = 'health:item1:2026-10-04', kind = 'sync_health', status = 'ITEM_LOGIN_REQUIRED') {
  db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of, sent_at) VALUES ('rule',?,?,?,'2026-10-04','2026-10-04 09:00:00')")
    .run(kind, key, JSON.stringify({ item_id: 'item1', institution: 'Chase', status, owner: 'alex', expires: '2026-11-01' }));
  return one(db, 'SELECT * FROM alerts WHERE key=?', key);
}
const finished = proof => [{ finished_at: 'y', results: proof ? { item_add_results: [{ public_token: 'p' }] } : {} }];
const resolution = (db, id) => one(db, 'SELECT resolution FROM alerts WHERE id=?', id).resolution;
const sessionsOf = db => JSON.parse(state(db, 'update_sessions'));

// --- tests/test_relogin.py --------------------------------------------------------------------

test('test_reconnect_needs_no_chat_reuses_a_fresh_session_and_skips_the_assistants_budget', async () => {
  const t = env();
  store.setState(t.db, 'update_links', JSON.stringify([['item1', T0 - 60]])); // the assistant sent one a minute ago
  const r = await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  assert.deepEqual([r.url, r.reused, t.made], ['https://hosted.plaid.com/1', false, ['access-sandbox-x']]);
  assert.equal((await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + 5 }))).url, 'https://hosted.plaid.com/1'); // a double click: one session
  assert.equal(t.made.length, 1);
  assert.equal((await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + link.UPDATE_REUSE_S }))).url, 'https://hosted.plaid.com/2');
  assert.deepEqual(sessionsOf(t.db).map(x => x.link_token), ['lt1', 'lt2']);
  assert.deepEqual(JSON.parse(state(t.db, 'update_links')), [['item1', T0 - 60]]); // a click spends none of the assistant's links
  await assert.rejects(link.startUpdate(t.db, 'nope', t.opts()), /no linked bank/);
});

test('test_the_chats_fix_link_is_remembered_too (the session shape)', async () => {
  const t = env();
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  assert.deepEqual(sessionsOf(t.db)[0], { item_id: 'item1', link_token: 'lt1', url: 'https://hosted.plaid.com/1', started_at: T0, expires_at: T0 + link.UPDATE_SESSION_TTL_S });
  assert.match(state(t.db, 'update_sessions'), /^\[\{"item_id": "item1", "link_token": "lt1"/); // Python's json.dumps text, as Finnamon writes it
});

test('test_the_tick_syncs_a_finished_relogin_at_once_resolves_its_alerts_and_says_so', async () => {
  const t = env();
  t.db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('item_1', 'Chase', 'alex', 'ITEM_LOGIN_REQUIRED')");
  secrets.update(t.configDir, { items: { item_1: 'access-sandbox-y' } });
  t.fp.items['access-sandbox-y'] = { item_id: 'item_1', accounts: [] };
  const a = alert(t.db, 'health:item_1:2026-10-04'), c = alert(t.db, 'health:item_1:consent:2026-11-01', 'consent_expiring');
  const other = alert(t.db); // health:item1:..., which LIKE 'health:item_1:%' would have matched
  await link.startUpdate(t.db, 'item_1', t.opts({ now: T0 }));
  const synced = [];
  const fakeSync = async (db, item) => { synced.push(item); db.prepare("UPDATE items SET status='good' WHERE item_id=?").run(item); return { ...ok(item), accounts: 2 }; };
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: fakeSync })), []); // not opened yet
  assert.ok(state(t.db, 'update_sessions'));
  t.sessions([{ started_at: 'x' }]); // logging in
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + 120, sync: fakeSync })), []);
  assert.deepEqual(synced, []);
  t.sessions([{ finished_at: 'y', results: { item_add_results: [{ public_token: 'p' }] } }]);
  const out = await link.checkUpdates(t.db, t.opts({ now: T0 + 180, sync: fakeSync }));
  assert.deepEqual(synced, ['item_1']);
  assert.deepEqual(out.map(r => [r.item_id, r.institution, r.sync.synced]), [['item_1', 'Chase', true]]);
  assert.deepEqual(vals(t.db, "SELECT status, last_error FROM items WHERE item_id='item_1'"), ['good', null]);
  assert.equal(resolution(t.db, a.id), 'reconnected');
  assert.equal(resolution(t.db, c.id), 'reconnected');
  assert.equal(resolution(t.db, other.id), null);
  assert.equal(state(t.db, 'update_sessions'), null);
  await link.checkUpdates(t.db, t.opts({ now: T0 + 240, sync: fakeSync }));
  assert.deepEqual(synced, ['item_1']); // once
});

test('test_a_finished_relogin_closes_the_alert_even_when_the_syncs_last_call_is_rate_limited', async () => {
  const t = env();
  const a = alert(t.db, `health:item1:ITEM_LOGIN_REQUIRED:${AS_OF}`);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions([{ finished_at: 'y', on_success: { public_token: 'p' } }]);
  const rate = pe('RATE_LIMIT', 'RATE_LIMIT_EXCEEDED');
  const steps = { syncAccounts: async () => [], syncTransactions: async (db, item, tok, now) => { sync.applyPage(db, item, { next_cursor: 'c1', added: [], modified: [], removed: [] }, now); throw rate; } }; // a page applied, the next one rate limited
  const r = await link.checkUpdates(t.db, t.opts({ now: T0 + 120, syncOpts: { steps } }));
  assert.equal(r[0].sync.error, 'RATE_LIMIT');
  assert.deepEqual(vals(t.db, "SELECT status, last_error FROM items WHERE item_id='item1'"), ['good', null]);
  assert.equal(resolution(t.db, a.id), 'recovered');
  assert.equal(state(t.db, 'update_sessions'), null); // back: not retried for an hour
});

test('test_a_tokenless_relogin_whose_sync_is_rate_limited_still_says_reconnected', async () => {
  const t = env();
  const a = alert(t.db, `health:item1:ITEM_LOGIN_REQUIRED:${AS_OF}`);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions([{ finished_at: 'y', results: {} }]); // closed, no token
  const rate = pe('RATE_LIMIT', 'RATE_LIMIT_EXCEEDED');
  const steps = { syncAccounts: async () => [], syncTransactions: async (db, item, tok, now) => { sync.applyPage(db, item, { next_cursor: 'c1', added: [], modified: [], removed: [] }, now); throw rate; } }; // a page applied, the next one rate limited
  const r = await link.checkUpdates(t.db, t.opts({ now: T0 + 60, syncOpts: { steps } }));
  assert.equal(r[0].sync.error, 'RATE_LIMIT');
  assert.equal(r[0].sync.synced, true);
  assert.equal(resolution(t.db, a.id), 'recovered');
  assert.equal(state(t.db, 'update_sessions'), null);
  t.db.prepare("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_error='login', last_synced_at=? WHERE item_id='item1'").run(AS_OF); // broken again later
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + 600 }));
  const r2 = await link.checkUpdates(t.db, t.opts({ now: T0 + 660, syncOpts: { steps: { ...steps, syncAccounts: throws(rate) } } })); // no page applied: not back
  assert.equal(r2[0].sync.error, 'RATE_LIMIT');
  assert.equal(r2[0].sync.synced, false);
  assert.ok(state(t.db, 'update_sessions'), 'an outage before any page is retried next tick');
});

test('test_two_sessions_for_one_bank_sync_it_once', async () => {
  const t = env();
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + link.UPDATE_REUSE_S }));
  const synced = [];
  t.sessions(finished(true));
  const r = await link.checkUpdates(t.db, t.opts({ now: T0 + link.UPDATE_REUSE_S + 60, sync: async (db, item) => { synced.push(item); return { error: null }; } }));
  assert.equal(r.length, 1);
  assert.deepEqual(synced, ['item1']);
  assert.equal(state(t.db, 'update_sessions'), null);
});

test('test_closed_expired_and_forgotten_sessions_are_dropped_quietly', async () => {
  const t = env();
  const a = alert(t.db);
  const stillBroken = async (db, item) => ({ item_id: item, error: 'ITEM_LOGIN_REQUIRED' });
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions([{ finished_at: 'y', exit: { error: null } }]); // closed without logging in
  assert.equal((await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: stillBroken })))[0].sync.error, 'ITEM_LOGIN_REQUIRED');
  assert.equal(state(t.db, 'update_sessions'), null);
  assert.equal(one(t.db, 'SELECT resolved_at FROM alerts WHERE id=?', a.id).resolved_at, null); // still broken: still open
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(() => { throw new Error('an expired session is not polled'); });
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + link.UPDATE_SESSION_TTL_S })), []);
  assert.equal(state(t.db, 'update_sessions'), null);
  t.sessions([]);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(() => t.fp.error('INVALID_LINK_TOKEN', 'x', { type: 'INVALID_INPUT' }));
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: stillBroken }));
  assert.equal(state(t.db, 'update_sessions'), null);
  t.sessions([]);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(() => t.fp.error('INTERNAL_SERVER_ERROR', 'x', { type: 'API_ERROR', http: 500 }));
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60 }));
  assert.ok(state(t.db, 'update_sessions'), 'an outage is retried next tick');
  store.setState(t.db, 'update_sessions', 'not json');
  assert.deepEqual(await link.checkUpdates(t.db, t.opts()), []); // a corrupt row never wedges the tick
});

test('test_a_failed_chat_message_still_reconnects_every_finished_bank (every finished bank syncs)', async () => {
  const t = env();
  t.db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('item_2', 'Ally', 'alex', 'ITEM_LOGIN_REQUIRED')");
  secrets.update(t.configDir, { items: { item_2: 'access-sandbox-z' } });
  t.fp.items['access-sandbox-z'] = { item_id: 'item_2', accounts: [] };
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  await link.startUpdate(t.db, 'item_2', t.opts({ now: T0 }));
  const synced = [];
  t.sessions([{ finished_at: 'y', results: {} }]);
  const r = await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: async (db, item) => { synced.push(item); return { item_id: item, error: null }; } }));
  assert.deepEqual(r.map(x => x.item_id), ['item1', 'item_2']);
  assert.deepEqual(synced, ['item1', 'item_2']);
  assert.deepEqual(new Set(t.db.prepare("SELECT status FROM items WHERE item_id IN ('item1', 'item_2')").all().map(x => x.status)), new Set(['good']));
  assert.equal(state(t.db, 'update_sessions'), null); // not re-synced next tick
});

test('test_a_bank_unlinked_mid_relogin_is_dropped_without_a_sync', async () => {
  const t = env();
  t.db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('item_3', 'Ally', 'alex', 'ITEM_LOGIN_REQUIRED')");
  secrets.update(t.configDir, { items: { item_3: 'access-sandbox-z' } });
  t.fp.items['access-sandbox-z'] = { item_id: 'item_3', accounts: [] };
  await link.startUpdate(t.db, 'item_3', t.opts({ now: T0 }));
  t.db.exec("DELETE FROM items WHERE item_id='item_3'"); // removed meanwhile
  t.sessions([{ finished_at: 'y', results: {} }]);
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: () => assert.fail('an unlinked bank is not synced') })), []);
  assert.equal(state(t.db, 'update_sessions'), null);
});

test('test_cli_web_reports_a_plaid_error_and_remembers_no_session (Reconnect)', async () => {
  const t = env();
  t.fp.on('/link/token/create', () => t.fp.error('INVALID_ACCESS_TOKEN', 'x', { type: 'INVALID_INPUT' }));
  await assert.rejects(link.startUpdate(t.db, 'item1', t.opts()), e => e instanceof PlaidError && e.code === 'INVALID_ACCESS_TOKEN');
  assert.equal(state(t.db, 'update_sessions'), null);
});

test('test_a_page_closed_on_a_bank_that_still_syncs_proves_nothing', async () => {
  // an expiring connection: the bank is good and syncs either way, so a closed page must not silence the expiry warning
  const t = env({ broken: false });
  const c = alert(t.db, 'health:item1:consent:2026-11-01', 'consent_expiring');
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(false));
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: () => assert.fail('nothing to check: the bank never broke') })), []);
  assert.equal(state(t.db, 'update_sessions'), null);
  assert.equal(one(t.db, 'SELECT resolved_at FROM alerts WHERE id=?', c.id).resolved_at, null);
  t.sessions([]);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(true)); // logged in: the consent is renewed
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: async (db, item) => ok(item) }));
  assert.equal(resolution(t.db, c.id), 'reconnected');
});

test('test_a_closed_page_on_a_broken_bank_resolves_only_if_the_sync_works_and_never_the_consent_alert', async () => {
  const t = env();
  const a = alert(t.db), c = alert(t.db, 'health:item1:consent:2026-11-01', 'consent_expiring');
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(false)); // update-mode results can be thin: the sync decides
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: async (db, item) => ok(item) }));
  assert.deepEqual([resolution(t.db, a.id), resolution(t.db, c.id)], ['reconnected', null]);
});

test('test_a_resolved_alert_frees_its_key_so_a_second_break_today_alerts_again', async () => {
  const t = env();
  const a = alert(t.db);
  await link.reconnect(t.db, 'item1', t.opts({ sync: async (db, item) => ok(item) }));
  assert.equal(one(t.db, 'SELECT key FROM alerts WHERE id=?', a.id).key, `health:item1:2026-10-04:reconnected:${a.id}`);
  assert.equal(alert(t.db).resolved_at, null); // the detector's INSERT OR IGNORE lands
});

test('test_a_sync_that_raises_keeps_the_session_for_the_next_tick', async () => {
  const t = env();
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(true));
  const locked = Object.assign(new Error('database is locked'), { code: 'ERR_SQLITE_ERROR' });
  await assert.rejects(link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: throws(locked) })), /database is locked/);
  assert.ok(state(t.db, 'update_sessions'));
});

test('test_a_session_opened_while_the_tick_runs_survives_and_polling_needs_no_lock', async () => {
  const t = env();
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  const polled = [];
  let held = false;
  const exclusive = async fn => { held = true; try { return await fn(); } finally { held = false; } };
  t.sessions(b => { assert.equal(held, false, 'polled outside the lock'); polled.push(b.link_token); return { link_sessions: [{ started_at: 'x' }] }; });
  assert.deepEqual(await link.checkUpdates(t.db, t.opts({ now: T0 + 60, exclusive })), []);
  assert.deepEqual(polled, ['lt1']);
  const syncAndClick = async (db, item) => { // the person clicks Reconnect again mid-sync
    t.sessions(b => (b.link_token === 'lt1' ? { link_sessions: finished(true) } : { link_sessions: [] }));
    await link.startUpdate(db, 'item1', t.opts({ now: T0 + link.UPDATE_REUSE_S }));
    return { item_id: item, error: null };
  };
  t.sessions(b => (b.link_token === 'lt1' ? { link_sessions: finished(true) } : { link_sessions: [] }));
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: syncAndClick, exclusive }));
  assert.deepEqual(sessionsOf(t.db).map(x => x.link_token), ['lt2']);
});

test('test_reconnect_never_hands_back_a_session_that_is_already_over', async () => {
  const t = env();
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(false)); // closed, and the tick has not run yet
  assert.equal((await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + 5 }))).url, 'https://hosted.plaid.com/2');
  t.sessions(() => t.fp.error('INTERNAL_SERVER_ERROR', 'x', { type: 'API_ERROR', http: 500 }));
  assert.equal((await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + 10 }))).reused, false); // unknown: a new one
});

test('test_status_flags_which_banks_the_accounts_page_may_offer_reconnect_for (the accounts modal)', () => {
  const t = env({ broken: false });
  for (const [iid, st, src, inst] of [['bad', 'INSTITUTION_DOWN', 'plaid', 'B1'], ['nt', 'NO_TOKEN', 'plaid', 'B2'], ['manual:x', 'good', 'manual', 'B3'], ['pd', 'PENDING_DISCONNECT', 'plaid', 'B4']]) {
    t.db.prepare("INSERT INTO items(item_id, institution, owner, status, source) VALUES (?, ?, 'alex', ?, ?)").run(iid, inst, st, src);
  }
  const got = Object.fromEntries(purse.accounts(t.db).banks.flatMap(b => b.logins.map(l => [l.id, l.reconnect])));
  assert.deepEqual(got, { item1: false, bad: true, nt: false, 'manual:x': false, pd: true });
  const pd = purse.accounts(t.db).banks.find(b => b.name === 'B4');
  assert.deepEqual([pd.status, pd.reconnect_item], ['login', 'pd']); // PENDING_DISCONNECT is a re-login, as Finnamon's cli reads it
});

test('consent expiry: an open consent_expiring alert puts a date and Reconnect on a bank that still syncs', () => {
  const t = env({ broken: false });
  alert(t.db, 'health:item1:consent:2026-11-01', 'consent_expiring');
  const b = purse.accounts(t.db).banks.find(x => x.name === 'Chase');
  assert.deepEqual([b.need, b.consent_expires, b.reconnect_item], [false, '2026-11-01', 'item1']);
  t.db.exec("UPDATE alerts SET resolved_at='2026-10-05' WHERE kind='consent_expiring'");
  assert.deepEqual([purse.accounts(t.db).banks[0].consent_expires, purse.accounts(t.db).banks[0].reconnect_item], [null, null]);
});

test('test_a_bank_a_cycle_already_fixed_still_gets_its_alert_resolved_and_the_message', async () => {
  // the person logged in while a sync cycle ran: the cycle set the bank good before the tick saw the session end
  const t = env();
  const a = alert(t.db), c = alert(t.db, 'health:item1:consent:2026-11-01', 'consent_expiring');
  t.db.exec("UPDATE items SET status='good', last_error=NULL WHERE item_id='item1'");
  const s = async (db, item) => ok(item);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(false)); // thin results: no token
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: s }));
  assert.equal(resolution(t.db, a.id), 'reconnected');
  assert.deepEqual(vals(t.db, 'SELECT resolution, key FROM alerts WHERE id=?', c.id), [null, 'health:item1:consent:2026-11-01']); // no proof: the expiry warning stays
  t.sessions([]);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 + link.UPDATE_REUSE_S }));
  t.sessions(finished(true));
  await link.checkUpdates(t.db, t.opts({ now: T0 + link.UPDATE_REUSE_S + 60, sync: s })); // renewed: resolved, and its key freed
  assert.deepEqual(vals(t.db, 'SELECT resolution, key FROM alerts WHERE id=?', c.id), ['reconnected', `health:item1:consent:2026-11-01:reconnected:${c.id}`]);
  assert.equal(alert(t.db, 'health:item1:consent:2026-11-01', 'consent_expiring').resolved_at, null); // a date the login did not move warns again
});

test('test_a_transient_plaid_error_after_the_login_keeps_the_session_and_its_proof', async () => {
  const t = env();
  const a = alert(t.db);
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(true));
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: async (db, item) => ({ item_id: item, error: 'INTERNAL_SERVER_ERROR', transient: true }) }));
  assert.ok(state(t.db, 'update_sessions')); // Plaid's outage, not the bank's answer
  await link.checkUpdates(t.db, t.opts({ now: T0 + 120, sync: async (db, item) => ok(item) }));
  assert.equal(resolution(t.db, a.id), 'reconnected');
  assert.equal(state(t.db, 'update_sessions'), null);
});

test('test_a_closed_reconnect_on_a_quiet_bank_in_an_outage_is_dropped', async () => {
  const t = env({ broken: false });
  alert(t.db, 'health:item1:stale:2026-10-13 03:37:00', 'sync_health', 'good');
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  t.sessions(finished(false));
  const synced = [];
  const s = async (db, item) => { synced.push(item); return { item_id: item, error: 'INSTITUTION_NOT_RESPONDING', transient: true }; };
  await link.checkUpdates(t.db, t.opts({ now: T0 + 60, sync: s }));
  await link.checkUpdates(t.db, t.opts({ now: T0 + 120, sync: s }));
  assert.deepEqual(synced, ['item1']);
  assert.equal(state(t.db, 'update_sessions'), null);
});

test('test_a_session_with_a_non_numeric_time_reads_as_no_session', async () => {
  const t = env();
  store.setState(t.db, 'update_sessions', JSON.stringify([{ item_id: 'item1', link_token: 'lt', url: 'u', started_at: 'soon', expires_at: 1 }]));
  assert.deepEqual(await link.checkUpdates(t.db, t.opts()), []);
  assert.equal((await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }))).reused, false);
});

// --- tests/test_link_more.py ------------------------------------------------------------------

test('test_link_start_register_complete_announce', async () => {
  const t = env({ broken: false });
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's' } });
  const seen = [];
  t.fp.on('/link/token/create', b => { seen.push([b.user.client_user_id, b.access_token ?? null, !!b.hosted_link]); return { link_token: 'lt', hosted_link_url: 'https://h', expiration: 'e' }; });
  assert.deepEqual(await link.start('alex', t.opts()), { link_token: 'lt', url: 'https://h', expiration: 'e' });
  assert.deepEqual(seen.at(-1), ['star-quest-alex', null, true]);
  await assert.rejects(link.start('alex', t.opts({ updateItem: 'item1' })), /no token for item/); // update mode needs the token in secrets.toml
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's' }, items: { item1: 'access-sandbox-x' } });
  await link.start('alex', t.opts({ updateItem: 'item1' }));
  assert.deepEqual(seen.at(-1), ['star-quest-alex', 'access-sandbox-x', true]);
  // registerItem: item/get failing is not fatal; institution name falls back to the id lookup, then to the item_id
  t.fp.items.tok2 = { item_id: 'item2', accounts: [] };
  t.fp.on('/item/get', () => t.fp.error('API_ERROR', 'x', { type: 'API_ERROR', http: 500 }));
  assert.equal(await link.registerItem(t.db, 'jane', 'tok2', 'item2', t.opts()), 'item2');
  assert.deepEqual(vals(t.db, "SELECT institution, owner, status FROM items WHERE item_id='item2'"), [null, 'jane', 'good']);
  assert.equal(count(t.db, "SELECT count(*) FROM owners WHERE owner='jane'"), 1);
  assert.equal(secrets.itemToken(t.configDir, 'item2'), 'tok2');
  t.fp.on('/item/get', () => ({ item: { institution_id: 'ins_9' } }));
  t.fp.on('/institutions/get_by_id', () => ({ institution: { name: 'Ally' } }));
  assert.equal(await link.registerItem(t.db, 'jane', 'tok2', 'item2', t.opts()), 'Ally');
  assert.equal(one(t.db, "SELECT institution FROM items WHERE item_id='item2'").institution, 'Ally');
  // complete, update mode: no exchange, status reset, resync
  t.db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_error='x' WHERE item_id='item1'");
  const synced = [];
  const s = async (db, i, o) => { synced.push([i, o.token ?? null]); return { item_id: i, accounts: 1, transactions: 2, error: null }; };
  t.fp.on('/item/public_token/exchange', () => assert.fail('update mode must not exchange'));
  t.db.exec("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health','health:item1:x','{}','2026-10-04')");
  const r = await link.complete(t.db, 'alex', '', t.opts({ updateItem: 'item1', sync: s }));
  assert.ok(r.updated);
  assert.deepEqual(synced, [['item1', null]]);
  assert.deepEqual(vals(t.db, "SELECT status, last_error FROM items WHERE item_id='item1'"), ['good', null]);
  assert.deepEqual(t.db.prepare("SELECT resolution, resolved_at IS NOT NULL AS r FROM alerts WHERE key LIKE 'health:item1:%'").all().map(x => [x.resolution, x.r]), [['reconnected', 1]]);
  // complete, new Item: exchange → register → first sync → mirror scan
  t.fp.items.tok3 = { item_id: 'item3', accounts: [] };
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'item3', access_token: 'tok3' }));
  t.fp.on('/item/get', () => ({ item: { institution_id: 'ins_1', institution_name: 'Chase' } }));
  const r2 = await link.complete(t.db, 'jane', 'public-x', t.opts({ sync: s }));
  assert.deepEqual([r2.item_id, r2.institution, r2.mirror_candidates], ['item3', 'Chase', []]);
  assert.deepEqual(synced.at(-1), ['item3', 'tok3']);
  assert.equal(secrets.itemToken(t.configDir, 'item3'), 'tok3');
  // detectMirrors ignores same-mask accounts with too little shared history
  t.db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('chk_j','item2','x','depository','checking','4821','joint')");
  t.db.exec("UPDATE items SET institution_id='ins_1' WHERE item_id='item2'");
  assert.deepEqual(link.detectMirrors(t.db, 'item2'), []);
});

test('test_link_remove_drops_item_rows_and_token', async () => {
  const t = env({ broken: false });
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's', production_secret: 'p' }, items: { item1: 'access-sandbox-x', other: 'tok2' } });
  const removed = [];
  t.fp.on('/item/remove', b => { removed.push(b.access_token); return {}; });
  t.db.prepare("INSERT INTO balances VALUES ('chk', ?, 1, 1)").run(AS_OF);
  t.db.exec("INSERT INTO transactions (transaction_id, account_id, date, amount, name, raw_json) VALUES ('t1','chk','2026-09-01',5,'X','{}')");
  await link.remove(t.db, 'item1', t.opts());
  assert.deepEqual(removed, ['access-sandbox-x']);
  assert.deepEqual(secrets.itemTokens(t.configDir), { other: 'tok2' });
  assert.deepEqual({ ...secrets.load(t.configDir).plaid }, { client_id: 'c', sandbox_secret: 's', production_secret: 'p' }); // other sections untouched
  assert.equal(count(t.db, "SELECT count(*) FROM items WHERE item_id='item1'"), 0);
  assert.equal(count(t.db, "SELECT count(*) FROM accounts WHERE item_id='item1'"), 0);
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), 0);
  await assert.rejects(link.remove(t.db, 'nope', t.opts()), link.LinkError);
});

test('test_link_remove_without_token_skips_plaid_and_secrets', async () => {
  const t = env({ broken: false });
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's' }, items: { other: 'tok2' } });
  const before = readFileSync(secrets.secretsPath(t.configDir), 'utf8');
  t.fp.on('/item/remove', () => assert.fail('no token, so no Plaid call'));
  const r = await link.remove(t.db, 'item1', t.opts());
  assert.deepEqual(r, { removed: 'item1', institution: 'Chase', accounts: 2, history: 'deleted' });
  assert.equal(count(t.db, 'SELECT count(*) FROM items'), 0);
  assert.equal(readFileSync(secrets.secretsPath(t.configDir), 'utf8'), before); // not rewritten
});

test('test_link_remove_tolerates_invalid_access_token_but_reraises_others', async () => {
  const t = env({ broken: false });
  t.fp.on('/item/remove', () => t.fp.error('RATE_LIMIT_EXCEEDED', 'x', { type: 'RATE_LIMIT_EXCEEDED', http: 429 }));
  await assert.rejects(link.remove(t.db, 'item1', t.opts()), PlaidError);
  assert.equal(count(t.db, 'SELECT count(*) FROM items'), 1);
  assert.deepEqual(secrets.itemTokens(t.configDir), { item1: 'access-sandbox-x' }); // untouched
  t.fp.on('/item/remove', () => t.fp.error('INVALID_ACCESS_TOKEN', 'x', { type: 'INVALID_INPUT' }));
  assert.equal((await link.remove(t.db, 'item1', t.opts())).removed, 'item1');
  assert.equal(count(t.db, 'SELECT count(*) FROM items'), 0);
  assert.deepEqual(secrets.itemTokens(t.configDir), {});
});

test('test_link_remove_unlinks_mirrors_and_drops_all_account_rows', async () => {
  const t = env({ broken: false });
  t.db.exec("INSERT INTO items (item_id, owner) VALUES ('item2','alex')");
  t.db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner, mirror_of) VALUES ('chk_j','item2','x','depository','checking','4821','alex','chk')");
  t.db.prepare("INSERT INTO balances VALUES ('chk', ?, 1, 1)").run(AS_OF);
  t.db.prepare("INSERT INTO recurring (stream_id, account_id, direction, merchant_name, frequency, avg_amount, last_amount, first_date, last_date, status, first_seen_at) "
    + "VALUES ('s','chk','outflow','Netflix','MONTHLY',15,15,'2026-01-05','2026-09-05','MATURE',?)").run(AS_OF);
  t.db.prepare("INSERT INTO holdings (account_id, security_id, as_of, name, ticker, quantity, price, value) VALUES ('cc','s1',?,'V','VOO',1,1,1)").run(AS_OF);
  t.db.exec("INSERT INTO settings (account_id, key, value) VALUES ('chk','low_balance_threshold','100')");
  t.db.exec("INSERT INTO settings (account_id, key, value) VALUES ('*','low_balance_threshold','500')");
  t.db.exec("INSERT INTO suppressions (kind, canonical, account_id) VALUES ('x','Costco','chk')");
  t.db.exec("INSERT INTO suppressions (kind, canonical, account_id) VALUES ('x','Netflix',NULL)");
  t.db.exec("INSERT INTO transactions (transaction_id, account_id, date, amount, name, raw_json) VALUES ('t1','chk','2026-09-05',10,'COSTCO','{}')");
  t.db.exec("INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed) VALUES ('t1','FOOD_AND_DRINK','FOOD_AND_DRINK_GROCERIES')");
  await link.remove(t.db, 'item1', t.opts());
  assert.equal(count(t.db, 'SELECT count(*) FROM tx_category_override'), 0); // a re-import must not revive it
  assert.equal(one(t.db, "SELECT mirror_of FROM accounts WHERE account_id='chk_j'").mirror_of, null);
  for (const table of ['balances', 'transactions', 'recurring', 'holdings']) assert.equal(count(t.db, `SELECT count(*) FROM ${table}`), 0, table);
  assert.deepEqual(t.db.prepare('SELECT DISTINCT account_id FROM settings').all().map(x => x.account_id), ['*']); // global settings survive
  assert.deepEqual(t.db.prepare('SELECT canonical FROM suppressions').all().map(x => x.canonical), ['Netflix']); // account-scoped gone, household-wide kept
});

test('test_link_remove_orphan_token_without_item_row', async () => {
  const t = env({ broken: false });
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's' }, items: { ghost: 'tok' } });
  t.fp.items.tok = { item_id: 'ghost' };
  t.fp.on('/item/remove', () => t.fp.error('INVALID_ACCESS_TOKEN', 'x', { type: 'INVALID_INPUT' }));
  assert.deepEqual(await link.remove(t.db, 'ghost', t.opts()), { removed: 'ghost', institution: null, accounts: 0, history: 'deleted' });
  assert.deepEqual(secrets.itemTokens(t.configDir), {});
});

test('test_link_remove_recovers_after_a_crash_and_resolves_pending_alerts', async () => {
  const t = env({ broken: false });
  t.fp.on('/item/remove', () => t.fp.error('ITEM_NOT_FOUND', 'x', { type: 'ITEM_ERROR' }));
  t.db.prepare("INSERT INTO alerts (tier, kind, key, account_id, payload_json, as_of) VALUES ('rule','low_balance','lb:chk','chk','{}',?)").run(AS_OF);
  t.db.prepare("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','sync_health','health:item1:2026-09-19','{}',?)").run(AS_OF);
  t.db.prepare("INSERT INTO alerts (tier, kind, key, account_id, payload_json, as_of, sent_at) VALUES ('rule','low_balance','lb:old','chk','{}',?,?)").run(AS_OF, AS_OF);
  assert.equal((await link.remove(t.db, 'item1', t.opts())).accounts, 2);
  assert.deepEqual(secrets.itemTokens(t.configDir), {});
  const rows = Object.fromEntries(t.db.prepare('SELECT key, resolved_at IS NOT NULL AS r, sent_at IS NOT NULL AS s FROM alerts').all().map(x => [x.key, [x.r, x.s]]));
  assert.deepEqual(rows['lb:chk'], [1, 1]);
  assert.deepEqual(rows['health:item1:2026-09-19'], [1, 1]); // never sent pointing at a dead Item
  assert.deepEqual(rows['lb:old'], [1, 1]); // a sent one leaves the open list too
  assert.deepEqual([...new Set(t.db.prepare('SELECT resolution FROM alerts').all().map(x => x.resolution))], ['unlinked']);
  assert.equal(one(t.db, "SELECT verdict FROM alerts WHERE key='lb:old'").verdict, null); // a told alert keeps what it was
});

test('remove, keep history (Star Quest): the login and token go, the rows stay, hidden, as a bank by file', async () => {
  const t = env({ broken: false });
  t.db.prepare("INSERT INTO balances VALUES ('chk', ?, 1200, 1200)").run(AS_OF);
  t.db.exec("INSERT INTO transactions (transaction_id, account_id, date, amount, name, raw_json) VALUES ('t1','chk','2026-09-01',5,'X','{}')");
  t.db.exec("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES ('cc', '2026-01-01 00:00:00')");
  await link.startUpdate(t.db, 'item1', t.opts({ now: T0 }));
  const r = await link.remove(t.db, 'item1', t.opts({ history: 'keep' }));
  assert.deepEqual(r, { removed: 'item1', institution: 'Chase', accounts: 2, history: 'kept' });
  assert.deepEqual(t.fp.removed, ['item1']); // Plaid stops billing it
  assert.deepEqual(secrets.itemTokens(t.configDir), {});
  assert.deepEqual(vals(t.db, "SELECT source, status, cursor FROM items WHERE item_id='item1'"), ['manual', 'good', null]);
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), 1);
  assert.equal(one(t.db, "SELECT hidden_at FROM sq_account_prefs WHERE account_id='cc'").hidden_at, '2026-01-01 00:00:00'); // already hidden: its date kept
  assert.ok(one(t.db, "SELECT hidden_at FROM sq_account_prefs WHERE account_id='chk'").hidden_at);
  assert.equal(state(t.db, 'update_sessions'), null); // a re-login still open for it has nothing left to renew
  const b = purse.accounts(t.db).banks.find(x => x.name === 'Chase');
  assert.deepEqual([b.provider, b.n, b.hidden], ['file', 0, 2]);
  assert.equal(purse.purse(t.db).net_worth, 0); // out of net worth
  const res = await sync.syncAll(t.db, { configDir: t.configDir, plaid: t.plaid });
  assert.deepEqual(res, []); // nothing syncs it any more
});

test('test_link_complete_survives_a_failed_first_sync', async () => {
  const t = env({ broken: false });
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'new', access_token: 'tok' }));
  const registerItem = async (db, owner, tok, item) => { db.prepare("INSERT INTO items (item_id, owner, institution) VALUES (?,?,'Chase')").run(item, owner); return 'Chase'; };
  const r = await link.complete(t.db, 'alex', 'pt', t.opts({ registerItem, sync: throws(new Error('boom')) }));
  assert.equal(r.institution, 'Chase');
  assert.match(r.sync.error, /^Error: boom/);
  assert.deepEqual(r.mirror_candidates, []);
});

// _pending_env: no token yet, link_token_create answers one Hosted Link session
function pendingEnv() {
  const t = env({ broken: false });
  secrets.write(t.configDir, { plaid: { client_id: 'c', sandbox_secret: 's' } });
  t.fp.on('/link/token/create', () => ({ link_token: 'lt', hosted_link_url: 'https://hosted.plaid.com/x', expiration: '2026-09-20T00:00:00Z' }));
  t.fakeRegister = async (db, owner, tok, item) => { db.prepare("INSERT INTO items (item_id, owner, institution) VALUES (?,?,'Chase')").run(item, owner); return 'Chase'; };
  t.okSync = async () => ({ accounts: 1, transactions: 0, holdings: 0, error: null });
  return t;
}

test('test_link_start_is_non_blocking_and_the_daemon_finishes_it', async () => {
  const t = pendingEnv();
  const s = await link.startPending(t.db, 'alex', t.opts());
  assert.equal(s.url, 'https://hosted.plaid.com/x');
  t.sessions([{ results: {} }]);
  t.fp.on('/link/token/create', () => assert.fail('must reuse'));
  const again = await link.startPending(t.db, 'alex', t.opts());
  assert.deepEqual([again.url, again.reused], ['https://hosted.plaid.com/x', true]); // the same open session
  assert.equal(JSON.parse(state(t.db, 'pending_link')).owner, 'alex');
  // still in the browser: the check does nothing
  assert.equal((await link.checkPending(t.db, t.opts()))?.state, 'waiting');
  assert.ok(state(t.db, 'pending_link'));
  // logged in: the check completes, syncs, marks the mirror
  t.sessions([{ results: { item_add_results: [{ public_token: 'pt' }] } }]);
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'new', access_token: 'tok' }));
  const detectMirrors = () => [{ new: 'n1', existing: 'chk', name: 'Checking', mask: '4821', match: 'persistent_account_id' }];
  t.db.exec("INSERT INTO items (item_id, owner, institution) VALUES ('new','alex','Chase')");
  t.db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES ('n1','new','Checking','depository','checking','4821','alex')");
  const r = await link.checkPending(t.db, t.opts({ registerItem: async () => 'Chase', sync: t.okSync, detectMirrors }));
  assert.equal(r.state, 'linked');
  assert.equal(r.marked_joint.length, 1);
  assert.equal(state(t.db, 'pending_link'), null);
  assert.equal(one(t.db, "SELECT owner FROM accounts WHERE account_id='chk'").owner, 'joint');
  assert.equal(one(t.db, "SELECT mirror_of FROM accounts WHERE account_id='n1'").mirror_of, 'chk');
  assert.equal(await link.checkPending(t.db, t.opts()), null); // nothing pending
});

test('test_link_finish_reports_closed_and_expired_sessions', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  t.sessions([{ finished_at: 'x', results: {} }]);
  assert.equal((await link.checkPending(t.db, t.opts())).state, 'closed');
  assert.ok(state(t.db, 'pending_link')); // closed for now; the URL still works, keep polling
  assert.equal((await link.checkPending(t.db, t.opts())).state, 'waiting'); // said once
  // the person reopens the link and finishes: the second session wins
  t.sessions([{ finished_at: 'x', results: {} }, { results: { item_add_results: [{ public_token: 'pt' }] } }]);
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'new', access_token: 'tok' }));
  const r = await link.checkPending(t.db, t.opts({ registerItem: t.fakeRegister, sync: t.okSync }));
  assert.deepEqual([r.state, r.institution], ['linked', 'Chase']);
  assert.equal(state(t.db, 'pending_link'), null);
  await link.startPending(t.db, 'alex', t.opts());
  const p = JSON.parse(state(t.db, 'pending_link'));
  p.started_at = '2020-01-01 00:00:00';
  store.setState(t.db, 'pending_link', JSON.stringify(p));
  t.sessions(() => assert.fail('must not poll an expired session'));
  assert.deepEqual(await link.checkPending(t.db, t.opts()), { state: 'expired' });
  assert.equal(state(t.db, 'pending_link'), null);
});

test('test_failed_exchange_keeps_the_session_and_the_next_tick_succeeds', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  t.sessions([{ results: { item_add_results: [{ public_token: 'pt' }] } }]);
  t.fp.on('/item/public_token/exchange', () => t.fp.NETWORK);
  await assert.rejects(link.checkPending(t.db, t.opts()), e => e.code === 'NETWORK_ERROR');
  assert.ok(state(t.db, 'pending_link')); // the person's login is not thrown away
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'new', access_token: 'tok' }));
  assert.equal((await link.checkPending(t.db, t.opts({ registerItem: t.fakeRegister, sync: t.okSync }))).state, 'linked');
  assert.equal(state(t.db, 'pending_link'), null);
});

test('test_poll_scans_every_session_before_calling_it_closed', async () => {
  const t = env();
  const closed = { finished_at: 'x', results: {} }, good = { results: { item_add_results: [{ public_token: 'pt' }] } };
  for (const [sessions, want] of [[[closed, good], 'pt'], [[closed, closed], link.CLOSED], [[closed, { results: {} }], null], [[], null]]) {
    t.sessions(sessions);
    assert.equal(await link.pollPublicToken(t.plaid, 'lt'), want, JSON.stringify(sessions));
  }
});

test('test_pending_check_yields_to_a_running_cycle (one check at a time; the tick skips)', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  // a plate's check holds the lock while it waits on Plaid; the tick's check meanwhile skips, as Finnamon's Locked does
  let gate;
  const slow = new Promise(r => { gate = r; });
  const plaid = { ...t.plaid, link_token_get: async lt => { await slow; return t.plaid.link_token_get(lt); } };
  const first = link.checkPending(t.db, { configDir: t.configDir, plaid });
  assert.equal(await link.checkPending(t.db, t.opts({ skipIfBusy: true })), null);
  gate();
  assert.equal((await first).state, 'waiting');
});

test('test_a_rejected_link_token_clears_the_session_and_never_starves_the_sync', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  t.sessions(() => t.fp.error('INVALID_LINK_TOKEN', 'x', { type: 'INVALID_INPUT' }));
  assert.deepEqual(await link.checkPending(t.db, t.opts()), { state: 'expired' });
  assert.equal(state(t.db, 'pending_link'), null);
  assert.equal((await link.startPending(t.db, 'alex', t.opts())).url, 'https://hosted.plaid.com/x'); // a fresh session, not a wedge
  // any other Plaid failure in the pending check is logged and the count still runs
  t.sessions(() => t.fp.NETWORK);
  const tm = createMoneyTimer({ configDir: t.configDir, plaid: t.plaid, installed: () => true, tickMs: 3600e3 });
  t.db.exec("UPDATE items SET source='manual'"); // no Plaid bank to count: the cycle runs and stamps last_run
  await tm.tick();
  assert.ok(state(t.db, 'last_run'));
  assert.ok(state(t.db, 'pending_link'));
});

test('test_start_reports_a_session_that_completed_in_the_meantime', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  t.sessions([{ results: { item_add_results: [{ public_token: 'pt' }] } }]);
  t.fp.on('/item/public_token/exchange', () => ({ item_id: 'new', access_token: 'tok' }));
  t.fp.on('/link/token/create', () => assert.fail('must not open a new session'));
  const r = await link.startPending(t.db, 'alex', t.opts({ registerItem: t.fakeRegister, sync: t.okSync }));
  assert.deepEqual([r.state, r.institution], ['linked', 'Chase']);
  assert.equal(state(t.db, 'pending_link'), null);
});

test('test_a_crash_after_the_exchange_is_resumed_without_a_second_exchange', async () => {
  const t = pendingEnv();
  await link.startPending(t.db, 'alex', t.opts());
  t.sessions([{ results: { item_add_results: [{ public_token: 'pt' }] } }]);
  const exchanges = [];
  t.fp.items.tok = { item_id: 'new', accounts: [] };
  t.fp.on('/item/public_token/exchange', b => { exchanges.push(b.public_token); return { item_id: 'new', access_token: 'tok' }; });
  const dies = async () => { throw new Error('killed here'); }; // dies after the exchange
  await assert.rejects(link.checkPending(t.db, t.opts({ registerItem: async (db, o, tok, item, opts) => { secrets.update(opts.configDir, { items: { [item]: tok } }); return dies(); }, sync: t.okSync })), /killed here/);
  const p = JSON.parse(state(t.db, 'pending_link'));
  assert.equal(p.item_id, 'new');
  assert.equal(secrets.itemTokens(t.configDir).new, 'tok'); // the secret and the item_id survived
  t.fp.on('/item/get', () => ({ item: { institution_id: 'ins_3', institution_name: 'Chase' } }));
  const r = await link.checkPending(t.db, t.opts({ sync: t.okSync }));
  assert.equal(r.state, 'linked');
  assert.deepEqual(exchanges, ['pt']); // exchanged exactly once
  assert.equal(state(t.db, 'pending_link'), null);
  assert.equal(one(t.db, "SELECT institution FROM items WHERE item_id='new'").institution, 'Chase');
});

test('test_a_malformed_pending_row_is_dropped_not_retried_forever', async () => {
  const t = pendingEnv();
  for (const raw of ['not json', '{}', '{"owner": "alex"}']) {
    store.setState(t.db, 'pending_link', raw);
    assert.deepEqual(await link.checkPending(t.db, t.opts()), { state: 'expired' });
    assert.equal(state(t.db, 'pending_link'), null);
  }
});

// --- the whole path against the fake's Plaid-shaped endpoints, no stubs: link, reset_login, renew, remove -----------

test('sandbox, end to end on the fake: link a bank, renew it after sandbox_item_reset_login, remove it', async () => {
  const configDir = scratch();
  secrets.write(configDir, { plaid: { client_id: 'c', sandbox_secret: 's' } });
  const fp = createFakePlaid({ client_id: 'c', secret: 's' });
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  const db = store.connect(store.dbPath(configDir));
  const opts = { configDir, plaid };
  // link
  const s = await link.startPending(db, store.filing(db, store.JOINT), opts);
  assert.match(s.url, /^https:\/\/hosted\.plaid\.com\/link\/link-sandbox-/);
  assert.equal((await link.checkPending(db, opts)).state, 'waiting');
  fp.open(s.link_token);
  assert.equal((await link.checkPending(db, opts)).state, 'waiting');
  const { access_token: token, item_id: itemId } = fp.login(s.link_token);
  const r = await link.checkPending(db, opts);
  assert.deepEqual([r.state, r.institution, r.sync.error, r.sync.accounts], ['linked', 'First Platypus Bank', null, 3]);
  assert.equal(secrets.itemToken(configDir, itemId), token);
  assert.deepEqual(vals(db, 'SELECT owner, status FROM items WHERE item_id=?', itemId), ['me', 'good']); // a fresh store files under 'me'
  assert.equal(count(db, 'SELECT count(*) FROM accounts WHERE item_id=?', itemId), 3);
  // renew after sandbox_item_reset_login
  await plaid.sandbox_item_reset_login(token);
  const bad = await sync.syncItem(db, itemId, opts);
  assert.equal(bad.error, 'ITEM_LOGIN_REQUIRED');
  const bank = purse.accounts(db).banks.find(b => b.name === 'First Platypus Bank');
  assert.deepEqual([bank.status, bank.reconnect_item], ['login', itemId]);
  const u = await link.startUpdate(db, itemId, opts);
  assert.equal(u.reused, false);
  assert.deepEqual(await link.checkUpdates(db, opts), []); // not logged in yet
  fp.login(fp.lastLink());
  const done = await link.checkUpdates(db, opts);
  assert.deepEqual(done.map(x => [x.item_id, x.sync.synced]), [[itemId, true]]);
  assert.deepEqual(vals(db, 'SELECT status, last_error FROM items WHERE item_id=?', itemId), ['good', null]);
  assert.equal(secrets.itemToken(configDir, itemId), token); // update mode keeps the same token
  // remove
  await link.remove(db, itemId, opts);
  assert.deepEqual(fp.removed, [itemId]);
  assert.deepEqual(secrets.itemTokens(configDir), {});
  assert.equal(count(db, 'SELECT count(*) FROM items'), 0);
  // nothing the module returned or stored in the database names a key or a token
  const dump = JSON.stringify([s, r, u, done]) + JSON.stringify(db.prepare('SELECT * FROM state').all());
  for (const secret of ['"s"', token]) assert.ok(!dump.includes(secret), secret);
});

test('the timer tick finishes a link whose plate was closed', async () => {
  const configDir = scratch();
  secrets.write(configDir, { plaid: { client_id: 'c', sandbox_secret: 's' } });
  const fp = createFakePlaid({ client_id: 'c', secret: 's' });
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  const db = store.connect(store.dbPath(configDir));
  const s = await link.startPending(db, 'me', { configDir, plaid });
  fp.login(s.link_token);
  const tm = createMoneyTimer({ configDir, plaid, installed: () => true, tickMs: 3600e3 });
  await tm.tick();
  assert.equal(state(db, 'pending_link'), null);
  assert.equal(count(db, "SELECT count(*) FROM items WHERE source='plaid'"), 1);
});
