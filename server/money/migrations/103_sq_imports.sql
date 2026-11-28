-- Banks by file: a log of every file imported, and the columns you matched for each bank's file header, so the next
-- file from that bank imports without asking again. Finnamon's import guesses the columns each time and keeps no log.
CREATE TABLE IF NOT EXISTS sq_imports (
  id              INTEGER PRIMARY KEY,
  item_id         TEXT NOT NULL,               -- items.item_id
  account_id      TEXT,                        -- accounts.account_id
  file_name       TEXT NOT NULL,
  file_sha256     TEXT NOT NULL,
  format          TEXT NOT NULL,               -- 'csv' | 'ofx' | 'qfx'
  rows_new        INTEGER NOT NULL DEFAULT 0,
  rows_skipped    INTEGER NOT NULL DEFAULT 0,
  rows_bad        INTEGER NOT NULL DEFAULT 0,
  first_date      TEXT,
  last_date       TEXT,
  closing_balance REAL,
  at              TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS sq_imports_item ON sq_imports (item_id, at);
CREATE TABLE IF NOT EXISTS sq_import_mappings (
  item_id      TEXT NOT NULL,                  -- items.item_id
  header_sig   TEXT NOT NULL,                  -- the file's header row, normalised
  columns_json TEXT NOT NULL,                  -- which column is the date, the amount, the name, ...
  amount_mode  TEXT,                           -- one signed column, or separate in and out columns
  flip         INTEGER NOT NULL DEFAULT 0,     -- 1: the bank's sign is the opposite of Plaid's
  date_format  TEXT,
  decimal      TEXT,                           -- '.' or ','
  skip_rows    INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (item_id, header_sig)
);
