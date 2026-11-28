// Plaid over fetch (docs/designs/money-v2.md, "Port map": Plaid API). A port of Finnamon's finnamon/plaid_api.py
// (v0.58.0.0): thin wrappers over the handful of endpoints it uses. Every call returns the parsed JSON body; a Plaid
// error throws PlaidError { code, type, message, http }, as Finnamon's does.
//
// The keys come from money/secrets.toml's [plaid] through secrets.js (plaidAuth: client_id and <env>_secret, env from
// plaidEnv: 'production' unless STAR_QUEST_PLAID_ENV says otherwise, as Finnamon's FINNAMON_PLAID_ENV). They go in the
// request body only. They are never logged, and never in a response, an error or its message: a PlaidError's message
// is Plaid's own error_message (or the network error's name and words), with any key or token in it blanked anyway.
//
// What differs from plaid_api.py, and why:
// - createPlaid({ configDir, env, fetch, baseUrl }) makes a client instead of module functions reading global config,
//   so a test hands it a fake fetch (test/fake-plaid.js) and never reaches Plaid. The wrappers are async: fetch is.
// - baseUrl (or STAR_QUEST_PLAID_URL) points it at a fake Plaid for a test or a drive. Only a loopback http(s) URL is
//   accepted: the keys go wherever it points, so it can never be another host.
import { readFileSync } from 'fs';
import * as secrets from './secrets.js';

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const TIMEOUT_MS = 60_000;

export class PlaidError extends Error {
  constructor(body = {}, http = null) {
    const code = body.error_code ?? 'UNKNOWN', message = body.error_message ?? '';
    super(message); // Plaid's words alone, as Python's e.message; String(e) is "code: words", as str(e)
    this.name = 'PlaidError';
    this.code = code;
    this.type = body.error_type ?? null;
    this.http = http;
  }
  toString() { return `${this.code}: ${this.message}`; }
}

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/;
// The fake Plaid's URL, or null. Anything but loopback is refused: the keys would go there.
export function fakeBase(url) {
  if (!url) return null;
  if (!LOOPBACK.test(url)) throw new Error('STAR_QUEST_PLAID_URL must be a loopback URL (a fake Plaid on this machine).');
  return url.replace(/\/$/, '');
}

// Blank every secret that could appear in text (it never should: this is the belt to Plaid's braces)
function scrub(text, values) {
  let s = String(text ?? '');
  for (const v of values) if (v && v.length >= 4) s = s.split(v).join('…');
  return s;
}

// A Plaid client. configDir: where money/secrets.toml is. env: 'production' or 'sandbox' (default plaidEnv()).
export function createPlaid({ configDir, env: fixedEnv = null, fetch: doFetch = globalThis.fetch, baseUrl = process.env.STAR_QUEST_PLAID_URL, timeoutMs = TIMEOUT_MS } = {}) {
  const base = fakeBase(baseUrl);
  // A fixed env (a test), or the one the keys form chose, read at each call so a change takes effect at once
  const envNow = () => fixedEnv ?? secrets.plaidEnv(process.env, configDir);

  async function call(endpoint, body, { env: callEnv = envNow() } = {}) {
    const auth = secrets.plaidAuth(configDir, callEnv);
    if (!auth.client_id || !auth.secret) {
      throw new PlaidError({ error_code: 'NO_CREDENTIALS', error_message: `no Plaid ${callEnv} keys yet: add them in Star Quest's Money settings` });
    }
    const hidden = [auth.client_id, auth.secret, body?.access_token, body?.public_token];
    let r;
    try {
      r = await doFetch(`${base ?? `https://${callEnv}.plaid.com`}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': `star-quest/${VERSION}` },
        body: JSON.stringify({ ...auth, ...body }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) { // DNS, TLS, timeouts, a refused connection
      throw new PlaidError({ error_code: 'NETWORK_ERROR', error_message: scrub(`${err?.name ?? 'Error'}: ${err?.message ?? err}`, hidden) });
    }
    let text;
    try { text = await r.text(); } catch (err) {
      throw new PlaidError({ error_code: 'NETWORK_ERROR', error_message: scrub(`${err?.name ?? 'Error'}: ${err?.message ?? err}`, hidden) });
    }
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!r.ok) {
      const payload = json && typeof json === 'object' ? json : { error_code: `HTTP_${r.status}`, error_message: `HTTP Error ${r.status}: ${r.statusText ?? ''}`.trim() };
      throw new PlaidError({ ...payload, error_message: scrub(payload.error_message, hidden) }, r.status);
    }
    if (json === null || typeof json !== 'object') {
      throw new PlaidError({ error_code: 'NETWORK_ERROR', error_message: 'ValueError: Plaid answered with something that isn\'t JSON' }); // Finnamon's non-JSON body
    }
    return json;
  }

  // --- thin wrappers, named after the endpoint (plaid_api.py) --------------------------------
  const plaid = {
    get env() { return envNow(); }, call,
    accounts_get: accessToken => call('/accounts/get', { access_token: accessToken }),
    transactions_sync: (accessToken, cursor, count = 500) => {
      const body = { access_token: accessToken, count, options: { include_personal_finance_category: true } };
      if (cursor) body.cursor = cursor;
      return call('/transactions/sync', body);
    },
    item_get: accessToken => call('/item/get', { access_token: accessToken }),
    institution_get: (institutionId, e) => call('/institutions/get_by_id', { institution_id: institutionId, country_codes: ['US'] }, e ? { env: e } : {}),
        link_token_create: (userId, { accessToken = null, products = ['transactions'], redirectUri = null, hosted = true } = {}) => {
      const body = { user: { client_user_id: userId }, client_name: 'Star Quest', language: 'en', country_codes: ['US'] };
      if (redirectUri && hosted) throw new Error('a redirect_uri is for Plaid Link JS (hosted=false); Hosted Link handles OAuth itself');
      if (redirectUri) body.redirect_uri = redirectUri;
      else if (hosted) body.hosted_link = {};
      if (accessToken) body.access_token = accessToken; // update mode (re-login) changes nothing else
      else {
        body.products = [...products];
        body.optional_products = OPTIONAL_PRODUCTS;
        body.transactions = { days_requested: HISTORY_DAYS };
      }
      return call('/link/token/create', body);
    },
    item_remove: accessToken => call('/item/remove', { access_token: accessToken }),
    link_token_get: linkToken => call('/link/token/get', { link_token: linkToken }),
    public_token_exchange: publicToken => call('/item/public_token/exchange', { public_token: publicToken }),
    investments_holdings_get: accessToken => call('/investments/holdings/get', { access_token: accessToken }),
    sandbox_public_token_create: (institutionId = 'ins_109508', products = ['transactions']) => call('/sandbox/public_token/create', { institution_id: institutionId, initial_products: [...products] }, { env: 'sandbox' }),
    sandbox_item_reset_login: accessToken => call('/sandbox/item/reset_login', { access_token: accessToken }, { env: 'sandbox' }),
  };
  return plaid;
}

export const HISTORY_DAYS = 730; // fixed at Item creation; Plaid's default is 90, too short for `budget suggest`
export const OPTIONAL_PRODUCTS = ['investments']; // best effort: initialised at Link where the institution supports it
