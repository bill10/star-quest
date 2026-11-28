-- Which kind of bank a non-Plaid item is. Finnamon's items.source only takes 'plaid' or 'manual', and widening that
-- CHECK means rebuilding items, so every non-Plaid item is source='manual' (as Finnamon's own CSV banks are) and this
-- says which kind. A manual item with no row here is a bank by file.
CREATE TABLE IF NOT EXISTS sq_items (
  item_id       TEXT PRIMARY KEY,              -- items.item_id
  provider      TEXT NOT NULL CHECK (provider IN ('simplefin','file','byhand')),
  simplefin_org TEXT,                          -- SimpleFIN's org id or domain, for a simplefin item
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
