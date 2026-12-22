// Drones: flying, fighting, latching on, coming home and docking.

import { angleOf, turnIn } from '../angles.ts';
import { aimAgainstDrift, courseOf, setCourse, speedOf, turnToward } from '../motion.ts';
import { isCloaked } from './common.ts';
import { spawnProjectile } from './projectiles.ts';
import { damageShip } from './damage.ts';
import { hypot } from '../trig.ts';
import type { World } from '../sim.ts';
import type { Drone, Point, Ship, Target } from '../entities.ts';

/** How fast a fighter's bolt leaves it, on top of the fighter's own speed. */
const FIGHTER_BOLT_SPEED = 600;

/**
 * The enemy a seeker goes for: the enemy ship nearest to it, unless a decoy
 * is louder. Decoys count as half their real distance away. Distances are
 * measured from `from`: the seeker itself (a homing shot, a fighter), or the
 * `owner` ship when it is the pilot choosing where to aim.
 */
export function lureOf(world: World, owner: Ship, from: Point = owner): Target | null {
  let best: Target | null = world.enemyOf(owner, from);
  let bestD = best && !isCloaked(best) ? world.arena.distance(from, best) : Infinity;
  for (const d of world.drones) {
    if (!d.alive || d.type !== 'decoy' || d.owner.player === owner.player) continue;
    const dd = world.arena.distance(from, d) * 0.5;
    if (dd < bestD) { bestD = dd; best = d; }
  }
  return best;
}

export function updateDrone(world: World, d: Drone): void {
  const dt = world.dt;
  d.life -= dt;
  if (!d.owner.alive) { killDrone(world, d, false); return; }
  if (d.life <= 0) {
    // Crewed drones fly home when their time is up; the rest just expire.
    if (!d.ab.crewFromShip) { killDrone(world, d, false); return; }
    if (d.attached) goHome(world, d, d.attached);
    d.returning = true;
  }
  if (d.returning) { flyHome(world, d); return; }
  if (d.type === 'decoy') {
    // A decoy just coasts, falling like a ship would, for enemy seekers to chase.
    world.integrate(d, true);
    return;
  }
  if (d.attached && (d.type === 'boarder' || d.type === 'leech')) {
    if (d.type === 'boarder') board(world, d, d.attached);
    else if (!d.attached.alive) killDrone(world, d, false);
    else leech(world, d, d.attached);
    return;
  }
  fly(world, d);
}

/** Stay where it latched on to the hull, moving with the ship. */
function ride(world: World, d: Drone, t: Ship): void {
  world.arena.place(d, t.x + d.offX!, t.y + d.offY!);
  d.vx = t.vx; d.vy = t.vy;
}

/** A latched boarder fights through the enemy's decks, then goes home with whoever is left (at once, if the ship blows up). */
function board(world: World, d: Drone, t: Ship): void {
  if (!t.alive) { goHome(world, d, t); return; }
  const dt = world.dt;
  ride(world, d, t);
  d.acc += d.ab.crewPerSecond * dt;
  const whole = Math.floor(d.acc);
  if (whole > 0) { d.acc -= whole; damageShip(world, t, whole, d.x, d.y); }
  d.drain -= dt;
  if (d.drain <= 0) goHome(world, d, t);
}

function goHome(world: World, d: Drone, t: Ship): void {
  letGo(world, d, t);
  d.returning = true;
}

/** Come off the hull it latched on to, and push clear so it isn't still touching it. */
function letGo(world: World, d: Drone, t: Ship): void {
  d.attached = null;
  world.arena.placeFrom(d, t, angleOf(d.offX!, d.offY!), t.r + d.r + 6);
}

/** A latched leech drains the enemy's energy until its time runs out. */
function leech(world: World, d: Drone, t: Ship): void {
  ride(world, d, t);
  t.energy = Math.max(0, t.energy - d.ab.drainPerSecond * world.dt);
  d.drain -= world.dt;
  if (d.drain <= 0) killDrone(world, d, false);
}

/** Free flight: steer for the target (a fighter circles it and shoots), at the drone's own speed. */
function fly(world: World, d: Drone): void {
  const dt = world.dt;
  const target = d.type === 'leech' || d.type === 'boarder' ? world.enemyOf(d.owner, d) : lureOf(world, d.owner, d);
  let heading = courseOf(d);
  if (target && !isCloaked(target)) {
    let tx = world.arena.dx(d, target), ty = world.arena.dy(d, target);
    if (d.type === 'fighter') {
      // Circle the target at a short distance rather than ramming it.
      const dist = hypot(tx, ty);
      const orbit = 110 + target.r;
      if (dist < orbit * 1.5) { const s = d.side; const nx = -ty * s, ny = tx * s; tx = nx; ty = ny; }
    }
    heading = turnToward(heading, angleOf(tx, ty), turnIn(d.ab.turnRate, dt));

    if (d.type === 'fighter') {
      d.fireCd -= dt;
      const ax = world.arena.dx(d, target), ay = world.arena.dy(d, target);
      if (d.fireCd <= 0 && hypot(ax, ay) < 320) {
        d.fireCd = d.ab.fireCooldown;
        spawnProjectile(world, d.owner, {
          x: d.x, y: d.y, angle: aimAgainstDrift(ax, ay, d.vx, d.vy, FIGHTER_BOLT_SPEED), speed: FIGHTER_BOLT_SPEED, vx: d.vx, vy: d.vy,
          ab: { damage: d.ab.damage, radius: 2.5, lifetime: 0.6, color: d.ab.color, look: 'bolt', gravity: false, mass: 0 },
          noFriendly: true,
        });
      }
    }
  }
  setCourse(d, heading, d.ab.speed);
  d.angle = heading;
  world.integrate(d, false);
}

/** Head back to the mothership and dock on contact, returning the crew that came off a ship. */
export function flyHome(world: World, d: Drone): void {
  const home = d.owner, dt = world.dt;
  const tx = world.arena.dx(d, home), ty = world.arena.dy(d, home);
  if (hypot(tx, ty) < d.r + home.r + 4) { dock(world, d); return; }
  const heading = turnToward(courseOf(d), angleOf(tx, ty), turnIn(d.ab.turnRate, dt));
  // Fast enough to catch a mothership that is running away.
  setCourse(d, heading, Math.max(d.ab.speed, speedOf(home) * 1.3));
  d.angle = heading;
  world.integrate(d, false);
}

export function dock(world: World, d: Drone): void {
  const s = d.owner;
  const crew = d.ab.crewFromShip ? Math.max(0, Math.round(d.crew)) : 0;
  s.crew = Math.min(s.crewMax, s.crew + crew);
  d.alive = false;
  world.emit({ type: 'dock', id: s.id, x: d.x, y: d.y, crew, color: d.color });
}

export function killDrone(world: World, d: Drone, violent: boolean): void {
  d.alive = false;
  world.emit({ type: violent ? 'explosion' : 'fizzle', x: d.x, y: d.y, size: 20, color: d.color, debris: true, what: 'drone' });
}
