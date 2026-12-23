// Power-ups: after a calm spell one drifts in on an orbit close to the central body, about as
// far from one ship as from the other, and goes to whichever touches it first. Nobody can
// take it while it is still arriving, so both have time to see it and come. Left alone, it
// is gone after a while. What each kind does for a ship is up to its settings (game.json powerUps).
//
// It circles slower than anything else could out there (orbitSpeedMultiplier), so that a pilot can
// catch it: the central body pulls it only as hard as that speed needs. An ion jet or a
// singularity throws it about like everything else.
// Shots and rocks pass through it.

import { FULL_TURN, radians } from '../angles.ts';
import type { World } from '../sim.ts';
import type { PowerUpKind } from '../types.ts';
import type { PowerUp, Point, Ship } from '../entities.ts';
import { pullPerDistance } from '../motion.ts';
import { hypot } from '../trig.ts';

/** Places round the orbit to choose from: the one nearest to being as far from one ship as from the other is taken. */
const PLACES = 32;

/** How long until the next one starts to arrive, or the first of a duel. */
export function powerUpWait(world: World, first = false): number {
  const { firstInterval, interval } = world.game.powerUps, [least, most] = first ? firstInterval : interval;
  return world.rng.range(least, most);
}

/** One step of the wait for a power-up, and of the one that is here. */
export function updatePowerUps(world: World): void {
  const cfg = world.game.powerUps, { dt } = world;
  for (const p of world.powerUps) {
    easePull(world, p);
    world.integrate(p, true);
    if (p.presence !== undefined) {
      p.presence = arrived(p.presence, dt, cfg.arrivalSeconds);
    } else {
      const taker = whoTakes(world, p);
      if (taker) { p.alive = false; take(world, p, taker); continue; }
      p.t -= dt;
    }
    if (p.t <= 0 || world.arena.touching(p, world.centralBody)) {
      p.alive = false;
      world.emit({ type: 'powerUp', phase: 'gone', x: p.x, y: p.y, color: p.what.color });
    }
  }
  if (world.powerUps.some((p) => !p.alive)) {
    world.powerUps = world.powerUps.filter((p) => p.alive);
    world.powerUpTimer = powerUpWait(world);
  }
  // (Once a ship is lost there is nothing left to fight over.)
  if (!cfg.enabled || world.powerUps.length || world.endTimer !== null) return;
  world.powerUpTimer -= dt;
  if (world.powerUpTimer <= 0) spawnPowerUp(world);
}

/**
 * Take back the part of the central body's pull that a power-up on its slow orbit has no use for, or it
 * would fall: circling at a share of the usual speed takes that share, squared, of the pull.
 */
function easePull(world: World, p: PowerUp): void {
  const { arena, centralBody, dt } = world, share = world.game.powerUps.orbitSpeedMultiplier;
  const dx = arena.dx(p, centralBody), dy = arena.dy(p, centralBody);
  const unused = pullPerDistance(world.GM, dx * dx + dy * dy, world.game.physics.gravitySoftening) * (1 - share * share);
  p.vx -= dx * unused * dt;
  p.vy -= dy * unused * dt;
}

/** How much of an arriving power-up is there a step later: undefined once it all is. */
function arrived(presence: number, dt: number, seconds: number): number | undefined {
  const now = seconds > 0 ? presence + dt / seconds : 1;
  return now >= 1 ? undefined : now;
}

/** A power-up starts to arrive: `what` it is, or one rolled by weight. Null if the config has none to give. */
export function spawnPowerUp(world: World, what: PowerUpKind | null = rollKind(world)): PowerUp | null {
  if (!what) { world.powerUpTimer = powerUpWait(world); return null; }
  const cfg = world.game.powerUps, body = world.centralBody;
  const distance = body.r * world.rng.range(cfg.orbitRadii[0], cfg.orbitRadii[1]);
  const { x, y } = fairSpot(world, distance);
  // A circular orbit, the way round that the ships start on.
  const dx = world.arena.dx(body, { x, y }), dy = world.arena.dy(body, { x, y }), d = hypot(dx, dy);
  const v = d > 0 ? Math.sqrt(world.GM / d) * cfg.orbitSpeedMultiplier : 0;
  const p: PowerUp = {
    id: world.nextId++, kind: 'powerUp', what,
    x, y, vx: d > 0 ? (-dy / d) * v : 0, vy: d > 0 ? (dx / d) * v : 0, r: cfg.radius,
    presence: 0, t: cfg.lifetime, duration: cfg.lifetime, alive: true,
  };
  world.add(world.powerUps, p);
  world.emit({ type: 'powerUp', phase: 'arriving', x, y, color: what.color });
  return p;
}

function rollKind(world: World): PowerUpKind | null {
  const { kinds } = world.game.powerUps;
  const total = kinds.reduce((sum, k) => sum + k.weight, 0);
  if (!(total > 0)) return null;
  let roll = world.rng() * total;
  return kinds.find((k) => (roll -= k.weight) < 0) ?? kinds.findLast((k) => k.weight > 0)!;
}

/** Somewhere `distance` from the central body, about as far from every ship. */
function fairSpot(world: World, distance: number): Point {
  const start = world.rng();
  let best: Point | null = null, least = Infinity;
  for (let i = 0; i < PLACES; i++) {
    const spot = world.arena.pointFrom(world.centralBody, radians((start + i / PLACES) * FULL_TURN), distance);
    const far = world.ships.filter((s) => s.alive).map((s) => world.arena.distance(s, spot));
    const unfair = Math.max(...far) - Math.min(...far);
    if (!best || unfair < least) { best = spot; least = unfair; }
  }
  return best!;
}

/** The ship that touches it, the nearer one if both do. */
function whoTakes(world: World, p: PowerUp): Ship | null {
  let taker: Ship | null = null, nearest = Infinity;
  for (const s of world.ships) {
    if (!s.alive || !world.arena.touching(s, p)) continue;
    const gap = world.arena.distance(s, p) - s.r;
    if (gap < nearest) { nearest = gap; taker = s; }
  }
  return taker;
}

function take(world: World, p: PowerUp, s: Ship): void {
  const { what } = p;
  // A share of its full crew, so that it is worth as much to a small ship as to a big one.
  if (what.crewShare) s.crew = Math.min(s.crewMax, s.crew + Math.max(1, Math.round(s.cfg.crew * what.crewShare)));
  if (what.energyShare) s.energy = Math.min(s.cfg.energy.max, s.energy + s.cfg.energy.max * what.energyShare);
  if (what.shieldSeconds) s.shield = Math.max(s.shield, what.shieldSeconds);
  const lasts = what.seconds || what.shieldSeconds;
  if (lasts) s.boost = { what, t: lasts, duration: lasts };
  world.emit({ type: 'powerUp', phase: 'taken', id: s.id, x: p.x, y: p.y, color: what.color });
}
