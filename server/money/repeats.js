// Repeats in a bank by file (Star Quest's): one transaction stored two to four times because overlapping exports worded
// it differently, the row's own text and the same text with another row's reference appended. imports.js's
// alreadyIn stops new ones; this finds and removes the ones already stored, only when the user says so (the accounts
// modal's "Remove repeats…" or Vega's money_repeats with action remove), never on its own.
//
//     find(db, { itemIds, only }) the groups: same account, date and amount, CSV rows (import: ids) of a bank by file,
//                                names where one is the other plus whole trailing words (imports.sameRow), or
//                                siblings: both the row's text (holding its own reference) plus a different short
//                                fragment that another row outside this date and amount carries, the row it was
//                                borrowed from (imports.siblings). Read only.
//     summary(found)             how many groups and rows, by account and month
//     remove(db, configDir, …)   a backup of the store (backup.js, finnamon-before-repeats-<time>.db), then in one transaction: carry each removed row's
//                                one-time category, merchant-rule category, borrowed category and rename to the row
//                                kept, point its alerts at the row kept, delete it. Running it again finds nothing.
//
// A group keeps as many rows as its most repeated wording has (two coffees in every file are two transactions), the
// shortest names first (on a tie, the first stored). Balances, and the net worth history drawn from them, are not touched: the balances came from
// the files' own figures. Spending, income and budgets read transactions, so they just lose the repeats.
import { existsSync } from 'fs';
import { basename, join } from 'path';
import * as backup from './backup.js';
import { normName, referenceIndex, sameRow, siblings } from './imports.js';
import { nowLocal, tx } from './store.js';

// The accounts of banks by file (imports.fileBank's rule: a manual item, provider 'file' or none), optionally of some items
function fileAccounts(db, itemIds = null) {
  const rows = db.prepare("SELECT a.account_id, a.item_id FROM accounts a JOIN items i ON i.item_id=a.item_id LEFT JOIN sq_items s ON s.item_id=i.item_id "
    + "WHERE i.source='manual' AND (s.provider IS NULL OR s.provider='file')").all();
  const want = itemIds ? new Set(itemIds) : null;
  return rows.filter(r => !want || want.has(r.item_id)).map(r => r.account_id);
}

// Rows grouped by wording, joined when one wording is another plus trailing words, or the two are siblings with
// borrowed references (a union, so "X", "X REF2 A" and "X REF3 B" are one group whichever joins they came by).
function families(rows, lent) {
  const byName = new Map();
  for (const r of rows) {
    const n = normName(r.name);
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(r);
  }
  const names = [...byName.keys()];
  const parent = names.map((_, i) => i);
  const root = i => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    if (sameRow(names[i], names[j]) || siblings(names[i], names[j], lent)) parent[root(i)] = root(j);
  }
  const out = new Map();
  names.forEach((n, i) => {
    const k = root(i);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(byName.get(n));
  });
  return [...out.values()].filter(f => f.length > 1); // one wording only: true repeats (two coffees), never touched
}

// [{ account_id, date, amount, keep: [{id, name}], remove: [{id, name, to}], siblings }], oldest first. to: the kept id it
// folds into; siblings: no bare copy, the wording kept is not a prefix of every other (borrowed references joined them).
export function find(db, { itemIds = null, only = null } = {}) {
  const accts = fileAccounts(db, itemIds).filter(a => !only || a === only);
  if (!accts.length) return [];
  const q = db.prepare("SELECT transaction_id AS id, date, amount, name FROM transactions WHERE account_id=? AND transaction_id LIKE 'import:%' ORDER BY date, amount, rowid");
  const groups = [];
  for (const account of accts) {
    const buckets = new Map();
    const refs = referenceIndex(); // a sibling's evidence: the fragment is in some other row of the account
    for (const r of q.all(account)) {
      const k = `${r.date}|${Math.round(r.amount * 100)}`;
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(r);
      refs.add(k, normName(r.name));
    }
    for (const [k, rows] of buckets) {
      if (rows.length < 2) continue;
      for (const fam of families(rows, refs.lent(k))) {
        const keepN = Math.max(...fam.map(g => g.length));
        // the shortest wording first (on a tie the first stored); within a wording the order the rows came in
        const sorted = fam.slice().sort((a, b) => normName(a[0].name).length - normName(b[0].name).length || rows.indexOf(a[0]) - rows.indexOf(b[0]));
        const all = sorted.flat();
        const keep = all.slice(0, keepN), drop = all.slice(keepN);
        // a removed row folds into the kept row at its place within its own wording (the 2nd "X REF2" into the 2nd kept)
        const to = r => { const g = fam.find(x => x.includes(r)); return keep[g.indexOf(r) % keepN].id; };
        groups.push({
          account_id: account, date: rows[0].date, amount: rows[0].amount,
          keep: keep.map(r => ({ id: r.id, name: r.name })), remove: drop.map(r => ({ id: r.id, name: r.name, to: to(r) })),
          siblings: sorted.slice(1).some(g => !sameRow(normName(sorted[0][0].name), normName(g[0].name))),
        });
      }
    }
  }
  return groups.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// How many groups and rows, in all and by account and month
export function summary(groups) {
  const by = new Map();
  for (const g of groups) {
    const k = `${g.account_id}|${g.date.slice(0, 7)}`;
    if (!by.has(k)) by.set(k, { account_id: g.account_id, month: g.date.slice(0, 7), groups: 0, rows: 0 });
    const x = by.get(k);
    x.groups++;
    x.rows += g.remove.length;
  }
  return { groups: groups.length, rows: groups.reduce((n, g) => n + g.remove.length, 0), by: [...by.values()] };
}

// Each kept row takes what the user set on a row folded into it, where it has nothing of its own
function carry(db, keptId, removed) {
  const view = db.prepare('SELECT transaction_id, name, category, category_primary, overridden, pfc_primary, pfc_detailed, alias_canonical FROM tx_all_accounts WHERE transaction_id=?');
  const k = view.get(keptId);
  if (!k) return;
  const rs = removed.map(id => view.get(id)).filter(Boolean);
  const edit = db.prepare('SELECT transaction_id, pfc_primary, pfc_detailed, created_at FROM tx_category_override WHERE transaction_id=?');
  // 1. a category: a one-time edit first (the newest), else a merchant rule's, unless the kept row has an edit or rule of its own
  if (!k.overridden) {
    const edits = rs.map(r => edit.get(r.transaction_id)).filter(Boolean).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const ruled = rs.find(r => r.overridden && r.category);
    const pick = edits[0] ? { p: edits[0].pfc_primary, d: edits[0].pfc_detailed, at: edits[0].created_at } : ruled ? { p: ruled.category_primary, d: ruled.category, at: null } : null;
    if (pick) {
      db.prepare("INSERT INTO tx_category_override (transaction_id, pfc_primary, pfc_detailed, created_at) VALUES (?,?,?,COALESCE(?, datetime('now','localtime')))")
        .run(keptId, pick.p, pick.d, pick.at);
    }
  }
  // 2. the category borrowed at import (the same name on a Plaid account), kept on the row itself
  if (!k.pfc_primary) {
    const b = rs.find(r => r.pfc_primary);
    if (b) db.prepare("UPDATE transactions SET pfc_primary=?, pfc_detailed=?, pfc_confidence='LOW' WHERE transaction_id=?").run(b.pfc_primary, b.pfc_detailed, keptId);
  }
  // 3. a rename (a merchant alias on a removed row's exact text), unless an alias already covers the kept row's
  if (!k.alias_canonical && !k.name.includes('%')) { // a % would make the alias a pattern over other rows
    const named = rs.find(r => r.alias_canonical && db.prepare('SELECT 1 FROM merchant_alias WHERE name=?').get(r.name));
    if (named) db.prepare('INSERT OR IGNORE INTO merchant_alias (name, canonical) VALUES (?,?)').run(k.name, named.alias_canonical);
  }
}

// The backup, then the removal. Returns { ...summary, backup: the backup's file name }. opts: itemIds (some banks), only (one
// account), backup: false only in tests.
export function remove(db, configDir, { itemIds = null, only = null, backup: doBackup = true } = {}) {
  if (!find(db, { itemIds, only }).length) return { ...summary([]), backup: null };
  let file = null;
  if (doBackup) {
    // throws: nothing is removed without its backup. A file of its own, so a second removal today keeps the first one's
    const stem = `finnamon-before-repeats-${nowLocal().replace(/[: ]/g, '-')}`;
    let name = `${stem}.db`;
    for (let i = 2; existsSync(join(backup.backupDir(configDir), name)); i++) name = `${stem}-${i}.db`;
    file = backup.copy(db, configDir, name);
  }
  return tx(db, () => {
    const groups = find(db, { itemIds, only }); // again, inside the transaction
    const into = new Map();
    for (const g of groups) for (const r of g.remove) { if (!into.has(r.to)) into.set(r.to, []); into.get(r.to).push(r.id); }
    for (const [kept, ids] of into) carry(db, kept, ids);
    const moveAlerts = db.prepare('UPDATE alerts SET transaction_id=? WHERE transaction_id=?');
    const dropEdit = db.prepare('DELETE FROM tx_category_override WHERE transaction_id=?');
    const dropRow = db.prepare('DELETE FROM transactions WHERE transaction_id=?');
    for (const [kept, ids] of into) for (const id of ids) { moveAlerts.run(kept, id); dropEdit.run(id); dropRow.run(id); }
    return { ...summary(groups), backup: file ? basename(file) : null };
  });
}
