// The plate's Plaid routes through the real server over HTTP (docs/designs/money-v2.md, M5's done-when): the keys form,
// linking a bank with Hosted Link, renewing it after sandbox_item_reset_login, and removing it, each from the plate's
// own requests, against the fake Plaid (test/fake-plaid.js) with Plaid's documented shapes. Never real Plaid; scratch
// folders only. Every response body is collected and searched for every secret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import * as secrets from '../server/money/secrets.js';
import { createPlaid } from '../server/money/plaid.js';
import { startServer } from '../server/index.js';
import { createFakePlaid } from './fake-plaid.js';

const CLIENT_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2', SECRET = 'f0e1d2c3b4a5968778695a4b3c2d1e';
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-routes-')));

async function server({ installed = true } = {}) {
  const configDir = scratch();
  if (installed) writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const fp = createFakePlaid({ client_id: CLIENT_ID, secret: SECRET });
  const plaid = createPlaid({ configDir, fetch: fp.fetch }); // no fixed env: the keys form's choice
  const app = await startServer({ configDir, port: 0, billion: false, money: { plaid, tickMs: 3600e3 } });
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
  return { configDir, fp, plaid, app, base, own, call, bodies };
}

// Value: protects=the done-when "in Plaid's sandbox, link, renew after sandbox_item_reset_login, and remove each work from the plate, and no secret ever appears in a response body"; fails_when=a route is missing or answers the wrong state, the token isn't stored or isn't removed, Reconnect doesn't bring the bank back, or any response carries the secret, the whole client_id, an access token or a public token; why_new=linking is new in M5; seam=the real server, plaid-link.js, secrets.js and the Plaid client over an injected fetch to the fake; no_claim=real Plaid (the PR lists the steps to run against Plaid's sandbox by hand)
test('from the plate: keys, link, renew after sandbox_item_reset_login, remove; no secret in any response', async () => {
  const s = await server();
  try {
    // Nothing made by reading: no money folder yet
    let r = await s.call('/api/money/plaid/keys');
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.keys.client_id_last4, r.json.keys.ready], [null, false]);
    assert.equal(existsSync(join(s.configDir, 'money')), false);
    // Linking without keys says so
    r = await s.call('/api/money/plaid/link', {});
    assert.deepEqual([r.status, r.json.code], [409, 'NO_CREDENTIALS']);

    // The keys form: another site can't post it; a bad body isn't echoed; good keys go to the 0600 file only
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' }, { ...s.own, origin: 'https://evil.example' });
    assert.equal(r.status, 403);
    r = await s.call('/api/money/plaid/keys', `{"client_id": "${CLIENT_ID}", "secret": "${SECRET}`); // not JSON
    assert.deepEqual([r.status, r.json.error], [400, 'Send JSON.']);
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: `${SECRET}!`, environment: 'sandbox' });
    assert.equal(r.status, 400);
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'staging' });
    assert.equal(r.status, 400);
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.keys, { client_id_last4: CLIENT_ID.slice(-4), secret_set: true, sandbox_secret_set: true, production_secret_set: false, environment: 'sandbox', forced: false, ready: true });
    assert.equal(statSync(secrets.secretsPath(s.configDir)).mode & 0o777, 0o600);
    assert.deepEqual({ ...secrets.load(s.configDir).plaid }, { client_id: CLIENT_ID, sandbox_secret: SECRET, environment: 'sandbox' });
    // Changing only the environment's choice back keeps the secret (a blank secret box means "keep it")
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: '', environment: 'sandbox' });
    assert.equal(r.json.keys.secret_set, true);
    r = await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: '', environment: 'production' });
    assert.equal(r.status, 400); // no production secret to keep

    // Link: Hosted Link opens, the plate polls, the person logs in on Plaid's page, the bank lands
    r = await s.call('/api/money/plaid/link', {});
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.state, 'open');
    assert.match(r.json.url, /^https:\/\/hosted\.plaid\.com\/link\/link-sandbox-\d+$/);
    assert.ok(existsSync(store.dbPath(s.configDir)), 'the first bank made the store');
    assert.equal(s.app.moneyTimer.running, true, 'and the timer counts it from now on');
    r = await s.call('/api/money/plaid/link', {});
    assert.deepEqual([r.json.state, r.json.reused], ['open', true]); // the plate opened twice: the same session
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'waiting');
    const linkToken = s.fp.lastLink();
    s.fp.open(linkToken);
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'waiting');
    s.fp.close(linkToken);
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'closed'); // said once
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'waiting'); // the same page can be reopened
    const { access_token: token, item_id: itemId, public_token: pt } = s.fp.login(linkToken);
    r = await s.call('/api/money/plaid/link/check', {});
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.state, r.json.institution, r.json.synced, r.json.new_accounts.length], ['linked', 'First Platypus Bank', true, 3]);
    assert.deepEqual(r.json.new_accounts.map(a => [a.name, a.mask, a.balance, a.owed]), [['Plaid Checking', '0000', 110, false], ['Plaid Credit Card', '3333', 410, true], ['Plaid Saving', '1111', 210, false]]);
    assert.equal(r.json.purse.net_worth, 110 + 210 - 410);
    assert.equal(secrets.itemToken(s.configDir, itemId), token);
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'none');
    let bank = (await s.call('/api/money/accounts')).json.banks[0];
    assert.deepEqual([bank.name, bank.provider, bank.need, bank.logins.map(l => l.id)], ['First Platypus Bank', 'plaid', false, [itemId]]);

    // Another team's client_id can't be saved over tokens it can't read
    r = await s.call('/api/money/plaid/keys', { client_id: 'zzzz9999zzzz9999zzzz9999', secret: SECRET, environment: 'sandbox' });
    assert.deepEqual([r.status, r.json.code], [409, 'KEYS_CONFLICT']);

    // Renew: the sandbox breaks the login, a count marks the bank, Reconnect renews it in update mode, then it syncs
    await s.plaid.sandbox_item_reset_login(token);
    await s.app.moneyTimer.pauseFor(() => s.app.moneyTimer.prove());
    bank = (await s.call('/api/money/accounts')).json.banks[0];
    assert.deepEqual([bank.need, bank.status, bank.reconnect, bank.reconnect_item], [true, 'login', true, itemId]);
    r = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/reconnect`, {});
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.state, r.json.reused, r.json.institution], ['open', false, 'First Platypus Bank']);
    const updateToken = s.fp.lastLink();
    assert.equal(s.fp.links.get(updateToken).update, token, 'update mode: the link token was made with the Item\'s access token');
    assert.equal((await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/reconnect/check`, {})).json.state, 'waiting');
    s.fp.login(updateToken);
    r = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/reconnect/check`, {});
    assert.equal(r.json.state, 'reconnected', r.text);
    bank = r.json.accounts.banks[0];
    assert.deepEqual([bank.need, bank.status], [false, 'good']);
    assert.equal(secrets.itemToken(s.configDir, itemId), token, 'the same access token');
    assert.ok(!s.fp.calls.slice(-10).some(c => c.endpoint === '/item/public_token/exchange'), 'update mode exchanges nothing');

    // Remove: a non-Plaid bank isn't this route's; then /item/remove, the token gone, the rows gone
    r = await s.call('/api/money/banks/nope/remove', { history: 'maybe' });
    assert.equal(r.status, 400);
    r = await s.call('/api/money/banks/nope/remove', { history: 'delete' });
    assert.equal(r.status, 404);
    r = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/remove`, { history: 'delete' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.removed, { institution: 'First Platypus Bank', accounts: 3, history: 'deleted', kind: 'plaid' });
    assert.deepEqual(r.json.accounts.banks, []);
    assert.deepEqual(s.fp.removed, [itemId]);
    assert.deepEqual(secrets.itemTokens(s.configDir), {});
    assert.deepEqual({ ...secrets.load(s.configDir).plaid }, { client_id: CLIENT_ID, sandbox_secret: SECRET, environment: 'sandbox' }); // the keys stay

    // No secret, whole client_id, access token or public token in any response body
    for (const v of [SECRET, CLIENT_ID, token, pt, 'access-sandbox', 'public-sandbox']) {
      assert.ok(!s.bodies.some(b => b.includes(v)), `${v.slice(0, 8)}… appeared in a response`);
    }
  } finally { await s.app.close(); }
});

// Value: protects=Remove, keep history from the plate: Plaid stops billing, the token goes, the rows stay hidden; fails_when=keep deletes rows or leaves the token; why_new=new in M5; seam=the real server; no_claim=SimpleFIN and file banks (test/money-remove.test.js)
test('from the plate: remove a Plaid bank and keep its history', async () => {
  const s = await server();
  try {
    await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' });
    await s.call('/api/money/plaid/link', {});
    const { item_id: itemId } = s.fp.login(s.fp.lastLink());
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'linked');
    const r = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/remove`, { history: 'keep' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.removed.history, 'kept');
    const bank = r.json.accounts.banks[0];
    assert.deepEqual([bank.provider, bank.n, bank.hidden, bank.logins[0].reconnect], ['file', 0, 3, false]);
    assert.equal(r.json.purse.net_worth, 0);
    assert.deepEqual(s.fp.removed, [itemId]);
    assert.deepEqual(secrets.itemTokens(s.configDir), {});
    // a kept bank is a bank by file now (M12): removing it again deletes its history, with no second call to Plaid
    const again = await s.call(`/api/money/banks/${encodeURIComponent(itemId)}/remove`, { history: 'delete' });
    assert.equal(again.status, 200, again.text);
    assert.deepEqual([again.json.removed.kind, again.json.removed.history, again.json.accounts.banks.length], ['file', 'deleted', 0]);
    assert.deepEqual(s.fp.removed, [itemId]);
  } finally { await s.app.close(); }
});

// Value: protects=the 2026-11-26 report's two removes on a bank with a kept remainder (an old login removed with keep history, then a new login at the same institution): each login says what it is (kept, owners, hidden) and each account names its login; deleting the kept history leaves the live login and never calls Plaid; removing the live login with keep history while a remainder exists files the whole bank by file, every account hidden, and Remove then deletes it all; fails_when=a remove fails or takes the wrong login, Plaid is told about the remainder, or the bank reads wrong after; why_new=the report; seam=the real server, purse.js accounts(), remove.js, the fake Plaid; no_claim=the page (test/money-logins-page.test.js)
test('a Plaid bank with kept history: delete the kept history; or remove the live login keeping history, then all of it', async () => {
  const OLD = { institution_id: 'ins_109508', accounts: [{ suffix: 'a', name: 'Brokerage', mask: '4321', type: 'investment', subtype: 'brokerage', balances: { current: 1000 } }, { suffix: 'b', name: 'IRA', mask: '8765', type: 'investment', subtype: 'ira', balances: { current: 2000 } }] };
  const NEW = { institution_id: 'ins_109508', accounts: [{ suffix: 'c', name: 'Roth IRA', mask: '2468', type: 'investment', subtype: 'roth', balances: { current: 500 } }] };
  const kept = async s => {
    await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' });
    await s.call('/api/money/plaid/link', {});
    const old = s.fp.login(s.fp.lastLink(), OLD).item_id;
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'linked');
    assert.equal((await s.call(`/api/money/banks/${encodeURIComponent(old)}/remove`, { history: 'keep' })).json.removed.history, 'kept');
    await s.call('/api/money/plaid/link', {});
    const live = s.fp.login(s.fp.lastLink(), NEW).item_id;
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'linked');
    return { old, live };
  };
  const banks = async s => (await s.call('/api/money/accounts')).json.banks;
  let s = await server();
  try {
    const { old, live } = await kept(s);
    const [b] = await banks(s);
    assert.equal(b.provider, 'plaid');
    assert.deepEqual(Object.fromEntries(b.logins.map(l => [l.id, [l.provider, l.kept, l.accounts, l.hidden]])), { [old]: ['file', true, 2, 2], [live]: ['plaid', false, 1, 0] });
    assert.ok(b.logins.every(l => Array.isArray(l.owners)));
    assert.deepEqual(b.accounts.map(a => [a.name, a.login]).sort(), [['Brokerage', old], ['IRA', old], ['Roth IRA', live]]);
    // Delete the kept history: the live login stays, Plaid isn't called
    const told = s.fp.removed.length;
    const r = await s.call(`/api/money/banks/${encodeURIComponent(old)}/remove`, { history: 'delete' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.removed.kind, r.json.removed.history], ['file', 'deleted']);
    const after = r.json.accounts.banks;
    assert.deepEqual(after.map(x => [x.provider, x.n, x.hidden, x.logins.length, !!x.file]), [['plaid', 1, 0, 1, false]]);
    assert.equal(s.fp.removed.length, told);
  } finally { await s.app.close(); }

  s = await server();
  try {
    const { old, live } = await kept(s);
    // Remove the live login, keep history, with a remainder already there: one bank by file, every account hidden
    const r = await s.call(`/api/money/banks/${encodeURIComponent(live)}/remove`, { history: 'keep' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.removed.kind, r.json.removed.history], ['plaid', 'kept']);
    assert.deepEqual(r.json.accounts.banks.map(x => [x.provider, x.n, x.hidden, x.logins.map(l => [l.provider, l.kept]).sort()]), [['file', 0, 3, [['file', false], ['file', false]]]]);
    assert.deepEqual(s.fp.removed, [old, live]);
    assert.deepEqual(secrets.itemTokens(s.configDir), {});
    // Then remove it all: each kept login, delete history; Plaid isn't called again
    for (const id of [old, live]) assert.equal((await s.call(`/api/money/banks/${encodeURIComponent(id)}/remove`, { history: 'delete' })).status, 200);
    assert.deepEqual(await banks(s), []);
    assert.deepEqual(s.fp.removed, [old, live]);
  } finally { await s.app.close(); }
});

// Value: protects=the server starts on data with no money folder and the Plaid routes create nothing until a bank is linked; fails_when=reading keys or checking a link makes money/; why_new=new routes; seam=the real server
test('without Finance the routes refuse, and reading creates nothing', async () => {
  const s = await server({ installed: false });
  try {
    assert.equal((await s.call('/api/money/plaid/keys')).status, 409);
    assert.equal((await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' })).status, 409);
    assert.equal((await s.call('/api/money/plaid/link/check', {})).status, 409);
    assert.equal(existsSync(join(s.configDir, 'money')), false);
  } finally { await s.app.close(); }
});

// Value: protects=the 2026-11-26 report: the plate's check is keyed to its own add (the session /plaid/link hands it), so it answers linked whoever completed the add (its own poll or the count timer's tick), for a new institution, one kept as by file with hidden accounts, and one with a live Plaid login; while a slow first count runs it answers counting at once; a session it has no word of answers none; fails_when=a tick-finished link reads none or expired, or a slow count holds the request or reads waiting; why_new=the report; seam=the real server, plaid-link.js run as timer.js's linkChecks runs it, the fake Plaid; no_claim=the plate (test/money-plaid-page.test.js)
test('the link check follows its own session, whoever finishes it, at any institution', async () => {
  const s = await server();
  const BROKER = { institution_id: 'ins_109508', accounts: [{ suffix: 'brk', name: 'Brokerage Account', mask: '4321', type: 'investment', subtype: 'brokerage', balances: { current: 1000 } }] };
  const tick = async () => {
    const db = store.connect(store.dbPath(s.configDir));
    try { return await (await import('../server/money/plaid-link.js')).checkPending(db, { configDir: s.configDir, plaid: s.plaid, skipIfBusy: true }); } finally { db.close(); }
  };
  const add = async (bank, finisher) => {
    const open = await s.call('/api/money/plaid/link', {});
    assert.equal(open.json.state, 'open', open.text);
    assert.match(open.json.session, /^[\w-]{8,}$/);
    s.fp.login(s.fp.lastLink(), bank);
    if (finisher === 'tick') assert.equal((await tick())?.state, 'linked');
    const r = await s.call('/api/money/plaid/link/check', { session: open.json.session });
    assert.equal(r.json.state, 'linked', `${finisher}: ${r.text}`);
    assert.equal((await s.call('/api/money/plaid/link/check', { session: open.json.session })).json.state, 'linked', 'asked again: still its outcome');
    return r.json;
  };
  try {
    await s.call('/api/money/plaid/keys', { client_id: CLIENT_ID, secret: SECRET, environment: 'sandbox' });
    // A new institution, both ways
    let r = await add(undefined, 'poll');
    assert.deepEqual([r.institution, r.new_accounts.length], ['First Platypus Bank', 3]);
    const first = r.item_id;
    // A second login at an institution with a live Plaid login, finished by the tick
    r = await add(BROKER, 'tick');
    assert.deepEqual([r.institution, r.new_accounts.map(a => a.name)], ['First Platypus Bank', ['Brokerage Account']]);
    // The same institution kept as by file with hidden accounts (Remove, keep history), then a new login there
    for (const b of (await s.call('/api/money/accounts')).json.banks) for (const l of b.logins) await s.call(`/api/money/banks/${encodeURIComponent(l.id)}/remove`, { history: 'keep' });
    const kept = (await s.call('/api/money/accounts')).json.banks;
    assert.deepEqual(kept.map(b => [b.provider, b.n]), [['file', 0]]);
    assert.ok(kept[0].hidden >= 4);
    r = await add(BROKER, 'tick');
    assert.deepEqual([r.institution, r.new_accounts.length, r.synced], ['First Platypus Bank', 1, true]);
    // One bank, read as the live Plaid login it now has; the kept remainder only as hidden accounts on it
    const merged = (await s.call('/api/money/accounts')).json.banks;
    assert.deepEqual(merged.map(b => [b.name, b.provider, b.n, b.hidden, b.file?.can_import]), [['First Platypus Bank', 'plaid', 1, kept[0].hidden, true]], 'its file login still imports');
    r = await add(undefined, 'poll');
    assert.equal(r.new_accounts.length, 3);
    assert.notEqual(r.item_id, first);

    // A session it has no word of: none, never an outcome that isn't its own
    assert.equal((await s.call('/api/money/plaid/link/check', { session: 'not-a-session' })).json.state, 'none');
    assert.equal((await s.call('/api/money/plaid/link/check', {})).json.state, 'none');

    // A slow first count: the check answers counting at once and lets it finish; the next check finds it linked
    let release;
    const gate = new Promise(ok => { release = ok; });
    s.fp.on('/accounts/get', async (b, item) => { await gate; return { accounts: item.accounts, item: { item_id: item.item_id } }; });
    const open = await s.call('/api/money/plaid/link', {});
    s.fp.login(s.fp.lastLink(), BROKER);
    const t0 = Date.now();
    assert.equal((await s.call('/api/money/plaid/link/check', { session: open.json.session })).json.state, 'counting');
    assert.ok(Date.now() - t0 < 4000 + 1500, 'answered without waiting for the count');
    assert.equal((await s.call('/api/money/plaid/link/check', { session: open.json.session })).json.state, 'counting', 'another caller is on it');
    release();
    let late;
    for (let i = 0; i < 50 && (late = (await s.call('/api/money/plaid/link/check', { session: open.json.session })).json).state !== 'linked'; i++) await new Promise(ok => setTimeout(ok, 100));
    assert.deepEqual([late.state, late.new_accounts.length], ['linked', 1]);

    // Another add pending: a plate with a different session never gets its outcome
    const other = await s.call('/api/money/plaid/link', {});
    assert.equal((await s.call('/api/money/plaid/link/check', { session: 'not-this-one' })).json.state, 'none');
    assert.equal((await s.call('/api/money/plaid/link/check', { session: other.json.session })).json.state, 'waiting');
    // Its page expires: the plate that started it is told so, and still is on the next poll (the row is gone by then)
    const db = store.connect(store.dbPath(s.configDir));
    try { const p = JSON.parse(store.getState(db, 'pending_link')); store.setState(db, 'pending_link', JSON.stringify({ ...p, started_at: '2020-01-01 00:00:00' })); } finally { db.close(); }
    assert.equal((await s.call('/api/money/plaid/link/check', { session: other.json.session })).json.state, 'expired');
    assert.equal((await s.call('/api/money/plaid/link/check', { session: other.json.session })).json.state, 'expired');

    for (const v of [SECRET, CLIENT_ID, 'access-sandbox', 'public-sandbox']) assert.ok(!s.bodies.some(b => b.includes(v)), `${v.slice(0, 8)}… appeared in a response`);
  } finally { await s.app.close(); }
});
