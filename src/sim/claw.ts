// The claw on a chain (a shot with `tether`): it flies out, turns back as soon as it has caught something, at the end of its
// time or against the central body, and brings home whatever it touches on either way. A ship it catches it holds on to: the chain
// reels the two together (updateTether, ships.ts) until the hold ends, and then the claw goes home. Smaller
// things hang on to it as cargo: rocks, enemy drones, and enemy missiles and mines. (Bullets it only stops.)
// Back at the ship the claw whirls its cargo round it (`tether.spin`). What lasts all the turns is crushed at the hull
// for energy, unless the pilot presses the key again first: then the rocks fly off the way they were going.
// A power-up is the ship's as soon as the claw is back.

import { FULL_TURN, degrees, normAngle, toRadians, turnIn, turned, type Radians } from '../angles.ts';
import { speedOf, turnToward } from '../motion.ts';
import { clamp } from '../util.ts';
import { cos, hypot, sin } from '../trig.ts';
import { attachTether } from './ships.ts';
import { afflict, push } from './projectiles.ts';
import { killDrone } from './drones.ts';
import { damage, damageShip, destroyAsteroid, evades, shotBy } from './damage.ts';
import { take } from './power-ups.ts';
import { afterTurns, isLoose, isOwn } from './common.ts';
import { structures } from './platforms.ts';
import type { World } from '../sim.ts';
import type { ProjectileAbility } from '../types.ts';
import type { Asteroid, Drone, Point, PowerUp, Projectile, Ship } from '../entities.ts';

/** What a claw can carry home. */
type Cargo = Asteroid | Drone | PowerUp | Projectile;

/** How fast a claw that has caught a ship from behind slides round its hull to the side the chain pulls from. */
const SLIDE = degrees(360);
/** How fast the cargo swings out behind the claw on the way home, and how fast the chain is let out or in to its length for the spins, in units a second. */
const SETTLE = 200;
/** How fast the claw, with what it holds, turns into line with its chain when the ship has moved aside. */
const SWING = degrees(720);

const everyCargo = (world: World): Cargo[] => [...world.asteroids, ...world.drones, ...world.projectiles, ...world.powerUps];
const cargoOf = (world: World, p: Projectile): Cargo[] => everyCargo(world).filter((c) => c.alive && c.held?.by === p.id);

/** One step of a claw that is on its way home, or holds on to a ship. (On its way out it flies like any other shot.) */
export function updateClaw(world: World, p: Projectile): void {
  const o = p.owner, { arena } = world, tether = p.tether!;
  if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
  if (p.grip) {
    if (o.tether?.target === p.grip) return; // it moves with the ship: see moveClaws
    p.grip = null;
  }
  if (p.whirl) { whirlOn(world, p); return; }
  const dx = arena.dx(p, o), dy = arena.dy(p, o), d = hypot(dx, dy);
  const speed = tether.returnSpeed || p.speed;
  if (tether.spin && !p.spun && d <= Math.max(tether.spin.radius, o.r + p.r + speed * world.dt)) {
    p.spun = true;
    const cargo = cargoOf(world, p);
    for (const c of cargo) if (c.kind === 'powerUp') bringIn(world, p, c);
    if (cargo.some((c) => c.kind !== 'powerUp')) { p.whirl = { turned: 0, at: arena.bearing(o, p), radius: d }; return; }
  }
  if (d <= o.r + p.r + speed * world.dt) {
    p.alive = false;
    for (const c of cargoOf(world, p)) bringIn(world, p, c);
    return;
  }
  // Reeled in by the ship, so however fast that flies the claw gets there: not even the top speed of all things (World.integrate) holds it back.
  p.vx = o.vx + (dx / d) * speed; p.vy = o.vy + (dy / d) * speed;
  arena.shift(p, p.vx * world.dt, p.vy * world.dt);
}

/** The claw goes on round its ship, until its turns are done or it has nothing left to whirl. */
function whirlOn(world: World, p: Projectile): void {
  const spin = p.tether!.spin!, w = p.whirl!;
  w.turned += turnIn(spin.degPerSecond, world.dt);
  w.at = turned(w.at, turnIn(spin.degPerSecond, world.dt));
  w.radius += clamp(spin.radius - w.radius, -SETTLE * world.dt, SETTLE * world.dt);
  if (w.turned >= spin.turns * FULL_TURN || !cargoOf(world, p).length) p.whirl = null;
}

/** Once everything has moved: put each claw that holds a ship on its hull, each that whirls on its circle, and the cargo where its claw is. */
export function moveClaws(world: World): void {
  const { arena, dt } = world, claws = new Map<number, { p: Projectile; turn: Radians }>();
  for (const p of world.projectiles) {
    if (!p.alive || !p.tether) continue;
    if (p.grip) {
      const at = turnToward(arena.bearing(p.grip, p), arena.bearing(p.grip, p.owner), turnIn(SLIDE, dt));
      arena.placeFrom(p, p.grip, at, p.grip.r);
      p.vx = p.grip.vx; p.vy = p.grip.vy;
    } else if (p.whirl) {
      arena.placeFrom(p, p.owner, p.whirl.at, p.whirl.radius);
      Object.assign(p, whirling(world, p, p));
    }
    const was = p.angle;
    if (p.returning) p.angle = turnToward(was, arena.bearing(p.owner, p), turnIn(degrees(SWING + (p.whirl ? p.tether.spin!.degPerSecond : 0)), dt)); // the chain pulls on its back
    claws.set(p.id, { p, turn: normAngle(p.angle - was) });
  }
  const cargo = everyCargo(world).filter((c) => c.alive && c.held);
  const rows = new Map<number, [number, number]>(); // how far the cargo of each claw reaches to either side of it
  for (const { held, r } of cargo) if (held!.firm) {
    const [left, right] = rows.get(held!.by) ?? [0, 0];
    rows.set(held!.by, [Math.max(left, r + held!.y), Math.max(right, r - held!.y)]);
  }
  for (const c of cargo) {
    const claw = claws.get(c.held!.by);
    if (!claw) { delete c.held; continue; } // the claw is gone: it flies on as it was going
    const { p, turn } = claw;
    // What it met on the way home swings out behind the claw, clear of the ship, one thing beside the other.
    if (!c.held!.firm && !p.grip) {
      const step = SETTLE * dt, row = rows.get(p.id);
      let y = 0;
      if (!row) rows.set(p.id, [c.r, c.r]);
      else {
        const side = row[0] <= row[1] ? 0 : 1;
        y = (row[side] + c.r) * (side ? -1 : 1);
        row[side] += 2 * c.r;
      }
      c.held!.x += clamp(c.r - c.held!.x, 0, step);
      c.held!.y += clamp(y - c.held!.y, -step, step);
    }
    const ahead = cos(p.angle), aside = sin(p.angle);
    arena.place(c, p.x + c.held!.x * ahead - c.held!.y * aside, p.y + c.held!.x * aside + c.held!.y * ahead);
    if (c.kind === 'drone' || c.kind === 'projectile') c.angle = turned(c.angle, turn); // it is held fast, so it turns only as the claw does (AsteroidView does the same)
    Object.assign(c, p.whirl ? whirling(world, p, c) : { vx: p.vx, vy: p.vy });
    if (p.returning && !p.grip && !p.whirl && (p.spun || !p.tether!.spin) && arena.touching(c, p.owner)) bringIn(world, p, c);
  }
}

/** The velocity of something that goes round the claw's ship with it. */
function whirling(world: World, p: Projectile, at: Point): { vx: number; vy: number } {
  const o = p.owner, w = toRadians(p.tether!.spin!.degPerSecond);
  return { vx: o.vx - world.arena.dy(o, at) * w, vy: o.vy + world.arena.dx(o, at) * w };
}

/** Everything the claws touch, before any shot hits anything: ships they hold, and all the cargo in their way (the nearest claw's, if two touch it). */
export function clawsCatch(world: World, ships: Ship[]): void {
  const { arena } = world;
  const claws = world.projectiles.filter((p) => p.tether && isLoose(p) && !p.whirl && !p.spun);
  if (!claws.length) return;
  for (const p of claws) {
    if (p.returning || !arena.touching(p, world.centralBody)) continue;
    p.returning = true;
    world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  }
  for (const p of claws) {
    const at = p.returning ? undefined : structures(world).find((d) => d.alive && d.side !== p.owner.side && arena.touching(p, d));
    if (!at) continue;
    p.returning = true; // (it has no hold on something so heavy)
    damage(world, at, p.damage, p.x, p.y, p.owner, shotBy(p));
  }
  for (const c of everyCargo(world)) {
    let by: Projectile | null = null;
    for (const p of claws) {
      if (canCatch(c, p.owner.side) && arena.touching(p, c) && (!by || arena.distance(p, c) < arena.distance(by, c))) by = p;
    }
    if (by) hangOn(world, by, c);
  }
  for (const p of claws) catchShip(world, p, ships);
  for (const p of claws) if (!p.returning && cargoOf(world, p).length) p.returning = true;
}

function catchShip(world: World, p: Projectile, ships: Ship[]): void {
  const { arena } = world;
  const touched = ships.filter((s) => s.alive && s.side !== p.owner.side && !p.hits!.has(s.id) && arena.touching(p, s));
  for (const s of touched.sort((a, b) => arena.distance(p, a) - arena.distance(p, b))) {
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

/** Whether a claw of this side takes hold of it: not what is still arriving, latched on to a ship or held already, nor bolts of energy or another claw. */
function canCatch(c: Cargo, side: number): boolean {
  if (!c.alive || c.held) return false;
  if (c.kind === 'asteroid' || c.kind === 'powerUp') return c.presence === undefined;
  if (c.owner.side === side) return false;
  return c.kind === 'drone' ? !c.attached : isLoose(c) && !c.tether && (c.mass > 0 || c.shootable);
}

function hangOn(world: World, p: Projectile, c: Cargo): void {
  if (c.kind !== 'powerUp') world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  if (c.kind === 'projectile' && !c.shootable) { c.alive = false; return; } // a bullet is only stopped
  const dx = world.arena.dx(p, c), dy = world.arena.dy(p, c), ahead = cos(p.angle), aside = sin(p.angle);
  c.held = { by: p.id, side: p.owner.side, x: dx * ahead + dy * aside, y: dy * ahead - dx * aside, ...(!p.returning && { firm: true }) };
  c.vx = p.vx; c.vy = p.vy;
  if (c.kind === 'projectile' && c.orbit) c.launched = true; // a knife leaves its owner's ring for good
}

/** Its cargo is at the ship: that crushes it for energy, and nothing goes off. A power-up is the ship's. */
function bringIn(world: World, p: Projectile, c: Cargo): void {
  const s = p.owner;
  delete c.held;
  if (c.kind === 'powerUp') { take(world, c, s); return; }
  c.vx = s.vx; c.vy = s.vy; // it has stopped at the hull, so its splinters don't fly on through
  s.energy = Math.min(s.cfg.energy.max, s.energy + (p.tether!.crushEnergy ?? 0));
  if (c.kind === 'asteroid') destroyAsteroid(world, c, false);
  else if (c.kind === 'drone') killDrone(world, c, true);
  else { c.alive = false; world.emit({ type: 'impact', x: c.x, y: c.y, color: c.color }); }
}

/** The rocks that a ship's claw whirls round it, which it can let fly. */
export function whirledRocks(world: World, s: Ship, ab: ProjectileAbility): Asteroid[] {
  const claws = world.projectiles.filter((p) => p.alive && p.whirl && isOwn(p, s, ab)).map((p) => p.id);
  return claws.length ? world.asteroids.filter((a) => a.alive && a.held && claws.includes(a.held.by)) : [];
}

/** The share of their speed that rocks keep when they are let go: no loose thing passes the top speed, and all slow down alike, so that none runs into the next. */
export function letGoShare(world: World, rocks: Asteroid[]): number {
  return Math.min(1, world.game.physics.absoluteMaxSpeed / Math.max(...rocks.map(speedOf), 1));
}

/** The pilot pressed the claw's key: it lets go of the rocks it whirls, and they fly off along the circle. False if there are none. */
export function letFly(world: World, s: Ship, ab: ProjectileAbility): boolean {
  const rocks = whirledRocks(world, s, ab);
  afterTurns(world, () => {
    const share = letGoShare(world, rocks);
    for (const a of rocks) { delete a.held; a.vx *= share; a.vy *= share; }
  });
  return rocks.length > 0;
}
