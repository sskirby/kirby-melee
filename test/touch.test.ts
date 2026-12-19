// The touch flight pad holds only what a keyboard player can hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { padInput, PAD_WEDGES } from '../src/touch.ts';

const at = (deg: number, dist = 50) => {
  const r = (deg * Math.PI) / 180;
  return padInput(dist * Math.sin(r), -dist * Math.cos(r), 20);
};

test('up thrusts, the sides turn, the upper diagonals do both', () => {
  assert.deepEqual(at(0), { thrust: true, left: false, right: false });
  assert.deepEqual(at(45), { thrust: true, left: false, right: true });
  assert.deepEqual(at(-45), { thrust: true, left: true, right: false });
  assert.deepEqual(at(90), { thrust: false, left: false, right: true });
  assert.deepEqual(at(-90), { thrust: false, left: true, right: false });
  assert.deepEqual(at(135), { thrust: false, left: false, right: true }); // lower diagonals only turn
});

test('the middle and straight down hold nothing', () => {
  assert.deepEqual(at(30, 10), { thrust: false, left: false, right: false });
  assert.deepEqual(at(180), { thrust: false, left: false, right: false });
  assert.deepEqual(at(-170), { thrust: false, left: false, right: false });
});

test('every spot on the pad is one of the keyboard\'s combinations, never both turns', () => {
  const seen = new Set<string>();
  for (let deg = -180; deg < 180; deg += 1) {
    for (const dist of [5, 30, 200]) {
      const f = at(deg, dist);
      assert.ok(!(f.left && f.right));
      seen.add(JSON.stringify(f));
    }
  }
  assert.equal(seen.size, 6); // nothing, thrust, left, right, thrust+left, thrust+right
});

test('the drawn arrows match the wedges they sit in', () => {
  assert.deepEqual(PAD_WEDGES.map((w) => w.deg), [-90, -45, 0, 45, 90]);
  assert.deepEqual(PAD_WEDGES[2].flight, { thrust: true, left: false, right: false });
  assert.deepEqual(PAD_WEDGES[0].flight, { thrust: false, left: true, right: false });
});
