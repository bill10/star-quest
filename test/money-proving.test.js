// The proving sync (docs/designs/money-v2.md, "Moving from Finnamon on another computer", step 6): a finnamon.db and
// secrets.toml brought over with M2's flow sync at once against a fake Plaid (test/fake-plaid.js) with no re-link: the
// same item ids, the same access tokens, the same Plaid keys, picking up from the cursor the other Mac stored. Through
// the real server over HTTP, with the checked-in fixtures (test/fixtures/money, made by Finnamon's own Python).
// Never real Plaid; scratch folders only, never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as imp from '../server/money/import.js';
import { createPlaid } from '../server/money/plaid.js';
import { startServer } from '../server/index.js';
import { createFakePlaid, page, plaidTxn } from './fake-plaid.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-proving-')));
const SECRET_VALUES = ['access-sandbox', 'sandbox-secret-fixture', 'telegram-fixture-token', 'client-fixture-0001'];

// The drop folder holding the demo household and its secrets.toml, each Plaid bank given a cursor as the other Mac's
// own syncs would have left it. Returns { configDir, items: { item_id: { cursor, accounts } }, tokens: { item_id: token } }
function dropped() {
  const configDir = scratch();
  const dir = imp.importDir(configDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync(join(FIX, 'finnamon-demo.db'), join(dir, 'finnamon.db'));
  copyFileSync(join(FIX, 'finnamon-secrets.toml'), join(dir, 'secrets.toml'));
  const db = new DatabaseSync(join(dir, 'finnamon.db'));
  db.exec("UPDATE items SET cursor = 'other-mac-' || item_id WHERE source = 'plaid'");
  const items = {};
  for (const it of db.prepare("SELECT item_id, cursor FROM items WHERE source='plaid'").all()) {
    items[it.item_id] = { cursor: it.cursor, accounts: db.prepare('SELECT account_id, name, official_name, type, subtype, mask FROM accounts WHERE item_id=?').all(it.item_id).map(a => ({ ...a })) };
  }
  db.close();
  const tokens = secrets.parse(readFileSync(join(FIX, 'finnamon-secrets.toml'), 'utf8')).items;
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  return { configDir, items, tokens };
}

// A fake Plaid that knows the fixture's keys and tokens: each token answers for its own item, with that item's accounts
// and one new transaction after the stored cursor
function fakeFor({ items, tokens }) {
  const known = {};
  for (const [itemId, token] of Object.entries(tokens)) {
    if (!items[itemId]) continue; // a token for a bank no longer in the database
    known[token] = { item_id: itemId, accounts: items[itemId].accounts.map((a, i) => ({ ...a, balances: { current: 1000 + i, available: null } })) };
  }
  const fp = createFakePlaid({ client_id: 'client-fixture-0001', secret: 'sandbox-secret-fixture', items: known });
  fp.on('/transactions/sync', (b, item) => (b.cursor === items[item.item_id].cursor
    ? page({ added: [plaidTxn(`new-${item.item_id}`, item.accounts[0].account_id, '2026-11-19', 12.5, 'Coffee after the move')], cursor: `sq-${item.item_id}` })
    : page({ cursor: b.cursor }))); // anything else: a quiet page (a re-link would start with no cursor)
  return fp;
}

// Value: protects=the done-when "with the checked-in fixtures and fake Plaid, an imported DB syncs with no re-link (same item ids and tokens)", and the plate's bank-by-bank result; fails_when=the proving sync doesn't run, a bank is synced with another token or key, the stored cursor isn't the one sent, an item id changes or a new one appears, a bank with no token isn't named as needing a new login, the purse shows no next count, or a response carries a secret; why_new=Plaid sync is new; seam=the real server, M2's real import, the real Plaid client over an injected fetch; no_claim=real Plaid
test('Bring it over, then one proving sync: every bank with a token syncs from its stored cursor, with no re-link', async () => {
  const fx = dropped();
  const { configDir } = fx;
  const fp = fakeFor(fx);
  const plaid = createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch });
  const app = await startServer({ configDir, port: 0, billion: false, money: { plaid, tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  try {
    const before = new DatabaseSync(join(imp.importDir(configDir), 'finnamon.db'), { readOnly: true });
    const idsBefore = before.prepare('SELECT item_id FROM items ORDER BY item_id').all().map(r => r.item_id);
    const acctsBefore = before.prepare('SELECT account_id FROM accounts ORDER BY account_id').all().map(r => r.account_id);
    before.close();

    const r = await fetch(`${base}/api/money/import/run`, { method: 'POST', headers: { ...own, 'Content-Type': 'application/json' }, body: '{}' });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    for (const v of SECRET_VALUES) assert.ok(!text.includes(v), `no ${v} in the response`);
    const { proving } = JSON.parse(text).result;
    // The plate's result: three banks synced, the one with no token in secrets.toml needs a new login
    assert.deepEqual(proving.banks.map(b => [b.name, b.state, b.code]).sort(), [
      ['American Express', 'works', null], ['Chase', 'works', null], ['Fidelity', 'works', null], ['Rocket Mortgage', 'login', 'NO_TOKEN']]);
    assert.deepEqual([proving.works, proving.login, proving.skipped, proving.error], [3, 1, null, null]);
    assert.ok(proving.banks.filter(b => b.state === 'works').every(b => b.transactions === 1));

    // No re-link: each bank was called with its own token from the other Mac's secrets.toml, and its first
    // /transactions/sync carried the cursor the other Mac stored
    const syncs = fp.calls.filter(c => c.endpoint === '/transactions/sync');
    for (const itemId of ['demo-chase', 'demo-amex', 'demo-fid']) {
      const mine = fp.calls.filter(c => c.item_id === itemId);
      assert.ok(mine.length >= 3, `${itemId} was synced`);
      assert.ok(mine.every(c => c.token === fx.tokens[itemId]), `${itemId}: its own token`);
      assert.equal(syncs.find(c => c.item_id === itemId).cursor, fx.items[itemId].cursor, `${itemId}: from the stored cursor`);
    }
    assert.ok(!fp.calls.some(c => c.item_id === null), 'no call with an unknown token, and none for the bank with none');
    assert.ok(!fp.calls.some(c => c.endpoint.startsWith('/link') || c.endpoint.includes('exchange')), 'nothing was linked again');

    // The same item ids and accounts, the new rows in, the cursors moved on, the statuses as the plate said
    const db = store.connect(store.dbPath(configDir));
    try {
      assert.deepEqual(db.prepare('SELECT item_id FROM items ORDER BY item_id').all().map(x => x.item_id), idsBefore);
      assert.deepEqual(db.prepare('SELECT account_id FROM accounts ORDER BY account_id').all().map(x => x.account_id), acctsBefore);
      assert.deepEqual(Object.fromEntries(db.prepare("SELECT item_id, status FROM items WHERE source='plaid'").all().map(x => [x.item_id, x.status])),
        { 'demo-amex': 'good', 'demo-chase': 'good', 'demo-fid': 'good', 'demo-rocket': 'NO_TOKEN' });
      assert.equal(db.prepare("SELECT cursor FROM items WHERE item_id='demo-chase'").get().cursor, 'sq-demo-chase');
      assert.equal(Number(db.prepare("SELECT count(*) AS n FROM transactions WHERE transaction_id LIKE 'new-%'").get().n), 3);
      assert.ok(store.getState(db, 'last_run') > '2026-11-01 08:00:00', 'the proving sync is a count: last_run moved on');
      assert.ok(store.getState(db, 'last_backup_at'), 'and the weekly backup ran with it');
    } finally { db.close(); }

    // The purse shows the real last and next count, from the timer that started with the store
    assert.equal(app.moneyTimer.running, true);
    const p = await (await fetch(`${base}/api/money/purse`, { headers: own })).json();
    assert.equal(p.counting, 'on');
    assert.match(p.next_count, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    assert.ok(p.next_count > p.counted_at);
    assert.equal(p.banks_needing_login.map(b => b.name).join(), 'Rocket Mortgage');
  } finally { await app.close(); }
});

// Value: protects=the rule "the server must start on real Star Quest data (no money/): no timer starts and nothing is created", and that the timer starts after an Install makes a store; fails_when=the timer runs or money/ appears without Finance and a store; why_new=the timer is new; seam=the real server; no_claim=the real ~/.star-quest (a copy is checked by hand, in the PR)
test('a server with no Finance and no money folder starts no timer and creates nothing', async () => {
  const configDir = scratch();
  const app = await startServer({ configDir, port: 0, billion: false, money: { plaid: createPlaid({ configDir, fetch: () => { throw new Error('no call may be made'); } }) } });
  try {
    assert.equal(app.moneyTimer.running, false);
    assert.equal(existsSync(store.moneyDir(configDir)), false);
    writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
    assert.equal(app.moneyTimer.ensure(), false, 'installed, but no store yet');
    assert.equal(existsSync(store.moneyDir(configDir)), false);
    store.connect(store.dbPath(configDir)).close(); // what Install does
    assert.equal(app.moneyTimer.ensure(), true);
  } finally { await app.close(); }
  assert.equal(app.moneyTimer.running, false, 'closing the server stops it');
});
