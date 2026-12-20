// How things move: speed, heading, steering and gravity's falloff, as named
// pieces the simulation's steps are written with. Pure numbers in, numbers out
// (or one body changed in place); nothing here allocates.

import { clamp } from './util.ts';
import { angleOf, normAngle, radians, type Radians } from './angles.ts';
import type { Moving } from './entities.ts';

/** How fast a body is going. */
export function speedOf(e: Moving): number { return Math.hypot(e.vx, e.vy); }

/** The direction a body is travelling in (not where its nose points). */
export function courseOf(e: Moving): Radians { return angleOf(e.vx, e.vy); }

/** Send a body off in `heading` at `speed`, replacing whatever velocity it had. */
export function setCourse(e: Moving, heading: Radians, speed: number): void {
  e.vx = Math.cos(heading) * speed;
  e.vy = Math.sin(heading) * speed;
}

/** Slow a body down to `cap` if it is going faster, keeping its direction. */
export function limitSpeed(e: Moving, cap: number): void {
  const speed = speedOf(e);
  if (speed > cap) { e.vx *= cap / speed; e.vy *= cap / speed; }
}

/** `heading` turned toward `want` the short way round, by at most `maxTurn`. */
export function turnToward(heading: Radians, want: Radians, maxTurn: Radians): Radians {
  return radians(heading + clamp(normAngle(want - heading), -maxTurn, maxTurn));
}

/**
 * Inverse-square pull, softened so it stays finite at the centre. Multiply the
 * offset to the mass by this to get the acceleration toward it.
 */
export function pullPerDistance(gm: number, distanceSquared: number, softening: number): number {
  const s2 = distanceSquared + softening * softening;
  return gm / (s2 * Math.sqrt(s2));
}
