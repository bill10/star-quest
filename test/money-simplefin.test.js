// SimpleFIN Bridge as an additional adapter (docs/designs/money-v2.md, M11), against the fake Bridge in
// test/fake-simplefin.js: never the real one. Done when: one claim, two counts a day, a 403 asks for a new setup token,
// nothing exceeds 24 requests a day; and re-syncing an overlapping window adds no duplicate rows, and no access URL
// appears in any response or log. Scratch folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import * as timer from '../server/money/timer.js';
import * as sf from '../server/money/sync-simplefin.js';
import * as purse from '../server/money/purse.js';
import { createSimplefin, claimUrl, SimpleFinError } from '../server/money/simplefin.js';
import { startServer } from '../server/index.js';
import { createFakeBridge, sampleBridge } from './fake-simplefin.js';

const NOW = '2026-11-20 08:00:00';
const DAY = 86400;
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-sf-')));
const count = (db, sql, ...a) => Number(Object.values(db.prepare(sql).get(...a))[0]);
const at = sec => store.nowLocal(new Date(sec * 1000));

function setup() {
  const configDir = scratch();
  const db = store.connect(store.dbPath(configDir));
  const nowSec = sf.epochOf(NOW);
  const fb = createFakeBridge(sampleBridge(nowSec));
  const client = createSimplefin({ fetch: fb.fetch, fakeBase: fb.base });
  return { configDir, db, fb, client, nowSec };
}

// Value: protects=the setup token is read as the protocol has it and a stranger's URL never gets a credential; fails_when=a base64url or wrapped token is refused, or a plain-http or loopback claim URL is accepted without a fake Bridge; why_new=M11; seam=simplefin.js claimUrl; no_claim=the real Bridge
test('a setup token decodes to its claim URL; anything else is BAD_TOKEN', () => {
  const tok = Buffer.from('https://bridge.example/simplefin/claim/abc123').toString('base64');
  assert.equal(claimUrl(tok).href, 'https://bridge.example/simplefin/claim/abc123');
  assert.equal(claimUrl(`${tok.slice(0, 10)}\n ${tok.slice(10)}`).href, 'https://bridge.example/simplefin/claim/abc123'); // pasted across lines
  for (const bad of ['', 'not a token!', Buffer.from('https://bridge.example/elsewhere').toString('base64'),
    Buffer.from('http://bridge.example/simplefin/claim/x').toString('base64'), Buffer.from('http://127.0.0.1:9/simplefin/claim/x').toString('base64'),
    Buffer.from('https://u:p@bridge.example/simplefin/claim/x').toString('base64')]) {
    assert.throws(() => claimUrl(bad), e => e instanceof SimpleFinError && e.code === 'BAD_TOKEN', bad);
  }
  // A fake Bridge's own loopback origin is allowed only when it is the configured fake
  assert.equal(claimUrl(Buffer.from('http://127.0.0.1:9/simplefin/claim/x').toString('base64'), 'http://127.0.0.1:9').pathname, '/simplefin/claim/x');
  assert.throws(() => createSimplefin({ fakeBase: 'https://bridge.example' }), /loopback/);
});

// Value: protects=the done-when "one claim" and the mapping into Finnamon's tables; fails_when=the token is POSTed twice, the access URL isn't in [simplefin] at 0600, items aren't source='manual' with an sq_items 'simplefin' row, ids aren't simplefin:<account>:<id>, the sign isn't Plaid's, debts aren't owed-positive, or windows exceed 90 days; why_new=M11; seam=sync-simplefin.js claim over simplefin.js to the fake; no_claim=the real Bridge
test('one claim: the access URL in [simplefin], the banks as manual items, Plaid\'s sign, 90-day windows paging back', async () => {
  const t = setup();
  const token = t.fb.setupToken();
  const r = await sf.claim(t.db, token, { client: t.client, configDir: t.configDir, now: NOW });
  assert.deepEqual(r.banks.sort(), ['simplefin:CON-HARBOR', 'simplefin:CON-TIDE']);
  assert.equal(t.fb.claimsMade, 1);
  assert.equal(t.fb.calls.filter(c => c.path === '/claim').length, 1);
  // A second claim of the same token: the Bridge's 403, said as "already used", and nothing changes
  await assert.rejects(sf.claim(t.db, token, { client: t.client, configDir: t.configDir, now: NOW }), e => e.code === 'TOKEN_USED');
  assert.equal(t.fb.claimsMade, 1);

  // Secrets: one line per bank, the same access URL, in the 0600 file; no placeholder left
  const s = secrets.load(t.configDir).simplefin;
  assert.deepEqual(Object.keys(s).sort(), ['simplefin:CON-HARBOR', 'simplefin:CON-TIDE']);
  assert.equal(s['simplefin:CON-HARBOR'], s['simplefin:CON-TIDE']);
  assert.match(s['simplefin:CON-HARBOR'], /^http:\/\/[0-9a-f]+:[0-9a-f]+@127\.0\.0\.1:9\/simplefin$/);
  assert.equal(statSync(secrets.secretsPath(t.configDir)).mode & 0o777, 0o600);
  assert.equal(sf.hasSimplefin(t.configDir), true);

  // Items and accounts in Finnamon's tables
  assert.deepEqual(t.db.prepare("SELECT i.item_id, i.institution, i.source, i.status, s.provider, s.simplefin_org FROM items i JOIN sq_items s USING (item_id) ORDER BY i.item_id").all().map(x => ({ ...x })), [
    { item_id: 'simplefin:CON-HARBOR', institution: 'Harbor Credit Union', source: 'manual', status: 'good', provider: 'simplefin', simplefin_org: 'harbor' },
    { item_id: 'simplefin:CON-TIDE', institution: 'Tidewater Bank', source: 'manual', status: 'good', provider: 'simplefin', simplefin_org: 'tidewater' },
  ]);
  const acct = id => ({ ...t.db.prepare('SELECT a.item_id, a.type, a.mask, b.current, b.available FROM accounts a JOIN balances b USING (account_id) WHERE account_id=?').get(id) });
  assert.deepEqual(acct('simplefin:ACT-hc'), { item_id: 'simplefin:CON-HARBOR', type: 'depository', mask: '3321', current: 4212.18, available: 4100 });
  assert.deepEqual(acct('simplefin:ACT-hv'), { item_id: 'simplefin:CON-HARBOR', type: 'credit', mask: null, current: 1284.5, available: null }); // owed, positive
  assert.equal(acct('simplefin:ACT-tl').type, 'loan');
  assert.equal(acct('simplefin:ACT-tl').current, 14620.33);

  // Transactions: simplefin:<account>:<id>, positive = money out
  const tx = id => ({ ...t.db.prepare('SELECT account_id, amount, name, pending FROM transactions WHERE transaction_id=?').get(id) });
  assert.deepEqual(tx('simplefin:ACT-hc:hc-1'), { account_id: 'simplefin:ACT-hc', amount: 21, name: 'Card purchase 1', pending: 0 });
  assert.deepEqual(tx('simplefin:ACT-hc:hc-0'), { account_id: 'simplefin:ACT-hc', amount: -2400, name: 'Card purchase 0', pending: 0 }); // money in
  assert.deepEqual(tx('simplefin:ACT-hc:hc-pend'), { account_id: 'simplefin:ACT-hc', amount: 12.5, name: 'Corner cafe', pending: 1 });

  // Windows: the recent one with pending (version 2), then older ones back to back, none over 90 days
  const acc = t.fb.calls.filter(c => c.path === '/accounts');
  assert.ok(acc.every(c => c.end - c.start <= 90 * DAY && c.version === '2'), JSON.stringify(acc));
  assert.equal(acc[0].pending, true);
  assert.equal(acc.length, 1 + sf.BACKFILL_PER_COUNT);
  for (let i = 1; i < acc.length; i++) assert.equal(acc[i].end, acc[i - 1].start, 'each older window ends where the newer one starts');
  // The newest 4 windows hold every row but the oldest few; the next count pages back once more, finds nothing, and stops
  const all = sampleBridge(t.nowSec).accounts.reduce((n, a) => n + a.transactions.length, 0);
  const before = count(t.db, 'SELECT count(*) FROM transactions');
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 6 * 3600) });
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), all);
  assert.ok(count(t.db, 'SELECT count(*) FROM transactions') >= before);
  const n = t.fb.calls.length;
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 12 * 3600) });
  assert.equal(t.fb.calls.length, n + 1, 'paging back is done: one request a count');
  t.db.close();
});

// Value: protects=re-syncing an overlapping window adds no duplicate rows, and pending is handled per the protocol; fails_when=an overlap doubles rows, a pending row stays after it posts under its own id, or a pending row that posts under the same id stays pending; why_new=M11; seam=sync-simplefin.js applySet; no_claim=the real Bridge
test('overlapping windows add no duplicates; a pending row gives way to the posted one', async () => {
  const t = setup();
  await sf.claim(t.db, t.fb.setupToken(), { client: t.client, configDir: t.configDir, now: NOW });
  const rows = count(t.db, 'SELECT count(*) FROM transactions');
  for (let h = 3; h <= 30; h += 9) await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + h * 3600) });
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), rows, 'the first fill had them all: overlaps add nothing');
  assert.equal(rows, sampleBridge(t.nowSec).accounts.reduce((n, a) => n + a.transactions.length, 0));
  assert.equal(count(t.db, 'SELECT count(*) - count(DISTINCT transaction_id) FROM transactions'), 0);

  // The cafe posts under a new id: the pending one goes
  const hc = t.fb.accounts.find(a => a.id === 'ACT-hc');
  hc.transactions = hc.transactions.filter(x => x.id !== 'hc-pend');
  hc.transactions.push({ id: 'hc-cafe', posted: t.nowSec + DAY, amount: '-12.50', description: 'Corner cafe' });
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 2 * DAY) });
  assert.equal(count(t.db, "SELECT count(*) FROM transactions WHERE transaction_id='simplefin:ACT-hc:hc-pend'"), 0);
  assert.equal(count(t.db, "SELECT pending FROM transactions WHERE transaction_id='simplefin:ACT-hc:hc-cafe'"), 0);
  // A pending row that posts under the same id is the same row, now posted
  hc.transactions.push({ id: 'hc-gas', posted: 0, transacted_at: t.nowSec + 2 * DAY, amount: '-40.00', description: 'Gas', pending: true });
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 2 * DAY + 3600) });
  assert.equal(count(t.db, "SELECT pending FROM transactions WHERE transaction_id='simplefin:ACT-hc:hc-gas'"), 1);
  hc.transactions.at(-1).pending = false;
  hc.transactions.at(-1).posted = t.nowSec + 2 * DAY + 60;
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 3 * DAY) });
  assert.equal(count(t.db, "SELECT pending FROM transactions WHERE transaction_id='simplefin:ACT-hc:hc-gas'"), 0);
  assert.equal(count(t.db, "SELECT count(*) FROM transactions WHERE transaction_id LIKE 'simplefin:ACT-hc:hc-gas%'"), 1);
  t.db.close();
});

// Value: protects=the done-when "two counts a day" and "nothing exceeds 24 requests a day"; fails_when=the timer's cadence counts SimpleFIN more than twice in a day or at the Plaid interval, or any 24 hours see more than 24 requests to the Bridge; why_new=M11; seam=timer.js cycle and sync-simplefin.js simplefinDue over three simulated days ticking every 5 minutes; no_claim=the real Bridge's own quota
test('the timer counts SimpleFIN twice a day, and no 24 hours see more than 24 requests', async () => {
  const t = setup();
  let clock = t.nowSec - 7 * 3600; // 01:00, before the first slot
  const sent = [];
  const fetch = t.fb.fetch;
  t.fb.fetch = (url, init) => { sent.push(clock); return fetch(url, init); };
  const client = createSimplefin({ fetch: t.fb.fetch, fakeBase: t.fb.base });
  await sf.claim(t.db, t.fb.setupToken(), { client, configDir: t.configDir, now: at(clock) });
  const counts = [];
  for (const end = clock + 3 * DAY; clock < end; clock += 300) {
    const now = at(clock);
    if (!sf.simplefinDue(t.db, t.configDir, now)) continue;
    counts.push(now);
    const res = await timer.cycle(t.db, { configDir: t.configDir, plaidDue: false, simplefinDue: true, simplefin: client, now });
    assert.equal(res.error, null);
    assert.ok(res.sync.length >= 2 && res.sync.every(r => r.provider === 'simplefin' && !r.error), JSON.stringify(res.sync));
  }
  assert.deepEqual(counts.map(c => c.slice(11, 16)), ['07:40', '13:00', '07:40', '13:00', '07:40', '13:00']);
  const perDay = {};
  for (const c of counts) perDay[c.slice(0, 10)] = (perDay[c.slice(0, 10)] ?? 0) + 1;
  assert.ok(Object.values(perDay).every(n => n === 2));
  for (const s of sent) assert.ok(sent.filter(x => x > s - DAY && x <= s).length <= sf.DAILY_LIMIT);
  // A server that was down at 07:40 counts once it is back, and still only twice in 24 hours
  assert.equal(sf.simplefinDue(t.db, t.configDir, at(clock)), false);
  assert.equal(timer.counting(t.db, t.configDir), 'on', 'SimpleFIN banks alone are counted');
  assert.match(timer.nextCount(t.db, at(clock)), / (07:40|13:00):00$/);
  t.db.close();
});

// Value: protects=the 24-a-day budget holds whatever happens; fails_when=a request goes out at the limit, or paging back eats the counts' reserve; why_new=M11; seam=sync-simplefin.js spend and syncAccess; no_claim=the real Bridge
test('at 24 requests in a day nothing more is sent, and paging back leaves the counts their reserve', async () => {
  const t = setup();
  // 18 requests already today: the claim and the recent window fit, paging back stops at the reserve
  store.setState(t.db, 'simplefin_requests', JSON.stringify(Array.from({ length: 18 }, (_, i) => t.nowSec - 3600 - i)));
  await sf.claim(t.db, t.fb.setupToken(), { client: t.client, configDir: t.configDir, now: NOW });
  assert.equal(sf.requestsToday(t.db, t.nowSec), sf.DAILY_LIMIT - sf.RESERVE);
  assert.equal(t.fb.calls.filter(c => c.path === '/accounts').length, 1);
  // Up to the limit, then QUOTA with no request sent: the banks keep their status, the reason in last_error
  for (let i = 0; i < sf.RESERVE; i++) await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: NOW });
  const sentBefore = t.fb.calls.length;
  const res = await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: NOW });
  assert.equal(t.fb.calls.length, sentBefore);
  assert.ok(res.every(r => r.error === 'QUOTA' && r.transient));
  assert.equal(count(t.db, "SELECT count(*) FROM items WHERE status='good' AND last_error LIKE 'QUOTA:%'"), 2);
  await assert.rejects(sf.claim(t.db, t.fb.setupToken(), { client: t.client, configDir: t.configDir, now: NOW }), e => e.code === 'QUOTA');
  assert.equal(t.fb.claimsMade, 1, 'not even a claim past the limit');
  // A day later the window has moved on
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + DAY) });
  const more = t.fb.calls.length - sentBefore; // the recent window, then paging back resumes
  assert.ok(more > 1 && more <= 1 + sf.BACKFILL_PER_COUNT, String(more));
  t.db.close();
});

// Value: protects=the done-when "a 403 asks for a new setup token" and Bridge errors landing on items.status as Plaid's do; fails_when=a revoked access URL leaves the banks good, sync_health doesn't post it, the accounts view doesn't say revoked, a con.auth error isn't a login, a new token doesn't bring the banks back, or an outage changes the status; why_new=M11; seam=sync-simplefin.js, timer.js cycle, detect.js and purse.js accounts; no_claim=the real Bridge
test('a 403 marks the banks revoked and asks for a new token; errlist lands on items.status; a new token fixes it', async () => {
  const t = setup();
  await sf.claim(t.db, t.fb.setupToken(), { client: t.client, configDir: t.configDir, now: NOW });
  // An outage: last_error only
  t.fb.fail = 503;
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 3600) });
  assert.equal(count(t.db, "SELECT count(*) FROM items WHERE status='good' AND last_error LIKE 'HTTP_503%'"), 2);
  // con.auth for one bank: it needs a login on SimpleFIN's site; the other is good
  t.fb.errlist = [{ code: 'con.auth', msg: 'Tidewater needs you to sign in again', conn_id: 'CON-TIDE' }];
  await sf.syncSimplefin(t.db, { client: t.client, configDir: t.configDir, now: at(t.nowSec + 2 * 3600) });
  assert.deepEqual({ ...t.db.prepare("SELECT status, last_error FROM items WHERE item_id='simplefin:CON-TIDE'").get() }, { status: 'SIMPLEFIN_LOGIN_REQUIRED', last_error: 'Tidewater needs you to sign in again' });
  assert.deepEqual({ ...t.db.prepare("SELECT status, last_error FROM items WHERE item_id='simplefin:CON-HARBOR'").get() }, { status: 'good', last_error: null });
  let view = purse.accounts(t.db);
  assert.equal(view.banks.find(b => b.name === 'Tidewater Bank').status, 'login');
  t.fb.errlist = [];

  // Revoked: every bank on that access URL, the plate's cue, and a sync_health alert from the cycle
  t.fb.revoke();
  const res = await timer.cycle(t.db, { configDir: t.configDir, plaidDue: false, simplefinDue: true, simplefin: t.client, now: at(t.nowSec + 5 * 3600) });
  assert.ok(res.sync.every(r => r.error === 'SIMPLEFIN_REVOKED'));
  assert.equal(count(t.db, "SELECT count(*) FROM items WHERE status='SIMPLEFIN_REVOKED'"), 2);
  assert.ok(timer.summarize(t.db, res).banks.every(b => b.state === 'token'));
  view = purse.accounts(t.db);
  const sfBanks = view.banks.filter(b => b.provider === 'simplefin');
  assert.equal(sfBanks.length, 2);
  assert.ok(sfBanks.every(b => b.need && b.status === 'token' && b.simplefin.revoked && b.via === 'SimpleFIN Bridge' && !b.reconnect));
  const health = t.db.prepare("SELECT json_extract(payload_json,'$.item_id') AS item, json_extract(payload_json,'$.status') AS status FROM alerts WHERE kind='sync_health' ORDER BY item").all().map(x => ({ ...x }));
  assert.deepEqual(health.filter(h => h.status === 'SIMPLEFIN_REVOKED').map(h => h.item), ['simplefin:CON-HARBOR', 'simplefin:CON-TIDE']);

  // A new setup token re-points the same banks: good again, the same accounts and history
  const rows = count(t.db, 'SELECT count(*) FROM transactions');
  const r = await sf.claim(t.db, t.fb.setupToken(), { client: t.client, configDir: t.configDir, now: at(t.nowSec + 6 * 3600) });
  assert.deepEqual(r.banks.sort(), ['simplefin:CON-HARBOR', 'simplefin:CON-TIDE']);
  assert.equal(count(t.db, "SELECT count(*) FROM items WHERE status='good'"), 2);
  assert.equal(count(t.db, 'SELECT count(*) FROM transactions'), rows);
  assert.equal(new Set(Object.values(secrets.load(t.configDir).simplefin)).size, 1, 'the revoked URL is gone');
  t.db.close();
});

// Value: protects=the plate's route end to end: claim, the modal's SimpleFIN group, Remove (rows and access link here, a pointer to SimpleFIN's site), and that neither the setup token nor the access URL appears in any response or log; fails_when=a route answers the wrong state, Remove leaves the secret or lets another bank's sync bring the bank back, or any body or log line carries the token, the access URL or its credentials; why_new=M11; seam=the real server over HTTP, the client over an injected fetch to the fake Bridge; no_claim=the real Bridge
test('from the plate: claim, the accounts modal, remove; no token or access URL in any response or log', async () => {
  const configDir = scratch();
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const nowSec = Math.floor(Date.now() / 1000);
  const fb = createFakeBridge(sampleBridge(nowSec));
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(orig)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
  const app = await startServer({ configDir, port: 0, billion: false, money: { simplefin: createSimplefin({ fetch: fb.fetch, fakeBase: fb.base }), tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const bodies = [];
  const call = async (path, body, headers = own) => {
    const r = await fetch(`${base}${path}`, body === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await r.text();
    bodies.push(text);
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  };
  const tokens = [];
  try {
    assert.equal(existsSync(join(configDir, 'money')), false);
    let r = await call('/api/money/simplefin/claim', { token: '' });
    assert.deepEqual([r.status, r.json.code], [400, 'BAD_TOKEN']);
    r = await call('/api/money/simplefin/claim', { token: 'aGVsbG8gd29ybGQ=' });
    assert.deepEqual([r.status, r.json.code], [400, 'BAD_TOKEN']);
    const token = fb.setupToken();
    tokens.push(token);
    r = await call('/api/money/simplefin/claim', { token }, { ...own, origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    assert.equal(fb.claimsMade, 0);
    r = await call('/api/money/simplefin/claim', { token });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.state, 'linked');
    assert.deepEqual(r.json.banks.map(b => b.name).sort(), ['Harbor Credit Union', 'Tidewater Bank']);
    assert.equal(r.json.new_accounts.length, 4);
    assert.ok(r.json.transactions > 0);
    assert.equal(app.moneyTimer.running, true, 'the timer counts the new banks');
    r = await call('/api/money/simplefin/claim', { token });
    assert.deepEqual([r.status, r.json.code], [409, 'TOKEN_USED']);
    assert.equal(fb.claimsMade, 1);

    // The accounts modal: SimpleFIN banks in their own group, after Plaid's, with the last count and status
    r = await call('/api/money/accounts');
    const harbor = r.json.banks.find(b => b.name === 'Harbor Credit Union');
    assert.deepEqual([harbor.provider, harbor.via, harbor.status, harbor.n, !!harbor.synced_at, harbor.simplefin.revoked], ['simplefin', 'SimpleFIN Bridge', 'good', 2, true, false]);
    assert.match(harbor.simplefin.search_url, /^https:\/\/[^/]*simplefin\.org\//);
    r = await call('/api/money/purse');
    assert.deepEqual(r.json.key.providers, ['SimpleFIN Bridge']);
    assert.equal(r.json.counting, 'on');
    assert.match(r.json.next_count ?? '', / (07:40|13:00):00$/);

    // Remove Tidewater, deleting its history: rows and its access link line go; Harbor still has its own
    const tide = r.json && (await call('/api/money/accounts')).json.banks.find(b => b.name === 'Tidewater Bank');
    r = await call(`/api/money/banks/${encodeURIComponent(tide.logins[0].id)}/remove`, { history: 'delete' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.removed.kind, r.json.removed.history, r.json.removed.accounts], ['simplefin', 'deleted', 2]);
    assert.match(r.json.removed.bridge_url, /simplefin\.org/);
    assert.deepEqual(Object.keys(secrets.load(configDir).simplefin), ['simplefin:CON-HARBOR']);
    const db = store.connect(store.dbPath(configDir));
    try {
      assert.equal(count(db, "SELECT count(*) FROM items WHERE item_id='simplefin:CON-TIDE'"), 0);
      assert.equal(count(db, "SELECT count(*) FROM transactions WHERE account_id LIKE 'simplefin:ACT-t%'"), 0);
      // Harbor's access URL still covers Tidewater: the next count must not bring it back
      await sf.syncSimplefin(db, { client: createSimplefin({ fetch: fb.fetch, fakeBase: fb.base }), configDir, now: store.nowLocal() });
      assert.equal(count(db, "SELECT count(*) FROM items WHERE item_id='simplefin:CON-TIDE'"), 0);
    } finally { db.close(); }
    // Remove Harbor keeping history: a hidden bank by file, no SimpleFIN line left
    const hb = (await call('/api/money/accounts')).json.banks.find(b => b.name === 'Harbor Credit Union');
    r = await call(`/api/money/banks/${encodeURIComponent(hb.logins[0].id)}/remove`, { history: 'keep' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.accounts.banks.find(b => b.name === 'Harbor Credit Union').provider, 'file');
    assert.deepEqual(secrets.load(configDir).simplefin ?? {}, {});
  } finally {
    await app.close?.();
    Object.assign(console, orig);
  }
  const leaks = [...fb.secrets, ...tokens, fb.base.replace('http://', '@')].filter(Boolean);
  for (const text of [...bodies, ...logs]) for (const s of leaks) assert.ok(!text.includes(s), `a secret leaked into: ${text.slice(0, 200)}`);
  assert.ok(fb.secrets.length >= 2);
});
