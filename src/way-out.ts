// Which way to burn to get out of the central body's well, for a ship too deep in it to climb straight up.
// Gravity near the body is many times stronger than any engine, but a burn mostly along the way the
// ship is circling builds up speed, and the ship spirals out.

import { angleOf, fromDegrees, times, turned, within, normAngle, type Radians } from './angles.ts';
import { pullPerDistance } from './motion.ts';
import { statMultiplier } from './sim/ships.ts';
import { hypot } from './trig.ts';
import type { Ship, World } from './sim.ts';

/** How far to the side of straight up to burn. Of 45, 60, 75 and 90 degrees, only 60 and 75 got the slowest ships out of the biggest black hole, and 75 is nearly always the quicker. */
const SLANT = fromDegrees(75);
/** Circling slower than this (units a second), a ship can still go round either way. */
const CIRCLING = 40;

/** A way round the central body: 1 is anticlockwise, -1 clockwise. */
export type Side = 1 | -1;

export interface WayOut { heading: Radians; side: Side }

/**
 * The way out for `s`, or null if it needs none: its engine beats gravity here, or it is already moving fast enough to
 * coast to where that is so without hitting the body. `last` is the side it was sent round before, which it
 * keeps to until it is clearly circling the other way.
 */
export function wayOut(world: World, s: Ship, last?: Side): WayOut | null {
  const body = world.centralBody;
  const thrust = s.cfg.thrust * statMultiplier(s, 'thrustMultiplier');
  if (!s.alive || s.buff?.ab.ignoreGravity || !(thrust > 0)) return null;
  const dx = world.arena.dx(body, s), dy = world.arena.dy(body, s), d = hypot(dx, dy);
  if (!(d > 0) || d * pullPerDistance(world.GM, d * d, world.game.physics.gravitySoftening) <= thrust) return null;
  const spin = dx * s.vy - dy * s.vx; // distance times how fast it circles
  if (coastsClear(world.GM, d, hypot(s.vx, s.vy), spin, Math.sqrt(world.GM / thrust), dx * s.vx + dy * s.vy < 0 ? body.r + s.r : 0)) return null;
  const up = angleOf(dx, dy);
  const noseSide: Side = normAngle(s.angle - up) >= 0 ? 1 : -1;
  const side = Math.abs(spin) > CIRCLING * d ? (spin > 0 ? 1 : -1) : last ?? noseSide;
  return { heading: turned(up, times(SLANT, side)), side };
}

/**
 * How far off the way out a burn still helps. It is wide because a slow ship close in circles faster than it can turn: held
 * to 20 degrees, the slowest ship took twice as long to get out of a sun, and never left the biggest black hole.
 */
const GOOD_ENOUGH = fromDegrees(60);

/** Whether `s` points near enough the way out for a burn to help. */
export function onTheWayOut(s: Ship, way: WayOut): boolean { return within(normAngle(way.heading - s.angle), GOOD_ENOUGH); }

/** Whether something `d` out at `speed` coasts out as far as `clear` without passing nearer than `nearest` on the way (its orbit's closest and furthest points). */
function coastsClear(gm: number, d: number, speed: number, spin: number, clear: number, nearest: number): boolean {
  const energy = (speed * speed) / 2 - gm / d;
  const p = (spin * spin) / gm, e = Math.sqrt(Math.max(0, 1 + (2 * energy * p) / gm));
  const furthest = energy < 0 ? (gm / (-2 * energy)) * (1 + e) : Infinity;
  return furthest >= clear && p / (1 + e) >= nearest;
}
