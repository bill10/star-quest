// Vega's heartbeat: the server types the cycle prompt into Vega's terminal when a cycle is
// due, as Agent 007's server/billion-wake.js does. WAKE_QUIET_MIN minutes after the last cycle ended,
// WAKE_BUSY_MIN while its quests are moving (quests.busy), or when Vega said with
// set_next_wake (that one cycle only). Only while Vega rests at its prompt with nothing queued
// for it, the user hasn't written (or typed into its terminal on Party) in the last USER_QUIET_MS and Vega owes them no reply: a
// conversation is not interrupted, and a cycle's tell_user never answers a message it wasn't about.
//
// wake.json: { wakeAt? } (ms), so set_next_wake's time survives a restart.
import { readFileSync, renameSync, writeFileSync } from 'fs';
import { join } from 'path';
import { REASON_CYCLE } from './reasons.js';

export const WAKE_PROMPT = 'Run one operating cycle as defined in CHARTER.md.';
export const WAKE_QUIET_MIN = 30;
export const WAKE_BUSY_MIN = 3;
export const WAKE_MIN_MIN = 3;
export const WAKE_MAX_MIN = 60;
export const USER_QUIET_MS = 2 * 60_000;
const MIN = 60_000;

// billion(): startBillion's or null. busy(since): whether the quests earn the short pace.
// lastUserAt(): ms of the user's last message, or 0. replyOwed(): a message of the user's that Vega
// has been given still waits for its reply (a cycle's tell_user would answer it). held(): a usage limit or a
// logout (server/agent-watch.js): no cycle until it clears. notice(): a line added to this cycle's prompt, or ''
// (server/desk-size.js: a desk file over its limit). now: the clock, for the tests.
export function createWake({ configDir, billion = () => null, busy = () => false, lastUserAt = () => 0, replyOwed = () => false, held = () => false, notice = () => '', now = Date.now }) {
  const file = join(configDir, 'wake.json');
  let saved = {};
  try { saved = JSON.parse(readFileSync(file, 'utf8')) || {}; } catch {}
  const t0 = now();
  // A set_next_wake still ahead (and no further than it could have been set) survives a restart
  let wakeAt = saved.wakeAt > t0 && saved.wakeAt <= t0 + WAKE_MAX_MIN * MIN ? saved.wakeAt : null;
  // Vega's start prompt runs a cycle. The pace counts from the end of the last cycle, so a long one
  // is never followed straight away by the next; "since" (for busy) from its start.
  let startedAt = t0, endedAt = t0, cycling = true;
  const save = () => {
    try { writeFileSync(`${file}.tmp`, JSON.stringify(wakeAt ? { wakeAt } : {}), { mode: 0o600 }); renameSync(`${file}.tmp`, file); }
    catch (err) { console.error('Could not save the wake time:', err.message); }
  };

  const nextAt = () => wakeAt ?? endedAt + (busy(startedAt) ? WAKE_BUSY_MIN : WAKE_QUIET_MIN) * MIN;

  return {
    nextAt,
    // The server's tick: types the prompt when a cycle is due; returns whether it did.
    tick() {
      const b = billion(), t = now();
      startedAt = Math.min(startedAt, t); endedAt = Math.min(endedAt, t); // the clock went back
      if (wakeAt > t + WAKE_MAX_MIN * MIN) wakeAt = t + WAKE_MAX_MIN * MIN;
      if (cycling && b?.running && (b.working || b.queued)) endedAt = t; else cycling = false;
      if (held() || !b?.running || b.working || b.queued || t < nextAt() || t - lastUserAt() < USER_QUIET_MS || b.typedAgo?.() < USER_QUIET_MS || replyOwed()) return false;
      startedAt = endedAt = t;
      cycling = true;
      if (wakeAt) { wakeAt = null; save(); }
      let extra = '';
      try { extra = notice() || ''; } catch (err) { console.error('Could not check the desk files:', err.message); }
      return b.send(extra ? `${WAKE_PROMPT} ${extra}` : WAKE_PROMPT, { reason: REASON_CYCLE });
    },
    // set_next_wake: the next cycle only; after it the server's own pace returns.
    setNext(minutes) {
      if (!Number.isInteger(minutes) || minutes < WAKE_MIN_MIN || minutes > WAKE_MAX_MIN) {
        return { error: `minutes must be a whole number from ${WAKE_MIN_MIN} to ${WAKE_MAX_MIN}.` };
      }
      wakeAt = now() + minutes * MIN;
      save();
      return { at: wakeAt };
    },
  };
}
