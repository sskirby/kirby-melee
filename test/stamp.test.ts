import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whyNot } from '../tools/stamp.ts';
import type { Evidence } from '../tools/stamp.ts';

const good: Evidence = {
  prHead: 'aaaaaaaaaa', localHead: 'aaaaaaaaaa', dirty: false,
  prBody: 'Fixes the flak gun.\n\n**Verified:** fired it on two ships.',
  reviews: ['Looks nice', 'Adversarial review: 7 findings, 4 survived.'],
};

test('a commit is stamped only as it is on GitHub', () => {
  for (const stamp of ['review', 'verify'] as const) {
    assert.equal(whyNot(stamp, good), null);
    assert.match(whyNot(stamp, { ...good, dirty: true })!, /uncommitted/);
    assert.match(whyNot(stamp, { ...good, localHead: 'bbbbbbbbbb' })!, /push or pull/);
  }
});

test('a stamp needs its evidence on the PR: the posted review, or the "Verified" line', () => {
  assert.match(whyNot('review', { ...good, reviews: ['Looks nice'] })!, /Adversarial review/);
  assert.equal(whyNot('review', { ...good, prBody: '' }), null);
  assert.match(whyNot('verify', { ...good, prBody: 'Not yet verified.' })!, /Verified/);
  assert.equal(whyNot('verify', { ...good, reviews: [] }), null);
});
