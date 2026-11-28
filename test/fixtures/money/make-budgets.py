"""The M8 fixture and Finnamon's own budget figures for it (test/money-budgets.test.js runs Star Quest's budgets.js on the
same file and compares).

    cd <finnamon checkout> && FINNAMON_HOME=$(mktemp -d) .venv/bin/python -I <this file> <star-quest>/test/fixtures/money

finnamon-budgets.db: the demo household (finnamon-demo.db) with budgets of every shape added through Finnamon's own
budgets.budget_set: a merchant budget (subscriptions: Netflix, Spotify, Peloton and Amazon) that shares Amazon's charges
with the shopping category budget, so Overall must count them once; a fixed bills budget over a whole group; the mortgage;
a quarterly car budget (anchor September), a yearly travel budget and a bimonthly gym budget; a removed one (gifts); a
mid-month limit change (groceries $1,100 -> $1,250 on 15 Oct 2026, recorded by the 014 triggers, its effective_from set to
that day); and three charges with no category. Every budget's created_at and first history row are moved to 1 Jun 2026.

finnamon-budgets.json: for each database (the demo as it is, and the budgets fixture) and each as_of in AS_OF:
- overall: what `finnamon budget overall --as-of <as_of>` prints (run as the real CLI, piped, so JSON: budgets.overall);
- list: `finnamon budget list --as-of <as_of>` (budgets.budget_list);
- monthly: budgets.monthly_spent(conn, id, 6, as_of) per active budget;
- uncategorized: budgets.uncategorized(conn).
And suggest: `finnamon budget suggest --months M --as-of <as_of> --include-ended` (ended streams included, because the
STREAM_ENDED filter reads date('now') and would make the figures depend on the day the test runs).
Never ~/.finnamon: FINNAMON_HOME must be a scratch folder. Finnamon v0.58.0.1 (61b4cd7)."""
import json, os, shutil, sqlite3, subprocess, sys
from pathlib import Path
from finnamon import budgets, store
home = Path(os.environ["FINNAMON_HOME"]); out = Path(sys.argv[1])
assert home.resolve() != (Path.home() / ".finnamon").resolve()

AS_OF = ["2026-09-19 12:00:00", "2026-10-14 12:00:00", "2026-10-31 18:00:00", "2026-11-01 12:00:00", "2026-11-20 12:00:00"]
TX = ("INSERT INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, merchant_entity_id, pfc_primary, pfc_detailed, pfc_confidence, pending) "
      "VALUES (?,?,?,?,?,?,?,?,?,?,0)")

work = home / "budgets.db"
shutil.copy(out / "finnamon-demo.db", work)
conn = sqlite3.connect(work, isolation_level=None)
conn.row_factory = sqlite3.Row
conn.execute("PRAGMA foreign_keys=ON")
budgets.budget_set(conn, "subscriptions", 60, merchants=["Netflix", "Spotify", "Peloton", "Amazon"])
budgets.budget_set(conn, "bills", 700, ["RENT_AND_UTILITIES"], fixed=True)
budgets.budget_set(conn, "mortgage", 2950, ["LOAN_PAYMENTS_MORTGAGE_PAYMENT"], fixed=True)
budgets.budget_set(conn, "car", 450, ["TRANSPORTATION"], period="quarterly", anchor=9)
budgets.budget_set(conn, "travel", 2000, ["TRAVEL"], period="yearly")
budgets.budget_set(conn, "gym", 260, ["PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS"], period="bimonthly", anchor=10)
budgets.budget_set(conn, "gifts", 100, ["GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES"])
budgets.budget_remove(conn, "gifts")
conn.execute("BEGIN")
conn.execute("UPDATE budgets SET created_at='2026-06-01 06:00:00'")
conn.execute("UPDATE budget_limit_history SET effective_from='2026-06-01 06:00:00' WHERE effective_from > '2026-11-02'")
conn.execute("COMMIT")
budgets.budget_set(conn, "groceries", 1250)   # the mid-month change: the trigger records it, then it is dated 15 Oct
conn.execute("UPDATE budget_limit_history SET effective_from='2026-10-15 09:00:00' WHERE rowid=(SELECT max(rowid) FROM budget_limit_history)")
conn.execute("BEGIN")
for tid, d, amt, name in [("fx-uncat-1", "2026-10-21", 38.5, "CORAL MKT 1182"), ("fx-uncat-2", "2026-10-29", 120.0, "POS 4410 HARBOR"), ("fx-uncat-3", "2026-11-01", 14.25, "SQ *STALL 9")]:
    conn.execute(TX, (tid, "demo-chk", d, amt, name, None, None, None, None, None))
conn.execute("COMMIT")
conn.close()
(out / "finnamon-budgets.db").unlink(missing_ok=True)   # VACUUM INTO refuses an existing file
src = sqlite3.connect(work)
src.execute("VACUUM INTO ?", (str(out / "finnamon-budgets.db"),))
src.close()


def cli(db: str, *args: str):
    """The real `finnamon` command on a scratch copy of db, piped (so JSON), under FINNAMON_HOME."""
    run_home = home / "cli"
    run_home.mkdir(exist_ok=True)
    shutil.copy(out / db, run_home / "finnamon.db")
    env = {**os.environ, "FINNAMON_HOME": str(run_home)}
    r = subprocess.run([sys.executable, "-I", "-c", "import sys; from finnamon import cli; cli.main(sys.argv[1:])", *args],
                       env=env, capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


result = {"made_by": "Finnamon v0.58.0.1 (61b4cd7) `finnamon budget overall|list|suggest` and budgets.monthly_spent / uncategorized, Python sqlite3 " + sqlite3.sqlite_version}
for db in ["finnamon-demo.db", "finnamon-budgets.db"]:
    conn = sqlite3.connect(f"file:{out / db}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    runs = []
    for as_of in AS_OF:
        rows = cli(db, "budget", "list", "--as-of", as_of)
        runs.append({"as_of": as_of, "overall": cli(db, "budget", "overall", "--as-of", as_of), "list": rows,
                     "monthly": {b["name"]: budgets.monthly_spent(conn, b["id"], 6, as_of) for b in rows},
                     "uncategorized": budgets.uncategorized(conn)})
    result[db] = {"runs": runs,
                  "suggest": [{"months": m, "as_of": a, "out": cli(db, "budget", "suggest", "--months", str(m), "--as-of", a, "--include-ended")}
                              for m, a in [(3, "2026-11-20 12:00:00"), (6, "2026-11-20 12:00:00"), (3, "2026-10-05 12:00:00")]]}
    conn.close()
(out / "finnamon-budgets.json").write_text(json.dumps(result, indent=1) + "\n")
