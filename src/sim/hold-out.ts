// Battles that a side wins by lasting: enemies keep coming in through gates, and when the time is up those that are left
// fly off (WorldOptions.holdOut). And a side that gives up any fight (`retreat`). Beating them all before that wins too, as anywhere, unless it is `toTheEnd`.

import { SIZE } from './gates.ts';
import type { World } from '../sim.ts';
import type { Ship } from '../entities.ts';

/** Which side has to last, and for how many seconds: also with no enemy left, if it goes on `toTheEnd`. */
export interface HoldOut { side: number; seconds: number; toTheEnd?: boolean }

/** Is the fight decided: only one side is left, or it has lasted? With a convoy, once nobody is left to stop that, or it is through. */
export function isDecided(world: World): boolean {
  const left = world.sidesLeft(), { holdOut, held } = world;
  if (world.retreated !== null) return true;
  if (world.convoys.length) return held || !left.includes(world.tasked!);
  return held || (left.length <= 1 && !(holdOut?.toTheEnd && left[0] === holdOut.side));
}

/** How many seconds there are still to last, or null if that is not what the fight is about, or it is over. */
export const secondsToHold = ({ holdOut, held, time, endTimer }: Pick<World, 'holdOut' | 'held' | 'time' | 'endTimer'>): number | null =>
  (!holdOut || held || endTimer !== null ? null : Math.max(0, holdOut.seconds - time));

/** One step of it: once the time is up, and somebody has lasted, their enemies leave, each through a gate that closes behind it. */
export function updateHoldOut(world: World): void {
  const { holdOut } = world;
  if (!holdOut || world.retreated !== null || secondsToHold(world) !== 0 || !world.sidesLeft().includes(holdOut.side)) return;
  flyOff(world, holdOut.side);
}

/** This side has done what it came for, and the ships of the others leave. */
export function flyOff(world: World, side: number): void {
  world.held = true;
  flyAway(world, (s) => s.side !== side);
}

/** This side gives up the fight: its ships leave as they are, and none of its others come in. */
export function retreat(world: World, side: number): boolean {
  if (world.endTimer !== null) return false;
  world.retreated = side;
  world.endTimer = world.game.match.endDelay;
  flyAway(world, (s) => s.side === side);
  return true;
}

/** These ships leave, each through a gate that closes behind it. */
function flyAway(world: World, who: (s: Ship) => boolean): void {
  for (const s of world.ships) {
    if (!s.alive || !who(s)) continue;
    s.alive = false;
    s.left = true;
    world.add(world.gates, { id: world.nextId++, kind: 'gate', player: s.player, x: s.x, y: s.y, r: s.r * SIZE, t: 0 });
    world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
  }
}
