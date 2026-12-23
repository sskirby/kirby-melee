import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasStamp, missing, statusFor, withStamp } from '../tools/stamp.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const review = (body: string, author_association = 'OWNER') => ({ body, author_association });
const REVIEWS = [review('Looks nice'), review('Adversarial review: 7 findings, 4 survived.')];

test('a stamp counts for its own commit only, and a new one replaces it', () => {
  const body = 'Fixes the flak gun.\r\n\r\nVerified: fired it.';
  const once = withStamp(body, 'verify', A, 'Fired it\non two ships');
  assert.ok(hasStamp(once, 'verify', A));
  assert.ok(once.startsWith(`**Verified** at ${A}: Fired it on two ships\n`), 'on one line');
  assert.ok(!hasStamp(once, 'verify', B));
  assert.ok(!hasStamp(once, 'review', A));
  assert.ok(once.endsWith(body), 'the rest of the description stays as it was');
  const twice = withStamp(once, 'verify', B, 'Again');
  assert.ok(hasStamp(twice, 'verify', B));
  assert.ok(!hasStamp(twice, 'verify', A));
  assert.ok(twice.includes('Fixes the flak gun.'));
});

test('a stamp replaces no line that a person wrote', () => {
  const body = '**Verified** at 1280x720 and on a phone: it fits.';
  assert.ok(withStamp(body, 'verify', A, 'Played it').endsWith(body));
});

test('a commit is ready with both stamps and the review they speak of', () => {
  const reviewed = withStamp('', 'review', A, '4 fixed'), both = withStamp(reviewed, 'verify', A, 'Played it');
  assert.deepEqual(missing(both, A, REVIEWS), []);
  assert.equal(missing(both, B, REVIEWS).length, 2);
  assert.match(missing(reviewed, A, REVIEWS).join(), /^no "Verified" stamp/);
  assert.match(missing(both, A, [review('Looks nice')]).join(), /^no review/);
  assert.match(missing(both, A, [review('Adversarial review: fine', 'NONE')]).join(), /^no review/, 'anyone can post a review');
});

test('a commit without its stamps shows as waiting for them, not as failed', () => {
  const none = statusFor(missing('', A, []));
  assert.equal(none.state, 'pending');
  assert.match(none.description, /no review .*no "Reviewed" stamp.*no "Verified" stamp/);
  assert.ok(none.description.length <= 140, 'GitHub refuses a longer one');
  assert.equal(statusFor([]).state, 'success');
});
