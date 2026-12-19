// Touch controls for phones and tablets: where a thumb on the flight pad
// counts as which keys.
//
// The pad is digital on purpose. It presses the same three flight keys a
// keyboard player has (thrust, left, right), in any combination a keyboard
// player can hold, and nothing finer: a touch player can thrust and turn at
// once, but never aims at an exact heading. Nothing in here touches the DOM,
// so it also runs under Node for the tests.

import type { Input } from './types.ts';

export type Flight = Pick<Input, 'thrust' | 'left' | 'right'>;

const NONE: Flight = { thrust: false, left: false, right: false };

/**
 * The flight keys held by a thumb at (dx, dy) from the pad's centre, in
 * screen pixels (y grows downwards). Inside `deadzone` nothing is held, so
 * resting the thumb in the middle coasts. Around it, 45° wedges:
 * straight up thrusts, the two upper diagonals thrust and turn, left and right
 * (and the lower diagonals) only turn, and straight down holds nothing.
 */
export function padInput(dx: number, dy: number, deadzone: number): Flight {
  if (Math.hypot(dx, dy) < deadzone) return NONE;
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI; // 0 = up, 90 = right, ±180 = down
  const a = Math.abs(deg);
  const side = deg > 0 ? 'right' : 'left';
  if (a <= 22.5) return { ...NONE, thrust: true };
  if (a <= 67.5) return { ...NONE, thrust: true, [side]: true };
  if (a <= 157.5) return { ...NONE, [side]: true };
  return NONE;
}

/** The pad's wedges, for drawing: centre angle in degrees (0 = up, clockwise) and what it holds. */
export const PAD_WEDGES: { deg: number; flight: Flight }[] = [-90, -45, 0, 45, 90].map((deg) => ({
  deg,
  flight: padInput(Math.sin((deg * Math.PI) / 180), -Math.cos((deg * Math.PI) / 180), 0),
}));
