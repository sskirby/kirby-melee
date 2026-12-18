// Drones: flying, fighting, latching on, coming home and docking.

import { wrapCoord, normAngle, DEG } from '../util.ts';
import { isCloaked } from './common.ts';
import { spawnProjectile } from './projectiles.ts';
import { damageShip } from './damage.ts';
import type { World } from '../sim.ts';
import type { Drone, Ship, Target } from '../entities.ts';

/**
 * The enemy a seeker goes for: the nearest enemy ship, unless a decoy is
 * louder. Decoys count as half their real distance away.
 */
export function lureOf(world: World, owner: Ship): Target | null {
  let best: Target | null = world.enemyOf(owner);
  let bestD = best && !isCloaked(best) ? world.dist(owner, best) : Infinity;
  for (const d of world.drones) {
    if (!d.alive || d.type !== 'decoy' || d.owner.player === owner.player) continue;
    const dd = world.dist(owner, d) * 0.5;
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
    d.returning = true;
  }
  if (d.returning) { flyHome(world, d); return; }
  if (d.type === 'decoy') {
    // A decoy just coasts, falling like a ship would, for enemy seekers to chase.
    world.integrate(d, true);
    return;
  }
  if (d.type === 'boarder' && d.attached) {
    // Boarders fight through the enemy's decks, then go home with whoever is left.
    const t = d.attached;
    if (!t.alive) { killDrone(world, d, false); return; }
    d.x = wrapCoord(t.x + d.offX!, world.W);
    d.y = wrapCoord(t.y + d.offY!, world.H);
    d.vx = t.vx; d.vy = t.vy;
    d.acc += d.ab.crewPerSecond * dt;
    const whole = Math.floor(d.acc);
    if (whole > 0) { d.acc -= whole; damageShip(world, t, whole, d.x, d.y); }
    d.drain -= dt;
    if (d.drain <= 0 && t.alive) {
      d.attached = null;
      d.returning = true;
      // Push off the hull so it doesn't latch straight back on.
      const a = Math.atan2(d.offY!, d.offX!);
      d.x = wrapCoord(t.x + Math.cos(a) * (t.r + d.r + 6), world.W);
      d.y = wrapCoord(t.y + Math.sin(a) * (t.r + d.r + 6), world.H);
    }
    return;
  }

  if (d.type === 'leech' && d.attached) {
    const t = d.attached;
    if (!t.alive) { killDrone(world, d, false); return; }
    d.x = wrapCoord(t.x + d.offX!, world.W);
    d.y = wrapCoord(t.y + d.offY!, world.H);
    d.vx = t.vx; d.vy = t.vy;
    t.energy = Math.max(0, t.energy - d.ab.drainPerSecond * dt);
    d.drain -= dt;
    if (d.drain <= 0) killDrone(world, d, false);
    return;
  }

  const target = d.type === 'leech' || d.type === 'boarder' ? world.enemyOf(d.owner) : lureOf(world, d.owner);
  let heading = Math.atan2(d.vy, d.vx);
  if (target && !isCloaked(target)) {
    let tx = world.dx(d, target), ty = world.dy(d, target);
    if (d.type === 'fighter') {
      // Circle the target at a short distance rather than ramming it.
      const dist = Math.hypot(tx, ty);
      const orbit = 110 + target.r;
      if (dist < orbit * 1.5) { const s = d.side; const nx = -ty * s, ny = tx * s; tx = nx; ty = ny; }
    }
    const want = Math.atan2(ty, tx);
    const maxTurn = d.ab.turnRate * DEG * dt;
    heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(want - heading)));

    if (d.type === 'fighter') {
      d.fireCd -= dt;
      const ax = world.dx(d, target), ay = world.dy(d, target);
      const aim = Math.atan2(ay, ax);
      if (d.fireCd <= 0 && Math.hypot(ax, ay) < 320) {
        d.fireCd = d.ab.fireCooldown;
        spawnProjectile(world, d.owner, {
          x: d.x, y: d.y, angle: aim, speed: 600, vx: d.vx, vy: d.vy,
          ab: { damage: d.ab.damage, radius: 2.5, lifetime: 0.6, color: d.ab.color, look: 'bolt', gravity: false, mass: 0 },
          noFriendly: true,
        });
      }
    }
  }
  d.vx = Math.cos(heading) * d.ab.speed;
  d.vy = Math.sin(heading) * d.ab.speed;
  d.angle = heading;
  world.integrate(d, false);
}

/** Head back to the mothership and dock on contact, returning the crew aboard. */
export function flyHome(world: World, d: Drone): void {
  const home = d.owner, dt = world.dt;
  const tx = world.dx(d, home), ty = world.dy(d, home);
  if (Math.hypot(tx, ty) < d.r + home.r + 4) { dock(world, d); return; }
  let heading = Math.atan2(d.vy, d.vx);
  const maxTurn = d.ab.turnRate * DEG * dt;
  heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(Math.atan2(ty, tx) - heading)));
  // Fast enough to catch a mothership that is running away.
  const speed = Math.max(d.ab.speed, Math.hypot(home.vx, home.vy) * 1.3);
  d.vx = Math.cos(heading) * speed;
  d.vy = Math.sin(heading) * speed;
  d.angle = heading;
  world.integrate(d, false);
}

export function dock(world: World, d: Drone): void {
  const s = d.owner;
  const crew = Math.max(0, Math.round(d.crew));
  s.crew = Math.min(s.crewMax, s.crew + crew);
  d.alive = false;
  world.emit({ type: 'dock', id: s.id, x: d.x, y: d.y, crew, color: d.color });
}

export function killDrone(world: World, d: Drone, violent: boolean): void {
  d.alive = false;
  world.emit({ type: violent ? 'explosion' : 'fizzle', x: d.x, y: d.y, size: 20, color: d.color, debris: true, what: 'drone' });
}
