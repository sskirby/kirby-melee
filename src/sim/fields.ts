// Lingering areas: psionic storms, flak clouds and light walls.

import { shootDown } from './projectiles.ts';
import { damage, damageShip, damageAsteroid, FIRE, FLAK } from './damage.ts';
import { isLoose } from './common.ts';
import { structures } from './platforms.ts';
import type { World } from '../sim.ts';
import { hullId, oncePerHull } from './flagship.ts';
import type { Point, Target, Wall, Zone } from '../entities.ts';

export function updateZones(world: World): void {
  for (const z of world.zones) {
    z.t -= world.dt;
    if (z.t <= 0) { z.alive = false; continue; }
    if (z.look === 'fire') { scorch(world, z); continue; }
    if (z.damage || z.shredsShots) flakHits(world, z);
    if (!z.dps) continue;
    for (const t of within(world, z)) {
      const id = hullId(t)!, acc = (z.acc[id] ?? 0) + z.dps * world.dt;
      const whole = Math.floor(acc);
      z.acc[id] = acc - whole;
      if (whole > 0) damage(world, t, whole, t.x, t.y, z.owner);
    }
  }
  world.zones = world.zones.filter((z) => z.alive);
}

/** The enemy things in this field: of a flagship, only what is nearest to its middle. */
const within = (world: World, z: Zone): Target[] => oncePerHull(world, z, world.hostileTargets(z.owner).filter((t) => world.arena.distance(z, t) <= z.radius + t.r));

/**
 * A flak cloud's shrapnel: each enemy ship, drone and rock touching it is hit
 * once for the cloud's damage, and every enemy shot in it is shot down.
 */
export function flakHits(world: World, z: Zone): void {
  if (z.damage) {
    for (const t of within(world, z)) {
      if (z.hit[hullId(t)!]) continue;
      z.hit[hullId(t)!] = true;
      damage(world, t, z.damage, t.x, t.y, z.owner, FLAK);
    }
    for (const a of world.solidAsteroids()) {
      if (!a.alive || z.hit[a.id] || world.arena.distance(z, a) > z.radius + a.r) continue;
      z.hit[a.id] = true;
      damageAsteroid(world, a, z.damage);
    }
  }
  if (z.shredsShots) {
    for (const q of world.projectiles) {
      if (isLoose(q) && q.owner.side !== z.owner.side && world.arena.distance(z, q) <= z.radius + q.r) shootDown(world, q);
    }
  }
}

/** Seconds between two burns of a ship that stays in fire, however much of it there is. */
const BURN_EVERY = 0.3;

/** The fire a hot exhaust left: it burns the enemy ships in it again and again, and each drone once. */
export function scorch(world: World, z: Zone): void {
  for (const t of within(world, z)) {
    const s = t.kind === 'part' ? t.owner : t;
    if (s.kind === 'ship') {
      if (s.burnCooldown) continue;
      s.burnCooldown = BURN_EVERY;
    } else if (z.hit[t.id]) continue;
    z.hit[t.id] = true;
    damage(world, t, z.damage, t.x, t.y, z.owner, FIRE);
  }
}

/** Distance from a body to a wall segment, across the wrap. */
export function wallDist(world: World, w: Wall, e: Point): number {
  return world.arena.distanceToSegment(e, w, w.dx, w.dy);
}

/** Seconds between two hits of a ship that flies through a wall. */
const WALL_HIT_EVERY = 0.4;

export function collideWalls(world: World): void {
  for (const w of world.walls) {
    if (!w.alive) continue;
    for (const s of world.ships) {
      if (!s.alive || s.side === w.owner.side || wallDist(world, w, s) > s.r) continue;
      w.alive = false;
      if (s.wallHitCooldown > 0) break;
      s.wallHitCooldown = WALL_HIT_EVERY;
      damageShip(world, s, w.damage, w.x, w.y);
      world.emit({ type: 'impact', x: s.x, y: s.y, color: w.color });
      break;
    }
    if (!w.alive) continue;
    for (const p of world.projectiles) {
      if (!isLoose(p) || p.owner.side === w.owner.side || wallDist(world, w, p) > p.r + 2) continue;
      w.alive = false;
      shootDown(world, p);
      break;
    }
    if (!w.alive) continue;
    for (const d of world.drones) {
      if (!d.alive || d.owner.side === w.owner.side || wallDist(world, w, d) > d.r) continue;
      w.alive = false;
      damage(world, d, w.damage, d.x, d.y, w.owner);
      break;
    }
    if (!w.alive) continue;
    for (const d of structures(world)) {
      if (!d.alive || d.side === w.owner.side || wallDist(world, w, d) > d.r) continue;
      w.alive = false;
      if (d.kind === 'part') { // (a hull flies through a wall like any other ship)
        if (d.owner.wallHitCooldown > 0) break;
        d.owner.wallHitCooldown = WALL_HIT_EVERY;
      }
      damage(world, d, w.damage, d.x, d.y, w.owner);
      break;
    }
  }
}
