// Whose each account is (Finnamon's owners and accounts.owner): the accounts view names them only for a household of
// two or more or with a joint account, the owner is changed as `finnamon account owner` changes it, and Vega's money
// tools return and filter by it (a worker still gets none). On fixtures from Finnamon's own Python (the demo household:
// Alex, Sam and joint accounts; the 0.12 database: Robin alone), in scratch folders only. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as purse from '../server/money/purse.js';
import { createMoneyTools } from '../server/money/tools.js';
import { handleMcpMessage } from '../server/mcp.js';
import { startServer } from '../server/index.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
function setup(fixture = 'finnamon-demo.db') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-owners-')));
  writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  store.ensureMoneyDir(store.moneyDir(dir));
  copyFileSync(join(FIX, fixture), store.dbPath(dir));
  return { dir, db: store.connect(store.dbPath(dir)), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const rowsOf = view => Object.fromEntries(view.banks.flatMap(b => b.accounts).map(a => [a.id, a.owner_name]));
const json = r => JSON.parse((typeof r === 'string' ? r : JSON.stringify(r)).replace(/^[^\n{]*\n/, ''));

// Value: protects=the owner on each account and when it shows; fails_when=an account lacks its owner's display name, Joint isn't named, the household's owners or counts are wrong, a one-owner store says show, or net worth moves with owners; why_new=owners were unused; seam=purse.accounts on Finnamon's fixtures; no_claim=the page
test('the accounts view names each account\'s owner for a two-owner household, and shows nothing for one owner alone', () => {
  const demo = setup(), solo = setup('finnamon-012.db');
  try {
    const v = purse.accounts(demo.db);
    assert.equal(v.household.show, true);
    assert.deepEqual(v.household.owners.map(o => [o.name, o.accounts]), [['Alex', 1], ['Sam', 3], ['Joint', 3]]);
    assert.equal(rowsOf(v)['demo-chk'], 'Joint');
    assert.equal(rowsOf(v)['demo-401k'], 'Sam');
    assert.equal(purse.accountDetail(demo.db, 'demo-401k').household.show, true, 'the detail carries the household too');
    const s = purse.accounts(solo.db);
    assert.equal(s.household.show, false, 'one owner, every account theirs: nothing new to show');
    assert.deepEqual(s.household.owners.map(o => o.name), ['Robin']);
  } finally { demo.db.close(); solo.db.close(); demo.cleanup(); solo.cleanup(); }
});

// Value: protects=changing the owner Finnamon's way; fails_when=the write isn't accounts.owner, owner_before_merge survives (an unmerge would undo the choice), an owner outside the household is written, a mirror is changed, or net worth moves; why_new=setOwner is new; seam=the real store; no_claim=Finnamon's own unmerge
test('setOwner writes accounts.owner as `finnamon account owner` does, by key or name, and refuses anyone else', () => {
  const { db, cleanup } = setup();
  try {
    const before = purse.purse(db).net_worth;
    db.prepare("UPDATE accounts SET owner_before_merge='sam' WHERE account_id='demo-chk'").run();
    assert.deepEqual(purse.setOwner(db, 'demo-chk', 'Alex'), { id: 'demo-chk', owner: 'alex', owner_name: 'Alex' });
    assert.deepEqual({ ...db.prepare("SELECT owner, owner_before_merge FROM accounts WHERE account_id='demo-chk'").get() }, { owner: 'alex', owner_before_merge: null });
    assert.equal(purse.setOwner(db, 'demo-chk', 'JOINT').owner, 'joint');
    assert.throws(() => purse.setOwner(db, 'demo-chk', 'Robin'), e => e.status === 400 && /Alex, Sam, Joint/.test(e.message));
    assert.equal(purse.setOwner(db, 'demo-chk-twin', 'sam'), null, 'a mirror is never listed, so never changed');
    assert.equal(purse.setOwner(db, 'nope', 'sam'), null);
    assert.equal(purse.purse(db).net_worth, before, 'net worth is the household\'s whoever owns what');
  } finally { db.close(); cleanup(); }
});

// Value: protects=the owner route's gate and answer; fails_when=a foreign page can change an owner, a bad owner or account isn't refused, or the answer lacks the fresh view; why_new=the route is new; seam=the real server over HTTP; no_claim=the page
test('the owner route: own page only, a household owner only, and the fresh accounts back', async () => {
  const { dir, db, cleanup } = setup();
  db.close();
  const app = await startServer({ configDir: dir, port: 0, billion: false, money: { tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const post = (id, body, origin = base) => fetch(`${base}/api/money/accounts/${id}/owner`, { method: 'POST', headers: { cookie: app.cookie, 'X-Star-Quest': '1', origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));
  try {
    assert.equal((await post('demo-401k', { owner: 'alex' }, 'http://evil.example')).status, 403);
    assert.equal((await post('demo-401k', {})).status, 400);
    assert.equal((await post('demo-401k', { owner: 'robin' })).status, 400);
    assert.equal((await post('nope', { owner: 'alex' })).status, 404);
    const r = await post('demo-401k', { owner: 'alex' });
    assert.equal(r.status, 200);
    assert.equal(r.json.account.owner_name, 'Alex');
    assert.equal(rowsOf(r.json.accounts)['demo-401k'], 'Alex');
  } finally { await app.close(); cleanup(); }
});

// Value: protects=Vega answering "which accounts are Sam's"; fails_when=money_purse rows lack owner, money_transactions' owner filter lets another owner's row through or rows lack owner, money_account doesn't answer or change the owner, or a worker can call a money tool; why_new=owner in the tools is new; seam=the tools module and handleMcpMessage; no_claim=Claude's answer
test('Vega\'s tools give each account\'s owner, filter transactions and spending by owner, and change it; a worker gets none', () => {
  const { dir, db, cleanup } = setup();
  db.close();
  const money = createMoneyTools({ configDir: dir });
  try {
    const p = json(money.call('money_purse', {}));
    assert.deepEqual(p.owners, ['Alex', 'Sam', 'Joint']);
    assert.deepEqual(p.accounts.filter(a => a.owner === 'Sam').map(a => a.name).sort(), ['401(k)', 'Blue Cash Preferred', 'Brokerage']);
    const t = json(money.call('money_transactions', { owner: 'Sam', limit: 200 }));
    assert.ok(t.matched > 0);
    assert.ok(t.transactions.every(x => x.owner === 'Sam'), 'only Sam\'s accounts, each row saying so');
    const all = json(money.call('money_transactions', { limit: 200 }));
    assert.ok(all.transactions.some(x => x.owner === 'Joint'));
    assert.ok(all.matched > t.matched);
    assert.match(money.call('money_transactions', { owner: 'Robin' }).error, /Alex, Sam, Joint/);
    assert.equal(json(money.call('money_spend', { owner: 'joint' })).owner, 'Joint');
    assert.equal(json(money.call('money_account', { account: '401(k)', owner: 'alex' })).owner, 'Alex');
    assert.equal(json(money.call('money_account', { account: '401(k)', hidden: false })).owner, 'Alex', 'its answer always names the owner');
    const asWorker = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'money_purse', arguments: {} } }, null, null, { money, worker: { id: 'q1', title: 'x' } });
    assert.equal(asWorker.error?.code, -32602, 'a worker calling a money tool is an unknown tool');
  } finally { cleanup(); }
});

// Value: protects=a one-owner store's tool answers staying as they were; fails_when=transactions carry an owner nobody needs; why_new=new; seam=the tools on the 0.12 fixture; no_claim=none
test('a one-owner store: transactions carry no owner, the purse still names it', () => {
  const { dir, db, cleanup } = setup('finnamon-012.db');
  db.close();
  const money = createMoneyTools({ configDir: dir });
  try {
    const t = json(money.call('money_transactions', { from: '2000-01-01', limit: 5 }));
    assert.ok(t.transactions.every(x => !('owner' in x)));
    assert.ok(json(money.call('money_purse', {})).accounts.every(a => a.owner === 'Robin'));
  } finally { cleanup(); }
});
