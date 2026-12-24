// The claw on a chain (a shot with `tether`): it flies out, turns back at the end of its time or against the
// central body, and brings home whatever it touches on either way. A ship it catches it holds on to: the chain
// reels the two together (updateTether, ships.ts) until the hold ends, and then the claw goes home. Everything
// else hangs on to it as cargo, carried along as it is: rocks, enemy drones, solid enemy shots and power-ups.

import { hypot } from '../trig.ts';
import { attachTether } from './ships.ts';
import { afflict, push } from './projectiles.ts';
import { killDrone } from './drones.ts';
import { damageShip, destroyAsteroid, evades, shotBy } from './damage.ts';
import { take } from './power-ups.ts';
import { isLoose } from './common.ts';
import type { World } from '../sim.ts';
import type { Asteroid, Drone, PowerUp, Projectile, Ship } from '../entities.ts';

/** What a claw can carry home. */
export type Cargo = Asteroid | Drone | PowerUp | Projectile;

const everyCargo = (world: World): Cargo[] => [...world.asteroids, ...world.drones, ...world.projectiles, ...world.powerUps];

/** One step of a claw that is on its way home, or holds on to a ship. (On its way out it flies like any other shot.) */
export function updateClaw(world: World, p: Projectile): void {
  const o = p.owner, { arena } = world;
  if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
  if (p.grip) {
    if (o.tether?.target === p.grip) return; // it moves with the ship: see moveClaws
    p.grip = null;
  }
  const dx = arena.dx(p, o), dy = arena.dy(p, o), d = hypot(dx, dy);
  const speed = p.tether!.returnSpeed || p.speed;
  if (d <= o.r + p.r + speed * world.dt) {
    p.alive = false;
    for (const c of everyCargo(world)) if (c.alive && c.held?.by === p.id) bringIn(world, o, c);
    return;
  }
  // Reeled in by the ship, so however fast that flies the claw gets there: not even the top speed of all things (World.integrate) holds it back.
  p.vx = o.vx + (dx / d) * speed; p.vy = o.vy + (dy / d) * speed;
  arena.shift(p, p.vx * world.dt, p.vy * world.dt);
}

/** Once everything has moved: put each claw that holds a ship on its hull, and the cargo where its claw is. */
export function moveClaws(world: World): void {
  const { arena } = world, claws = new Map<number, Projectile>();
  for (const p of world.projectiles) {
    if (!p.alive || !p.tether) continue;
    claws.set(p.id, p);
    if (p.grip) {
      arena.placeFrom(p, p.grip, arena.bearing(p.grip, p.owner), p.grip.r);
      p.vx = p.grip.vx; p.vy = p.grip.vy;
    }
    if (p.grip || p.returning) p.angle = arena.bearing(p.owner, p); // the chain pulls on its back
  }
  for (const c of everyCargo(world)) {
    if (!c.held || !c.alive) continue;
    const p = claws.get(c.held.by);
    if (!p) { delete c.held; continue; } // the claw is gone: it flies on as it was going
    arena.place(c, p.x + c.held.x, p.y + c.held.y);
    c.vx = p.vx; c.vy = p.vy;
    if (arena.touching(c, p.owner)) bringIn(world, p.owner, c);
  }
}

/** Everything a claw touches: the first enemy ship, which it holds, and all the cargo in its way. */
export function clawCatches(world: World, p: Projectile, ships: Ship[]): void {
  const { arena } = world, mine = p.owner.side;
  if (!p.returning && arena.touching(p, world.centralBody)) {
    p.returning = true;
    world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  }
  for (const c of everyCargo(world)) if (canCarry(c, mine) && arena.touching(p, c)) hangOn(world, p, c);
  for (const s of ships) {
    if (!s.alive || s.side === mine || p.hits!.has(s.id) || !arena.touching(p, s)) continue;
    p.hits!.add(s.id); // once it has let go of a ship (or missed it), it doesn't catch that one again
    if (evades(world, s, p.x, p.y)) continue;
    push(s, p);
    damageShip(world, s, p.damage, p.x, p.y, null, shotBy(p));
    afflict(world, s, p);
    p.returning = true;
    if (s.crew > 0 && p.owner.alive && !p.owner.tether) { attachTether(world, p.owner, s, p.tether!); p.grip = s; }
    return;
  }
}

/** Whether a claw of this side can carry it: not what is still arriving, latched on to a ship or held already, nor bolts of energy or another claw. */
function canCarry(c: Cargo, side: number): boolean {
  if (!c.alive || c.held) return false;
  if (c.kind === 'asteroid' || c.kind === 'powerUp') return c.presence === undefined;
  if (c.owner.side === side) return false;
  return c.kind === 'drone' ? !c.attached : isLoose(c) && !c.tether && (c.mass > 0 || c.shootable);
}

function hangOn(world: World, p: Projectile, c: Cargo): void {
  c.held = { by: p.id, x: world.arena.dx(p, c), y: world.arena.dy(p, c) };
  c.vx = p.vx; c.vy = p.vy;
  if (c.kind !== 'powerUp') world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
}

/** The claw's cargo is home: the ship's crusher makes scrap of it, and nothing goes off. A power-up is the ship's. */
function bringIn(world: World, s: Ship, c: Cargo): void {
  delete c.held;
  c.vx = s.vx; c.vy = s.vy; // it has stopped at the hull, so its splinters don't fly on through
  switch (c.kind) {
    case 'asteroid': destroyAsteroid(world, c, false); break;
    case 'drone': killDrone(world, c, true); break;
    case 'powerUp': c.alive = false; take(world, c, s); break;
    case 'projectile': c.alive = false; world.emit({ type: 'impact', x: c.x, y: c.y, color: c.color }); break;
  }
}
