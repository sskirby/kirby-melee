// Draws a world between its last two simulation steps. The simulation moves in
// fixed steps, and a frame rarely falls on one: drawn as of the last step, a
// fast ship would move two steps in one frame and one in the next, and stutter
// on any screen that isn't in time with them (75, 90 or 144 Hz). So the picture
// runs up to one step behind the simulation, evenly.
//
// It puts everything where it should be drawn, has the frame made, and puts it
// all back exactly, so the simulation never sees it.

import { normAngle, radians, type Radians } from './angles.ts';
import { lerp } from './curves.ts';
import { drawables } from './views/index.ts';
import type { World } from './sim.ts';

/** Whatever of a thing is drawn part-way: its place, the way it points, a flare's front and a held beam's length. */
interface Pose { x: number; y: number; angle?: Radians; front?: number; channelLength?: number }
interface Move { thing: Pose; before: Pose; now: Pose }

/** What goes further in one step than this many times the top speed has jumped (a blink, a new beam's length), and is drawn where it is now. */
const JUMP = 2;
/** The same for turning, in radians a step: a flip or a bounce, not steering. */
const FLIP = 0.5;

const copyPose = (to: Pose, { x, y, angle, front, channelLength }: Pose) => { to.x = x; to.y = y; to.angle = angle; to.front = front; to.channelLength = channelLength; };
const restore = (thing: Pose, { x, y, angle, front, channelLength }: Pose) => {
  thing.x = x; thing.y = y;
  if (angle !== undefined) thing.angle = angle;
  if (front !== undefined) thing.front = front;
  if (channelLength !== undefined) thing.channelLength = channelLength;
};

export class BetweenSteps {
  world: World;
  /** Everything as it was before the last step: the first `count` of these (the rest are spare, to be used again). */
  moves: Move[] = [];
  count = 0;
  /** The world's `loads` then: after another, these are not what came before what it holds now. */
  loads = 0;

  constructor(world: World) {
    this.world = world;
    world.beforeStep = () => this.remember();
  }

  remember(): void {
    this.count = 0;
    this.loads = this.world.loads;
    for (const thing of drawables(this.world) as Pose[]) {
      const move = this.moves[this.count++] ??= { thing, before: { x: 0, y: 0 }, now: { x: 0, y: 0 } };
      move.thing = thing;
      copyPose(move.before, thing);
    }
  }

  /** Call `draw` with the world as it was a `share` (0 to 1) of the way from the step before the last to the last. */
  draw(share: number, draw: () => void): void {
    const { world, moves } = this;
    if (share >= 1 || !this.count || this.loads !== world.loads) { draw(); return; }
    const count = this.count, { time } = world, furthest = JUMP * world.game.physics.absoluteMaxSpeed * world.dt;
    for (let i = 0; i < count; i++) { copyPose(moves[i].now, moves[i].thing); this.pose(moves[i], share, furthest); }
    world.time = time - (1 - share) * world.dt;
    try { draw(); } finally {
      world.time = time;
      for (let i = 0; i < count; i++) restore(moves[i].thing, moves[i].now);
    }
  }

  pose({ thing, before, now }: Move, share: number, furthest: number): void {
    const { arena } = this.world, dx = arena.dx(before, now), dy = arena.dy(before, now);
    // (Something that has jumped is not where it was in any other way either.)
    if (Math.hypot(dx, dy) > furthest) return;
    if (dx || dy) arena.place(thing, before.x + dx * share, before.y + dy * share);
    if (now.angle !== undefined && before.angle !== undefined) {
      const turn = normAngle(now.angle - before.angle);
      if (turn && Math.abs(turn) <= FLIP) thing.angle = radians(before.angle + turn * share);
    }
    for (const length of ['front', 'channelLength'] as const) {
      const was = before[length], is = now[length];
      if (was !== undefined && is !== undefined && Math.abs(is - was) <= furthest) thing[length] = lerp(was, is, share);
    }
  }
}
