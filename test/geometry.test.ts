// The arena's wraparound, rays, distances, closest approaches and angles (src/arena.ts, src/ray.ts,
// src/motion.ts, src/angles.ts). Rules that hold for any numbers: test/geometry-property.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../src/arena.ts';
import { Ray } from '../src/ray.ts';
import { angularRadius, fromDegrees, radians, within } from '../src/angles.ts';
import { separationAfter, speedToward, timeOfClosestApproach } from '../src/motion.ts';

test('the arena wraps: the short way between points, and positions folded back in', () => {
  const arena = new Arena(1600, 1000);
  assert.equal(arena.shortX(900), -700);
  assert.equal(arena.wrapX(810), -790);
  assert.equal(arena.wrapX(-810), 790);
  const a = { x: 700, y: 400 }, b = { x: -700, y: -400 };
  assert.equal(arena.dx(a, b), 200); // across the right edge, not 1400 back to the left
  assert.equal(arena.dy(a, b), 200);
  assert.equal(arena.distance(a, b), Math.hypot(200, 200));
  assert.ok(arena.touching({ ...a, r: 150 }, { ...b, r: 150 }));
  assert.ok(!arena.touching({ ...a, r: 100 }, { ...b, r: 100 }));
  assert.ok(arena.touching({ ...a, r: 100 }, { ...b, r: 100 }, 100));
  const p = { x: 790, y: 0 };
  arena.shift(p, 20, 0);
  assert.equal(p.x, -790);
  assert.deepEqual(arena.pointFrom({ x: 790, y: 0 }, radians(0), 20), { x: -790, y: 0 });
});

test('a ray says how far along and aside things are, and where it first touches them', () => {
  const arena = new Arena(1600, 1000);
  const ray = new Ray(arena, 0, 0, radians(0)); // straight along +x
  const rock = { x: 300, y: 40 };
  assert.equal(ray.along(rock), 300);
  assert.equal(ray.aside(rock), 40);
  assert.deepEqual(ray.pointAt(120), { x: 120, y: 0 });
  assert.equal(ray.entry(rock, 50, 500), 270);    // enters the circle 30 short of its centre
  assert.equal(ray.entry(rock, 30, 500), null);   // passes 40 to the side of a radius of 30
  assert.equal(ray.entry(rock, 50, 200), null);   // too short to reach it
  assert.equal(ray.entry({ x: 10, y: 0 }, 50, 500), 0); // starts inside it
  assert.equal(ray.entry({ x: -40, y: 0 }, 50, 500), 0); // centre behind the start, but still overlapping it
  assert.equal(ray.entry({ x: 530, y: 0 }, 50, 500), 480); // centre past the end, reaching back over it
  // Off a corner: within 50 of the end both along and aside, but 57 from the end point itself.
  assert.equal(ray.entry({ x: 540, y: 40 }, 50, 500), null);
  assert.equal(ray.entry({ x: -40, y: 40 }, 50, 500), null);
  // Across the right-hand edge: 700 is only 100 away from -800 the short way.
  assert.equal(new Ray(arena, 700, 0, radians(0)).along({ x: -700, y: 0 }), 200);
});

test('distance to a line segment is to its nearest point, ends included', () => {
  const arena = new Arena(1600, 1000);
  const start = { x: 0, y: 0 }; // a wall from (0, 0) to (100, 0)
  assert.equal(arena.distanceToSegment({ x: 50, y: 30 }, start, 100, 0), 30);
  assert.equal(arena.distanceToSegment({ x: 130, y: 40 }, start, 100, 0), 50);  // past the far end
  assert.equal(arena.distanceToSegment({ x: -30, y: -40 }, start, 100, 0), 50); // before the start
});

test('closest approach: when two things pass, how near, and how fast a gap is closing', () => {
  // A rock 100 ahead and 30 to the side, coming straight back at us at 50 a second.
  assert.equal(timeOfClosestApproach(100, 30, -50, 0), 2);
  assert.equal(separationAfter(100, 30, -50, 0, 2), 30);
  assert.ok(timeOfClosestApproach(100, 30, 50, 0) < 0);        // going away: the closest moment is past
  assert.equal(timeOfClosestApproach(100, 30, 0.5, 0), Infinity); // hardly moving relative to us
  assert.equal(speedToward(30, 40, 100, 0, 100), 30);  // only the part of our speed that points at it counts
  assert.equal(speedToward(-30, 40, 100, 0, 100), -30);
});

test('angular radius: how far off-centre you can aim and still be pointing at something', () => {
  assert.equal(angularRadius(100, 100), fromDegrees(45));
  assert.ok(angularRadius(20, 400) < angularRadius(20, 100)); // looks smaller from further away
  assert.ok(within(fromDegrees(-10), fromDegrees(15)));
  assert.ok(!within(fromDegrees(20), fromDegrees(15)));
});
