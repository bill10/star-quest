// What agents' screens say about the API and the account (server/agent-watch.js): recorded-like Claude Code
// screens classified, usage-limit reset times read, and the watcher on fake agents with a moved clock:
// auto-continue's waits and its hourly cap, a usage limit's pause and its continue at the reset, a logout
// that holds everything and types nothing. No Claude usage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, resetAt, sinceContinue, createWatcher, CONTINUE_DELAYS_MS, MAX_CONTINUES_PER_HOUR, LIMIT_FALLBACK_MS } from '../server/agent-watch.js';

// Screens as Claude Code 2.1.3xx draws them (the live viewport, as plain lines)
const OVERLOADED = [
  '⏺ Reading the login code',
  '',
  '⏺ Read(src/login.js)',
  '  ⎿  Read 120 lines',
  '  ⎿  API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_011"}',
  '',
  '─'.repeat(120),
  '> ',
  '─'.repeat(120),
  '  ⏵⏵ bypass permissions on (shift+tab to cycle)',
];
const CONNECTION = ['⏺ Running the tests', '  ⎿  API Error: Connection error.', '', '> '];
const LIMIT = [
  '⏺ Running the tests',
  "  ⎿  You've hit your session limit · resets 3pm (Europe/London)",
  '     /upgrade to increase your usage limit.',
  '',
  '> ',
];
const LOGGED_OUT = ['⏺ Reading the code', '  ⎿  API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}} · Please run /login', '', '> '];
const PROSE = [
  '⏺ The worker hit "API Error: 529" earlier and Claude Code said "You\'ve hit your session limit". Both are fine now.',
  '  If you see Please run /login in its screen, tell the user.',
];

test('classify: an overloaded or dropped API call is transient; a usage limit and a logout are not; prose about them is nothing', () => {
  const t = Date.UTC(2026, 10, 15, 10);
  assert.deepEqual(classify(OVERLOADED.join('\n'), t), { kind: 'transient', line: OVERLOADED[4].trim().slice(0, 160) });
  assert.equal(classify(CONNECTION.join('\n')).kind, 'transient');
  assert.equal(classify('  ⎿  API Error: Repeated 529 Overloaded errors').kind, 'transient');
  const lim = classify(LIMIT.join('\n'), t);
  assert.equal(lim.kind, 'limit');
  assert.match(lim.line, /session limit · resets 3pm/);
  assert.equal(new Date(lim.until).toISOString(), '2026-11-15T15:00:00.000Z', '3pm in London, today');
  assert.equal(classify(LOGGED_OUT.join('\n')).kind, 'auth');
  assert.equal(classify('  Not logged in · Please run /login').kind, 'auth');
  assert.equal(classify(PROSE.slice(0, 1).join('\n')).kind, null, 'a quoted limit, and an error mid-sentence, are prose');
  assert.equal(classify('⏺ All done. The tests pass.').kind, null);
  assert.equal(classify('  ⎿  API Error: 400 {"type":"error","error":{"type":"invalid_request_error"}}').kind, null, 'a bad request is not worth a continue');
});

test('sinceContinue: what came before our own continue is answered', () => {
  const after = [...OVERLOADED.slice(0, 6), '> continue', '', '⏺ Carrying on with the login code'].join('\n');
  assert.equal(classify(sinceContinue(after)).kind, null);
  assert.equal(classify(sinceContinue([after, '  ⎿  API Error: 529 overloaded'].join('\n'))).kind, 'transient');
});

test('resetAt around midnight: a time gone by is the next day\'s, across a month and a year', () => {
  const at = (...a) => new Date(...a).getTime();
  assert.equal(resetAt('resets 11:30pm', at(2026, 10, 15, 23, 29)), at(2026, 10, 15, 23, 30));
  assert.equal(resetAt('resets 11:30pm', at(2026, 10, 15, 23, 45)), at(2026, 10, 16, 23, 30));
  assert.equal(resetAt('resets 12am', at(2026, 10, 15, 23, 59)), at(2026, 10, 16, 0, 0));
  assert.equal(resetAt('resets 12:30am', at(2026, 10, 16, 0, 10)), at(2026, 10, 16, 0, 30));
  assert.equal(resetAt('resets 12am', at(2026, 10, 30, 23, 59)), at(2026, 11, 1, 0, 0));
  assert.equal(resetAt('resets 1am', at(2026, 11, 31, 23, 59)), at(2027, 0, 1, 1, 0));
  assert.equal(resetAt('resets 12am (Europe/London)', Date.UTC(2026, 10, 15, 23, 59)), Date.UTC(2026, 10, 16, 0, 0));
});

test('resetAt: a clock time only just gone by is that reset, not the next day\'s', () => {
  const at = (...a) => new Date(...a).getTime();
  assert.equal(resetAt('resets 3pm', at(2026, 10, 15, 15, 0, 3)), at(2026, 10, 15, 15, 0));
  assert.equal(resetAt('resets 11:59pm', at(2026, 10, 16, 0, 0, 30)), at(2026, 10, 15, 23, 59));
  assert.equal(resetAt('resets 3pm', at(2026, 10, 15, 15, 3)), at(2026, 10, 16, 15, 0));
});

test('a reset passing during a tick does not push the pause to the next day', () => {
  const reset = new Date(2026, 10, 15, 15, 0).getTime();
  let t = reset - 10 * 60_000, step = 0;
  const typed = [];
  const w = createWatcher({ now: () => { const at = t; t += step; return at; }, log: () => {} });
  const agent = { key: 'a', name: 'A', screen: { viewport: () => ["  ⎿  You've hit your session limit · resets 3pm"] }, quietMs: 0, type: x => (typed.push(x), true) };
  w.tick([agent]);
  t = reset - 1; step = 5 * 60_000; // any second reading of the clock is well past the reset
  w.tick([agent]);
  assert.equal(w.state().pausedUntil, reset);
  t = reset; step = 0;
  w.tick([agent]);
  assert.equal(w.state().pausedUntil, null);
  assert.deepEqual(typed, ['continue']);
});

test('resetAt: clock times (local or in a named zone, tomorrow once past), dates, relative and ISO times', () => {
  const now = new Date(2026, 10, 15, 10, 0).getTime(); // 10:00 here
  assert.equal(resetAt('resets 3pm', now), new Date(2026, 10, 15, 15, 0).getTime());
  assert.equal(resetAt('resets 3:30 pm', now), new Date(2026, 10, 15, 15, 30).getTime());
  assert.equal(resetAt('Your limit will reset at 9am', now), new Date(2026, 10, 16, 9, 0).getTime(), '9am has gone by: tomorrow');
  assert.equal(resetAt('resets 12am', now), new Date(2026, 10, 16, 0, 0).getTime());
  assert.equal(resetAt('resets Nov 20, 9am', now), new Date(2026, 10, 20, 9, 0).getTime());
  assert.equal(resetAt('resets in 2h 5m', now), now + 125 * 60_000);
  assert.equal(resetAt('resets 2026-11-16T18:00:00Z', now), Date.UTC(2026, 10, 16, 18));
  const utc = Date.UTC(2026, 10, 15, 20); // 3pm in New York is 20:00 UTC in November
  assert.equal(resetAt('resets 3pm (America/New_York)', Date.UTC(2026, 10, 15, 12)), utc);
  assert.equal(resetAt('resets 3pm (Not/AZone)', now), new Date(2026, 10, 15, 15, 0).getTime(), 'an unknown zone: this machine\'s');
  assert.equal(resetAt("You've hit your session limit", now), null);
});

// A fake agent: its screen's lines, how long it has been quiet, and what was typed into it
function agent(key, lines, quietMs = 0) {
  const a = { key, name: key, lines, quietMs, dialog: false, typed: [], ok: true };
  a.screen = { viewport: () => a.lines };
  a.type = text => { if (!a.ok) return false; a.typed.push(text); return true; };
  return a;
}
function watcher(t0 = Date.UTC(2026, 10, 15, 10)) {
  const clock = { t: t0 }, logs = [];
  let changes = 0;
  const w = createWatcher({ now: () => clock.t, onChange: () => changes++, log: l => logs.push(l) });
  return { w, clock, logs, changes: () => changes };
}

test('auto-continue: after 30 s, 2 min and 5 min of quiet, three an hour at most, and only once per error', () => {
  const { w, clock, logs } = watcher();
  const a = agent('Moth', [...OVERLOADED], 0);
  const wait = ms => { clock.t += ms; a.quietMs += ms; w.tick([a]); };
  // It errs again after our continue: the screen moves, then goes quiet
  const again = n => { clock.t += 1000; a.lines = [...a.lines, '> continue', `  ⎿  API Error: 529 overloaded (${n})`]; a.quietMs = 0; wait(1000); };
  wait(10_000);
  assert.deepEqual(a.typed, [], 'not before 30 s');
  wait(CONTINUE_DELAYS_MS[0] - 10_000);
  assert.deepEqual(a.typed, ['continue']);
  wait(10 * 60_000);
  assert.equal(a.typed.length, 1, 'typed, and it has not moved since: no second continue');
  again(2);
  wait(CONTINUE_DELAYS_MS[0]);
  assert.equal(a.typed.length, 1, 'the second waits 2 minutes');
  wait(CONTINUE_DELAYS_MS[1] - CONTINUE_DELAYS_MS[0]);
  assert.equal(a.typed.length, 2);
  again(3);
  wait(CONTINUE_DELAYS_MS[1]);
  assert.equal(a.typed.length, 2, 'the third waits 5 minutes');
  wait(CONTINUE_DELAYS_MS[2] - CONTINUE_DELAYS_MS[1]);
  assert.equal(a.typed.length, 3);
  again(4);
  wait(10 * 60_000);
  assert.equal(a.typed.length, MAX_CONTINUES_PER_HOUR, 'a fourth in the hour is not typed');
  assert.match(logs.at(-1), /3 auto-continues this hour/);
  wait(3600_000);
  assert.equal(a.typed.length, 4, 'an hour on, the budget is back');
});

test('auto-continue: never over a dialog, and per agent, Billion included', () => {
  const { w } = watcher();
  const billion = agent('billion', [...CONNECTION], 60_000), moth = agent('Moth', [...OVERLOADED], 60_000), fine = agent('Wren', ['⏺ Done.', '> '], 60_000);
  moth.dialog = true;
  w.tick([billion, moth, fine]);
  assert.deepEqual([billion.typed, moth.typed, fine.typed], [['continue'], [], []]);
});

test('usage limit: everyone holds until its reset, then the agents that stopped on it get continue, once', () => {
  const { w, clock, changes } = watcher(Date.UTC(2026, 10, 15, 10));
  const moth = agent('Moth', [...LIMIT], 60_000), billion = agent('billion', [...OVERLOADED], 60_000);
  w.tick([moth, billion]);
  assert.equal(w.holding(), true);
  assert.equal(changes(), 1);
  assert.deepEqual(w.state(), { pausedUntil: Date.UTC(2026, 10, 15, 15), limitLine: LIMIT[1].replace(/^\s*⎿\s*/, ''), signedOut: false, authLine: null });
  assert.deepEqual(billion.typed, [], 'no auto-continue during the pause');
  clock.t = Date.UTC(2026, 10, 15, 14, 59);
  w.tick([moth, billion]);
  assert.deepEqual(moth.typed, []);
  clock.t = Date.UTC(2026, 10, 15, 15, 0);
  w.tick([moth, billion]);
  assert.deepEqual(moth.typed, ['continue'], 'reset: continue');
  assert.equal(w.holding(), false);
  assert.equal(changes(), 2);
  moth.ok = false; // its continue didn't show yet: the old notice is still on the screen
  clock.t += 10_000;
  w.tick([moth]);
  assert.equal(w.holding(), false, 'the old notice is not a new limit until tomorrow');
  // A new limit after our continue pauses again
  moth.lines = [...LIMIT, '> continue', "  ⎿  You've hit your weekly limit · resets Nov 20, 9am"];
  w.tick([moth]);
  assert.equal(w.holding(), true);
  assert.equal(new Date(w.state().pausedUntil).getDate(), 20);
});

test('usage limit with no reset time: looked at again after a while', () => {
  const { w, clock } = watcher();
  w.tick([agent('Moth', ['  ⎿  Claude usage limit reached.', '> '])]);
  assert.equal(w.state().pausedUntil, clock.t + LIMIT_FALLBACK_MS);
});

test('logout: held and told, nothing typed, cleared once no screen says it', () => {
  const { w, changes, logs } = watcher();
  const moth = agent('Moth', [...LOGGED_OUT], 600_000), billion = agent('billion', [...OVERLOADED], 600_000);
  w.tick([moth, billion]);
  assert.equal(w.holding(), true);
  assert.equal(w.state().signedOut, true);
  assert.match(w.state().authLine, /401/);
  assert.deepEqual([moth.typed, billion.typed], [[], []], 'nothing is typed while signed out');
  assert.match(logs[0], /Signed out/);
  moth.lines = ['> /login', 'Login successful.', '> '];
  w.tick([moth, billion]);
  assert.equal(w.holding(), false);
  assert.equal(changes(), 2);
  assert.deepEqual(billion.typed, ['continue'], 'and the overloaded one is continued after all');
});
