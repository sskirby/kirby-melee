// Hit-scan beams: what a beam hits along its line, chain arcs, and auto-aim.

import { isCloaked, type BeamSpec, type BeamTarget } from './common.ts';
import { beamReach } from '../beam-shape.ts';
import { applyStatus } from './ships.ts';
import { shootDown } from './projectiles.ts';
import { evades, damage, damageAsteroid, BEAM } from './damage.ts';
import { angleOf, type Radians } from '../angles.ts';
import type { World } from '../sim.ts';
import type { BeamAbility } from '../types.ts';
import type { Asteroid, Drone, Point, Projectile, Ship, Target } from '../entities.ts';

/**
 * Hit-scan along `angle`; returns how far the beam reached.
 * opts: hitSet (a sweeping beam hits each target once), visualDuration,
 * mult (damage multiplier), width, emit (false for held beams, drawn by the renderer).
 */
export function fireBeam(
  world: World,
  s: Ship, ab: BeamSpec, angle: Radians,
  { hitSet = null, visualDuration = null, mult = 1, width = null, emit = true, allShots = false }:
    { hitSet?: Set<number> | null; visualDuration?: number | null; mult?: number; width?: number | null; emit?: boolean; allShots?: boolean } = {},
): number {
  const dirx = Math.cos(angle), diry = Math.sin(angle);
  const ox = s.x + dirx * s.r, oy = s.y + diry * s.r;
  const origin = { x: ox, y: oy };
  const hits: { t: BeamTarget; at: number }[] = [];
  let stopT = ab.range;
  const targets: BeamTarget[] = [world.planet, ...world.hostileTargets(s), ...world.asteroids, ...world.projectiles.filter((p) => (p.shootable || allShots) && p.owner.player !== s.player)];
  let first: Target | Asteroid | null = null; // the first thing the beam hurt, where a chain beam arcs on from
  const drawn = width ?? ab.width ?? 3;
  for (const t of targets) {
    if (t.kind !== 'planet' && !t.alive) continue;
    const rx = world.arena.dx(origin, t), ry = world.arena.dy(origin, t);
    const along = rx * dirx + ry * diry;
    // A wide beam (a writhing tendril) hurts whatever its drawn band touches; only its line stops on the planet.
    const r = t.r + (t.kind === 'planet' ? 0 : beamReach(ab.look, drawn, along, ab.range));
    if (along < -r || along > ab.range + r) continue;
    const perp = Math.abs(rx * diry - ry * dirx);
    if (perp > r) continue;
    hits.push({ t, at: Math.max(0, along - Math.sqrt(r * r - perp * perp)) });
  }
  hits.sort((a, b) => a.at - b.at);
  const dmg = ab.damage * mult;
  for (const h of hits) {
    if (h.at > stopT) break;
    if (h.t.kind === 'planet') { stopT = h.at; break; }
    const t = h.t;
    if (hitSet?.has(t.id)) { if (!ab.pierces) { stopT = h.at; break; } continue; }
    const hx = ox + dirx * h.at, hy = oy + diry * h.at;
    // A ship behind a holo-field may not be where the beam thinks it is.
    if (dmg > 0 && h.t.kind === 'ship' && evades(world, h.t, hx, hy)) { hitSet?.add(h.t.id); continue; }
    if (!ab.pierces) stopT = h.at;
    hitSet?.add(h.t.id);
    if (h.t.kind === 'projectile') { shootDown(world, h.t, hx, hy); }
    else if (dmg <= 0) { /* a held beam between damage ticks */ }
    else if (h.t.kind === 'asteroid') { damageAsteroid(world, h.t, dmg); first ??= h.t; }
    else {
      first ??= h.t;
      damage(world, h.t, dmg, hx, hy, s, BEAM);
      applyStatus(world, h.t, ab.status, ab.color);
      if (h.t.kind === 'ship') {
        if (ab.crewStolen && s.crew < s.crewMax) {
          s.crew = Math.min(s.crewMax, s.crew + ab.crewStolen);
          world.emit({ type: 'heal', id: s.id, x: s.x, y: s.y, color: ab.color });
        }
        if (ab.energyDrain) {
          h.t.energy = Math.max(0, h.t.energy - ab.energyDrain * mult);
          world.emit({ type: 'drain', id: h.t.id, x: hx, y: hy, color: ab.color });
        }
      }
    }
    if (!ab.pierces) break;
  }
  if (emit) world.emit({ type: 'beam', x: ox, y: oy, angle, length: stopT, color: ab.color, width: drawn, duration: visualDuration ?? ab.duration ?? 0.1, owner: s.id, look: ab.look });
  if (ab.chain && first && dmg > 0) chainArc(world, s, ab, first, dmg, hitSet);
  return stopT;
}

/**
 * A chain beam (chain {jumps, range}) arcs on from the first thing it hit to the
 * nearest other enemy ship, drone, shootable shot or asteroid, `jumps` times.
 */
export function chainArc(world: World, s: Ship, ab: BeamSpec, from: Target | Asteroid, dmg: number, hitSet: Set<number> | null): void {
  const chain = ab.chain!;
  const done = new Set([from.id]);
  let last: Point & { id: number } = from;
  for (let j = 0; j < chain.jumps; j++) {
    let next: Target | Asteroid | Projectile | null = null, nd = Infinity;
    const pool: (Target | Asteroid | Projectile)[] = [...world.hostileTargets(s), ...world.asteroids, ...world.projectiles.filter((p) => p.shootable && p.owner.player !== s.player)];
    for (const t of pool) {
      if (!t.alive || done.has(t.id) || hitSet?.has(t.id) || isCloaked(t)) continue;
      const d = world.arena.distance(last, t) - t.r;
      if (d < chain.range && d < nd) { nd = d; next = t; }
    }
    if (!next) break;
    done.add(next.id);
    hitSet?.add(next.id);
    const dx = world.arena.dx(last, next), dy = world.arena.dy(last, next);
    world.emit({ type: 'beam', x: last.x, y: last.y, angle: angleOf(dx, dy), length: Math.hypot(dx, dy), color: ab.color, width: (ab.width ?? 3) * 0.7, duration: ab.duration ?? 0.1, owner: s.id, arc: true, look: ab.look });
    if (next.kind === 'projectile') shootDown(world, next, next.x, next.y);
    else if (next.kind === 'asteroid') damageAsteroid(world, next, dmg);
    else { damage(world, next, dmg, next.x, next.y, s, BEAM); applyStatus(world, next, ab.status, ab.color); }
    last = next;
  }
}

export function inRange(world: World, s: Ship, t: Target | null, range: number): boolean {
  return !!t && t.alive && !isCloaked(t) && world.arena.distance(s, t) <= range + t.r;
}

/** Auto-aimed lasers pick the nearest enemy shot first, then drones, then ships. */
export function autoTarget(world: World, s: Ship, ab: BeamAbility): Projectile | Drone | Ship | null {
  const nearest = <T extends Projectile | Drone | Ship>(list: T[]): T | null => {
    let best: T | null = null, bd = Infinity;
    for (const t of list) {
      if (!t.alive || (t.kind === 'ship' ? t.player : t.owner.player) === s.player || isCloaked(t)) continue;
      const d = world.arena.distance(s, t) - t.r;
      if (d <= ab.range && d < bd) { bd = d; best = t; }
    }
    return best;
  };
  return nearest(world.projectiles) ?? nearest(world.drones) ?? nearest(world.ships);
}
