// Hurting things: crew loss, shields and evasion, asteroids breaking up and respawning.

import { wrapCoord } from '../util.ts';
import { decloak } from './ships.ts';
import { killDrone } from './drones.ts';
import type { World } from '../sim.ts';
import type { Asteroid, HitBy, Projectile, Ship, Target } from '../entities.ts';

/** A shot, as the sound tells hits apart. */
export const shotBy = (p: Projectile): HitBy => ({ look: p.look, kinetic: p.mass > 0 });
export const BEAM: HitBy = { look: 'beam', kinetic: false };
export const BLAST: HitBy = { look: 'blast', kinetic: true };

/** Holo-field: a ship with an evading buff shrugs off world hit by chance. */
export function evades(world: World, t: Ship, x: number, y: number): boolean {
  const buff = t.buff?.ab;
  if (!buff?.evadeChance || world.rng() >= buff.evadeChance) return false;
  world.emit({ type: 'phase', id: t.id, x, y, color: buff.color });
  return true;
}

/** Damage a ship or drone. */
export function damage(world: World, t: Target, amount: number, x?: number, y?: number, _source?: Ship, by?: HitBy): void {
  if (t.kind === 'drone') {
    t.crew -= amount;
    world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    if (t.crew <= 0) killDrone(world, t, true);
  } else {
    damageShip(world, t, amount, x, y, null, by);
  }
}

/**
 * `crash`: set when the damage is from flying into something, so a fatal crash can be roasted.
 * `by`: the weapon, so the hit sounds like it.
 */
export function damageShip(world: World, s: Ship, amount: number, x = s.x, y = s.y, crash: Ship['crashedInto'] = null, by?: HitBy): void {
  if (!s.alive || amount <= 0) return;
  if (s.shield > 0 || s.invuln > 0) { world.emit({ type: 'deflect', id: s.id, x, y, by }); return; }
  s.crew = Math.max(0, s.crew - Math.round(amount));
  world.emit({ type: 'hit', id: s.id, x, y, amount, by });
  if (s.cloak > 0) decloak(world, s);
  if (s.crew <= 0) {
    s.alive = false;
    s.crashedInto = crash;
    s.channel = null; s.tractorTarget = null; s.charging = null; s.sweep = null; s.spool = null;
    world.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: s.cfg.model?.engine ?? '#ffaa55', id: s.id, what: 'ship' });
  }
}

export function damageAsteroid(world: World, a: Asteroid, amount: number): void {
  if (!a.alive) return;
  a.hp -= amount;
  if (a.hp <= 0) destroyAsteroid(world, a, true);
}

export function destroyAsteroid(world: World, a: Asteroid, canSplit: boolean): void {
  a.alive = false;
  world.emit({ type: 'explosion', x: a.x, y: a.y, size: a.r * 1.5, color: '#c8b8a0', id: a.id, debris: true, what: 'asteroid' });
  const cfg = world.game.asteroids;
  if (canSplit && a.r >= cfg.splitMinRadius && cfg.fragments > 0) {
    const n = cfg.fragments;
    const r = a.r * Math.sqrt(1 / n) * 0.9;
    const base = world.rng() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const th = base + (i * Math.PI * 2) / n;
      const kick = 40 + world.rng() * 40;
      world.spawnAsteroid({
        r,
        x: wrapCoord(a.x + Math.cos(th) * r, world.W),
        y: wrapCoord(a.y + Math.sin(th) * r, world.H),
        vx: a.vx + Math.cos(th) * kick,
        vy: a.vy + Math.sin(th) * kick,
      });
    }
  }
}

export function updateAsteroidRespawn(world: World): void {
  const cfg = world.game.asteroids;
  if (cfg.respawn === false) return;
  const pending = world.asteroidRespawnTimers.length;
  for (let i = world.asteroids.length + pending; i < world.theme.asteroidCount; i++) world.asteroidRespawnTimers.push(cfg.respawnDelay);
  world.asteroidRespawnTimers = world.asteroidRespawnTimers.map((t) => t - world.dt);
  while (world.asteroidRespawnTimers.length && world.asteroidRespawnTimers[0] <= 0) {
    world.asteroidRespawnTimers.shift();
    if (world.asteroids.length < world.theme.asteroidCount) world.spawnAsteroid();
  }
}
