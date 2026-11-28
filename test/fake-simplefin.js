// A fake SimpleFIN Bridge for the money tests and drives: never the real one. It speaks the protocol as
// https://www.simplefin.org/protocol.html (version 2) has it, through server/money/simplefin.js's own request handling:
//   - fb.fetch, handed to createSimplefin({ fetch, fakeBase: fb.base }) (an injected transport, in-process);
//   - fb.listen(), a local HTTP server, for STAR_QUEST_SIMPLEFIN_URL (a drive's scratch server).
//
//   const fb = createFakeBridge({ connections: [...], accounts: [...] });
//   const token = fb.setupToken();          // base64 of <base>/simplefin/claim/<id>: one claim each, 403 after
//   fb.revoke();                            // every access URL handed out so far answers 403 from now on
//   fb.errlist = [{ code: 'con.auth', msg: '…', conn_id: 'CON-1' }];
//   fb.fail = 500;                          // the next /accounts answers this status once
//   fb.calls                                // [{ path, start, end, pending }]: never a credential
//
// /accounts checks what the Bridge checks: the Basic credentials of a claimed, unrevoked access URL (403 otherwise), and
// a window of at most 90 days (400 gen.api otherwise). It returns each account's transactions with start <= posted < end
// (a pending one, with posted 0, by transacted_at, and only with pending=1).
import { createServer } from 'http';
import { randomBytes } from 'crypto';

const DAY = 86400;

export function createFakeBridge({ connections = [], accounts = [], base = 'http://127.0.0.1:9' } = {}) {
  const claims = new Map(); // id → used?
  const creds = new Map();  // "user:pass" → { revoked }
  const calls = [];
  const fb = {
    base, calls, connections, accounts, errlist: [], fail: null,
    claimsMade: 0,
    setupToken() {
      const id = randomBytes(12).toString('hex');
      claims.set(id, false);
      return Buffer.from(`${fb.base}/simplefin/claim/${id}`).toString('base64');
    },
    revoke() { for (const c of creds.values()) c.revoked = true; },
    get secrets() { return [...creds.keys()].flatMap(k => k.split(':')); }, // every user and password handed out, for leak checks
    async fetch(url, init = {}) {
      const u = new URL(url);
      const method = (init.method ?? 'GET').toUpperCase();
      const send = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json' } });
      const claim = /^\/simplefin\/claim\/([^/]+)$/.exec(u.pathname);
      if (claim && method === 'POST') {
        calls.push({ path: '/claim' });
        if (!claims.has(claim[1]) || claims.get(claim[1])) return send(403, 'Forbidden');
        claims.set(claim[1], true);
        fb.claimsMade++;
        const user = randomBytes(8).toString('hex'), pass = randomBytes(16).toString('hex');
        creds.set(`${user}:${pass}`, { revoked: false });
        const b = new URL(fb.base);
        return send(200, `${b.protocol}//${user}:${pass}@${b.host}/simplefin`);
      }
      if (u.pathname === '/simplefin/accounts' && method === 'GET') {
        const q = u.searchParams;
        const start = q.has('start-date') ? Number(q.get('start-date')) : null, end = q.has('end-date') ? Number(q.get('end-date')) : null;
        const pending = q.get('pending') === '1';
        calls.push({ path: '/accounts', start, end, pending, version: q.get('version') });
        const auth = String(init.headers?.Authorization ?? init.headers?.authorization ?? '');
        const pair = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString('utf8') : '';
        const c = creds.get(pair);
        if (!c || c.revoked) return send(403, 'Forbidden');
        if (fb.fail) { const s = fb.fail; fb.fail = null; return send(s, 'Unavailable'); }
        if (start !== null && end !== null && end - start > 90 * DAY) return send(400, { errlist: [{ code: 'gen.api', msg: 'Date range is limited to 90 days' }], connections: [], accounts: [] });
        const when = t => (Number(t.posted) > 0 ? Number(t.posted) : Number(t.transacted_at) || 0);
        return send(200, {
          errlist: fb.errlist, connections: fb.connections,
          accounts: fb.accounts.map(a => ({
            ...a,
            transactions: (a.transactions ?? []).filter(t => (pending || !t.pending) && (start === null || when(t) >= start) && (end === null || when(t) < end)),
          })),
        });
      }
      return send(404, 'Not found');
    },
    // A local HTTP server for a drive: fb.base becomes its address
    listen(port = 0) {
      const server = createServer(async (req, res) => {
        const r = await fb.fetch(`${fb.base}${req.url}`, { method: req.method, headers: { Authorization: req.headers.authorization } });
        res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') });
        res.end(await r.text());
      });
      return new Promise(resolve => server.listen(port, '127.0.0.1', () => {
        fb.base = `http://127.0.0.1:${server.address().port}`;
        resolve(server);
      }));
    },
  };
  return fb;
}

// A household's Bridge: two banks, four accounts, a year of rows (SimpleFIN's sign: positive is money in), one pending
export function sampleBridge(nowSec) {
  const day = n => nowSec - n * DAY;
  const rows = (prefix, n, every, amount, desc) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}`, posted: day(i * every + 1), amount: amount(i), description: `${desc} ${i}`, transacted_at: day(i * every + 1) }));
  return {
    connections: [
      { conn_id: 'CON-HARBOR', name: 'Harbor Credit Union', org_id: 'harbor', org_url: 'https://harbor.example', sfin_url: 'https://bridge.example/simplefin' },
      { conn_id: 'CON-TIDE', name: 'Tidewater Bank', org_id: 'tidewater', sfin_url: 'https://bridge.example/simplefin' },
    ],
    accounts: [
      { id: 'ACT-hc', conn_id: 'CON-HARBOR', name: 'Everyday checking ···3321', currency: 'USD', balance: '4212.18', 'available-balance': '4100.00', 'balance-date': nowSec,
        transactions: [...rows('hc', 40, 9, i => (i % 5 === 0 ? '2400.00' : `-${(20 + i).toFixed(2)}`), 'Card purchase'),
          { id: 'hc-pend', posted: 0, transacted_at: day(0), amount: '-12.50', description: 'Corner cafe', pending: true }] },
      { id: 'ACT-hv', conn_id: 'CON-HARBOR', name: 'Harbor Visa', currency: 'USD', balance: '-1284.50', 'balance-date': nowSec,
        transactions: rows('hv', 10, 7, i => `-${(40 + i).toFixed(2)}`, 'Visa purchase') },
      { id: 'ACT-ts', conn_id: 'CON-TIDE', name: 'Tidewater savings', currency: 'USD', balance: '5400.00', 'balance-date': nowSec,
        transactions: rows('ts', 3, 30, () => '5.00', 'Interest') },
      { id: 'ACT-tl', conn_id: 'CON-TIDE', name: 'Car loan', currency: 'USD', balance: '-14620.33', 'balance-date': nowSec, transactions: [] },
    ],
  };
}
