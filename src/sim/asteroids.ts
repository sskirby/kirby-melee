// Where asteroids come from and where they go: the match's asteroid field
// (scattered, a belt or a shower, rolled in src/theme.ts) decides where a new
// rock appears and how it moves; a shower's rocks leave at the far edge and
// new ones come in upwind; destroyed rocks come back after a while if the
// config says so (in a shower too, at the upwind edge). Breaking rocks up is in damage.ts.

import { FULL_TURN, degrees, radians, toRadians, turned, times } from '../angles.ts';
import type { World } from '../sim.ts';
import type { Moving, Point } from '../entities.ts';

/** Keep a new rock at least this far from a ship's hull. */
const SHIP_CLEARANCE = 160;
/** Keep a new rock this far from the others already there. */
const ROCK_CLEARANCE = 20;
/** Seconds a new rock takes to grow in, or a shower rock to shrink away after crossing the far edge. */
const FADE = 0.4;
/** Tries at finding a clear spot before taking the last one. */
const PLACE_TRIES = 30;

/**
 * Where a new asteroid of radius `r` goes and how fast it moves, for the
 * match's asteroid field: at the start of the match, or arriving later (a
 * shower's later rocks come in at the upwind edge).
 */
export function placeAsteroid(world: World, r: number, when: 'start' | 'later'): Moving {
  const field = world.theme.asteroidField;
  if (field.layout === 'shower') return when === 'start' ? showerStart(world, r) : showerEntry(world, r);
  const a = world.game.asteroids;
  const rng = world.rng;
  const belt = field.layout === 'belt' ? a.layouts?.belt : undefined;
  let x = 0, y = 0;
  // Pick a spot away from the planet and the ships: in the belt's ring, or anywhere.
  const maxDist = Math.min(world.arena.width, world.arena.height) / 2 - r;
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    const dist = belt ? belt.radius + (rng() - 0.5) * belt.width : rng.range(a.spawnMinDistanceFromPlanet, maxDist);
    const th = rng() * FULL_TURN;
    x = world.planet.x + Math.cos(th) * dist;
    y = world.planet.y + Math.sin(th) * dist;
    if (clearSpot(world, { x, y, r })) break;
  }
  // On a rough orbit: a belt all one way round, scattered rocks either way.
  const dx = x - world.planet.x, dy = y - world.planet.y;
  const d = Math.hypot(dx, dy);
  const [lo, hi] = belt?.orbitalFraction ?? a.orbitalFraction;
  const v = Math.sqrt(world.GM / d) * rng.range(lo, hi);
  const dir = field.layout === 'belt' ? field.turn : rng() < 0.5 ? 1 : -1;
  return { x, y, vx: (-dy / d) * v * dir, vy: (dx / d) * v * dir };
}

/** Whether a new rock here would be clear of the ships and of the other rocks. */
function clearSpot(world: World, rock: Point & { r: number }): boolean {
  return world.ships.every((s) => !s.alive || world.arena.distance(s, rock) > SHIP_CLEARANCE + s.r)
    && world.asteroids.every((a) => !a.alive || !world.arena.touching(rock, a, ROCK_CLEARANCE));
}

/** A shower rock's velocity: the shower's heading, strayed by up to its spread, at a speed in its range. */
function showerVelocity(world: World): { vx: number; vy: number } {
  const field = world.theme.asteroidField;
  const shower = world.game.asteroids.layouts?.shower;
  const heading = field.layout === 'shower' ? field.heading : radians(0);
  const spread = toRadians(shower?.spread ?? degrees(0));
  const [lo, hi] = shower?.speed ?? [200, 300];
  const course = turned(heading, times(spread, world.rng() * 2 - 1));
  const speed = world.rng.range(lo, hi);
  return { vx: Math.cos(course) * speed, vy: Math.sin(course) * speed };
}

/** A shower at the start of a match is already under way: rocks anywhere clear of the planet and ships. */
function showerStart(world: World, r: number): Moving {
  const minDist = world.game.asteroids.spawnMinDistanceFromPlanet + r;
  let p: Point = { x: 0, y: 0 };
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    p = world.arena.pointAt(world.rng(), world.rng());
    if (world.arena.distance(p, world.planet) > minDist && clearSpot(world, { ...p, r })) break;
  }
  return { ...p, ...showerVelocity(world) };
}

/** A new shower rock coming in at the edge upwind. */
function showerEntry(world: World, r: number): Moving {
  const v = showerVelocity(world);
  let p: Point = { x: 0, y: 0 };
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    p = world.arena.entryPoint(v.vx, v.vy, world.rng(), world.rng());
    const rock = { ...p, r };
    if (!world.arena.touching(rock, world.planet) && clearSpot(world, rock)) break;
  }
  return { ...p, ...v };
}

/**
 * Move every asteroid. In a shower, a rock that goes over an edge has passed
 * through: it shrinks away and is gone, and a new one grows in upwind, so none
 * blinks in or out where the seam is on screen.
 */
export function moveAsteroids(world: World): void {
  const shower = world.theme.asteroidField.layout === 'shower';
  const fade = world.dt / FADE;
  let arriving = 0;
  for (const a of world.asteroids) {
    const before = { x: a.x, y: a.y };
    world.integrate(a, true);
    // One destroyed earlier in this step is not passing through: it respawns (or not) as any destroyed rock.
    if (!a.alive) continue;
    if (shower && !a.leaving && world.arena.crossedEdge(before, a)) {
      a.leaving = true;
      arriving++;
    }
    if (a.leaving) {
      a.presence = (a.presence ?? 1) - fade;
      if (a.presence <= 0) a.alive = false;
    } else if (a.presence !== undefined) {
      a.presence = a.presence + fade >= 1 ? undefined : a.presence + fade;
    }
  }
  // Each rock that passed through makes way for a new one upwind, at once
  // (unless fragments already make up the number).
  for (; arriving > 0 && inPlay(world) + world.asteroidRespawnTimers.length < world.theme.asteroidCount; arriving--) arrive(world);
}

/** Rocks that count toward the match's number: alive and not on their way out of a shower. */
const inPlay = (world: World): number => world.asteroids.filter((a) => a.alive && !a.leaving).length;

/** A new rock where the field puts one (a shower's at the upwind edge), growing in rather than popping up. */
function arrive(world: World): void {
  world.spawnAsteroid().presence = 0;
}

/**
 * Destroyed rocks (shot, or into the planet) come back asteroids.respawnDelay
 * seconds later, if asteroids.respawn is on: where the field puts new ones, so
 * a shower's come in at the upwind edge.
 */
export function updateAsteroidSupply(world: World): void {
  const cfg = world.game.asteroids;
  if (cfg.respawn === false) return;
  const pending = world.asteroidRespawnTimers.length;
  for (let i = inPlay(world) + pending; i < world.theme.asteroidCount; i++) world.asteroidRespawnTimers.push(cfg.respawnDelay);
  world.asteroidRespawnTimers = world.asteroidRespawnTimers.map((t) => t - world.dt);
  while (world.asteroidRespawnTimers.length && world.asteroidRespawnTimers[0] <= 0) {
    world.asteroidRespawnTimers.shift();
    if (inPlay(world) < world.theme.asteroidCount) arrive(world);
  }
}
