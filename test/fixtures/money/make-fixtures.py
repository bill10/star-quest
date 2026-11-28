"""Makes test/fixtures/money/ with Finnamon's own Python (test/money-store.test.js reads them; the suite needs no Python).

    cd <finnamon checkout> && FINNAMON_HOME=$(mktemp -d) .venv/bin/python -I <this file> <star-quest>/test/fixtures/money

finnamon-schema.json: sqlite_master of a fresh store made by store.connect() (migrations 001-015).
finnamon-demo.db: Finnamon's demo household (demo.seed, as of 1 Nov 2026), a Finnamon-shaped database holding data.
Never ~/.finnamon: FINNAMON_HOME must be a scratch folder. Made from Finnamon v0.58.0.0 (490b240).
M2 adds finnamon-012.db, finnamon-wal.db(-wal) and finnamon-secrets.toml (see the end)."""
import json, os, sys, sqlite3
from datetime import date
from pathlib import Path
from finnamon import store, demo, config, properties
home = Path(os.environ["FINNAMON_HOME"]); out = Path(sys.argv[1])
assert home.resolve() != (Path.home() / ".finnamon").resolve()
fresh = store.connect(home / "fresh.db")
rows = [dict(type=r[0], name=r[1], tbl_name=r[2], sql=r[3]) for r in fresh.execute(
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")]
names = [r[0] for r in fresh.execute("SELECT name FROM schema_migrations ORDER BY name")]
(out / "finnamon-schema.json").write_text(json.dumps({"made_by": "Finnamon v0.58.0.0 (490b240) store.connect(), Python sqlite3 " + sqlite3.sqlite_version,
  "migrations": names, "sqlite_master": rows}, indent=1) + "\n")
fresh.close()
conn = store.connect(home / "finnamon.db")
demo.seed(conn, today=date(2026, 11, 1))
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
conn.close()
src = sqlite3.connect(home / "finnamon.db")
(out / "finnamon-demo.db").unlink(missing_ok=True)   # VACUUM INTO refuses an existing file
src.execute("VACUUM INTO ?", (str(out / "finnamon-demo.db"),))
src.close()

# --- M2 (test/money-import.test.js): what a copy from another computer looks like ---------------------------------------
# finnamon-012.db: a Finnamon from before 013 (owner_before_merge), 014 (budget_limit_history) and 015 (budget period):
#   Finnamon's own runner with only 001-012 in its folder, then a small household written through Finnamon's own SQL.
# finnamon-wal.db + finnamon-wal.db-wal: the demo household open in WAL mode with 3 transactions and 1 alert committed
#   to the -wal but never checkpointed into the .db, copied while Finnamon's connection is still open (as a copy taken
#   while the daemon runs). The .db alone lacks them.
# finnamon-secrets.toml: written by Finnamon's own secrets.write, with made-up values: [plaid] sandbox keys, a
#   [telegram] bot token, and tokens for 3 of the demo's 4 banks plus one bank no longer in the database.
import shutil, tempfile
old_dir = Path(tempfile.mkdtemp(dir=home))
for f in sorted(store.MIGRATIONS.glob("*.sql")):
    if f.name < "013":
        shutil.copy(f, old_dir / f.name)
real_migrations, store.MIGRATIONS = store.MIGRATIONS, old_dir
old = store.connect(home / "finnamon-012.db")
store.MIGRATIONS = real_migrations
with store.tx(old):
    old.execute("INSERT INTO owners (owner, display_name) VALUES ('robin', 'Robin')")
    old.execute("INSERT INTO items (item_id, institution_id, institution, owner, first_synced_at, last_synced_at) VALUES "
                "('old-credit-union', 'ins_99', 'Old Credit Union', 'robin', '2025-03-01 06:00:00', '2026-10-30 07:15:00')")
    old.execute("INSERT INTO items (item_id, institution, owner, source) VALUES ('manual:old-hsbc', 'HSBC', 'robin', 'manual')")
    old.execute("INSERT INTO accounts (account_id, item_id, name, type, subtype, mask, owner) VALUES "
                "('old-chk', 'old-credit-union', 'Checking', 'depository', 'checking', '1111', 'robin'), "
                "('old-hsbc-chk', 'manual:old-hsbc', 'HSBC checking', 'depository', 'checking', '2222', 'robin')")
    old.executemany("INSERT INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, pfc_primary) VALUES (?,?,?,?,?,?,?)",
                    [(f"old-{i:03d}", "old-chk", f"2026-10-{1 + i % 28:02d}", 12.5 + i, "COFFEE", "Corner Cafe", "FOOD_AND_DRINK") for i in range(40)])
    old.execute("INSERT INTO balances (account_id, as_of, current, available) VALUES ('old-chk', '2026-10-30', 1234.56, 1200.00)")
    old.execute("INSERT INTO budgets (name, category, monthly_limit) VALUES ('Eating out', 'FOOD_AND_DRINK', 300)")
    old.execute("INSERT INTO alerts (tier, kind, key, account_id, payload_json, as_of) VALUES ('rule', 'low_balance', 'old:low:1', 'old-chk', '{}', '2026-10-30')")
properties.set_value(old, "Cabin", 210000)
old.execute("PRAGMA wal_checkpoint(TRUNCATE)")
old.close()
src = sqlite3.connect(home / "finnamon-012.db")
(out / "finnamon-012.db").unlink(missing_ok=True)
src.execute("VACUUM INTO ?", (str(out / "finnamon-012.db"),))
src.close()

shutil.copy(home / "finnamon.db", home / "wal.db")
live = store.connect(home / "wal.db")
live.execute("PRAGMA wal_checkpoint(TRUNCATE)")
live.execute("PRAGMA wal_autocheckpoint=0")
with store.tx(live):
    live.executemany("INSERT INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, pfc_primary) VALUES (?,?,?,?,?,?,?)",
                     [(f"wal-{i}", "demo-chk", "2026-11-01", 9.99 + i, "IN THE WAL ONLY", "Wal Cafe", "FOOD_AND_DRINK") for i in range(3)])
    live.execute("INSERT INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule', 'large_charge', 'wal:only:1', '{}', '2026-11-01')")
assert (home / "wal.db-wal").stat().st_size > 0
shutil.copy(home / "wal.db", out / "finnamon-wal.db")
shutil.copy(home / "wal.db-wal", out / "finnamon-wal.db-wal")
live.close()

from finnamon import secrets as fsecrets
fsecrets.write({"client_id": "client-fixture-0001", "sandbox_secret": "sandbox-secret-fixture"}, {"bot_token": "123456:telegram-fixture-token"},
               {"demo-chase": "access-sandbox-chase-fixture", "demo-amex": "access-sandbox-amex-fixture",
                "demo-fid": "access-sandbox-fid-fixture", "gone-bank": "access-sandbox-gone-fixture"})
shutil.copy(config.secrets_path(), out / "finnamon-secrets.toml")
