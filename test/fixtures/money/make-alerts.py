"""The M7 fixture and Finnamon's own alerts for it (test/money-detect.test.js runs Star Quest's detect.js on the same file
and compares).

    cd <finnamon checkout> && FINNAMON_HOME=$(mktemp -d) .venv/bin/python -I <this file> <star-quest>/test/fixtures/money

finnamon-alerts.db: the demo household (finnamon-demo.db) with its alerts cleared and a few rows added, so that every
detector but budget_pace's rarer states has something to find: a merchant's usual $12 turning into $60 (amount_outlier),
a charge Plaid couldn't name (no_source) and one like it the household said is normal (a suppression), a $750 transfer
with no other half (unmatched_transfer), a gym that missed its monthly charge (recurring_changed), a subscription that
went from $12.99 to $15.99 (recurring_price), and a bank that wants a new login (sync_health).

finnamon-alerts.json: for each as_of in AS_OF, in order, on one scratch copy, the alerts Finnamon's detect.run(conn,
as_of) inserted (tier, kind, key, account_id, transaction_id, payload_json, as_of, verdict, resolution), then each one's
resolution after the last run. Each as_of is run twice: the second run must insert nothing.
Never ~/.finnamon: FINNAMON_HOME must be a scratch folder. Finnamon v0.58.0.1 (61b4cd7), whose detectors are v0.58.0.0's."""
import json, os, shutil, sqlite3, sys
from pathlib import Path
from finnamon import detect
home = Path(os.environ["FINNAMON_HOME"]); out = Path(sys.argv[1])
assert home.resolve() != (Path.home() / ".finnamon").resolve()

AS_OF = ["2026-10-01 08:00:00", "2026-10-20 08:00:00", "2026-11-01 08:00:00", "2026-11-03 13:00:00"]
TX = ("INSERT INTO transactions (transaction_id, account_id, date, amount, name, merchant_name, merchant_entity_id, pfc_primary, pfc_detailed, pfc_confidence, pending) "
      "VALUES (?,?,?,?,?,?,?,?,?,?,0)")
REC = ("INSERT INTO recurring (stream_id, account_id, direction, merchant_entity_id, merchant_name, description, frequency, avg_amount, last_amount, "
       "first_date, last_date, predicted_next_date, status, first_seen_at, is_active) VALUES (?,?,'outflow',?,?,?,'MONTHLY',?,?,?,?,?,'MATURE',?,1)")

work = home / "alerts.db"
shutil.copy(out / "finnamon-demo.db", work)
conn = sqlite3.connect(work, isolation_level=None)
conn.execute("BEGIN")
conn.execute("DELETE FROM alerts")
for i, d in enumerate(["2026-09-05", "2026-09-12", "2026-09-19"]):
    conn.execute(TX, (f"fx-cafe-{i}", "demo-cc", d, 12.0, "CORNER CAFE 12", "Corner Cafe", "mch_corner_cafe", "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "HIGH"))
conn.execute(TX, ("fx-cafe-big", "demo-cc", "2026-10-30", 60.0, "CORNER CAFE 12", "Corner Cafe", "mch_corner_cafe", "FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE", "HIGH"))
conn.execute(TX, ("fx-kiosk", "demo-cc", "2026-10-29", 42.17, "SQ *KIOSK 7781", None, None, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", "LOW"))
conn.execute(TX, ("fx-pos", "demo-amex", "2026-10-28", 31.0, "POS 99812", None, None, "GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE", "LOW"))
conn.execute("INSERT INTO suppressions (kind, canonical, note, created_at) VALUES ('anomaly:no_source', 'POS 99812', 'the farm stand', '2026-10-01 00:00:00')")
conn.execute(TX, ("fx-xfer", "demo-chk", "2026-10-27", 750.0, "ONLINE TRANSFER TO EXT 4410", None, None, "TRANSFER_OUT", "TRANSFER_OUT_ACCOUNT_TRANSFER", "HIGH"))
for i, d in enumerate(["2026-07-10", "2026-08-10", "2026-09-10"]):
    conn.execute(TX, (f"fx-gym-{i}", "demo-cc", d, 45.0, "IRON GYM", "Iron Gym", "mch_iron_gym", "PERSONAL_CARE", "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS", "HIGH"))
conn.execute(REC, ("fx-gym", "demo-cc", "mch_iron_gym", "Iron Gym", "IRON GYM", 45.0, 45.0, "2026-07-10", "2026-09-10", "2026-10-10", "2026-07-15 06:00:00"))
for i, (d, a) in enumerate([("2026-08-14", 12.99), ("2026-09-14", 12.99), ("2026-10-14", 15.99)]):
    conn.execute(TX, (f"fx-streamly-{i}", "demo-amex", d, a, "STREAMLY.COM", "Streamly", "mch_streamly", "ENTERTAINMENT", "ENTERTAINMENT_TV_AND_MOVIES", "HIGH"))
conn.execute(REC, ("fx-streamly", "demo-amex", "mch_streamly", "Streamly", "STREAMLY.COM", 13.99, 15.99, "2026-08-14", "2026-10-14", "2026-11-14", "2026-08-20 06:00:00"))
conn.execute("UPDATE items SET status='ITEM_LOGIN_REQUIRED', last_error='ITEM_LOGIN_REQUIRED: the login details of this item have changed' WHERE item_id='demo-amex'")
conn.execute("COMMIT")
conn.close()
(out / "finnamon-alerts.db").unlink(missing_ok=True)   # VACUUM INTO refuses an existing file
src = sqlite3.connect(work)
src.execute("VACUUM INTO ?", (str(out / "finnamon-alerts.db"),))
src.close()

run = home / "run.db"
shutil.copy(out / "finnamon-alerts.db", run)
conn = sqlite3.connect(run, isolation_level=None)
conn.row_factory = sqlite3.Row
COLS = "tier, kind, key, account_id, transaction_id, payload_json, as_of, verdict, resolution"
runs = []
for as_of in AS_OF:
    for again in (False, True):
        ids = detect.run(conn, as_of)
        rows = [dict(r) for r in conn.execute(f"SELECT {COLS} FROM alerts WHERE id IN ({','.join('?' * len(ids))}) ORDER BY id", ids)] if ids else []
        runs.append({"as_of": as_of, "again": again, "inserted": rows})
final = [dict(r) for r in conn.execute("SELECT key, resolution FROM alerts ORDER BY id")]
conn.close()
(out / "finnamon-alerts.json").write_text(json.dumps({
    "made_by": "Finnamon v0.58.0.1 (61b4cd7) detect.run, Python sqlite3 " + sqlite3.sqlite_version, "runs": runs, "final": final}, indent=1) + "\n")
