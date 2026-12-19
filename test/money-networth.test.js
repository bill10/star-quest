// The purse and the accounts modal on Finnamon's own tables (server/money/networth.js, server/money/purse.js, the
// /api/money/purse and /api/money/accounts routes), on fixtures made by Finnamon's own Python. The figures to match
// are Finnamon's, computed by its own Python from the same files and checked in (test/fixtures/money/make-networth.py
// writes finnamon-networth.json). Scratch folders only: never ~/.star-quest/money or ~/.finnamon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { fileURLToPath } from 'url';
import * as store from '../server/money/store.js';
import * as nw from '../server/money/networth.js';
import * as purse from '../server/money/purse.js';
import { dropBank } from '../server/money/bank-rows.js';
import { startServer } from '../server/index.js';

const FIX = fileURLToPath(new URL('./fixtures/money/', import.meta.url));
const FINNAMON = JSON.parse(readFileSync(join(FIX, 'finnamon-networth.json'), 'utf8'));
const scratch = () => realpathSync(mkdtempSync(join(tmpdir(), 'sq-money-purse-')));
// A config dir whose money store is a copy of the fixture, opened (and so migrated to 100+) by Star Quest's runner
function storeOf(fixture, configDir = scratch()) {
  store.ensureMoneyDir(store.moneyDir(configDir));
  copyFileSync(join(FIX, fixture), store.dbPath(configDir));
  return { configDir, db: store.connect(store.dbPath(configDir)) };
}
const install = configDir => writeFileSync(join(configDir, 'skill-installs.json'), JSON.stringify({ finance: { kind: 'builtin' } }));

// Finnamon's Accounts window (web/public/app.js renderBanks), from `finnamon account list` and `finnamon status`: a
// heading per institution (a manual item at the same bank its own), mirrors left out. [{ name, accounts: [id] }]
function finnamonWindow(f) {
  const banks = new Map();
  for (const it of f.items) {
    const manual = String(it.item_id).startsWith('manual:'), key = manual ? `${it.institution}\u0000manual` : it.institution;
    if (!banks.has(key)) banks.set(key, { name: it.institution, manual, accounts: [] });
  }
  for (const a of f.accounts.filter(x => !x.mirror_of)) banks.get(a.source === 'manual' ? `${a.institution}\u0000manual` : a.institution).accounts.push(a.account_id);
  return [...banks.values()].map(b => ({ name: b.name, accounts: b.accounts.sort() })).sort((x, y) => x.name.localeCompare(y.name));
}
const ourWindow = view => view.banks.map(b => ({ name: b.name, accounts: b.accounts.map(a => a.id).sort() })).sort((x, y) => x.name.localeCompare(y.name));

// Value: protects=the done-when "the purse's net worth equals Finnamon's networth for the same file (nothing hidden)", and the SQL kept as Finnamon's; fails_when=any figure, account row or daily history point differs from what Finnamon's own Python computed on the same file; why_new=networth.js is new; seam=the fixture databases from Finnamon's Python, opened by the real runner; no_claim=the drawing of the purse
test('net worth and its daily history equal Finnamon\'s own, on its demo household and an older database', () => {
  for (const file of ['finnamon-demo.db', 'finnamon-012.db']) {
    const { db } = storeOf(file), f = FINNAMON[file];
    try {
      assert.deepEqual(nw.netWorth(db), f.net_worth, `${file}: investments.net_worth`);
      assert.deepEqual(nw.netWorthHistory(db, 600, { propertyHistory: false }), f.history, `${file}: investments.net_worth_history(600)`);
      const ours = nw.netWorthHistory(db, 600);
      assert.equal(ours.at(-1).net_worth, f.net_worth.net_worth, `${file}: the last point is today's net worth, property history and all`);
      assert.equal(purse.purse(db).net_worth, f.net_worth.net_worth, `${file}: the purse`);
    } finally { db.close(); }
  }
});

// Value: protects=the done-when "the modal lists the same banks and accounts as Finnamon's Accounts window"; fails_when=a bank or account is missing, extra, under the wrong bank, a mirror is listed, or a balance or count differs from Finnamon's account list; why_new=the modal's data is new; seam=the fixtures and Finnamon's own account list; no_claim=the modal's drawing
test('the accounts modal lists the same banks and accounts, with the same balances, as Finnamon\'s Accounts window', () => {
  for (const file of ['finnamon-demo.db', 'finnamon-012.db']) {
    const { db } = storeOf(file), f = FINNAMON[file];
    try {
      const view = purse.accounts(db);
      assert.deepEqual(ourWindow(view), finnamonWindow(f), file);
      const bal = new Map(f.accounts.map(a => [a.account_id, a.balance]));
      for (const b of view.banks) for (const a of b.accounts) assert.equal(a.balance, bal.get(a.id), `${file}: ${a.id}'s balance`);
      assert.equal(view.counts.accounts, f.accounts.filter(a => !a.mirror_of).length);
      assert.equal(view.counts.banks, new Set(f.items.map(i => String(i.institution).toLowerCase())).size);
      assert.deepEqual(view.estimates.map(p => p.name).sort(), file === 'finnamon-demo.db' ? ['Car', 'House'] : ['Cabin']);
    } finally { db.close(); }
  }
  // A mirror is the same account seen twice: Finnamon leaves it out, and so does the modal and net worth
  const { db } = storeOf('finnamon-demo.db');
  try {
    db.exec("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner, mirror_of) VALUES ('demo-chk-twin', 'demo-chase', 'Total Checking', 'depository', 'checking', '4821', 'joint', 'demo-chk')");
    db.exec("INSERT INTO balances (account_id, as_of, current) VALUES ('demo-chk-twin', '2026-11-01 06:00:00', 1842.17)");
    assert.equal(purse.accounts(db).banks.flatMap(b => b.accounts).some(a => a.id === 'demo-chk-twin'), false);
    assert.equal(nw.netWorth(db).net_worth, FINNAMON['finnamon-demo.db'].net_worth.net_worth);
  } finally { db.close(); }
});

// Value: protects=hide and unhide (sq_account_prefs), out of net worth, the ledger and the history but still listed, and undoable; fails_when=a hidden account still counts, drops off the list, unhide doesn't restore Finnamon's figure, or a Finnamon table is written; why_new=hiding is Star Quest's own; seam=the real store; no_claim=the button's drawing
test('hiding an account takes it out of net worth, the ledger and today\'s trend point, keeps it listed, and unhiding restores Finnamon\'s figure', () => {
  const { db } = storeOf('finnamon-demo.db'), f = FINNAMON['finnamon-demo.db'];
  try {
    const before = JSON.stringify(db.prepare('SELECT * FROM accounts ORDER BY account_id').all());
    assert.deepEqual(purse.setHidden(db, 'demo-401k', true), { id: 'demo-401k', hidden: true });
    const p = purse.purse(db);
    assert.equal(p.net_worth, Math.round((f.net_worth.net_worth - 152400) * 100) / 100);
    assert.equal(p.ledger.investments, f.net_worth.investments - 152400);
    assert.equal(p.trend.at(-1).net_worth, p.net_worth, 'today\'s point in the trend leaves it out too');
    assert.equal(p.key.hidden, 1);
    const fid = purse.accounts(db).banks.find(b => b.name === 'Fidelity');
    assert.deepEqual([fid.n, fid.hidden, fid.accounts.find(a => a.id === 'demo-401k').hidden, fid.total], [1, 1, true, 91870]);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM accounts ORDER BY account_id').all()), before, 'no Finnamon table changes');
    assert.equal(nw.netWorth(db, { hidden: true }).net_worth, f.net_worth.net_worth, 'with hidden ones counted it is Finnamon\'s figure');
    purse.setHidden(db, 'demo-401k', false);
    assert.equal(purse.purse(db).net_worth, f.net_worth.net_worth);
    assert.equal(purse.setHidden(db, 'no-such-account', true), null);
  } finally { db.close(); }
});

// Remove, keep history (bank-rows.js) at `at`, then the same accounts linked again under a new login whose first count
// is `firstAt`, with the old login's values from then on (the user's case: the accounts moved to a login in their own
// name). The old login's rows stay as Remove left them; nothing syncs it after `at`.
function relinkFidelity(db, at, firstAt) {
  dropBank(db, 'demo-fid', 'keep');
  db.prepare("UPDATE sq_account_prefs SET hidden_at=? WHERE account_id IN ('demo-brk', 'demo-401k')").run(at);
  db.prepare('DELETE FROM balances WHERE account_id IN (\'demo-brk\', \'demo-401k\') AND as_of >= ?').run(at); // a removed login stops counting
  db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('demo-fid-2', 'Fidelity', 'sam', 'good')");
  for (const id of ['brk', '401k']) {
    db.prepare("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) SELECT 'new-' || ?, 'demo-fid-2', name, type, subtype, mask, owner FROM accounts WHERE account_id=?").run(id, `demo-${id}`);
  }
  const old = FINNAMON_BALANCES; // every old balance, as the fixture had it before Remove
  for (const [id, rows] of Object.entries(old)) {
    const after = rows.filter(r => r.as_of > firstAt);
    const atFirst = rows.findLast(r => r.as_of <= firstAt); // the value the new login reports at its first count
    for (const r of [{ as_of: firstAt, current: atFirst.current }, ...after]) {
      db.prepare('INSERT INTO balances (account_id, as_of, current) VALUES (?, ?, ?)').run(`new-${id}`, r.as_of, r.current);
    }
  }
}
const FINNAMON_BALANCES = (() => {
  const { db } = storeOf('finnamon-demo.db');
  try {
    const get = id => db.prepare('SELECT as_of, current FROM balances WHERE account_id=? ORDER BY as_of').all(id);
    return { brk: get('demo-brk'), '401k': get('demo-401k') };
  } finally { db.close(); }
})();

// Value: protects=the user's "what's the purpose of keep history if history is gone?": a bank removed with keep history counts in the trend before it left and never after, and its replacement on the same day is counted once; fails_when=a point before the removal leaves the old accounts out, a point on or after it counts them (beside the replacement, or today), the swap day dips or doubles, or the weekly trend jumps on the swap; why_new=hidden accounts used to leave the whole history; seam=dropBank's real keep-history write on the real store; no_claim=the chart's drawing
test('a bank removed with keep history counts in past points up to the day it left, and its replacement that day is not counted twice', () => {
  const { db } = storeOf('finnamon-demo.db'), f = FINNAMON['finnamon-demo.db'];
  try {
    relinkFidelity(db, '2026-09-15 10:00:00', '2026-09-15 10:30:00');
    const h = nw.netWorthHistory(db, 600, { propertyHistory: false });
    assert.deepEqual(h.map(p => p.date), f.history.map(p => p.date), 'one point a day, as before');
    for (const [i, p] of h.entries()) {
      const was = f.history[i];
      if (p.date < '2026-09-15') assert.deepEqual(p, was, `${p.date}: before the removal it is Finnamon's point, the old login and all`);
      else assert.equal(p.net_worth, was.net_worth, `${p.date}: the new login stands in for the old, once (the swap day too)`);
      if (p.date >= '2026-10-01') assert.equal(p.new_this_month, was.new_this_month, `${p.date}: the swap month is over`);
    }
    assert.equal(h.at(-1).net_worth, nw.netWorth(db).net_worth, 'the last point is today\'s net worth: the old login is not in it');
    const p = purse.purse(db);
    const plain = storeOf('finnamon-demo.db'); // the same window, nothing removed: the clock moves both alike
    try { assert.deepEqual(p.trend, purse.purse(plain.db).trend, 'the purse\'s weekly trend has no jump at the swap'); } finally { plain.db.close(); }
    assert.deepEqual(p.trend.at(-1).net_worth, p.net_worth);
    // Unhiding the old accounts counts them again on every day: beside the new login from the swap on, as with any two accounts
    purse.setHidden(db, 'demo-brk', false); purse.setHidden(db, 'demo-401k', false);
    assert.deepEqual(nw.netWorthHistory(db, 600, { propertyHistory: false }).filter(x => x.date < '2026-09-15'), f.history.filter(x => x.date < '2026-09-15'));
    assert.equal(nw.netWorthHistory(db, 600).at(-1).net_worth, nw.netWorth(db).net_worth);
  } finally { db.close(); }
});

// Value: protects=the purse's change covering 1 day (Star Quest's own, where Finnamon's counts from the 1st); fails_when=it compares with anything but the last earlier day, since isn't that day, one day of balances gives a change, or the 1st of a month stops it; why_new=the window moved from the month to a day; seam=delta on made-up points; no_claim=accounts new that day (below)
test('the change is the latest day against the last earlier one, and since names that day', () => {
  const day = (date, net_worth, new_today = 0) => ({ date, net_worth, new_today });
  const hist = [day('2026-11-30', 90000), day('2026-12-16', 100000), day('2026-12-17', 101000), day('2026-12-18', 100495)];
  assert.deepEqual(nw.delta(hist), { amount: -505, pct: -0.5, since: '2026-12-17' }, 'a normal day: yesterday');
  assert.deepEqual(nw.delta(hist.filter(p => p.date !== '2026-12-17')), { amount: 495, pct: 0.5, since: '2026-12-16' }, 'a missed day: the last one counted');
  assert.equal(nw.delta([day('2026-12-18', 100495)]), null, 'a first day');
  assert.equal(nw.delta([]), null);
  assert.deepEqual(nw.delta([day('2026-11-29', 80000), day('2026-11-30', 90000), day('2026-12-01', 90900)]), { amount: 900, pct: 1, since: '2026-11-30' }, 'the 1st: across the month boundary');
  assert.deepEqual(nw.delta([day('2026-12-17', 0), day('2026-12-18', 50)]), { amount: 50, pct: null, since: '2026-12-17' }, 'no percent of nothing');
});

// Value: protects=an account first counted on the latest day never reading as growth, and counting normally from the next day; fails_when=a new account's balance (or a new debt) is in the change, or one new earlier this month is still taken out; why_new=the protection moved from the month to the day; seam=the real store; no_claim=a swap of logins (below)
test('an account first counted on the latest day is not growth; one new earlier this month counts normally', () => {
  const { db } = storeOf('finnamon-demo.db');
  try {
    db.exec("DELETE FROM balances WHERE as_of >= '2026-10-21'"); // the latest day is 20 October
    const before = nw.delta(nw.netWorthHistory(db, 600));
    assert.equal(before.since, '2026-10-19');
    db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('x', 'Made-up Bank', 'sam', 'good')");
    const add = (id, type, ...counts) => {
      db.prepare("INSERT INTO accounts (account_id, item_id, name, type, owner) VALUES (?, 'x', ?, ?, 'sam')").run(id, id, type);
      for (const [at, v] of counts) db.prepare('INSERT INTO balances (account_id, as_of, current) VALUES (?, ?, ?)').run(id, at, v);
    };
    add('x-new', 'depository', ['2026-10-20 05:00:00', 5000]);
    assert.equal(nw.delta(nw.netWorthHistory(db, 600)).amount, before.amount, 'new today: not a rise');
    add('x-debt', 'loan', ['2026-10-20 05:00:00', 12000]);
    assert.equal(nw.delta(nw.netWorthHistory(db, 600)).amount, before.amount, 'a new debt: not a fall');
    add('x-early', 'depository', ['2026-10-12 05:00:00', 3000], ['2026-10-20 05:00:00', 3400]);
    assert.equal(nw.delta(nw.netWorthHistory(db, 600)).amount, before.amount + 400, 'new on the 12th: only what it gained since yesterday');
    add('x-late', 'depository', ['2026-10-19 05:00:00', null], ['2026-10-20 05:00:00', 20000]);
    assert.equal(nw.delta(nw.netWorthHistory(db, 600)).amount, before.amount + 400, 'linked yesterday with no balance, first balance today: not a rise');
  } finally { db.close(); }
});

// Value: protects=the change across a swap of logins on the latest day; fails_when=it shows the old login's value as a fall (it left) or the new one's as a rise, or an account hidden that day offsets more than arrived; why_new=new_today nets accounts that left that day; seam=dropBank's keep-history write on the real store; no_claim=a swap whose new login arrives on a later day
test('a swap of logins on the latest day moves neither the change nor any point', () => {
  const { db } = storeOf('finnamon-demo.db'), f = FINNAMON['finnamon-demo.db'];
  const plain = storeOf('finnamon-demo.db');
  try {
    const was = nw.delta(nw.netWorthHistory(plain.db, 600));
    assert.equal(was.since, '2026-10-31', 'the latest day is the 1st of November: the change crosses the month');
    relinkFidelity(db, '2026-11-01 07:00:00', '2026-11-01 07:30:00');
    assert.deepEqual(nw.netWorthHistory(db, 600, { propertyHistory: false }), f.history, 'every point Finnamon\'s, the last day included');
    assert.deepEqual(nw.delta(nw.netWorthHistory(db, 600)), was);
    // The new login brings more than left: what left (the old login's last count, the day before) is offset, and the
    // rest is new money, not growth, so the change is the other accounts' alone
    const moved = Object.values(FINNAMON_BALANCES).reduce((n, rows) => n + rows.at(-1).current - rows.findLast(r => r.as_of < '2026-11-01').current, 0);
    db.exec("UPDATE balances SET current = current + 1000 WHERE account_id='new-brk'");
    const h = nw.netWorthHistory(db, 600);
    assert.equal(h.at(-1).new_today, Math.round((1000 + moved) * 100) / 100);
    assert.equal(nw.delta(h).amount, Math.round(h.at(-1).net_worth - h.at(-2).net_worth - 1000 - moved));
    // It brings less: the offset stops at zero, so the shortfall shows as the fall it is
    db.exec("UPDATE balances SET current = current - 3000 WHERE account_id='new-brk'");
    assert.equal(nw.netWorthHistory(db, 600).at(-1).new_today, 0);
    assert.equal(nw.delta(nw.netWorthHistory(db, 600)).amount, was.amount - 2000);
  } finally { db.close(); plain.db.close(); }
});

// Value: protects=new_this_month's offset only for money that was counted before the 1st, and no point for hiding an account that never counted; fails_when=an account both first seen and hidden this month cancels a newer account's arrival, or a hide with no balance adds a day; why_new=review findings on the offset and hide points; seam=the real store; no_claim=a swap with overlapping logins
test('only money counted before the 1st offsets new money, and hiding an account that never counted adds no point', () => {
  const { db } = storeOf('finnamon-demo.db'), f = FINNAMON['finnamon-demo.db'];
  try {
    db.exec("INSERT INTO items (item_id, institution, owner, status) VALUES ('x', 'Made-up Bank', 'sam', 'good')");
    for (const id of ['x-a', 'x-b', 'x-none']) db.prepare("INSERT INTO accounts (account_id, item_id, name, type, owner) VALUES (?, 'x', ?, 'depository', 'sam')").run(id, id);
    db.exec("INSERT INTO balances (account_id, as_of, current) VALUES ('x-a', '2026-10-20 05:00:00', 5000)"); // first seen in October...
    db.exec("INSERT INTO balances (account_id, as_of, current) VALUES ('x-b', '2026-10-25 05:00:00', 5000)");
    db.exec("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES ('x-a', '2026-10-22 12:00:00'), ('x-none', '2026-10-23 12:00:00')");
    const h = nw.netWorthHistory(db, 600, { propertyHistory: false }), on = d => h.find(p => p.date === d);
    assert.equal(on('2026-10-25').new_this_month, f.history.find(p => p.date === '2026-10-25').new_this_month + 5000, '...and gone in October: it does not offset x-b');
    assert.deepEqual(h.map(p => p.date), f.history.map(p => p.date), 'x-none never counted: no point of its own');
  } finally { db.close(); }
});

// Value: protects=Hide by hand reads the same as Remove keep history (the doc's "good for an account that is closed or being closed"), and unhide restores Finnamon exactly; fails_when=hiding today rewrites past points, today's point still counts it, or unhide leaves any point differing from Finnamon; why_new=past points used to drop hidden accounts; seam=setHidden on the real store; no_claim=the modal
test('hiding an account by hand keeps it in past points, not in today\'s, and unhiding is Finnamon\'s history again', () => {
  const { db } = storeOf('finnamon-demo.db'), f = FINNAMON['finnamon-demo.db'];
  try {
    db.prepare("INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES ('demo-401k', '2026-10-20 12:00:00')").run();
    const h = nw.netWorthHistory(db, 600, { propertyHistory: false });
    assert.deepEqual(h.filter(p => p.date < '2026-10-20'), f.history.filter(p => p.date < '2026-10-20'));
    const oct20 = h.find(p => p.date === '2026-10-20'), was = f.history.find(p => p.date === '2026-10-20');
    const v = FINNAMON_BALANCES['401k'].find(r => r.as_of.startsWith('2026-10-20')).current;
    assert.equal(oct20.net_worth, Math.round((was.net_worth - v) * 100) / 100, 'out from the day it was hidden');
    assert.equal(h.at(-1).net_worth, nw.netWorth(db).net_worth);
    // Hidden today, after the last count: a point today leaves it out, every earlier point keeps it
    purse.setHidden(db, 'demo-401k', false);
    purse.setHidden(db, 'demo-401k', true);
    const t = nw.netWorthHistory(db, 600, { propertyHistory: false });
    assert.deepEqual(t.slice(0, f.history.length), f.history);
    assert.equal(t.length, f.history.length + 1, 'one point more, on the day it was hidden');
    assert.equal(t.at(-1).net_worth, nw.netWorth(db).net_worth);
    purse.setHidden(db, 'demo-401k', false);
    assert.deepEqual(nw.netWorthHistory(db, 600, { propertyHistory: false }), f.history, 'unhidden: Finnamon\'s, every point');
  } finally { db.close(); }
});

// Value: protects=property history in the trend (sq_property_values) where Finnamon counts today's value every day; fails_when=a past day uses the new value, a day after the change uses the old one, or the last point stops equalling today's net worth; why_new=the history reading is new; seam=migration 102's triggers on a real store; no_claim=Finnamon's own history (it has none)
test('the trend counts each property at the value it had that day, and ends at today\'s net worth', () => {
  const { db } = storeOf('finnamon-demo.db');
  try {
    // The house was set at 600,000 in July (before the fixture's 685,000), the way properties.set_value writes it
    db.exec("INSERT INTO sq_property_values (name, value, as_of) VALUES ('House', 600000, '2026-07-01 09:00:00')");
    db.prepare('DELETE FROM sq_property_values WHERE name=? AND value=?').run('House', 685000);
    db.exec("UPDATE properties SET value=685000, updated_at='2026-10-01 09:00:00' WHERE name='House'"); // the trigger records it
    const h = nw.netWorthHistory(db, 600), on = d => h.find(p => p.date === d);
    assert.equal(on('2026-06-01').property, 600000 + 21500, 'before the first value: the first value, carried back');
    assert.equal(on('2026-08-01').property, 600000 + 21500);
    assert.equal(on('2026-10-02').property, 685000 + 21500);
    assert.equal(h.at(-1).net_worth, nw.netWorth(db).net_worth);
  } finally { db.close(); }
});

// Value: protects=banks needing a new login sorted first with their state, Reconnect only where a login helps, the key's counts, and the 1-day change; fails_when=a bank in ITEM_LOGIN_REQUIRED isn't first or isn't counted, a manual bank offers Reconnect, or the purse's change isn't delta's; why_new=the key and the modal's states are new; seam=the real store; no_claim=Reconnect itself (M5)
test('a bank needing a new login sorts first and is counted on the key; the change is the 1-day one', () => {
  const { db } = storeOf('finnamon-demo.db');
  try {
    db.exec("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_synced_at='2026-10-29 08:00:00' WHERE item_id='demo-rocket'");
    db.exec("UPDATE items SET status='SYNC_ERROR' WHERE item_id='demo-fid'");
    const view = purse.accounts(db);
    assert.deepEqual(view.banks.map(b => [b.name, b.status]), [['Fidelity', 'error'], ['Rocket Mortgage', 'login'], ['American Express', 'good'], ['Chase', 'good']]);
    const rocket = view.banks[1];
    assert.deepEqual([rocket.need, rocket.since, rocket.reconnect, view.banks[0].reconnect], [true, '2026-10-29 08:00:00', true, false], 'SYNC_ERROR is Star Quest\'s own fault: no Reconnect');
    const p = purse.purse(db);
    assert.equal(p.key.need, 2);
    assert.deepEqual(p.banks_needing_login.map(b => b.name), ['Fidelity', 'Rocket Mortgage']);
    assert.deepEqual(p.key.fix.map(f => [f.name, f.why, f.reconnect]), [['Fidelity', 'error', false], ['Rocket Mortgage', 'login', true]], 'the key\'s line: each bank to fix, and whether Reconnect fixes it');
    assert.equal(p.stale_accounts, 3);
    assert.deepEqual(p.change, (({ amount, pct, since }) => ({ amount, pct, since }))(nw.delta(nw.netWorthHistory(db, 13))));
    assert.equal(p.change.since, '2026-10-31');
    assert.deepEqual(p.key.providers, ['Plaid']);
    // An older Finnamon's CSV bank is By file, after the linked ones
    const old = storeOf('finnamon-012.db');
    try {
      assert.deepEqual(purse.accounts(old.db).banks.map(b => [b.name, b.provider]), [['Old Credit Union', 'plaid'], ['HSBC', 'file']]);
      assert.equal(purse.purse(old.db).key.files, 1);
    } finally { old.db.close(); }
  } finally { db.close(); }
});

// Value: protects=the account detail: its 30 days, its transactions from tx_now newest first, its bank and siblings; fails_when=the window doesn't end at the bank's last count, in and out are swapped (Plaid's sign) or don't sum, a transaction from another account shows, or an unknown id answers; why_new=the detail is new; seam=the fixture's tx_now view; no_claim=the chart's drawing
test('an account\'s detail: 30 days to its bank\'s last count, in and out by Plaid\'s sign, its transactions newest first', () => {
  const { db } = storeOf('finnamon-demo.db');
  try {
    const d = purse.accountDetail(db, 'demo-chk', { today: '2026-11-20' });
    assert.deepEqual(d.window, { from: '2026-10-03', to: '2026-11-01' });
    assert.equal(d.days.length, 30);
    const sum = (sql, ...a) => Number(Object.values(db.prepare(sql).get(...a))[0]) || 0;
    assert.equal(d.in, Math.round(sum("SELECT -sum(amount) FROM transactions WHERE account_id='demo-chk' AND amount<0 AND date BETWEEN ? AND ?", d.window.from, d.window.to) * 100) / 100);
    assert.equal(d.out, Math.round(sum("SELECT sum(amount) FROM transactions WHERE account_id='demo-chk' AND amount>0 AND date BETWEEN ? AND ?", d.window.from, d.window.to) * 100) / 100);
    assert.ok(d.transactions.length > 0 && d.transactions.every((t, i, a) => !i || a[i - 1].date >= t.date), 'newest first');
    const ids = new Set(db.prepare("SELECT transaction_id FROM transactions WHERE account_id='demo-chk'").all().map(r => r.transaction_id));
    assert.ok(d.transactions.every(t => ids.has(t.id)));
    assert.equal(d.transaction_count, ids.size);
    assert.equal(d.transactions.find(t => t.name === 'Acme Corp').category, 'Income · wages');
    assert.deepEqual([d.bank.name, d.bank.accounts.map(a => a.id)], ['Chase', ['demo-sav', 'demo-cc', 'demo-chk']]);
    assert.equal(purse.accountDetail(db, 'nope'), null);
    assert.equal(purse.accountDetail(db, 'demo-chk', { today: '2026-10-20' }).window.to, '2026-10-20', 'never past today');
  } finally { db.close(); }
});

// Value: protects=the routes' gate (cookie, header, own Origin, Finance installed), a missing store hiding the purse without making one, and no path or secret in any answer; fails_when=a route answers without the cookie or header, to a foreign Origin, with Finance uninstalled, makes money/finnamon.db on a read, or a hide works from a foreign page; why_new=the routes are new; seam=the real server over HTTP; no_claim=the page
test('the purse and accounts routes: the same gate as the import, nothing made on a read, and a hide that sticks', async () => {
  const configDir = scratch();
  const app = await startServer({ configDir, port: 0, billion: false });
  const base = `http://127.0.0.1:${app.port}`;
  const own = { cookie: app.cookie, 'X-Star-Quest': '1' };
  const get = (path, headers = own) => fetch(`${base}/api/money${path}`, { headers }).then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));
  const post = (path, body, headers = { ...own, origin: base }) => fetch(`${base}/api/money${path}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));
  try {
    assert.equal((await fetch(`${base}/api/money/purse`)).status, 401);
    assert.equal((await get('/purse', { cookie: app.cookie })).status, 403, 'the header');
    assert.equal((await get('/purse', { ...own, origin: 'http://evil.example' })).status, 403, 'a foreign Origin');
    assert.deepEqual([(await get('/purse')).status, (await get('/purse')).json.code], [409, 'MONEY_NOT_INSTALLED'], 'Finance not installed: the page hides the purse');
    install(configDir);
    const empty = await get('/purse');
    assert.deepEqual([empty.status, empty.json.empty, empty.json.has_data, empty.json.key.accounts], [200, true, false, 0]);
    assert.equal((await get('/accounts')).json.banks.length, 0);
    assert.equal((await get('/accounts/demo-chk')).status, 404);
    assert.equal(existsSync(store.dbPath(configDir)), false, 'a read never makes a store');
    storeOf('finnamon-demo.db', configDir).db.close();
    const p = await get('/purse');
    assert.equal(p.json.has_data, true);
    assert.equal(p.json.net_worth, FINNAMON['finnamon-demo.db'].net_worth.net_worth);
    const a = await get('/accounts');
    assert.deepEqual(ourWindow(a.json), finnamonWindow(FINNAMON['finnamon-demo.db']));
    assert.equal((await get('/accounts/demo-chk')).json.account.id, 'demo-chk');
    assert.equal((await post('/accounts/demo-401k/hidden', { hidden: true }, { ...own, origin: 'http://evil.example' })).status, 403);
    assert.equal((await post('/accounts/demo-401k/hidden', { hidden: 'yes' })).status, 400);
    assert.equal((await post('/accounts/nope/hidden', { hidden: true })).status, 404);
    const h = await post('/accounts/demo-401k/hidden', { hidden: true });
    assert.deepEqual([h.status, h.json.account.hidden, h.json.purse.key.hidden], [200, true, 1]);
    assert.equal((await get('/purse')).json.net_worth, Math.round((FINNAMON['finnamon-demo.db'].net_worth.net_worth - 152400) * 100) / 100, 'it sticks');
    for (const r of [p, a, h]) assert.doesNotMatch(JSON.stringify(r.json), new RegExp(`${configDir}|access-|secret`), 'no path or secret');
  } finally { await app.close(); }
});
