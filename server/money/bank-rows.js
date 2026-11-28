// What removing a bank does to the store, the same for every kind (Plaid, SimpleFIN, by file): M12's one Remove
// (server/money/remove.js) and the per-kind removes it calls (plaid-link.js, sync-simplefin.js) all end here, so keep
// history and delete history mean the same thing everywhere. Forgetting a token in secrets.toml, telling Plaid, and
// SimpleFIN's do-not-re-add note are the kinds' own steps, around this.
import { nowLocal, tx } from './store.js';

// an unsent alert is never sent (stamped sent, an anomaly suppressed); a sent one leaves the open list
const UNLINKED = "resolved_at=?, resolution='unlinked', verdict=CASE WHEN sent_at IS NULL THEN COALESCE(verdict, 'suppress') ELSE verdict END, sent_at=COALESCE(sent_at, ?)";

// history: 'keep' or 'delete'. Returns the account ids the bank had. One transaction.
export function dropBank(db, itemId, history) {
  let accts = [];
  tx(db, () => {
    accts = db.prepare('SELECT account_id FROM accounts WHERE item_id=?').all(itemId).map(r => r.account_id);
    const now = nowLocal();
    const prefix = `health:${itemId}:`; // not LIKE: an _ in the id would match another bank's
    if (history === 'keep') {
      keepHistory(db, itemId, accts, now);
      db.prepare(`UPDATE alerts SET ${UNLINKED} WHERE resolved_at IS NULL AND substr(key, 1, ?) = ?`).run(now, now, prefix.length, prefix);
      return;
    }
    for (const a of accts) dropRows(db, a);
    // its open alerts are about accounts that no longer exist: an unsent one would go out, a sent one stays open on the page
    db.prepare(`UPDATE alerts SET ${UNLINKED} WHERE resolved_at IS NULL AND (account_id IN (SELECT account_id FROM accounts WHERE item_id=?) OR substr(key, 1, ?) = ?)`)
      .run(now, now, itemId, prefix.length, prefix);
    db.prepare('DELETE FROM accounts WHERE item_id=?').run(itemId);
    // Star Quest's rows about the bank: its provider, the files imported into it and their remembered columns
    for (const table of ['sq_items', 'sq_imports', 'sq_import_mappings']) db.prepare(`DELETE FROM ${table} WHERE item_id=?`).run(itemId);
    db.prepare('DELETE FROM items WHERE item_id=?').run(itemId);
  });
  return accts;
}

// Remove, keep history: Finnamon has no such choice (link --remove always drops the rows), so this is Star Quest's,
// built only from Finnamon's own vocabulary. The Item becomes source='manual' (what Finnamon's CSV banks are: nothing
// syncs it, and Finnamon's own `account remove` can delete it later), its accounts are hidden (out of net worth and
// the purse, history kept, as Hide is). A linked bank (Plaid, SimpleFIN) with no sq_items row left reads as a bank by
// file, which is what it now is: a file import can bring it up to date, and Remove again can delete its history. A
// bank by file or by hand keeps its kind: only its accounts are hidden.
function keepHistory(db, itemId, accts, now) {
  db.prepare("UPDATE items SET source='manual', status='good', last_error=NULL, cursor=NULL WHERE item_id=?").run(itemId);
  db.prepare("DELETE FROM sq_items WHERE item_id=? AND provider='simplefin'").run(itemId); // a linked bank's provider row goes; a file or by-hand one's stays
  const hide = db.prepare('INSERT INTO sq_account_prefs (account_id, hidden_at) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET hidden_at=COALESCE(sq_account_prefs.hidden_at, excluded.hidden_at)');
  for (const a of accts) hide.run(a, now);
}

function dropRows(db, accountId) {
  db.prepare('UPDATE accounts SET mirror_of=NULL WHERE mirror_of=?').run(accountId);
  // one-time category edits are keyed by transaction: an imported row's id is a hash of its content, so a re-import would revive them
  db.prepare('DELETE FROM tx_category_override WHERE transaction_id IN (SELECT transaction_id FROM transactions WHERE account_id=?)').run(accountId);
  // every table keyed by account_id: the four with a FK (foreign_keys=ON makes a miss here fail loudly) plus settings,
  // suppressions and Star Quest's hide/nickname row
  for (const table of ['balances', 'transactions', 'recurring', 'holdings', 'settings', 'suppressions', 'sq_account_prefs']) {
    db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run(accountId);
  }
}
