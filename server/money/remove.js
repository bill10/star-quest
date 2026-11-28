// Remove a bank, any kind (docs/designs/money-v2.md, 12 and M12): the accounts modal's one Remove. Each kind has its
// own outside step, then the same store change (server/money/bank-rows.js), keep history or delete history:
//   plaid      /item/remove (Plaid stops billing the Item), then its access token out of secrets.toml (plaid-link.js)
//   simplefin  its access URL out of secrets.toml; the Bridge has no revoke call, so the plate links to SimpleFIN
//              Bridge's own page to disconnect there too (sync-simplefin.js)
//   file       nothing outside: it was never linked, and the statements imported were never kept
//   byhand     nothing outside: values you typed. The page removes one thing at a time from its pencil, through the
//              same plate and choice (properties.js removeThing); the whole by-hand item, if asked for here, goes the
//              same way as a bank by file
// Every kind runs with the count timer held (exclusive), so a count can't interleave with the delete.
import * as plaidLink from './plaid-link.js';
import * as simplefinSync from './sync-simplefin.js';
import { dropBank } from './bank-rows.js';

export const KINDS = ['plaid', 'simplefin', 'file', 'byhand'];

// Which kind of bank an item is (the purse's providerOf, server/money/purse.js), or null for no such item
export function kindOf(db, itemId) {
  const r = db.prepare('SELECT i.source, s.provider FROM items i LEFT JOIN sq_items s ON s.item_id=i.item_id WHERE i.item_id=?').get(itemId);
  if (!r) return null;
  return r.source === 'plaid' ? 'plaid' : r.provider || 'file';
}

// opts: { configDir, plaid (a client), history: 'keep'|'delete', exclusive }. Returns { removed, institution, accounts,
// history: 'kept'|'deleted', kind }.
export async function removeBank(db, itemId, opts = {}) {
  const history = opts.history === 'delete' ? 'delete' : 'keep';
  // A Plaid token whose item row is already gone (a crash between the two) is still Plaid's to remove
  const kind = kindOf(db, itemId) ?? 'plaid';
  let r;
  if (kind === 'plaid') r = await plaidLink.remove(db, itemId, { ...opts, history });
  else if (kind === 'simplefin') r = await simplefinSync.remove(db, itemId, { configDir: opts.configDir, history, exclusive: opts.exclusive });
  else r = await (opts.exclusive ?? (fn => fn()))(async () => removeLocal(db, itemId, history));
  return { ...r, kind };
}

function removeLocal(db, itemId, history) {
  const inst = db.prepare('SELECT institution FROM items WHERE item_id=?').get(itemId);
  if (!inst) throw new plaidLink.LinkError(`unknown item ${itemId}`, 'NO_SUCH_BANK');
  const accts = dropBank(db, itemId, history);
  return { removed: itemId, institution: inst.institution, accounts: accts.length, history: history === 'keep' ? 'kept' : 'deleted' };
}
