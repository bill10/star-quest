// What an agent's screen says about the account and the API, read on the server's tick for Vega
// and every worker: a transient API error (529 overloaded, a dropped connection), which gets
// "continue" typed after a wait; a usage limit, which pauses Vega's wake cycles, the dispatch and
// the auto-continues until its reset time, then gets "continue"; a logout, which pauses the same and
// is told to the user, with nothing typed. Ported from Agent 007's server/auto-continue.js (the error
// line, TRANSIENT, AUTH, the echo of our own "continue") and server/billion-limit.js (the usage-limit
// wording, never a quoted one) with the reset parsing of its server/account-rotation.js retryAt, cut
// down: no account rotation, no CLI switch. Read from the live viewport only (screen.viewport()):
// what has scrolled off is over.

export const TAIL_LINES = 15;
export const CONTINUE_DELAYS_MS = [30_000, 2 * 60_000, 5 * 60_000]; // the 1st, 2nd, 3rd continue in an hour
export const MAX_CONTINUES_PER_HOUR = 3;
export const LIMIT_FALLBACK_MS = 30 * 60_000; // a limit whose reset time can't be read: look again then
const HOUR = 3600_000;
// A clock time this little gone by is the reset that just happened (the notice was read late), not tomorrow's
const JUST_PAST_MS = 2 * 60_000;

// The CLI's own error line, not prose about one: at the start of a line, past the transcript's own marks.
// Claude Code: "⎿  API Error: 529 {…overloaded_error…}", "API Error: Connection error.", "API Error: Repeated 529 Overloaded errors".
const ERROR_LINE = /^[ \t⎿●⏺■⚠✗×│]*(?:API\s*Error|stream\s*(?:disconnected|error)|unexpected\s*status|error\s*sending\s*request)\b.*$/gim;
const TRANSIENT = /\b(?:429|5\d\d)\b|overloaded|connection\s*error|fetch\s*failed|ECONNRESET|ETIMEDOUT|socket\s*hang\s*up|timed?\s*out|disconnected/i;
// A logout, anywhere on the tail: a login prompt need not sit on an error line. The status codes only on one.
const AUTH = /Please\s*run\s*\/login|OAuth\s*token\s*(?:has\s*)?(?:expired|revoked)|authentication_error|Invalid\s*API\s*key|Not\s*logged\s*in|access\s*token\s*could\s*not\s*be\s*refreshed/i;
const AUTH_STATUS = /\b40[13]\b/;
// Our own "continue" in the transcript: what came before it is answered
const ECHO = /^\s*[>›❯]\s*continue\s*$/gim;

// The usage-limit notice, as Claude Code words it: "You've hit your session limit · resets 3pm (Europe/London)",
// "5-hour limit reached ∙ resets 3pm", "Claude usage limit reached. Your limit will reset at 3pm". Whole phrases,
// never "limit" alone: Vega's screen is full of its own prose.
const LIMIT = [
  /You['’]?ve\s*hit\s*your(?!\s*fast)[\w'’ -]{0,30}?(?:limit|budget)/i,
  /You['’]?ve\s*reached\s*your\s*[\w -]{0,20}?limit/i,
  /You['’]?re\s*out\s*of\s*(?:usage\s*credits|extra\s*usage|credits)\b/i,
  /\b(?:Claude\s*usage|Usage|[\w-]+[ -]hour|weekly|session)\s*limit\s*reached/i,
];
// A notice the CLI printed, not one quoted in prose: not after a quote mark, a word and a space, or a bullet
const NOT_QUOTED = String.raw`(?<![\w,:;\-*>][ \t]+|["'“‘\`][ \t]*)`;
const unquoted = re => new RegExp(NOT_QUOTED + re.source, re.flags);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// ms the zone is ahead of UTC at instant t
function zoneOffset(zone, t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
// The wall clock (y, m, d, h, mi) in zone (an IANA name, or null for this machine's) as ms
function wallTime(zone, y, m, d, h, mi) {
  if (!zone) return new Date(y, m, d, h, mi).getTime();
  const guess = Date.UTC(y, m, d, h, mi);
  const t = guess - zoneOffset(zone, guess);
  return guess - zoneOffset(zone, t); // again at the answer, for a DST edge between
}
// Today's date in zone
function dateIn(zone, now) {
  if (!zone) { const d = new Date(now); return [d.getFullYear(), d.getMonth(), d.getDate()]; }
  const d = new Date(now + zoneOffset(zone, now));
  return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
}
const validZone = z => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; } };

// When a usage limit resets, from its notice: "resets 3pm", "resets 3:30pm (Europe/London)", "reset at 9am",
// "resets Nov 20, 9am", "resets in 2h 5m", an ISO time. A clock time already gone by is the next day's, unless it
// has only just passed. Null when it says none.
export function resetAt(text, now = Date.now()) {
  const s = String(text ?? '');
  const rel = /resets?\s+in\s+(?:(\d+)\s*d(?:ays?)?)?\s*(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?/i.exec(s);
  if (rel && (rel[1] || rel[2] || rel[3])) return now + ((+rel[1] || 0) * 1440 + (+rel[2] || 0) * 60 + (+rel[3] || 0)) * 60_000;
  const iso = /resets?\s+(?:at\s+)?(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d))/i.exec(s);
  if (iso && Date.parse(iso[1]) > now) return Date.parse(iso[1]);
  const at = /resets?\s+(?:at\s+|on\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:at\s+)?)?(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\.?(?:\s*\(([\w+\-/]+)\))?/i.exec(s);
  if (!at) return null;
  const zone = at[6] && validZone(at[6]) ? at[6] : null;
  const hour = (+at[3] % 12) + (/p/i.test(at[5]) ? 12 : 0), minute = +(at[4] || 0);
  let [y, m, d] = dateIn(zone, now);
  if (at[1]) {
    const month = MONTHS.indexOf(at[1].toLowerCase());
    if (month < 0) return null;
    let when = wallTime(zone, y, month, +at[2], hour, minute);
    if (when < now - 86_400_000) when = wallTime(zone, y + 1, month, +at[2], hour, minute); // no year: a date well past is next year's
    return when;
  }
  const today = wallTime(zone, y, m, d, hour, minute);
  // The latest such time gone by: today's, or yesterday's when today's is still to come (11:59pm read after midnight)
  const gone = today <= now ? today : wallTime(zone, y, m, d - 1, hour, minute);
  if (now - gone <= JUST_PAST_MS) return gone;
  return today > now ? today : wallTime(zone, y, m, d + 1, hour, minute);
}

// { kind: 'limit', line, until } | { kind: 'auth', line } | { kind: 'transient', line } | { kind: null }
export function classify(text, now = Date.now()) {
  const s = String(text ?? '');
  let limit = null;
  for (const re of LIMIT) {
    const m = unquoted(re).exec(s);
    if (m && (!limit || m.index > limit.index)) limit = m;
  }
  const line = [...s.matchAll(ERROR_LINE)].pop();
  const authAt = Math.max(AUTH.exec(s)?.index ?? -1, line && AUTH_STATUS.test(line[0]) ? line.index : -1);
  // A limit and a logout both on the screen: the later one is what holds it now
  if (limit && limit.index > authAt) {
    const notice = s.slice(limit.index, limit.index + 400).split(/\n[ \t]*\n/)[0].replace(/\s+/g, ' ');
    return { kind: 'limit', line: s.slice(limit.index).split('\n')[0].trim().slice(0, 160), until: resetAt(notice, now) };
  }
  if (authAt >= 0) return { kind: 'auth', line: (line && line.index <= authAt && authAt < line.index + line[0].length ? line[0] : s.slice(authAt).split('\n')[0]).trim().slice(0, 160) };
  if (line && TRANSIENT.test(line[0])) return { kind: 'transient', line: line[0].trim().slice(0, 160) };
  return { kind: null };
}

// The tail after the last "continue" typed into it
export function sinceContinue(text) {
  const s = String(text ?? '');
  const last = [...s.matchAll(ECHO)].pop();
  return last ? s.slice(last.index + last[0].length) : s;
}

// The watcher over every agent's screen. tick(agents) with each agent as { key, name, screen (viewport()),
// quietMs (since its last real output), dialog (stopped on a Claude Code dialog), type(text) -> bool (types it
// and presses Enter, now) }. onChange(): the pause or the logout changed. log(line): what it did.
export function createWatcher({ now = Date.now, onChange = () => {}, log = line => console.log(line) } = {}) {
  const continues = new Map(); // key -> { times: [ms], typedAt, spentTold }
  let paused = null;            // { until, line, keys: Set } while a usage limit holds
  let signedOut = null;         // { line, keys: [...] } while a screen says to log in again
  const resumedPast = new Map(); // key -> the limit line it was resumed past, ignored while it stays on its screen
  const look = (a, t) => {
    const lines = a.screen?.viewport?.() ?? null;
    return lines ? classify(sinceContinue(lines.slice(-TAIL_LINES).join('\n')), t) : { kind: null };
  };
  const typeContinue = a => { try { return !!a.type('continue'); } catch { return false; } };

  function tick(agents) {
    const t = now(), hits = agents.map(a => [a, look(a, t)]); // one clock reading: a reset can't fall between two
    // A limit notice left on a screen after its reset (the continue couldn't be typed) is not a new limit
    for (const [a, h] of hits) {
      if (resumedPast.has(a.key) && (h.kind !== 'limit' || h.line !== resumedPast.get(a.key))) resumedPast.delete(a.key);
      else if (resumedPast.has(a.key)) h.kind = 'stale-limit';
    }
    let changed = false;
    // A logout: every agent waits for the user, and nothing is typed
    const outs = hits.filter(([, h]) => h.kind === 'auth');
    const wasOut = !!signedOut;
    signedOut = outs.length ? { line: outs[0][1].line, keys: outs.map(([a]) => a.key) } : null;
    if (!!signedOut !== wasOut) { changed = true; log(signedOut ? `Signed out of Claude Code ("${signedOut.line}"): holding until the user signs in again.` : 'Signed in again.'); }
    // A usage limit's reset: "continue" to each agent that stopped on it and still shows it, once. The notice
    // left on a screen is then the old one, not a limit until tomorrow's 3pm.
    if (paused && t >= paused.until) {
      for (const [a, h] of hits) {
        if (h.kind !== 'limit') continue;
        resumedPast.set(a.key, h.line);
        h.kind = 'stale-limit';
        if (paused.keys.has(a.key) && !a.dialog && typeContinue(a)) log(`Usage limit reset: typed "continue" to ${a.name}.`);
      }
      paused = null;
      changed = true;
    }
    // A usage limit: everyone waits for the reset, the latest one any screen gives
    for (const [a, h] of hits.filter(([, x]) => x.kind === 'limit')) {
      const until = h.until ?? (paused?.until > t ? paused.until : t + LIMIT_FALLBACK_MS);
      if (!paused) { paused = { until, line: h.line, keys: new Set() }; changed = true; log(`Usage limit ("${h.line}"): paused until ${new Date(until).toLocaleString()}.`); }
      else if (until > paused.until) { paused.until = until; paused.line = h.line; changed = true; }
      paused.keys.add(a.key);
    }
    // A transient API error: "continue" after 30 s, 2 min, 5 min, at most 3 an hour per agent
    if (!paused && !signedOut) {
      for (const [a, h] of hits) {
        const st = continues.get(a.key) ?? { times: [], typedAt: 0, spentTold: false };
        continues.set(a.key, st);
        st.times = st.times.filter(x => t - x < HOUR);
        if (h.kind !== 'transient' || a.dialog) continue;
        if (st.typedAt && a.quietMs >= t - st.typedAt) continue; // typed, and it hasn't moved since: wait for it
        if (st.times.length >= MAX_CONTINUES_PER_HOUR) {
          if (!st.spentTold) { st.spentTold = true; log(`${a.name}: ${MAX_CONTINUES_PER_HOUR} auto-continues this hour; leaving it ("${h.line}").`); }
          continue;
        }
        if (a.quietMs < CONTINUE_DELAYS_MS[st.times.length]) continue;
        if (!typeContinue(a)) continue;
        st.times.push(t); st.typedAt = t; st.spentTold = false;
        log(`${a.name}: typed "continue" after a transient API error (${st.times.length}/${MAX_CONTINUES_PER_HOUR} this hour): "${h.line}"`);
      }
    }
    for (const m of [continues, resumedPast]) for (const k of m.keys()) if (!agents.some(a => a.key === k)) m.delete(k);
    if (changed) onChange();
  }

  return {
    tick,
    // Prompting waits: Vega's wake cycles, the dispatch, the auto-continues
    holding: () => !!(paused || signedOut),
    // For Home: { pausedUntil, limitLine, signedOut, authLine }
    state: () => ({ pausedUntil: paused?.until ?? null, limitLine: paused?.line ?? null, signedOut: !!signedOut, authLine: signedOut?.line ?? null }),
  };
}
