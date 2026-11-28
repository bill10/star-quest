// A fake Plaid for the money tests and drives: never the real one. Two ways to reach it, both through
// server/money/plaid.js's own request and error handling:
//   - fp.fetch, handed to createPlaid({ fetch }) (an injected transport, in-process);
//   - fp.listen(), a local HTTP server, for createPlaid({ baseUrl }) or STAR_QUEST_PLAID_URL (a drive's scratch server).
//
// It checks what real Plaid checks: the client_id and secret (INVALID_API_KEYS), and each access_token
// (INVALID_ACCESS_TOKEN), so a sync that used the wrong keys or tokens fails here as it would there.
//
//   const fp = createFakePlaid({ client_id, secret, items: { '<token>': { item_id, accounts: [...] } } });
//   fp.script('/transactions/sync', [page, fp.error('TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION'), page]);
//   fp.on('/accounts/get', (body, item) => ({ accounts: [...] }));     // or a handler for every call
//   fp.calls                                                           // [{ endpoint, token, cursor, item_id }], no keys
//
// A handler may be async (a test holding a call until it says so). A scripted entry, or a handler's return, may be fp.error(code, message, { type, http }) or fp.NETWORK (fetch throws).
// Unscripted endpoints answer like a quiet bank: /accounts/get the item's accounts, /transactions/sync one page with the
// item's `transactions` (if it has any) the first time and then empty pages that keep the cursor,
// /transactions/recurring/get no streams (the app never calls it now; kept so a call would show in fp.calls), /investments/holdings/get PRODUCTS_NOT_SUPPORTED.
//
// Linking, as Plaid documents it (Hosted Link, https://plaid.com/docs/link/hosted-link/; update mode,
// https://plaid.com/docs/link/update-mode/; the sandbox, https://plaid.com/docs/sandbox/):
//   /link/token/create          { link_token, hosted_link_url, expiration }; hosted_link {} asks for the URL. With an
//                               access_token it is update mode, for that Item (INVALID_ACCESS_TOKEN for a stranger)
//   /link/token/get             { link_token, link_sessions: [...] }: nothing until someone opens the page, then one
//                               session per visit. INVALID_LINK_TOKEN for a token it never made
//   /item/public_token/exchange { access_token, item_id }, once per public_token (INVALID_PUBLIC_TOKEN after)
//   /item/get, /institutions/get_by_id   the Item (institution_id) and the institution's name
//   /sandbox/item/reset_login   puts the Item in ITEM_LOGIN_REQUIRED: every data call fails so until an update-mode login
//   /item/remove                forgets the Item and its token (INVALID_ACCESS_TOKEN after)
// What a person does on Plaid's page is a call on the fake: fp.open(lt) (a session begins), fp.login(lt, bank?) (a new
// Item, or in update mode the same Item logged in again), fp.close(lt) (they left without a bank). listen() also serves
// that page at hosted_link_url, with Log in and Close buttons, for a drive in a browser.
import { createServer } from 'http';

// Plaid's sandbox institution and its test accounts (https://plaid.com/docs/sandbox/test-credentials/)
export const SANDBOX_BANK = {
  institution_id: 'ins_109508', name: 'First Platypus Bank',
  accounts: [
    { suffix: 'chk', name: 'Plaid Checking', official_name: 'Plaid Gold Standard 0% Interest Checking', mask: '0000', type: 'depository', subtype: 'checking', balances: { current: 110, available: 100 } },
    { suffix: 'sav', name: 'Plaid Saving', official_name: 'Plaid Silver Standard 0.1% Interest Saving', mask: '1111', type: 'depository', subtype: 'savings', balances: { current: 210, available: 200 } },
    { suffix: 'cc', name: 'Plaid Credit Card', official_name: 'Plaid Diamond 12.5% APR Interest Credit Card', mask: '3333', type: 'credit', subtype: 'credit card', balances: { current: 410, available: 2000, limit: 2000 } },
  ],
  // the sandbox's own sample rows, a few of them (Plaid's sign: positive is money out)
  transactions: [
    { transaction_id: 'sbx-1', account: 'chk', date: '2026-11-12', amount: 6.33, name: 'Uber 072515 SF**POOL**', merchant_name: 'Uber', merchant_entity_id: null, personal_finance_category: { primary: 'TRANSPORTATION', detailed: 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', confidence_level: 'HIGH' }, pending: false, pending_transaction_id: null },
    { transaction_id: 'sbx-2', account: 'cc', date: '2026-11-10', amount: 89.4, name: 'SparkFun', merchant_name: 'SparkFun', merchant_entity_id: null, personal_finance_category: { primary: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_ELECTRONICS', confidence_level: 'HIGH' }, pending: false, pending_transaction_id: null },
    { transaction_id: 'sbx-3', account: 'chk', date: '2026-11-08', amount: -500, name: 'United Airlines', merchant_name: 'United Airlines', merchant_entity_id: null, personal_finance_category: { primary: 'TRAVEL', detailed: 'TRAVEL_FLIGHTS', confidence_level: 'HIGH' }, pending: false, pending_transaction_id: null },
  ],
};
const DATA = new Set(['/accounts/get', '/transactions/sync', '/transactions/recurring/get', '/investments/holdings/get']);

export function createFakePlaid({ client_id = 'fake-client', secret = 'fake-secret', items = {}, institutions = { [SANDBOX_BANK.institution_id]: SANDBOX_BANK.name } } = {}) {
  const queues = new Map(), handlers = new Map();
  const calls = [];
  const NETWORK = Symbol('network');
  const error = (code, message = code.toLowerCase().replace(/_/g, ' '), { type = 'ITEM_ERROR', http = 400 } = {}) => ({ __error: true, http, body: { error_code: code, error_message: message, error_type: type, display_message: null, request_id: 'fake' } });
  const links = new Map(), publics = new Map(), removed = [];
  let n = 0, pageBase = 'https://hosted.plaid.com/link';
  const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

  const defaults = {
    '/accounts/get': (b, item) => ({ accounts: item.accounts ?? [], item: { item_id: item.item_id, consent_expiration_time: item.consent_expiration_time ?? null } }),
    '/transactions/sync': (b, item) => {
      const first = !b.cursor && item?.transactions?.length && !item.pulled;
      if (first) item.pulled = true;
      return { added: first ? item.transactions : [], modified: [], removed: [], accounts: [], next_cursor: b.cursor || 'fake-cursor-1', has_more: false };
    },
    '/transactions/recurring/get': () => ({ inflow_streams: [], outflow_streams: [] }),
    '/investments/holdings/get': () => error('PRODUCTS_NOT_SUPPORTED', 'the requested product is not supported by this institution', { type: 'ITEM_ERROR' }),
    '/link/token/create': b => {
      if (!b.user?.client_user_id) return error('INVALID_FIELD', 'client_user_id must be set', { type: 'INVALID_REQUEST' });
      if (!b.access_token && !b.products?.length) return error('INVALID_FIELD', 'products must be set', { type: 'INVALID_REQUEST' });
      const lt = `link-sandbox-${String(++n).padStart(4, '0')}`;
      const item = b.access_token ? items[b.access_token] : null;
      links.set(lt, { update: b.access_token ?? null, item_id: item?.item_id ?? null, user: b.user.client_user_id, hosted: !!b.hosted_link, products: b.products ?? null, sessions: [], created: Date.now() });
      return { link_token: lt, expiration: iso(Date.now() + (b.access_token ? 30 * 60e3 : 4 * 3600e3)), request_id: 'fake', ...(b.hosted_link ? { hosted_link_url: `${pageBase}/${lt}` } : {}) };
    },
    '/link/token/get': b => {
      const l = links.get(b.link_token);
      if (!l) return error('INVALID_LINK_TOKEN', 'provided link token is in an invalid format', { type: 'INVALID_INPUT' });
      return { link_token: b.link_token, created_at: iso(l.created), expiration: iso(l.created + 4 * 3600e3), metadata: { initial_products: l.products ?? [], client_name: 'Star Quest' }, link_sessions: l.sessions.map(x => structuredClone(x)), request_id: 'fake' };
    },
    '/item/public_token/exchange': b => {
      const p = publics.get(b.public_token);
      if (!p || p.spent) return error('INVALID_PUBLIC_TOKEN', 'provided public token is expired or has already been used', { type: 'INVALID_INPUT' });
      p.spent = true;
      return { access_token: p.access_token, item_id: items[p.access_token].item_id, request_id: 'fake' };
    },
    '/item/get': (b, item) => ({ item: { item_id: item.item_id, institution_id: item.institution_id ?? null, consent_expiration_time: item.consent_expiration_time ?? null, error: item.login_required ? { error_code: 'ITEM_LOGIN_REQUIRED' } : null, products: ['transactions'] }, request_id: 'fake' }),
    '/institutions/get_by_id': b => (institutions[b.institution_id] ? { institution: { institution_id: b.institution_id, name: institutions[b.institution_id] }, request_id: 'fake' } : error('INVALID_INSTITUTION', 'invalid institution_id provided', { type: 'INVALID_INPUT' })),
    '/sandbox/item/reset_login': (b, item) => { item.login_required = true; return { reset_login: true, request_id: 'fake' }; },
    '/item/remove': (b, item) => { delete items[b.access_token]; removed.push(item.item_id); return { request_id: 'fake' }; },
  };

  // One request: { status, json } or NETWORK
  function answer(endpoint, body) {
    calls.push({ endpoint, token: body.access_token ?? null, cursor: body.cursor ?? null, item_id: items[body.access_token]?.item_id ?? null });
    if (body.client_id !== client_id || body.secret !== secret) return error('INVALID_API_KEYS', 'invalid client_id or secret provided', { type: 'INVALID_INPUT' });
    const item = body.access_token !== undefined ? items[body.access_token] : null;
    if (body.access_token !== undefined && !item) return error('INVALID_ACCESS_TOKEN', 'provided access token is in an invalid format', { type: 'INVALID_INPUT' });
    if (item?.login_required && DATA.has(endpoint)) return error('ITEM_LOGIN_REQUIRED', 'the login details of this item have changed (credentials, MFA, or required user action) and a user login is required to update this information. use Link\'s update mode to restore the item to a good state');
    const q = queues.get(endpoint);
    if (q?.length) {
      const next = q.shift();
      return typeof next === 'function' ? next(body, item) : next;
    }
    const h = handlers.get(endpoint) ?? defaults[endpoint];
    if (!h) return error('NOT_FOUND', `the fake has no ${endpoint}`, { type: 'INVALID_REQUEST', http: 404 });
    return h(body, item);
  }
  const respond = out => (out?.__error ? { status: out.http, json: out.body } : { status: 200, json: out });

  async function fakeFetch(url, init = {}) {
    const endpoint = new URL(url).pathname;
    const out = await answer(endpoint, JSON.parse(init.body ?? '{}')); // a handler may be async (a test holding a call)
    if (out === NETWORK) throw new TypeError('fetch failed');
    const { status, json } = respond(out);
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  }

  // --- what a person does on Plaid's page ----------------------------------------------------
  const session = (lt, extra = {}) => {
    const l = links.get(lt);
    if (!l) throw new Error(`the fake made no link token ${lt}`);
    const s = { link_session_id: `ls-${lt}-${l.sessions.length + 1}`, started_at: iso(Date.now()), ...extra };
    l.sessions.push(s);
    return [l, s];
  };
  // A session begins and is still open (the person is on the page)
  function open(lt) { session(lt); }
  // They left without a bank: every open session ends with no result
  function close(lt) {
    const l = links.get(lt);
    if (!l) throw new Error(`the fake made no link token ${lt}`);
    if (!l.sessions.length) session(lt);
    for (const s of l.sessions) if (!s.finished_at) { s.finished_at = iso(Date.now()); s.exit = { error: null, metadata: { status: 'requires_credentials' } }; }
  }
  // They logged in. A new link makes an Item (bank: { institution_id, accounts, transactions, consent_expiration_time });
  // update mode logs the same Item in again. Returns { public_token, access_token, item_id }.
  function login(lt, bank = SANDBOX_BANK) {
    const l = links.get(lt);
    if (!l) throw new Error(`the fake made no link token ${lt}`);
    for (const s of l.sessions) if (!s.finished_at) s.finished_at = iso(Date.now()); // the page they were on
    const pt = `public-sandbox-${String(++n).padStart(4, '0')}`;
    if (l.update) {
      const item = items[l.update];
      if (item) item.login_required = false;
      publics.set(pt, { access_token: l.update, spent: true }); // update mode's token is proof only: never exchanged
      session(lt, { finished_at: iso(Date.now()), results: { item_add_results: [] }, on_success: { public_token: pt, metadata: { institution: { institution_id: item?.institution_id ?? null } } } });
      return { public_token: pt, access_token: l.update, item_id: item?.item_id ?? null };
    }
    const k = String(++n).padStart(4, '0');
    const token = `access-sandbox-${k}`, itemId = `item-${k}`;
    items[token] = {
      item_id: itemId, institution_id: bank.institution_id ?? null, consent_expiration_time: bank.consent_expiration_time ?? null,
      accounts: (bank.accounts ?? []).map(a => ({ account_id: `${itemId}-${a.suffix ?? a.mask}`, name: a.name, official_name: a.official_name ?? null, mask: a.mask ?? null, type: a.type, subtype: a.subtype ?? null, balances: { iso_currency_code: 'USD', ...a.balances } })),
      transactions: (bank.transactions ?? []).map(({ account, ...t }) => ({ ...t, transaction_id: `${itemId}-${t.transaction_id}`, account_id: `${itemId}-${account}` })),
    };
    publics.set(pt, { access_token: token, spent: false });
    session(lt, { finished_at: iso(Date.now()), results: { item_add_results: [{ public_token: pt, institution: { institution_id: bank.institution_id ?? null, name: institutions[bank.institution_id] ?? null }, accounts: items[token].accounts.map(a => ({ id: a.account_id, name: a.name, mask: a.mask })) }] } });
    return { public_token: pt, access_token: token, item_id: itemId };
  }
  // The newest link token the fake handed out (a drive's "the person opens the page they were given")
  const lastLink = () => [...links.keys()].at(-1) ?? null;

  // Plaid's page, for a drive in a browser: the bank's name, Log in and Close
  const hostedPage = (lt, l) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fake Plaid</title>
<style>body{font:16px system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#f4f4f6;color:#111}main{background:#fff;padding:2rem;border-radius:12px;max-width:22rem;box-shadow:0 2px 12px #0002}button{font:inherit;padding:.6rem 1rem;margin:.3rem .3rem 0 0;border-radius:8px;border:1px solid #888;cursor:pointer}b{display:block;margin-bottom:.5rem}</style>
<main><b>Fake Plaid (a test stand-in, not Plaid)</b><p>${l.update ? 'Log in again to the same bank (update mode).' : `Link ${SANDBOX_BANK.name} with the sandbox login user_good / pass_good.`}</p>
<form method="post" action="/hosted/${lt}/login"><button>Log in</button></form><form method="post" action="/hosted/${lt}/close"><button>Close</button></form></main>`;

  function listen(port = 0) {
    const server = createServer((req, res) => {
      const m = /^\/hosted\/(link-sandbox-\d+)(?:\/(login|close))?$/.exec(new URL(req.url, 'http://x').pathname);
      if (m && links.has(m[1])) {
        req.resume();
        const l = links.get(m[1]);
        if (req.method === 'GET' && !m[2]) { if (!l.sessions.some(x => !x.finished_at)) open(m[1]); res.writeHead(200, { 'Content-Type': 'text/html' }).end(hostedPage(m[1], l)); return; }
        if (req.method === 'POST' && m[2]) { (m[2] === 'login' ? login : close)(m[1]); res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><meta charset="utf-8"><p style="font:16px system-ui;padding:2rem">${m[2] === 'login' ? 'Logged in. You can close this tab and go back to Star Quest.' : 'Closed.'}</p>`); return; }
      }
      let data = '';
      req.on('data', c => { data += c; });
      req.on('end', async () => {
        let out;
        try { out = await answer(new URL(req.url, 'http://x').pathname, JSON.parse(data || '{}')); } catch { out = error('INVALID_BODY', 'not JSON', { http: 400 }); }
        if (out === NETWORK) { req.socket.destroy(); return; }
        const { status, json } = respond(out);
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
      });
    });
    return new Promise(r => server.listen(port, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${server.address().port}`;
      pageBase = `${url}/hosted`;
      r({ url, close: () => new Promise(c => server.close(c)) });
    }));
  }

  return {
    calls, error, NETWORK, fetch: fakeFetch, listen, items, links, removed, open, close, login, lastLink,
    script(endpoint, entries) { queues.set(endpoint, [...(queues.get(endpoint) ?? []), ...entries]); return this; },
    on(endpoint, fn) { handlers.set(endpoint, fn); return this; },
  };
}

// Finnamon's tests' helpers (tests/test_sync.py page, tests/conftest.py plaid_txn)
export const page = ({ added = [], modified = [], removed = [], cursor = 'c1', more = false, accounts } = {}) => ({
  added, modified, removed: removed.map(r => ({ transaction_id: r })), next_cursor: cursor, has_more: more, ...(accounts ? { accounts } : {}),
});
export const plaidTxn = (tid, account, date, amount, name, { merchant = null, entity = null, primary = 'FOOD_AND_DRINK', detailed = 'FOOD_AND_DRINK_GROCERIES', pending = false, pendingId = null } = {}) => ({
  transaction_id: tid, account_id: account, date, amount, name, merchant_name: merchant, merchant_entity_id: entity,
  personal_finance_category: { primary, detailed, confidence_level: 'HIGH' }, pending, pending_transaction_id: pendingId,
});
