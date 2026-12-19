// The touch aiming stick: where a thumb points, and how that becomes the keyboard's turn keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stickInput, steerToward } from '../src/touch.ts';
import { normAngle } from '../src/util.ts';

const DEG = Math.PI / 180;
/** Steer a ship at `angle` toward `target`, measuring how far off it is as Game.touchAim does. */
const steer = (angle: number, target: number, step: number) => steerToward(normAngle(target - angle), step);

test('the stick points where the thumb is (screen y down, arena y up) and thrusts past the inner ring', () => {
  assert.deepEqual(stickInput(3, 4, 10, 40), { aim: null, thrust: false }); // resting thumb
  const right = stickInput(30, 0, 10, 40);
  assert.ok(Math.abs(right.aim!) < 1e-9);
  assert.equal(right.thrust, false);
  const up = stickInput(0, -60, 10, 40);
  assert.ok(Math.abs(up.aim! - Math.PI / 2) < 1e-9);
  assert.equal(up.thrust, true);
  assert.ok(Math.abs(stickInput(-50, 50, 10, 40).aim! - -3 * Math.PI / 4) < 1e-9);
});

test('steering takes the short way round and settles on the heading without rocking', () => {
  assert.deepEqual(steer(0, 1, 0.05), { left: true, right: false });
  assert.deepEqual(steer(0, -1, 0.05), { left: false, right: true });
  assert.deepEqual(steer(3, -3, 0.05), { left: true, right: false }); // across ±π
  assert.deepEqual(steer(1, 1.02, 0.05), { left: false, right: false }); // within half a step
  for (const [from, to, rate] of [[0, 2, 240], [1, -2.5, 55], [-3, 3, 120]]) {
    const step = rate * DEG / 60;
    let a = from, turns = 0;
    for (let t = 0; t < 600; t++) {
      const k = steer(a, to, step);
      a = normAngle(a + ((k.left ? 1 : 0) - (k.right ? 1 : 0)) * step);
      if (t > 300) turns += +(k.left || k.right);
    }
    assert.ok(Math.abs(normAngle(to - a)) <= step / 2 + 1e-9, 'ends facing the heading');
    assert.equal(turns, 0, 'and stays there');
  }
});

test('it turns no faster than holding the key would', () => {
  const step = 90 * DEG / 60;
  let a = 0, ticks = 0;
  while (Math.abs(normAngle(Math.PI / 2 - a)) > step / 2) {
    const k = steer(a, Math.PI / 2, step);
    a += ((k.left ? 1 : 0) - (k.right ? 1 : 0)) * step;
    ticks++;
  }
  assert.equal(ticks, 60); // 90° at 90°/s: one second
});
