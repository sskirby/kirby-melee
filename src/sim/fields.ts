// Lingering areas: psionic storm zones and light walls.

import { wrapDelta } from '../util.ts';
import { shootDown } from './projectiles.ts';
import { damage, damageShip } from './damage.ts';
import type { World } from '../sim.ts';
import type { Point, Wall } from '../entities.ts';

export function updateZones(world: World): void {
  for (const z of world.zones) {
    z.t -= world.dt;
    if (z.t <= 0) { z.alive = false; continue; }
    for (const t of world.hostileTargets(z.owner)) {
      if (world.dist(z, t) > z.radius + t.r) continue;
      const acc = (z.acc[t.id] ?? 0) + z.dps * world.dt;
      const whole = Math.floor(acc);
      z.acc[t.id] = acc - whole;
      if (whole > 0) damage(world, t, whole, t.x, t.y, z.owner);
    }
  }
  world.zones = world.zones.filter((z) => z.alive);
}

/** Distance from a body to a wall segment, across the wrap. */
export function wallDist(world: World, w: Wall, e: Point): number {
  const rx = wrapDelta(e.x - w.x, world.W), ry = wrapDelta(e.y - w.y, world.H);
  const l2 = w.dx * w.dx + w.dy * w.dy || 1;
  const k = Math.max(0, Math.min(1, (rx * w.dx + ry * w.dy) / l2));
  return Math.hypot(rx - w.dx * k, ry - w.dy * k);
}

export function collideWalls(world: World): void {
  for (const w of world.walls) {
    if (!w.alive) continue;
    for (const s of world.ships) {
      if (!s.alive || s.player === w.owner.player || wallDist(world, w, s) > s.r) continue;
      w.alive = false;
      if (s.wallHitCooldown > 0) break;
      s.wallHitCooldown = 0.4;
      damageShip(world, s, w.damage, w.x, w.y);
      world.emit({ type: 'impact', x: s.x, y: s.y, color: w.color });
      break;
    }
    if (!w.alive) continue;
    for (const p of world.projectiles) {
      if (!p.alive || p.owner.player === w.owner.player || wallDist(world, w, p) > p.r + 2) continue;
      w.alive = false;
      shootDown(world, p);
      break;
    }
    if (!w.alive) continue;
    for (const d of world.drones) {
      if (!d.alive || d.owner.player === w.owner.player || wallDist(world, w, d) > d.r) continue;
      w.alive = false;
      damage(world, d, w.damage, d.x, d.y, w.owner);
      break;
    }
  }
}
