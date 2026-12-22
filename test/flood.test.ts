// How many messages the other browser may send (src/flood.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FloodGuard } from '../src/flood.ts';
import type { NetMessage } from '../src/protocol.ts';

/** Which message of `total`, sent `gap` milliseconds apart, is the first refused (null: none). */
function firstRefused(type: NetMessage['type'], gap: number, total = 5000): number | null {
  const guard = new FloodGuard();
  for (let i = 0; i < total; i++) if (!guard.allows(type, 1000 + i * gap)) return i;
  return null;
}

test('nothing a game sends is ever refused', () => {
  for (const type of ['in', 'feed'] as const) assert.equal(firstRefused(type, 0), null, `${type}, all at once after a freeze`);
  assert.equal(firstRefused('ping', 1000), null);
  assert.equal(firstRefused('resync', 250), null, 'worlds that drift again after every comparison, four a second');
  assert.equal(firstRefused('pick', 1000 / 60), null, 'a key held down in the picker, repeating every frame');
  assert.equal(firstRefused('view', 1000 / 120), null, 'both players doing that, as a spectator is told');
});

test('a flood is refused, and sooner the more work each message is', () => {
  assert.equal(firstRefused('mode', 0), 200);
  assert.equal(firstRefused('start', 0), 20);
  assert.equal(firstRefused('resync', 0), 100);
});
