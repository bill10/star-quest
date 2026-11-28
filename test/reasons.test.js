// Value: protects=the box's wording while Vega works on what the server started; fails_when=a reason leaks an id, a path or the prompt, a long title isn't shortened, or a stopped worker / review / routine gets the wrong line; why_new=reasons are new; seam=server/reasons.js; no_claim=the box's look (test/home-own-work.test.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewReason, stoppedReason, shortTitle, REASON_ROUTINE } from '../server/reasons.js';

test('a review names the worker and the quest, shortened; the daily routine and a stop have their own lines', () => {
  assert.equal(reviewReason({ title: 'Fix the login', worker: 'Kestrel' }), 'Reviewing Kestrel’s work on “Fix the login”');
  const long = reviewReason({ title: 'A'.repeat(80), worker: 'Kestrel' });
  assert.equal(long, `Reviewing Kestrel’s work on “${'A'.repeat(40)}…”`);
  assert.equal(reviewReason({ title: 'Daily routine', worker: 'Kestrel' }), REASON_ROUTINE);
  assert.equal(reviewReason({}), 'Reviewing a worker’s work');
  assert.equal(stoppedReason('Kestrel'), 'Looking at why Kestrel stopped');
  assert.equal(stoppedReason(), 'Looking at why a worker stopped');
  assert.equal(shortTitle('  a \n b  '), 'a b');
});
