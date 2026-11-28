// The count timer (docs/designs/money-v2.md, "Port map": Scheduling). Finnamon's daemon (daemon.py sync_loop and
// sync_due) and its cycle (run.py cycle), run inside Star Quest's server.
//
// The cadence is Finnamon's: a tick every TICK_S (60 s); a count is due when sync_interval_hours (the store's setting,
// default 6, at most 12) have passed since state.last_run, and RETRY_AFTER_ERROR_MIN (15) since state.last_attempt, so a
// failed cycle waits a quarter of an hour, never a minute. Finnamon has no quiet hours: it counts around the clock.
//
// The cycle, in run.cycle's order: sync_all → Star Quest's recurring streams (server/money/recurring.js, worked out from
// the stored transactions of every bank; Finnamon took Plaid's from sync_all) → detect.run (server/money/detect.js), then Star Quest's asset_stale check
// (server/money/asset-stale.js) → last_run, then on the same
// connection the timer's afterCycle (server/money/alerts.js: the triage hand-off to Vega, then the Bulletin), standing
// in for Finnamon's triage.run_if_needed and notify.send_pending;
// then always last_attempt, and the weekly backup (backup.maybe), after a crash too. A crash is recorded as Finnamon
// records it, a run_error alert keyed health:run:<error>:<day> (Telegram's last-resort message is not ported).
//
// When it runs, which Finnamon doesn't need to say (it is its own process):
// - The timer exists only while Finance is installed and a store exists. ensure() starts it then (at server start,
//   after an Install, after an import); a tick that finds either gone stops it. A server on data with no money/ never
//   starts it, and it never creates anything.
// - It never overlaps an import: pauseFor(fn) stops a running count between banks, waits for it, runs fn (the import
//   and its proving sync), and lets the timer go again. One holder at a time.
// - SimpleFIN Bridge (sync-simplefin.js) is counted from the same tick, on its own schedule: twice a day (07:40 and
//   13:00, local), never at the Plaid interval, at most 24 requests to the Bridge in any 24 hours. A tick where only
//   SimpleFIN is due runs its sync and detect, and leaves state.last_run (the Plaid schedule) alone.
// - No Plaid keys for the env (secrets.toml's [plaid]): there is nothing to count with, so the cycle skips the sync,
//   leaving each bank's status as it was, where Finnamon would stamp NO_CREDENTIALS on every Item (it is never
//   without keys). The purse says counting waits for the keys.
import { existsSync } from 'fs';
import { connect, dbPath, getState, nowLocal, setState, settingNum } from './store.js';
import * as secrets from './secrets.js';
import { createPlaid } from './plaid.js';
import { syncAll } from './sync-plaid.js';
import { createSimplefin } from './simplefin.js';
import * as simplefin from './sync-simplefin.js';
import { checkPending, checkUpdates } from './plaid-link.js';
import * as detect from './detect.js';
import * as recurring from './recurring.js';
import * as assetStale from './asset-stale.js';
import * as backup from './backup.js';
import { financeInstalled } from './import.js';
import { pyDumps } from './pyjson.js';

export const TICK_S = 60; // the sync thread's loop period
export const RETRY_AFTER_ERROR_MIN = 15;
export const DEFAULT_INTERVAL_HOURS = 6;

const ago = (db, t, mod) => !!db.prepare("SELECT ? IS NULL OR ? <= datetime('now','localtime', ?) AS r").get(t, t, mod).r;

// daemon.sync_due
export function syncDue(db) {
  const hours = settingNum(db, 'sync_interval_hours', DEFAULT_INTERVAL_HOURS);
  return ago(db, getState(db, 'last_run'), `-${hours} hours`) && ago(db, getState(db, 'last_attempt'), `-${RETRY_AFTER_ERROR_MIN} minutes`);
}

// When the next count is due, as local 'YYYY-MM-DD HH:MM:SS' (the later of the two rules sync_due checks); never in the past
export function nextCount(db, now = nowLocal()) {
  const sf = simplefin.simplefinItems(db) ? simplefin.nextSimplefin(db, now) : null;
  if (!plaidItems(db)) return sf;
  const plaidNext = nextPlaid(db, now);
  return sf && sf < plaidNext ? sf : plaidNext;
}
function nextPlaid(db, now) {
  const hours = settingNum(db, 'sync_interval_hours', DEFAULT_INTERVAL_HOURS);
  const run = getState(db, 'last_run'), attempt = getState(db, 'last_attempt');
  const r = db.prepare("SELECT max(?, COALESCE(datetime(?, ?), ''), COALESCE(datetime(?, ?), '')) AS t")
    .get(now, run, `+${hours} hours`, attempt, `+${RETRY_AFTER_ERROR_MIN} minutes`);
  return r.t;
}

export const hasKeys = (configDir, env = secrets.plaidEnv(process.env, configDir)) => { const a = secrets.plaidAuth(configDir, env); return !!(a.client_id && a.secret); };
const plaidItems = db => Number(db.prepare("SELECT count(*) AS n FROM items WHERE source='plaid'").get().n);

// Whether the store is being counted: 'on', 'no_keys' (Plaid banks, no keys), or 'no_banks' (no Plaid or SimpleFIN
// bank to count)
export function counting(db, configDir, env) {
  if (!plaidItems(db)) return simplefin.simplefinItems(db) ? 'on' : 'no_banks';
  return hasKeys(configDir, env) ? 'on' : 'no_keys';
}

// run.record_crash, minus Telegram
function recordCrash(db, e, asOf) {
  try { db.exec('ROLLBACK'); } catch {}
  try {
    db.prepare("INSERT OR IGNORE INTO alerts (tier, kind, key, payload_json, as_of) VALUES ('rule','run_error',?,?,?)")
      .run(`health:run:${e?.name ?? 'Error'}:${asOf.slice(0, 10)}`, pyDumps({ error: `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 300)}`, as_of: asOf }), asOf);
  } catch (err) { console.error('Money: could not record the crash either:', err?.message ?? err); }
}

// run.cycle: sync, then detect. Returns { as_of, sync, alerts (the new alert ids), skipped, error }. A cycle skipped for
// want of keys detects nothing either: with no count, a bank's "hasn't synced" would only repeat what the purse says.
// plaidDue / simplefinDue: which syncs this cycle runs (the Plaid one by default, as Finnamon's cycle; SimpleFIN when
// its slot has come, its count recorded first so a failed one still uses the slot).
export async function cycle(db, { configDir, plaid, stop, env, plaidDue = true, simplefinDue = false, simplefin: sfClient = null, now = null } = {}) {
  const asOf = now ?? nowLocal();
  const result = { as_of: asOf, sync: [], alerts: [], skipped: null, error: null };
  try {
    let ran = false, plaidRan = false;
    if (plaidDue) {
      if (plaidItems(db) && !hasKeys(configDir, env ?? plaid?.env)) result.skipped = 'NO_CREDENTIALS';
      else {
        result.sync = await syncAll(db, { configDir, plaid, stop });
        ran = plaidRan = true;
      }
    }
    if (simplefinDue && !stop?.()) {
      simplefin.markCount(db, asOf);
      result.sync.push(...await simplefin.syncSimplefin(db, { client: sfClient ?? createSimplefin(), configDir, now: asOf, stop }));
      ran = true;
      if (result.skipped === 'NO_CREDENTIALS') result.skipped = null; // something was counted: the alerts go out
    }
    if (ran) {
      // the streams the detectors read: a failure is loud in the log and leaves the last ones, never the count's end
      recurring.refreshQuietly(db, asOf);
      result.alerts = detect.run(db, asOf);
      // Star Quest's own yearly check of values set by hand: loud in the log if it fails, never fatal to the count
      try { result.alerts.push(...assetStale.run(db, asOf)); assetStale.resolveUpdated(db); } catch (e) { console.error('Money: the by-hand values check failed:', e?.message ?? e); }
      if (plaidRan) setState(db, 'last_run', asOf);
    }
  } catch (e) { // the whole point is to never die silently
    console.error('Money: the count crashed:', e);
    result.error = `${e?.name ?? 'Error'}: ${e?.message ?? e}`;
    recordCrash(db, e, asOf);
  } finally {
    try { setState(db, 'last_attempt', asOf); } catch {} // a failed cycle waits RETRY_AFTER_ERROR_MIN, never 60 s
    backup.maybe(db, configDir); // after a crash too (that is when a copy matters); it never throws
  }
  return result;
}

// What the plate shows of one count, bank by bank: works, needs a new login, can't be reached now, or another fault.
// Names and codes only: never Plaid's message, a token or a key.
export function summarize(db, res) {
  const names = new Map(db.prepare('SELECT item_id, institution FROM items').all().map(r => [r.item_id, r.institution]));
  const banks = res.sync.map(r => {
    const code = r.error;
    const state = !code ? 'works' : r.transient ? 'outage' : code === 'SIMPLEFIN_REVOKED' ? 'token' : /LOGIN|NO_TOKEN|INVALID_ACCESS_TOKEN|ITEM_NOT_FOUND|PENDING_DISCONNECT/.test(code) ? 'login' : 'error';
    return { name: names.get(r.item_id) || 'A bank', state, code: code || null, transactions: r.transactions, accounts: r.accounts };
  });
  return {
    at: res.as_of, skipped: res.skipped, error: res.error ? 'The count stopped with an error. The server\'s log says why.' : null, banks,
    works: banks.filter(b => b.state === 'works').length, login: banks.filter(b => b.state === 'login').length,
  };
}

// The timer. opts: { configDir, plaid (a client, else one made per cycle), tickMs, installed(), afterCycle(db, res) (the
// alerts' hand-off and posting, on the cycle's connection; it never throws into the cycle) }
export function createMoneyTimer({ configDir, plaid = null, simplefin: sfClient = null, clock = () => nowLocal(), tickMs = TICK_S * 1000, installed = () => financeInstalled(configDir), afterCycle = null } = {}) {
  let timer = null, current = null, stopping = false, holding = false, lock = Promise.resolve();
  const client = () => plaid ?? createPlaid({ configDir });
  const bridge = () => sfClient ?? createSimplefin();
  const ready = () => installed() && existsSync(dbPath(configDir));

  // One cycle on its own connection; resolves to { db-free summary, raw result }
  async function runCycle({ plaidDue = true, simplefinDue = false } = {}) {
    const db = connect(dbPath(configDir));
    try {
      const res = await cycle(db, { configDir, plaid: client(), stop: () => stopping, plaidDue, simplefinDue, simplefin: bridge(), now: clock() });
      if (afterCycle && !res.skipped) { // after a crash too: its run_error alert is news
        try { res.after = afterCycle(db, res); } catch (err) { console.error('Money: after the count:', err?.message ?? err); }
      }
      return { res, summary: summarize(db, res) };
    } finally { db.close(); }
  }

  // A bank being linked or logged into again while its plate was closed: the tick finishes it (Finnamon's daemon tick
  // runs check_pending and check_updates). The tick holds the timer already, so these run with no exclusive; a plate's
  // poll running the same check at that moment makes the tick skip it, as Finnamon's Locked does.
  async function linkChecks() {
    const db = connect(dbPath(configDir));
    try {
      if (!getState(db, 'pending_link') && !getState(db, 'update_sessions')) return;
      const opts = { configDir, plaid: client(), skipIfBusy: true };
      try { await checkPending(db, opts); } catch (err) { console.error('Money: finishing a bank link failed:', err?.code ?? err?.message ?? err); }
      try { await checkUpdates(db, opts); } catch (err) { console.error('Money: checking a re-login failed:', err?.code ?? err?.message ?? err); }
    } finally { db.close(); }
  }

  async function tick() {
    if (current || holding) return;
    if (!ready()) { stop(); return; }
    let due = false, links = false, sfDue = false;
    try {
      const db = connect(dbPath(configDir));
      try {
        due = syncDue(db) && (plaidItems(db) > 0 || !simplefin.hasSimplefin(configDir)); // SimpleFIN alone: only its own slots count it
        links = !!(getState(db, 'pending_link') || getState(db, 'update_sessions'));
        sfDue = simplefin.simplefinDue(db, configDir, clock());
      } finally { db.close(); }
    } catch (err) {
      console.error('Money: the count timer could not open the store:', err?.message ?? err);
      return;
    }
    if (!due && !links && !sfDue) return;
    current = (async () => {
      if (links) await linkChecks();
      if ((due || sfDue) && !stopping) await runCycle({ plaidDue: due, simplefinDue: sfDue });
    })().catch(err => console.error('Money: the count failed:', err)).finally(() => { current = null; });
    await current;
  }

  // Start the timer if Finance and a store are there; stop it if either is gone (an Uninstall, run inside pauseFor)
  function ensure() {
    if (!ready()) { stop(); return false; }
    if (timer) return true;
    refreshRecurring();
    timer = setInterval(() => { tick().catch(err => console.error('Money: count timer:', err)); }, tickMs);
    timer.unref?.();
    return true;
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }
  // When the timer starts (the server's start, an Install): the recurring streams, if never worked out here, still
  // Plaid's, or a day old, so the readers have them before the first count. Never fatal.
  function refreshRecurring() {
    try {
      const db = connect(dbPath(configDir));
      try { recurring.refreshIfStale(db, clock()); } finally { db.close(); }
    } catch (err) { console.error('Money: working out the recurring charges failed:', err?.message ?? err); }
  }

  // Run fn with the timer held: a running count stops between banks and is waited for first. One holder at a time.
  function pauseFor(fn) {
    const go = async () => {
      holding = true;
      stopping = true;
      try { await current; } catch {} finally { stopping = false; }
      try { return await fn(); } finally { holding = false; ensure(); }
    };
    const p = lock.then(go, go);
    lock = p.catch(() => {});
    return p;
  }

  // The proving sync: one count now, whatever the timer's schedule (called inside pauseFor, after an import)
  async function prove() {
    if (!existsSync(dbPath(configDir))) return null;
    const { summary } = await runCycle();
    return summary;
  }

  return { ensure, stop, pauseFor, prove, tick, get running() { return !!timer; }, get counting() { return !!current; }, get env() { return client().env; }, get plaid() { return client(); }, get simplefin() { return bridge(); } };
}
