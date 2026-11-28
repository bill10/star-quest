// Money M12 (docs/designs/money-v2.md, 12 and the build order's M12 row): one Remove for every kind of bank, and
// Uninstall Finance. The done-when: removing a bank leaves no token in secrets.toml; Uninstall with "delete" leaves no
// money folder. Also: keep history keeps the rows out of net worth, and uninstall/reinstall with "keep" brings it all
// back. A fixture store in a scratch config dir, a fake Plaid (test/fake-plaid.js); never real Plaid or SimpleFIN, never
// the real ~/.star-quest/money.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as purse from '../server/money/purse.js';
import { kindOf, removeBank } from '../server/money/remove.js';
import * as byHand from '../server/money/properties.js';
import { LinkError } from '../server/money/plaid-link.js';
import { createPlaid } from '../server/money/plaid.js';
import { createMoneyTools } from '../server/money/tools.js';
import { financeInstalled } from '../server/money/import.js';
import { syncFinanceSkill, skillDir } from '../server/money/skill.js';
import { startServer } from '../server/index.js';
import { createFakePlaid } from './fake-plaid.js';
import { fakeSkillsHome } from './fake-skills.js';

const AS_OF = '2026-11-19 12:00:00';
const TOKEN = 'access-sandbox-chase-1', SF_URL = 'https://a1b2c3:d4e5f6@bridge.example/simplefin';
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-remove-')));
const count = (db, sql, ...a) => Number(Object.values(db.prepare(sql).get(...a))[0]);
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 20)); } };

// Three kinds of bank: Chase through Plaid (a checking account and a card), Harbor through SimpleFIN, Coral by file
function seed(configDir) {
  const db = store.connect(store.dbPath(configDir));
  db.exec("INSERT OR IGNORE INTO owners (owner, telegram_user_id, display_name) VALUES ('sam', 1, 'Sam')");
  const item = db.prepare('INSERT INTO items (item_id, institution_id, institution, owner, source, first_synced_at, last_synced_at, created_at) VALUES (?,?,?,?,?,?,?,?)');
  item.run('item1', 'ins_1', 'Chase', 'sam', 'plaid', AS_OF, AS_OF, AS_OF);
  item.run('simplefin:CON-HARBOR', null, 'Harbor Credit Union', 'sam', 'manual', AS_OF, AS_OF, AS_OF);
  item.run('manual:coral', null, 'Coral Bank', 'sam', 'manual', AS_OF, AS_OF, AS_OF);
  db.exec("INSERT INTO sq_items (item_id, provider, simplefin_org) VALUES ('simplefin:CON-HARBOR', 'simplefin', 'harbor'), ('manual:coral', 'file', NULL)");
  const acct = db.prepare("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES (?,?,?,?,?,?,'sam')");
  const bal = db.prepare('INSERT INTO balances VALUES (?, ?, ?, ?)');
  const txn = db.prepare("INSERT INTO transactions (transaction_id, account_id, date, amount, name, raw_json) VALUES (?,?,'2026-11-02',?,?,'{}')");
  for (const [id, it, name, type, sub, mask, cur] of [
    ['chk', 'item1', 'Chase Checking', 'depository', 'checking', '4821', 1200], ['cc', 'item1', 'Sapphire', 'credit', 'credit card', '7710', 300],
    ['simplefin:ACT-hc', 'simplefin:CON-HARBOR', 'Harbor Checking', 'depository', 'checking', '3321', 4000],
    ['coral-chk', 'manual:coral', 'Coral Checking', 'depository', 'checking', '0042', 2628],
  ]) { acct.run(id, it, name, type, sub, mask); bal.run(id, AS_OF, cur, cur); txn.run(`t-${id}`, id, 12.5, `Shop ${id}`); }
  db.exec("INSERT INTO sq_imports (item_id, account_id, file_name, file_sha256, format, rows_new) VALUES ('manual:coral', 'coral-chk', 'coral.csv', 'ab', 'csv', 1)");
  db.exec("INSERT INTO sq_import_mappings (item_id, header_sig, columns_json) VALUES ('manual:coral', 'date,amount,desc', '{}')");
  db.close();
  secrets.write(configDir, { plaid: { client_id: 'cid12345678', sandbox_secret: 'sec12345678', environment: 'sandbox' }, items: { item1: TOKEN }, simplefin: { 'simplefin:CON-HARBOR': SF_URL } });
}
const fakePlaid = () => createFakePlaid({ client_id: 'cid12345678', secret: 'sec12345678', items: { [TOKEN]: { item_id: 'item1', institution_id: 'ins_1', accounts: [] } } });
function local() {
  const configDir = scratch();
  seed(configDir);
  const fp = fakePlaid();
  const db = store.connect(store.dbPath(configDir));
  return { configDir, fp, db, opts: history => ({ configDir, plaid: createPlaid({ configDir, env: 'sandbox', fetch: fp.fetch }), history }) };
}
const secretsText = configDir => readFileSync(secrets.secretsPath(configDir), 'utf8');
const ITEMS = ['item1', 'simplefin:CON-HARBOR', 'manual:coral'];

// Value: protects=the done-when "removing a bank leaves no token in secrets.toml" and keep history meaning the same for every kind: rows kept, hidden, out of net worth; fails_when=a kind leaves its token or access URL in the file, keep deletes a row, a kept account still counts, Plaid isn't told, or a kind is refused; why_new=M12 makes Remove one flow for every kind; seam=remove.js over bank-rows.js, plaid-link.js, sync-simplefin.js and secrets.js, the Plaid client to the fake; no_claim=the plate (the page test)
test('remove, keep history, every kind: no token left, rows kept and hidden, out of net worth', async () => {
  const t = local();
  try {
    assert.deepEqual(ITEMS.map(i => kindOf(t.db, i)), ['plaid', 'simplefin', 'file']);
    assert.equal(purse.purse(t.db).net_worth, 1200 - 300 + 4000 + 2628);
    const txns = count(t.db, 'SELECT count(*) FROM transactions');
    const got = [];
    for (const i of ITEMS) got.push(await removeBank(t.db, i, t.opts('keep')));
    assert.deepEqual(got.map(r => [r.kind, r.institution, r.accounts, r.history]),
      [['plaid', 'Chase', 2, 'kept'], ['simplefin', 'Harbor Credit Union', 1, 'kept'], ['file', 'Coral Bank', 1, 'kept']]);
    assert.deepEqual(t.fp.removed, ['item1'], 'Plaid is told, once, and only for the Plaid bank');
    // No token, no access URL: not in the parsed file, not anywhere in its text
    assert.deepEqual([secrets.itemTokens(t.configDir), { ...secrets.load(t.configDir).simplefin }], [{}, {}]);
    for (const v of [TOKEN, SF_URL, 'a1b2c3']) assert.ok(!secretsText(t.configDir).includes(v), `${v.slice(0, 8)}… still in secrets.toml`);
    assert.equal(secrets.plaidAuth(t.configDir, 'sandbox').client_id, 'cid12345678', 'the developer keys stay');
    // Every row kept, every account hidden, so nothing counts
    assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), txns);
    assert.equal(count(t.db, 'SELECT count(*) FROM accounts'), 4);
    assert.equal(count(t.db, 'SELECT count(*) FROM sq_account_prefs WHERE hidden_at IS NOT NULL'), 4);
    assert.equal(purse.purse(t.db).net_worth, 0, 'kept history is out of net worth');
    // Each is a bank by file now, so it can be removed again with its history
    assert.deepEqual(purse.accounts(t.db).banks.map(b => [b.name, b.provider, b.n, b.hidden]).sort(),
      [['Chase', 'file', 0, 2], ['Coral Bank', 'file', 0, 1], ['Harbor Credit Union', 'file', 0, 1]]);
    assert.equal(count(t.db, 'SELECT count(*) FROM sq_imports'), 1, 'a file bank keeps its import history');
  } finally { t.db.close(); rmSync(t.configDir, { recursive: true, force: true }); }
});

// Value: protects=delete history removing every row about the bank, for every kind, and no token left; fails_when=a table keyed by the bank or its accounts keeps a row (balances, transactions, sq_account_prefs, sq_items, sq_imports, sq_import_mappings), or a token stays; why_new=M12; seam=remove.js and bank-rows.js; no_claim=the plate
test('remove and delete history, every kind: every row about it gone, no token left; an unknown bank is refused', async () => {
  const t = local();
  try {
    t.db.exec("INSERT INTO sq_account_prefs (account_id, display_name) VALUES ('coral-chk', 'Rainy day')");
    for (const i of ITEMS) assert.equal((await removeBank(t.db, i, t.opts('delete'))).history, 'deleted');
    for (const table of ['items', 'accounts', 'balances', 'transactions', 'sq_account_prefs', 'sq_items', 'sq_imports', 'sq_import_mappings']) {
      assert.equal(count(t.db, `SELECT count(*) FROM ${table}`), 0, `${table} still has rows`);
    }
    for (const v of [TOKEN, SF_URL]) assert.ok(!secretsText(t.configDir).includes(v));
    assert.deepEqual(JSON.parse(store.getState(t.db, 'simplefin_removed')), ['simplefin:CON-HARBOR'], 'another access URL won\'t bring it back');
    await assert.rejects(removeBank(t.db, 'nope', t.opts('delete')), LinkError);
  } finally { t.db.close(); rmSync(t.configDir, { recursive: true, force: true }); }
});

// Value: protects=a thing by hand offering the same keep or delete as a bank: keep takes it out of net worth with its values in the store, delete removes them; fails_when=keep deletes a property's values or an account's balances, delete leaves them, or a kept thing still counts; why_new=M12 brings M9's Remove it… into the one Remove; seam=properties.js removeThing; no_claim=the plate (money-ledger-page.test.js)
test('a thing by hand: keep history leaves its values, out of net worth; delete removes them', () => {
  const t = local();
  try {
    const nw0 = purse.purse(t.db).net_worth;
    for (const [kind, name, value] of [['home', 'House', 500000], ['car', 'Car', 20000], ['cash', 'Jar', 300], ['loan', 'Aunt Rosa', 5000]]) byHand.addThing(t.db, { kind, name, value });
    byHand.setThing(t.db, 'property:House', { value: 510000, now: '2026-11-20 09:00:00' });
    assert.equal(purse.purse(t.db).net_worth, nw0 + 510000 + 20000 + 300 - 5000);
    const vals = name => count(t.db, 'SELECT count(*) FROM sq_property_values WHERE name=?', name);
    assert.ok(byHand.removeThing(t.db, 'property:House', { history: 'keep' }));
    assert.equal(vals('House'), 2, 'kept: both values stay');
    assert.ok(byHand.removeThing(t.db, 'property:Car', { history: 'delete' }));
    assert.equal(vals('Car'), 0, 'deleted: no value left');
    const jar = 'manual:by-hand:jar', rosa = 'manual:by-hand:aunt-rosa';
    assert.ok(byHand.removeThing(t.db, jar, { history: 'keep' }));
    assert.equal(count(t.db, 'SELECT count(*) FROM balances WHERE account_id=?', jar), 1, 'kept: its balance stays');
    assert.ok(byHand.removeThing(t.db, rosa, { history: 'delete' }));
    assert.equal(count(t.db, 'SELECT count(*) FROM accounts WHERE account_id=?', rosa), 0);
    assert.equal(purse.purse(t.db).net_worth, nw0, 'nothing removed counts, kept or not');
    assert.deepEqual(byHand.byHand(t.db).things, []);
  } finally { t.db.close(); rmSync(t.configDir, { recursive: true, force: true }); }
});

// A real server on a scratch config dir with Finance installed, the fixture store, a scratch skills home, the fake Plaid
async function server() {
  const h = await fakeSkillsHome(), configDir = scratch();
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  seed(configDir);
  const fp = fakePlaid();
  const plaid = createPlaid({ configDir, fetch: fp.fetch });
  const app = await startServer({ configDir, port: 0, billion: false, quests: { gh: async () => '{}' }, skills: { home: h.home, claudeDir: h.claude, run: async () => ({ code: 0, out: '' }) }, money: { plaid, tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`, own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (path, body) => {
    const r = await fetch(`${base}${path}`, body === undefined ? { headers: own } : { method: 'POST', headers: { ...own, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  const finance = async () => (await call('/api/skills')).json.packages.find(p => p.id === 'finance');
  const settled = () => until(async () => (await call('/api/skills')).json.job?.state !== 'running');
  return { h, configDir, fp, app, call, finance, settled, close: async () => { await app.close(); h.cleanup(); rmSync(configDir, { recursive: true, force: true }); } };
}
const money = configDir => join(configDir, 'money');

// Value: protects=the done-when "Uninstall with delete leaves no ~/.star-quest/money/" (the store, -wal/-shm, snapshots, backups, secrets.toml), the unticked "also disconnect my banks at Plaid" (a failure deletes nothing), the count timer stopping, and the money tools and finance skill leaving; and keep-then-reinstall bringing everything back; fails_when=any file is left, Plaid is called without the box, a failed disconnect deletes data, the timer keeps running, the tools stay listed, or a reinstall over kept data loses a row or a token; why_new=M12; seam=the real server's /api/skills routes over skill-packages.js, the timer and plaid-link.js to the fake; no_claim=the Skills page's drawing (skills-page.test.js)
test('uninstall Finance: keep brings it all back; delete leaves no money folder; disconnecting at Plaid is a separate box', async () => {
  const s = await server();
  try {
    assert.equal(s.app.moneyTimer.running, true, 'the timer runs while Finance and a store are there');
    let fin = await s.finance();
    assert.deepEqual([fin.installed, fin.plaidBanks], [true, 1], 'the plate knows one bank is linked through Plaid (a count, no token)');
    const nw = (await s.call('/api/money/purse')).json.net_worth;

    // Keep: the folder stays, locked; the timer stops; the tools and the skill go at Vega's next start
    let r = await s.call('/api/skills/uninstall', { id: 'finance', keepData: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await s.settled();
    assert.equal(s.app.moneyTimer.running, false, 'the count timer is stopped');
    assert.ok(existsSync(store.dbPath(s.configDir)) && existsSync(secrets.secretsPath(s.configDir)));
    assert.equal((await s.call('/api/money/purse')).status, 409, 'kept data is locked while Finance is uninstalled');
    assert.deepEqual(createMoneyTools({ configDir: s.configDir }).tools(), [], 'no money tools on Vega\'s list');
    const desk = scratch();
    syncFinanceSkill(desk, true);
    assert.equal(syncFinanceSkill(desk, financeInstalled(s.configDir)), false);
    assert.equal(existsSync(skillDir(desk)), false, 'the finance skill leaves Vega\'s desk at its next start');
    rmSync(desk, { recursive: true, force: true });
    assert.deepEqual(s.fp.removed, [], 'keep never calls Plaid');

    // Install again: everything back
    assert.equal((await s.call('/api/skills/install', { id: 'finance' })).status, 200);
    await s.settled();
    assert.equal((await s.finance()).installed, true);
    assert.equal(s.app.moneyTimer.running, true);
    assert.equal((await s.call('/api/money/purse')).json.net_worth, nw);
    assert.equal((await s.call('/api/money/accounts')).json.banks.length, 3);
    assert.equal(secrets.itemToken(s.configDir, 'item1'), TOKEN);
    assert.ok(createMoneyTools({ configDir: s.configDir }).tools().length > 0);

    // Everything the folder can hold: the store's -wal/-shm, a migration snapshot, backups
    for (const f of ['finnamon.db-wal', 'finnamon.db-shm', 'finnamon.pre-100_sq_account_prefs.db']) writeFileSync(join(money(s.configDir), f), 'x');
    mkdirSync(join(money(s.configDir), 'backups'), { recursive: true });
    writeFileSync(join(money(s.configDir), 'backups', 'finnamon-2026-11-01.db'), 'x');

    // Delete with "also disconnect": Plaid refuses, so nothing is uninstalled or deleted
    s.fp.on('/item/remove', () => s.fp.error('INTERNAL_SERVER_ERROR', 'x', { type: 'API_ERROR', http: 500 }));
    r = await s.call('/api/skills/uninstall', { id: 'finance', keepData: false, disconnectPlaid: true });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /Plaid didn’t confirm one of your banks, so I uninstalled nothing and deleted nothing/);
    assert.ok(existsSync(store.dbPath(s.configDir)) && secrets.itemToken(s.configDir, 'item1') === TOKEN);
    assert.equal((await s.finance()).installed, true);
    // A refused uninstall disconnects nothing either
    s.fp.on('/item/remove', () => assert.fail('not called for a refused uninstall'));
    assert.equal((await s.call('/api/skills/uninstall', { id: 'finance', disconnectPlaid: true })).status, 409);

    // Delete with the box ticked: /item/remove for the bank, then no money folder at all
    s.fp.on('/item/remove', null);
    r = await s.call('/api/skills/uninstall', { id: 'finance', keepData: false, disconnectPlaid: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await s.settled();
    assert.deepEqual(s.fp.removed, ['item1']);
    assert.equal(existsSync(money(s.configDir)), false, 'no money folder left');
    assert.equal(s.app.moneyTimer.running, false);
    fin = await s.finance();
    assert.deepEqual([fin.installed, fin.hasData, fin.plaidBanks], [false, false, 0]);
  } finally { await s.close(); }
});

// Value: protects=the default: deleting the data doesn't call Plaid unless the box is ticked; fails_when=an unticked delete calls /item/remove; why_new=M12; seam=the real server; no_claim=the page
test('uninstall with delete and the box unticked deletes everything and never calls Plaid', async () => {
  const s = await server();
  try {
    s.fp.on('/item/remove', () => assert.fail('Plaid is not called without the box'));
    const r = await s.call('/api/skills/uninstall', { id: 'finance', keepData: false });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await s.settled();
    assert.equal(existsSync(money(s.configDir)), false);
  } finally { await s.close(); }
});
