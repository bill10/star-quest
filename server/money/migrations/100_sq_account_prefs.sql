-- Star Quest's own (docs/designs/money-v2.md, "Star Quest's own migrations"): side tables and triggers only, never an
-- ALTER, DROP or rebuild of a Finnamon table, so the file stays one Finnamon can open. No foreign keys to Finnamon's
-- tables either: a side row must never stop Finnamon deleting one of its own.
-- What you chose for an account. hidden_at: out of net worth, the purse and alerts, history kept, undoable. This is not
-- Finnamon's accounts.mirror_of, which means "the same real account twice".
CREATE TABLE IF NOT EXISTS sq_account_prefs (
  account_id   TEXT PRIMARY KEY,               -- accounts.account_id
  hidden_at    TEXT,                           -- local 'YYYY-MM-DD HH:MM:SS'; NULL = shown
  display_name TEXT,                           -- your name for it; NULL = the bank's
  note         TEXT
);
