"""Finnamon's own figures for the M3 fixtures (test/money-networth.test.js compares Star Quest's port against them).

    cd <finnamon checkout> && FINNAMON_HOME=$(mktemp -d) .venv/bin/python -I <this file> <star-quest>/test/fixtures/money

For each fixture database (opened read-only, never migrated or changed), it writes what Finnamon computes:
- net_worth: investments.net_worth(conn), what `finnamon networth` prints;
- history: investments.net_worth_history(conn, 600), 600 months so the window holds every balance whatever today is;
- accounts: the rows of `finnamon account list` (cli.cmd_account), what the dashboard's Accounts window lists;
- items: the items of `finnamon status` (cli.cmd_status), the window's banks.
Into finnamon-networth.json. Never ~/.finnamon: FINNAMON_HOME must be a scratch folder. Finnamon v0.58.0.0 (490b240)."""
import json, os, sqlite3, sys
from pathlib import Path
from finnamon import investments
home = Path(os.environ["FINNAMON_HOME"]); out = Path(sys.argv[1])
assert home.resolve() != (Path.home() / ".finnamon").resolve()

ACCOUNT_LIST = ("SELECT a.account_id, a.name, a.mask, a.type, a.subtype, a.type_override, COALESCE(a.source_type, a.type) AS bank_type, COALESCE(a.source_subtype, a.subtype) AS bank_subtype, a.owner, a.mirror_of, i.institution, i.source, i.last_synced_at, "
                "(SELECT count(*) FROM transactions t WHERE t.account_id=a.account_id) AS transactions, "
                "(SELECT current FROM balances b WHERE b.account_id=a.account_id AND current IS NOT NULL ORDER BY as_of DESC LIMIT 1) AS balance "
                "FROM accounts a JOIN items i ON i.item_id=a.item_id ORDER BY i.institution, a.name")
ITEMS = "SELECT item_id, institution, owner, status, last_synced_at, last_error, source FROM items"

result = {"made_by": "Finnamon v0.58.0.0 (490b240) investments.net_worth / net_worth_history(600), cli account list and status, Python sqlite3 " + sqlite3.sqlite_version}
for name in ["finnamon-demo.db", "finnamon-012.db"]:
    conn = sqlite3.connect(f"file:{out / name}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    result[name] = {"net_worth": investments.net_worth(conn), "history": investments.net_worth_history(conn, 600),
                    "accounts": [dict(r) for r in conn.execute(ACCOUNT_LIST)], "items": [dict(r) for r in conn.execute(ITEMS)]}
    conn.close()
(out / "finnamon-networth.json").write_text(json.dumps(result, indent=1) + "\n")
