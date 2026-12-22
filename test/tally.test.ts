// The running score over rematches (src/tally.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesIn, NO_TALLY, packTally, unpackTally, withResult, type Tally } from '../src/tally.ts';

const played = (winners: number[], humans: [boolean, boolean], from: Tally = NO_TALLY) => winners.reduce((t, w) => withResult(t, w, humans), from);

test('each match counts for its winner, or as a draw', () => {
  const tally = played([0, 1, 0, -1], [true, false]);
  assert.deepEqual([tally.wins, tally.draws, matchesIn(tally)], [[2, 1], 1, 4]);
  assert.equal(matchesIn(NO_TALLY), 0);
});

test('the count starts again once a seat goes from a human to the computer, or back', () => {
  const before = played([0, 0, -1], [true, false]);
  for (const humans of [[true, true], [false, false], [false, true]] as [boolean, boolean][]) {
    const after = withResult(before, 1, humans);
    assert.deepEqual([after.wins, after.draws], [[0, 1], 0]);
    assert.deepEqual(withResult(after, 1, humans).wins, [0, 2], 'and goes on from there');
  }
});

test('a tally sent online arrives as it was, and nonsense is not taken for one', () => {
  const tally = played([0, 1, 1, -1], [true, true]);
  assert.deepEqual(unpackTally(JSON.parse(JSON.stringify(packTally(tally)))), tally);
  for (const odd of [undefined, null, 'x', [], [1, 2], [1, 2, 3, 4], [1, -1, 0], [1, 0.5, 0], [1, '1', 0]]) assert.equal(unpackTally(odd), null);
});
