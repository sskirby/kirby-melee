import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasStamp, missing, withStamp } from '../tools/stamp.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const REVIEWS = ['Looks nice', 'Adversarial review: 7 findings, 4 survived.'];

test('a stamp counts for its own commit only, and a new one replaces it', () => {
  const body = 'Fixes the flak gun.\r\n\r\nVerified: fired it.';
  const once = withStamp(body, 'verify', A, 'Fired it\non two ships');
  assert.ok(hasStamp(once, 'verify', A));
  assert.ok(!hasStamp(once, 'verify', B));
  assert.ok(!hasStamp(once, 'review', A));
  assert.ok(once.endsWith(body), 'the rest of the description stays as it was');
  const twice = withStamp(once, 'verify', B, 'Again');
  assert.ok(hasStamp(twice, 'verify', B));
  assert.ok(!hasStamp(twice, 'verify', A));
  assert.ok(twice.includes('Fixes the flak gun.'));
});

test('a commit is ready with both stamps and the review they speak of', () => {
  const reviewed = withStamp('', 'review', A, '4 fixed'), both = withStamp(reviewed, 'verify', A, 'Played it');
  assert.deepEqual(missing(both, A, REVIEWS), []);
  assert.equal(missing(both, B, REVIEWS).length, 2);
  assert.match(missing(reviewed, A, REVIEWS).join(), /^no "Verified" stamp/);
  assert.match(missing(both, A, ['Looks nice']).join(), /^no review/);
});
