// When Home cues the character's clips (public/cues.js), from a run of renders. No browser, no Claude usage.
// protects: a smile that follows a reply, and a look away as Vega starts on your message (owner's quest, 12/17)
// fails_when: a turn that said nothing leaves a smile for some later line, a queued message's start has no look away, one sent
//   during Vega's own work gets it before Vega is on it, one send gets two, or a page opened mid-turn plays a start
// seam=public/cues.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCues, LATE_MS } from '../public/cues.js';

function rig() {
  let t = 0;
  const log = [], cue = createCues(n => log.push(n), () => t);
  const see = (mode, job = null, last = 'v1', busy = !!job) => { cue({ mode, job, busy, last }); return log.splice(0); };
  return { see, none: () => cue(null), wait: ms => { t += ms; } };
}

test('a send at rest: work at once and only once, then the smile with the reply, also one a moment late', () => {
  const r = rig();
  assert.deepEqual(r.see(''), []);
  assert.deepEqual(r.see('status'), ['work']);
  assert.deepEqual(r.see('status', 'a'), [], 'the server says so too: one look away');
  assert.deepEqual(r.see('', null, 'v2'), ['replyEnd']);
  assert.deepEqual(r.see('', null, 'v3'), []);
  r.see('status', null, 'v3'); r.see('', null, 'v3'); r.wait(500);
  assert.deepEqual(r.see('', null, 'v4'), ['replyEnd'], 'the reply just behind the end');
});

test('a turn with nothing said (a send withdrawn or failed) owes no smile to a later line, nor to the next turn', () => {
  const r = rig();
  r.see(''); r.see('status'); r.see('');
  r.wait(LATE_MS + 1);
  assert.deepEqual(r.see('', null, 'v2'), []);
  r.see('status', null, 'v2'); r.see('', null, 'v2');
  assert.deepEqual(r.see('status', null, 'v3'), ['work']);
  assert.deepEqual(r.see('', null, 'v3'), [], 'v3 came before this turn');
});

test('queued, or sent during Vega\'s own work: work when Vega gets to it', () => {
  const r = rig();
  r.see(''); r.see('status'); r.see('status', 'a');
  assert.deepEqual(r.see('status', null, 'v2'), [], 'a answered, b waits');
  assert.deepEqual(r.see('status', 'b', 'v2'), ['work']);
  assert.deepEqual(r.see('', null, 'v3'), ['replyEnd']);
  r.see('', null, 'v3', true);
  assert.deepEqual(r.see('status', null, 'v3', true), [], 'on its own work: yours waits');
  assert.deepEqual(r.see('status', 'c', 'v3'), ['work']);
});

test('a page opened, or back, mid-turn: no start, but the smile when it ends', () => {
  const r = rig();
  r.none();
  assert.deepEqual(r.see('status', 'a'), []);
  assert.deepEqual(r.see('notice'), []);
  assert.deepEqual(r.see('status', 'a'), []);
  assert.deepEqual(r.see('', null, 'v2'), ['replyEnd']);
});
