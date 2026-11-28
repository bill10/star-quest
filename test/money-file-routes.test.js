// A bank by file through the real server over HTTP (docs/designs/money-v2.md, M10): Add an account → From a file, the
// upload, the column matching, the preview and the commit, each as the page sends it. Made-up files only
// (test/fixtures/money/files); scratch folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as store from '../server/money/store.js';
import { startServer } from '../server/index.js';

const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-files-')));
const FILES = new URL('./fixtures/money/files/', import.meta.url);
const bytes = name => readFileSync(new URL(name, FILES));

async function server() {
  const configDir = scratch();
  writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  const app = await startServer({ configDir, port: 0, billion: false, money: { tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (path, body, { headers = own, raw = null } = {}) => {
    const init = raw ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: raw }
      : body === undefined ? { headers } : { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(`${base}${path}`, init);
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  };
  return { configDir, app, call, own };
}
const upload = (s, item, account, name, raw, headers) => s.call(`/api/money/banks/${encodeURIComponent(item)}/import?account=${encodeURIComponent(account)}&name=${encodeURIComponent(name)}`, undefined, { raw, headers });

// Value: protects=the done-when (a changed header asks for the columns again; OFX imports; the same file twice adds 0) through the page's own requests, and "a bank statement never stays on disk"; fails_when=a route is missing, a first CSV layout skips the matching step, a remembered layout asks again, a changed header doesn't ask, commit doesn't log the run in sq_imports, an import writes into a Plaid bank, another site can upload, or any file other than the store is left in the money folder; why_new=routes are new in M10; seam=the real server, imports.js and the store; no_claim=the page's drawing (money-file-page.test.js)
test('from the page: a file account, the matching step once per layout, preview, commit, OFX; nothing left on disk', async () => {
  const s = await server();
  try {
    let r = await s.call('/api/money/files', { name: 'Coral Everyday', institution: 'Coral Bank', kind: 'checking' });
    assert.equal(r.status, 200, r.text);
    const { item_id: item, account_id: account } = r.json.account;
    assert.deepEqual([item, account], ['manual:coral-bank', 'manual:coral-bank:coral-everyday']);
    const bank = r.json.accounts.banks.find(b => b.name === 'Coral Bank');
    assert.deepEqual([bank.provider, bank.file.item_id, bank.file.last_import], ['file', item, null]);
    r = await s.call('/api/money/files', { name: 'Coral Everyday', institution: 'Coral Bank' });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /already exists/);

    // Another site can't upload a statement
    r = await upload(s, item, account, 'coral-checking.csv', bytes('coral-checking.csv'), { ...s.own, origin: 'https://evil.example' });
    assert.equal(r.status, 403);

    // The first CSV of this layout asks for the columns, with the guess set
    r = await upload(s, item, account, 'coral-checking.csv', bytes('coral-checking.csv'));
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.state, 'match');
    assert.deepEqual(r.json.layout.guess, { date: 0, name: 1, debit: 2, credit: 3, balance: 4 });
    assert.deepEqual(r.json.layout.columns.map(c => c.header), ['Posting Date', 'Details', 'Paid Out', 'Paid In', 'Balance']);
    let token = r.json.token;
    r = await s.call(`/api/money/banks/${item}/import/preview`, { token, mapping: { columns: { date: 0, name: 1, debit: 2, credit: 3, balance: 4 }, flip: false }, remember: true });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.preview.added, r.json.preview.already, r.json.preview.skipped, r.json.preview.from, r.json.preview.to, r.json.preview.balance], [10, 0, 1, '2026-10-19', '2026-10-25', 5445.34]);
    assert.equal(r.json.preview.rows[0].date, '2026-10-25', 'newest first');
    r = await s.call(`/api/money/banks/${item}/import/commit`, { token, mapping: { columns: { date: 0, name: 1, debit: 2, credit: 3, balance: 4 }, flip: false } });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.state, r.json.done.added, r.json.done.already, r.json.done.balance], ['done', 10, 0, 5445.34]);
    const coral = r.json.accounts.banks.find(b => b.name === 'Coral Bank');
    assert.equal(coral.file.last_import.file_name, 'coral-checking.csv');
    assert.deepEqual(coral.file.columns, ['Posting Date', 'Details', 'Paid Out', 'Paid In', 'Balance']);
    r = await s.call(`/api/money/banks/${item}/import/commit`, { token });
    assert.equal(r.status, 400, 'a committed file is gone from memory');

    // The same layout again: straight to the preview, and the same file adds 0
    r = await upload(s, item, account, 'coral-checking.csv', bytes('coral-checking.csv'));
    assert.deepEqual([r.json.state, r.json.preview.added, r.json.preview.already], ['preview', 0, 10]);
    assert.ok(r.json.preview.rows.every(x => x.already));
    await s.call(`/api/money/banks/${item}/import/cancel`, { token: r.json.token });
    // A changed header asks again
    r = await upload(s, item, account, 'coral-renamed.csv', Buffer.from(bytes('coral-checking.csv').toString('utf8').replace('Paid Out,Paid In', 'Money Out,Money In')));
    assert.equal(r.json.state, 'match');
    await s.call(`/api/money/banks/${item}/import/cancel`, { token: r.json.token });

    // OFX skips the matching step
    r = await upload(s, item, account, 'coral-oct.ofx', bytes('coral-oct.ofx'));
    assert.deepEqual([r.json.state, r.json.file.format, r.json.preview.added, r.json.preview.balance, r.json.preview.ofx.account_last4], ['preview', 'ofx', 5, 4120.15, '4410']);
    token = r.json.token;
    r = await s.call(`/api/money/banks/${item}/import/commit`, { token });
    assert.deepEqual([r.json.done.added, r.json.file.format], [5, 'ofx']);

    // A card's CSV with no balance column: the balance typed on the preview becomes the account's (owed, positive)
    r = await s.call('/api/money/files', { name: 'Coral Card', institution: 'Coral Bank', kind: 'credit' });
    const cardId = r.json.account.account_id;
    r = await upload(s, item, cardId, 'coral-card.csv', bytes('coral-card.csv'));
    assert.equal(r.json.state, 'match');
    token = r.json.token;
    r = await s.call(`/api/money/banks/${item}/import/preview`, { token, mapping: { columns: { date: 0, name: 1, amount: 2 } } });
    assert.deepEqual([r.json.preview.added, r.json.preview.balance_from_file], [4, false]);
    r = await s.call(`/api/money/banks/${item}/import/commit`, { token, mapping: { columns: { date: 0, name: 1, amount: 2 } }, balance: 'twelve' });
    assert.equal(r.status, 400);
    r = await s.call(`/api/money/banks/${item}/import/commit`, { token, mapping: { columns: { date: 0, name: 1, amount: 2 } }, balance: '-$1,612.30' });
    assert.deepEqual([r.json.done.added, r.json.done.balance], [4, 1612.3]);
    assert.equal(r.json.accounts.banks.find(b => b.name === 'Coral Bank').accounts.find(a => a.id === cardId).balance, 1612.3);

    // Refused: an empty file, a file that isn't a statement (without quoting it), an account at another bank, a Plaid bank
    r = await upload(s, item, account, 'empty.csv', Buffer.alloc(0));
    assert.equal(r.status, 400);
    r = await upload(s, item, account, 'notes.csv', Buffer.from('SECRET-WORD,another\nmore,words\n'));
    assert.equal(r.status, 200, 'a layout nobody can guess still gets the matching step');
    assert.equal(r.json.state, 'match');
    r = await s.call(`/api/money/banks/${item}/import/preview`, { token: r.json.token, mapping: { columns: { name: 0 } } });
    assert.equal(r.status, 400);
    assert.ok(!r.text.includes('SECRET-WORD'), 'an error never quotes the file');
    const db = store.connect(store.dbPath(s.configDir));
    db.exec("INSERT INTO items (item_id, institution, owner) VALUES ('plaid-1', 'Chase', 'me')");
    db.exec("INSERT INTO accounts (account_id, item_id, name, type, owner) VALUES ('chk', 'plaid-1', 'Checking', 'depository', 'me')");
    assert.deepEqual(db.prepare('SELECT file_name, format, rows_new, rows_skipped FROM sq_imports ORDER BY id').all().map(x => ({ ...x })), [
      { file_name: 'coral-checking.csv', format: 'csv', rows_new: 10, rows_skipped: 0 },
      { file_name: 'coral-oct.ofx', format: 'ofx', rows_new: 5, rows_skipped: 0 },
      { file_name: 'coral-card.csv', format: 'csv', rows_new: 4, rows_skipped: 0 },
    ]);
    assert.equal(db.prepare("SELECT count(*) n FROM sq_import_mappings WHERE item_id='manual:coral-bank'").get().n, 1, 'remember was not ticked for the card');
    db.close();
    r = await upload(s, 'plaid-1', 'chk', 'x.csv', bytes('coral-checking.csv'));
    assert.equal(r.status, 404);
    r = await upload(s, item, 'chk', 'x.csv', bytes('coral-checking.csv'));
    assert.equal(r.status, 400);

    // Nothing but the store in the money folder: no statement was ever written to disk
    assert.deepEqual(readdirSync(join(s.configDir, 'money')).filter(f => !/^finnamon\.db(-wal|-shm)?$/.test(f) && f !== 'secrets.toml'), []);
  } finally { await s.app.close(); }
});
