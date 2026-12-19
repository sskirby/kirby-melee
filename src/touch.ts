// Touch controls for phones and tablets: what the aiming stick asks for, and
// how that becomes the ordinary flight keys.
//
// The left thumb drags a stick that floats where it first lands. Its direction
// is the heading the player wants; pushed past the inner ring, it also
// thrusts. The ship still turns at its own rate: each tick the stick holds
// left or right toward that heading and lets go once the ship faces it, like
// the computer pilot does. So the simulation, replays and online play only
// ever see the keyboard's inputs. Nothing in here touches the DOM, so it also
// runs under Node for the tests.

import type { Input } from './types.ts';

/** What the stick holds: a heading to turn to (radians, world angles; null = keep turning keys off) and thrust. */
export interface Stick { aim: number | null; thrust: boolean }

/**
 * The stick for a thumb at (dx, dy) screen pixels from where it landed (y grows
 * downwards; the arena's y grows upwards). Inside `deadzone` it asks for
 * nothing, so a resting thumb neither turns nor thrusts; past `thrustAt` it thrusts.
 */
export function stickInput(dx: number, dy: number, deadzone: number, thrustAt: number): Stick {
  const d = Math.hypot(dx, dy);
  if (d < deadzone) return { aim: null, thrust: false };
  return { aim: Math.atan2(-dy, dx), thrust: d >= thrustAt };
}

/**
 * The turn key to hold this tick when the ship is `off` radians short of the
 * stick's heading (anticlockwise positive, as normAngle(target - angle) gives)
 * and one tick turns it by `step`: none once it is within half a step, so it
 * settles on the heading instead of rocking across it.
 */
export function steerToward(off: number, step: number): Pick<Input, 'left' | 'right'> {
  if (Math.abs(off) <= step / 2) return { left: false, right: false };
  return off > 0 ? { left: true, right: false } : { left: false, right: true }; // left turns anticlockwise
}
