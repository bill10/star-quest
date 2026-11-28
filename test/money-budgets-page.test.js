// Budgets on the Backpack (docs/designs/money-v2.md, journeys 13 and 14): the routes behind the money gate and the Origin
// check, then the purse's budgets strip, the all-budgets modal and Manage in headless Chrome, on the real server with
// Finnamon's demo household as the store. Scratch folders only; never real Plaid. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from '../server/index.js';
import * as store from '../server/money/store.js';
import { fakeBillion, NO_SKILLS, demoKeys } from './demo.js';
import { CHROME, chrome } from './chrome.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));

function moneyDir({ db = 'finnamon-demo.db', finance = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sq-budgets-'));
  if (finance) writeFileSync(join(dir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));
  if (db) {
    store.ensureMoneyDir(store.moneyDir(dir));
    copyFileSync(join(FIX, db), store.dbPath(dir));
    store.connect(store.dbPath(dir)).close();
  }
  return dir;
}

async function server(dir) {
  const app = await startServer({ configDir: dir, port: 0, billion: false, money: { tickMs: 3600e3 } });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, origin: base, 'X-Star-Quest': '1' };
  const call = async (method, path, body, headers = own) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { app, base, own, call };
}

// Value: protects=the budget routes' gates and writes; fails_when=a read works without the header or from another site, a write works without this server's own page, a write misses budget_selectors or budget_limit_history, remove loses history, a duplicate is accepted, or a read makes a store; why_new=M8; seam=the real server and store; no_claim=the page
test('the budget routes: gated reads, Origin-checked writes through budget_set, history kept', async () => {
  const dir = moneyDir();
  const { app, own, call } = await server(dir);
  try {
    // gates
    assert.equal((await call('GET', '/api/money/budgets', undefined, { cookie: app.cookie })).status, 403, 'a read needs the header');
    assert.equal((await call('GET', '/api/money/budgets', undefined, { ...own, origin: 'https://evil.example' })).status, 403, 'and no foreign Origin');
    assert.equal((await call('POST', '/api/money/budgets', { name: 'x', limit: 5, categories: ['coffee'] }, { cookie: app.cookie, 'X-Star-Quest': '1' })).status, 403, 'a write needs this server\'s own page');
    assert.equal((await call('DELETE', '/api/money/budgets/1', undefined, { ...own, origin: 'https://evil.example' })).status, 403);

    const r = await call('GET', '/api/money/budgets');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.budgets.map(b => b.name).sort(), ['coffee', 'dining', 'groceries', 'shopping']);
    assert.ok(r.body.budgets.every((b, i, a) => i === 0 || a[i - 1].used >= b.used), 'sorted by how used');
    assert.equal(r.body.overall.limit, 2110);
    const purse = (await call('GET', '/api/money/purse')).body;
    assert.equal(purse.budgets.n, 4);
    assert.ok(purse.budgets.hot.length <= 4 && purse.budgets.hot.every(b => b.used >= 0.85));
    const ch = (await call('GET', '/api/money/budgets/choices')).body;
    assert.ok(ch.categories.some(c => c.code === 'FOOD_AND_DRINK_COFFEE' && c.charges > 0));
    assert.ok(ch.merchants.some(m => m.name === 'Netflix'));

    // add, with categories and merchants (the picker's codes and names)
    let w = await call('POST', '/api/money/budgets', { name: 'Fun', limit: '45', categories: ['ENTERTAINMENT'], merchants: ['Peloton'] });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.deepEqual([w.body.budget.name, w.body.budget.categories, w.body.budget.merchants], ['fun', ['ENTERTAINMENT'], ['Peloton']]);
    assert.ok(w.body.budgets.budgets.some(b => b.name === 'fun') && w.body.purse.budgets.n === 5, 'the fresh view and purse come back');
    const id = w.body.budget.id;
    assert.equal((await call('POST', '/api/money/budgets', { name: 'fun', limit: 5, categories: ['coffee'] })).status, 409, 'a name already in use');
    assert.match((await call('POST', '/api/money/budgets', { name: 'empty', limit: 5 })).body.error, /at least one category or merchant/);
    assert.match((await call('POST', '/api/money/budgets', { name: 'neg', limit: -1, categories: ['coffee'] })).body.error, /positive/);
    assert.equal((await call('POST', '/api/money/budgets', { name: 'bad', limit: 5, merchants: ['No Such Shop'] })).status, 400);

    // edit the limit, the period, what it counts
    w = await call('PUT', `/api/money/budgets/${id}`, { limit: 60 });
    assert.equal(w.body.budget.limit, 60);
    w = await call('PUT', `/api/money/budgets/${id}`, { period: 'quarterly', anchor: 11 });
    assert.deepEqual([w.body.budget.period, w.body.budget.anchor, w.body.budget.limit], ['quarterly', 11, 60]);
    w = await call('PUT', `/api/money/budgets/${id}`, { categories: [], merchants: ['Netflix', 'Spotify'] });
    assert.deepEqual([w.body.budget.categories, w.body.budget.merchants], [[], ['Netflix', 'Spotify']]);
    assert.match((await call('PUT', `/api/money/budgets/${id}`, { categories: [], merchants: [] })).body.error, /at least one/);
    assert.equal((await call('PUT', '/api/money/budgets/999', { limit: 5 })).status, 404);

    // remove: off, history kept
    w = await call('DELETE', `/api/money/budgets/${id}`);
    assert.equal(w.status, 200);
    assert.ok(!w.body.budgets.budgets.some(b => b.name === 'fun'));
    assert.equal((await call('DELETE', `/api/money/budgets/${id}`)).status, 404);
    const db = new DatabaseSync(store.dbPath(dir), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT active FROM budgets WHERE id=?').get(id).active, 0);
      assert.deepEqual(db.prepare('SELECT monthly_limit FROM budget_limit_history WHERE budget_id=? ORDER BY rowid').all(id).map(x => x.monthly_limit), [45, 60]);
      assert.deepEqual(db.prepare('SELECT kind, label FROM budget_selectors WHERE budget_id=? ORDER BY rowid').all(id).map(x => [x.kind, x.label]), [['merchant', 'Netflix'], ['merchant', 'Spotify']]);
    } finally { db.close(); }
  } finally { await app.close(); }
});

// Value: protects="the server must start on real data and create nothing", here for the budget routes; fails_when=a budget read makes a money folder or store, or a write without a store answers anything but a plain refusal; why_new=M8; seam=the real server; no_claim=none
test('without a store, the budget reads answer empty and make nothing; a write is refused', async () => {
  const dir = moneyDir({ db: null });
  const { app, call } = await server(dir);
  try {
    const before = readdirSync(dir).sort();
    assert.deepEqual((await call('GET', '/api/money/budgets')).body, null);
    assert.deepEqual((await call('GET', '/api/money/budgets/choices')).body, { categories: [], merchants: [] });
    assert.equal((await call('GET', '/api/money/purse')).body.budgets, null);
    const w = await call('POST', '/api/money/budgets', { name: 'x', limit: 5, categories: ['coffee'] });
    assert.equal(w.status, 409);
    assert.match(w.body.error, /no money store yet/);
    assert.deepEqual(readdirSync(dir).sort(), before);
    assert.ok(!existsSync(store.dbPath(dir)));
  } finally { await app.close(); }
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = sel => `document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g, ' ').trim() ?? null`;

// Value: protects=the strip (Overall with its pace tick, only over or close, hatched over), the modal sorted by use, Manage adding a budget through the picker, editing a limit and removing with Undo, and Hide amounts covering it; fails_when=any of those doesn't show or doesn't save; why_new=M8; seam=the real server, store and page; no_claim=the ledger's Uncategorized list (M9)
test('the purse\'s budgets strip, All budgets and Manage', { skip: !CHROME && 'no Chrome to drive' }, async () => {
  const dir = moneyDir();
  const app = await startServer({ skills: NO_SKILLS, configDir: dir, port: 0, billion: { command: fakeBillion, idleMs: 300 }, keys: { run: demoKeys } });
  const page = await chrome();
  const url = `http://127.0.0.1:${app.port}/backpack.html`;
  try {
    await page.open(url, { cookie: app.cookie });
    await page.until('!document.querySelector("#purse").hidden');
    await page.key('g');
    await page.until('!document.querySelector("#budgets").hidden');
    assert.match(await page.evaluate(text('.bud-head')), /^Budgets, month to date ?\w+ · \d+ days? left ?All budgets$/);
    assert.match(await page.evaluate(text('.bud-overall .bo-top')), /^Overall ?\$[\d,]+ \/ \$2,110$/);
    assert.equal(await page.evaluate('document.querySelector(".bud-overall .bo-top .tip").getAttribute("aria-description")'), 'The tick on the bar is an even pace through the month.', 'the tick is explained behind the (i), not in a line');
    assert.equal(await page.evaluate('!!document.querySelector(".bud-overall .bbar .pace")'), true, 'the pace tick');
    const hot = await page.evaluate('[...document.querySelectorAll(".bud-cats .bc:not(.calm)")].map(li => ({ text: li.textContent, over: li.classList.contains("over"), swatch: !!li.querySelector(".bc-sub .hatch") }))');
    for (const h of hot) assert.ok(/over · \d+%|left · (8[5-9]|9\d|100)%/.test(h.text), `only over or close: ${h.text}`);
    for (const h of hot) assert.equal(h.swatch, false, `no hatched square before "over" (it read as a checkbox): ${h.text}`);
    // the modal
    await page.evaluate('document.querySelector("[data-budgets]").click()');
    await page.until('document.querySelector("#budg").open && document.querySelectorAll(".bg-rows .bg-row").length === 4');
    assert.match(await page.evaluate(text('#bg-when')), /^\w+ · \d+ days? left$/);
    // Manage: add a budget through the picker
    await page.evaluate('document.querySelector("#manage").click()');
    await page.until('document.querySelectorAll(".bg-row.edit").length === 4 && !!document.querySelector(".bm-new")');
    await page.evaluate('{ const i = document.querySelector(".bm-nm"); i.value = "Streaming"; i.dispatchEvent(new Event("input")) }');
    await page.evaluate('document.querySelector(".bm-new .bm-pen").click()');
    await page.until('!!document.querySelector(".bm-new .bpick")');
    await page.evaluate('{ const q = document.querySelector(".bm-new .bpick input[type=search]"); q.value = "netf"; q.dispatchEvent(new Event("input")) }');
    await page.until('[...document.querySelectorAll(".bm-new .bpick label")].some(l => l.textContent === "Netflix")');
    await page.evaluate('[...document.querySelectorAll(".bm-new .bpick label")].find(l => l.textContent === "Netflix").querySelector("input").click()');
    await page.evaluate('{ const l = document.querySelector(".bm-new .bm-lim input"); l.value = "20"; l.dispatchEvent(new Event("input")) }');
    await page.evaluate('document.querySelector(".bm-new .send").click()');
    await page.until('[...document.querySelectorAll(".bg-row.edit .bm-name b")].some(b => b.textContent === "Streaming")');
    assert.match(await page.evaluate('[...document.querySelectorAll(".bg-row.edit")].find(r => r.querySelector("b").textContent === "Streaming").textContent'), /1 merchant: Netflix/);
    // edit a limit (saves on change)
    await page.evaluate('{ const r = [...document.querySelectorAll(".bg-row.edit")].find(r => r.querySelector("b").textContent === "Coffee"); const i = r.querySelector(".bm-lim input"); i.value = "75"; i.dispatchEvent(new Event("change")) }');
    await page.until('[...document.querySelectorAll(".bg-row.edit")].find(r => r.querySelector("b").textContent === "Coffee")?.querySelector(".bm-lim input").value === "75"');
    // remove, then Undo brings it back
    await page.evaluate('document.querySelector(".bm-rm[aria-label=\'Remove the Streaming budget\']").click()');
    await page.until('/Removed Streaming/.test(document.querySelector("#bg-note").textContent)');
    assert.ok(!(await page.evaluate('[...document.querySelectorAll(".bg-row.edit .bm-name b")].some(b => b.textContent === "Streaming")')));
    await page.evaluate('document.querySelector("#bg-note .lnk").click()');
    await page.until('[...document.querySelectorAll(".bg-row.edit .bm-name b")].some(b => b.textContent === "Streaming")');
    // Done, then the strip and the modal follow Hide amounts
    await page.evaluate('document.querySelector("#manage").click()');
    await page.until('document.querySelectorAll(".bg-rows .bg-row:not(.edit)").length === 5');
    await page.evaluate('document.querySelector("#budg [data-close]").click()');
    await page.evaluate('document.querySelector("#eye").click()');
    await sleep(100);
    assert.doesNotMatch(await page.evaluate('document.querySelector("#budgets").textContent'), /\$\d/, 'no amount in the strip while hidden');
    await page.evaluate('document.querySelector("[data-budgets]").click()');
    await page.until('document.querySelector("#budg").open');
    await sleep(200);
    assert.doesNotMatch(await page.evaluate('document.querySelector("#budg").textContent'), /\$\d/, 'nor in the modal');
    const db = new DatabaseSync(store.dbPath(dir), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT monthly_limit FROM budgets WHERE name='coffee'").get().monthly_limit, 75);
      assert.equal(db.prepare("SELECT active FROM budgets WHERE name='streaming'").get().active, 1);
    } finally { db.close(); }
  } finally { await page.close(); await app.close(); }
});
