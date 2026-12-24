// PROTOTYPE of gauntlet upgrades that change how a ship plays. Not for merging.
import { degrees, radians, toRadians, turned, type Radians } from '../angles.ts';
import { setCourse, speedOf } from '../motion.ts';
import { spawnProjectile } from './projectiles.ts';
import { afterTurns } from './common.ts';
import { cos, sin } from '../trig.ts';
import { Ray } from '../ray.ts';
import { damage, BEAM } from './damage.ts';
import type { World } from '../sim.ts';
import type { ProjectileAbility, SummonAbility } from '../types.ts';
import type { CentralBody, Body, Projectile, Ship } from '../entities.ts';
import type { BeamSpec } from './common.ts';

export type Perk = 'split' | 'bank' | 'mines' | 'exhaust' | 'ram' | 'shards' | 'wingman' | 'salvage';
export const has = (s: Ship, p: Perk): boolean => !!(s.cfg as { perks?: Perk[] }).perks?.includes(p);
const clocks = new WeakMap<Ship, Record<string, number>>();
/** True at most once in `every` seconds. */
function ready(world: World, s: Ship, what: string, every: number): boolean {
  let c = clocks.get(s); if (!c) clocks.set(s, c = {});
  if (world.time < (c[what] ?? 0)) return false;
  c[what] = world.time + every;
  return true;
}
const SIDE = toRadians(degrees(13));
const SHARE = 0.4;

export function splitShots(world: World, s: Ship, ab: ProjectileAbility, mult: number, size: number): void {
  if (!has(s, 'split') || ab !== s.cfg.primary || ab.orbit) return;
  for (const side of ab.sides?.length ? ab.sides : [degrees(0)]) for (const way of [-1, 1]) {
    const mid = turned(s.angle, toRadians(side));
    const a = turned(mid, radians(way * (toRadians(ab.spread ?? degrees(0)) / 2 + SIDE)));
    spawnProjectile(world, s, { ...world.arena.pointFrom(s, mid, s.r), angle: a, vx: ab.inheritVelocity ? s.vx : 0, vy: ab.inheritVelocity ? s.vy : 0, ab: { ...ab, radius: ab.radius * 0.8 }, mult: mult * SHARE, size });
  }
}
export const splitBeams = (s: Ship, ab: BeamSpec): Radians[] => (has(s, 'split') && (ab as unknown) === s.cfg.primary ? [turned(s.angle, SIDE), turned(s.angle, radians(-SIDE))] : []);

export function bankOff(world: World, p: Projectile, body: Body | CentralBody): void {
  const t = world.enemyOf(p.owner, p);
  if (!has(p.owner, 'bank') || !t) return;
  const out = world.arena.bearing(body, p), to = world.arena.bearing(p, t);
  if (cos(radians(to - out)) > 0) setCourse(p, to, Math.max(speedOf(p), p.speed));
  p.age = 0;
}
export function bankBeam(world: World, s: Ship, ab: BeamSpec, body: Body | CentralBody, x: number, y: number, dmg: number, width: number): void {
  const t = world.enemyOf(s), at = { x, y };
  if (!has(s, 'bank') || !t || dmg <= 0) return;
  const to = world.arena.bearing(at, t), out = world.arena.bearing(body, at), length = world.arena.distance(at, t);
  if (cos(radians(to - out)) <= 0 || length > ab.range) return;
  const ray = new Ray(world.arena, x, y, to), hit = ray.entry(t, t.r, ab.range) ?? length;
  world.emit({ type: 'beam', x, y, angle: to, length: hit, color: ab.color, width, duration: ab.duration ?? 0.1, owner: s.id, look: ab.look, arc: true });
  const h = ray.pointAt(hit);
  afterTurns(world, () => damage(world, t, dmg, h.x, h.y, s, BEAM));
}

export function dropMine(world: World, s: Ship): void {
  if (!has(s, 'mines') || !ready(world, s, 'mine', 0.4)) return;
  const back = radians(s.angle + Math.PI);
  spawnProjectile(world, s, { ...world.arena.pointFrom(s, back, s.r + 14), angle: back, vx: s.vx * 0.2, vy: s.vy * 0.2, noFriendly: true,
    ab: { damage: 4, radius: 9, lifetime: 14, speed: 30, color: '#ffb347', look: 'mine', gravity: false, mass: 0, triggerRadius: 80, shootable: true } as never });
}

const WINGMAN = { type: 'summon', drone: 'fighter', energyCost: 0, color: '#8fe3ff', speed: 330, turnRate: 200, droneCrew: 2, droneRadius: 11, droneLifetime: 999, damage: 1, fireCooldown: 0.6 } as unknown as SummonAbility;

/** Each step of a ship with upgrades. */
export function perkStep(world: World, s: Ship): void {
  if (has(s, 'exhaust') && s.thrusting && ready(world, s, 'exhaust', 0.13)) {
    const back = radians(s.angle + Math.PI);
    spawnProjectile(world, s, { ...world.arena.pointFrom(s, back, s.r + 6), angle: back, vx: s.vx * 0.15, vy: s.vy * 0.15, noFriendly: true,
      ab: { damage: 1, radius: 10, lifetime: 1.6, speed: 25, color: '#ff8a3c', look: 'flame', gravity: false, mass: 0 } as never });
  }
  if (has(s, 'wingman') && !world.drones.some((d) => d.alive && d.ab === WINGMAN && d.owner === s) && ready(world, s, 'wingman', 6)) {
    world.add(world.drones, { id: world.nextId++, kind: 'drone', type: 'fighter', owner: s, ab: WINGMAN, orbitWay: 1, ...world.arena.pointFrom(s, turned(s.angle, radians(1)), s.r + 14),
      vx: 0, vy: 0, angle: s.angle, r: 11, mass: 2, crew: 2, life: 999, fireCd: 0.5, acc: 0, drain: 0, attached: null, alive: true, color: '#8fe3ff', returning: false });
  }
}

/** Something hit the ship: shards fly out all round. */
export function throwShards(world: World, s: Ship): void {
  if (!has(s, 'shards') || s.crew <= 0 || !ready(world, s, 'shards', 0.5)) return;
  for (let i = 0; i < 12; i++) {
    const a = radians((i * Math.PI) / 6);
    spawnProjectile(world, s, { x: s.x + cos(a) * s.r, y: s.y + sin(a) * s.r, angle: a, vx: s.vx, vy: s.vy, noFriendly: true,
      ab: { damage: 1, radius: 4, lifetime: 0.9, speed: 420, color: '#7fffd4', look: 'shard', gravity: false, mass: 0.1 } as never });
  }
}

/** A rock broke up: ore for whoever has the crew for it. */
export function salvage(world: World): void {
  for (const s of world.ships) {
    if (!s.alive || !has(s, 'salvage')) continue;
    s.energy = Math.min(s.cfg.energy.max, s.energy + s.cfg.energy.max * 0.25);
    s.crew = Math.min(s.crewMax, s.crew + 1);
    world.emit({ type: 'heal', id: s.id, x: s.x, y: s.y, color: '#ffe08a' });
  }
}
