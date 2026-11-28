"""Makes test/fixtures/money/finnamon-import.json with Finnamon's own Python (test/money-imports.test.js reads it; the
suite needs no Python). Every name and number in files/*.csv is made up.

    cd <finnamon checkout> && FINNAMON_HOME=$(mktemp -d) .venv/bin/python -I <this file> <star-quest>/test/fixtures/money

For each CSV: Finnamon's imports.add_account into a fresh store, then imports.parse and imports.apply, then every
transaction row it wrote (the transaction_id above all) and apply's summary. Star Quest imports the same files into
the same accounts and must write the same ids, so a file Finnamon already imported adds 0 rows. Never ~/.finnamon:
FINNAMON_HOME must be a scratch folder."""
import json, os, sys, subprocess
from pathlib import Path
from finnamon import store, imports
home = Path(os.environ["FINNAMON_HOME"]); out = Path(sys.argv[1])
assert home.resolve() != (Path.home() / ".finnamon").resolve()
conn = store.connect(home / "finnamon.db")
conn.execute("INSERT INTO owners (owner) VALUES ('me')")
FILES = [("coral-checking.csv", "Coral Everyday", "Coral Bank", "checking", False), ("coral-card.csv", "Coral Card", "Coral Bank", "credit", True)]
result = {"made_by": "Finnamon " + (Path("VERSION").read_text().strip() if Path("VERSION").exists() else "?") + " ("
          + subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip() + ") imports.add_account, parse, apply",
          "files": []}
for name, acct_name, inst, kind, flip in FILES:
    acct = imports.add_account(conn, acct_name, inst, kind, "me")
    text = (out / "files" / name).read_bytes().decode("utf-8")
    parsed = imports.parse(text)
    summary = imports.apply(conn, acct["account_id"], parsed, flip=flip, now="2026-11-03 09:00:00")
    rows = [dict(r) for r in conn.execute("SELECT transaction_id, date, amount, name, pfc_primary, raw_json FROM transactions WHERE account_id=? ORDER BY transaction_id", (acct["account_id"],))]
    bal = conn.execute("SELECT current, available FROM balances WHERE account_id=?", (acct["account_id"],)).fetchone()
    result["files"].append({"file": name, "account": acct, "flip": flip, "columns": parsed["columns"], "skipped": parsed["skipped"],
                            "summary": {k: summary[k] for k in ("rows", "added", "already", "skipped", "from", "to", "money_out", "money_in", "balance")},
                            "balance": list(bal) if bal else None, "transactions": rows})
(out / "finnamon-import.json").write_text(json.dumps(result, indent=1, ensure_ascii=False) + "\n")
