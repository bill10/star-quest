// SimpleFIN Bridge over fetch (docs/designs/money-v2.md, "Providers: real costs and limits"; the protocol is
// https://www.simplefin.org/protocol.html, version 2). Two calls, and nothing else:
//
//   claim(setupToken)             the setup token is a base64 claim URL: POST it once, and the body is the access URL
//   accounts(accessUrl, window)   GET <access URL>/accounts?version=2&start-date&end-date[&pending=1], Basic auth taken
//                                 from the access URL's userinfo
//
// The setup token and the access URL are secrets: the access URL carries Basic-auth credentials. Neither is ever
// logged, put in an error's message or returned to a caller other than claim()'s. A SimpleFinError's message is plain
// words written here (never the Bridge's body, never a URL); the Bridge's own error messages arrive in the account set's
// errlist, which the sync stores (sanitized) as Plaid's are.
//
// Only https is spoken. A loopback http URL is accepted only when a fake Bridge stands in for SimpleFIN (a test passes
// fakeBase, a drive sets STAR_QUEST_SIMPLEFIN_URL), and then only at that origin: credentials go wherever the URL
// points. Like the Plaid client, createSimplefin({ fetch }) takes a transport so a test never reaches the real Bridge.
import { readFileSync } from 'fs';

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const TIMEOUT_MS = 60_000;
const MAX_URL = 2048;

export class SimpleFinError extends Error {
  constructor(code, message, http = null) { super(message); this.name = 'SimpleFinError'; this.code = code; this.http = http; }
  toString() { return `${this.code}: ${this.message}`; }
  // an outage or our own budget: the bank's status stays as it was
  get transient() { return this.code === 'NETWORK_ERROR' || this.code === 'QUOTA' || /^HTTP_5/.test(this.code); }
}

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
// The fake Bridge's origin, or null. Anything but loopback is refused.
export function fakeBase(url) {
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { u = null; }
  if (!u || !LOOPBACK.test(u.origin)) throw new Error('STAR_QUEST_SIMPLEFIN_URL must be a loopback URL (a fake SimpleFIN Bridge on this machine).');
  return u.origin;
}

// A URL this client may send a secret to: https anywhere but this machine, or the fake Bridge's own origin
function allowed(u, fake) {
  if (fake && u.origin === fake) return true;
  if (u.protocol !== 'https:') return false;
  return !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(u.hostname);
}

// The claim URL inside a setup token, or a SimpleFinError('BAD_TOKEN'). Whitespace (a token pasted across lines) is
// dropped; base64url is read too.
export function claimUrl(setupToken, fake = null) {
  const t = String(setupToken ?? '').replace(/\s+/g, '');
  const bad = () => new SimpleFinError('BAD_TOKEN', 'That isn\'t a SimpleFIN setup token. Copy the whole token SimpleFIN Bridge shows under New connection, and paste it again.');
  if (!t || t.length > MAX_URL * 2 || !/^[A-Za-z0-9+/_-]+=*$/.test(t)) throw bad();
  const text = Buffer.from(t.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  let u;
  try { u = new URL(text); } catch { throw bad(); }
  if (/[\s\x00-\x1f\x7f]/.test(text) || !/\/claim\/[^/]+\/?$/.test(u.pathname) || u.username || u.password) throw bad();
  if (!allowed(u, fake)) throw bad();
  return u;
}

// An access URL's parts: the base to request and the Authorization header. Never logged.
export function accessParts(accessUrl, fake = null) {
  let u;
  try { u = new URL(String(accessUrl ?? '')); } catch { u = null; }
  if (!u || !u.username || !u.password || !allowed(u, fake) || String(accessUrl).length > MAX_URL) {
    throw new SimpleFinError('BAD_ACCESS_URL', 'SimpleFIN Bridge sent an access link this server can\'t use.');
  }
  const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
  const base = `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  return { base, auth: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` };
}

export function createSimplefin({ fetch: doFetch = globalThis.fetch, fakeBase: fake = process.env.STAR_QUEST_SIMPLEFIN_URL, timeoutMs = TIMEOUT_MS } = {}) {
  const origin = fakeBase(fake);
  const headers = { 'User-Agent': `star-quest/${VERSION}` };

  async function send(url, init) {
    try {
      return await doFetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) { // DNS, TLS, a timeout, a refused connection: the error's text could name the URL, so only its kind
      throw new SimpleFinError('NETWORK_ERROR', `SimpleFIN Bridge couldn't be reached (${err?.name === 'TimeoutError' ? 'it timed out' : 'no connection'}).`);
    }
  }

  return {
    get fake() { return origin; },
    // POST the claim URL once. Returns the access URL (a secret: the caller stores it and forgets it).
    async claim(setupToken) {
      const u = claimUrl(setupToken, origin);
      const r = await send(u.href, { method: 'POST', headers, body: '' }); // an empty body: Content-Length 0, as the Bridge's own example sends
      const text = await r.text().catch(() => '');
      if (r.status === 403) {
        throw new SimpleFinError('TOKEN_USED', 'SimpleFIN Bridge says that setup token was already used or doesn\'t exist. Each token works once: make a new one on SimpleFIN Bridge. If you didn\'t use it yourself, someone else may have, so disconnect it there.', 403);
      }
      if (!r.ok) throw new SimpleFinError(r.status >= 500 ? `HTTP_${r.status}` : 'CLAIM_FAILED', `SimpleFIN Bridge didn't take the token (it answered ${r.status}). Try again in a minute.`, r.status);
      const access = text.trim();
      accessParts(access, origin); // a body that isn't a usable access URL is refused here, before anything stores it
      return access;
    },
    // GET /accounts for one window. start and end are Unix seconds (end exclusive, as the protocol has it).
    async accounts(accessUrl, { start = null, end = null, pending = false, balancesOnly = false } = {}) {
      const { base, auth } = accessParts(accessUrl, origin);
      const q = new URLSearchParams({ version: '2' });
      if (start != null) q.set('start-date', String(Math.floor(start)));
      if (end != null) q.set('end-date', String(Math.floor(end)));
      if (pending) q.set('pending', '1');
      if (balancesOnly) q.set('balances-only', '1');
      const r = await send(`${base}/accounts?${q}`, { method: 'GET', headers: { ...headers, Authorization: auth, Accept: 'application/json' } });
      const text = await r.text().catch(() => '');
      if (r.status === 403) throw new SimpleFinError('REVOKED', 'SimpleFIN Bridge refused the access link: it was revoked or replaced. Paste a new setup token.', 403);
      if (r.status === 402) throw new SimpleFinError('PAYMENT_REQUIRED', 'SimpleFIN Bridge says the subscription needs paying.', 402);
      if (!r.ok) throw new SimpleFinError(`HTTP_${r.status}`, `SimpleFIN Bridge answered ${r.status}.`, r.status);
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (!json || typeof json !== 'object' || !Array.isArray(json.accounts)) throw new SimpleFinError('BAD_RESPONSE', 'SimpleFIN Bridge answered with something that isn\'t an account set.');
      return json;
    },
  };
}
