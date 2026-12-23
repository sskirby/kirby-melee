// What the game's own unit tests rest on (bare-game.ts): that a break in the game's listeners shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';

test('an error in one of the game\'s listeners is not swallowed', async () => {
  const p = await openGame();
  p.game.lookedAway = () => { throw new Error('broken'); };
  assert.throws(() => p.blur(), /broken/);
});
