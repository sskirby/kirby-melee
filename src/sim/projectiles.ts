// Shots: launching volleys, flying (homing, orbiting, returning), and what
// they do when they burst, explode, stop or hit.

import { wrapCoord, normAngle, DEG } from '../util.ts';
import { isCloaked, type ShotLaunch } from './common.ts';
import { applyStatus } from './ships.ts';
import { countActive } from './abilities.ts';
import { lureOf } from './drones.ts';
import { damage, damageShip, damageAsteroid, destroyAsteroid, shotBy, BLAST } from './damage.ts';
import type { World } from '../sim.ts';
import type { ProjectileAbility } from '../types.ts';
import type { Body, Planet, Projectile, Ship } from '../entities.ts';

export function updateProjectile(world: World, p: Projectile): void {
  const dt = world.dt;
  p.age += dt;
  if (p.lifetime && p.age >= p.lifetime) { // a lifetime of 0 lasts until something destroys it
    p.alive = false;
    if (p.burst) burst(world, p);
    else if (p.well) openWell(world, p);
    else if (p.explode) detonate(world, p);
    else if (p.zone) openZone(world, p);
    else world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
    return;
  }
  if (p.orbit && !p.launched) { orbitProjectile(world, p); return; }
  if (p.returns && !p.returning && p.age >= p.returns.after) p.returning = true;
  if (p.returning) {
    // A thrown disc flies back to the hand that threw it.
    const o = p.owner;
    if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
    const tx = world.dx(p, o), ty = world.dy(p, o);
    const d = Math.hypot(tx, ty);
    if (d < o.r + p.r + 4) {
      p.alive = false;
      o.energy = Math.min(o.cfg.energy.max, o.energy + (p.returns!.refund ?? 0));
      world.emit({ type: 'catch', id: o.id, x: p.x, y: p.y, color: p.color });
      return;
    }
    let heading = Math.atan2(p.vy, p.vx);
    const maxTurn = (p.returns!.turnRate ?? 360) * DEG * dt;
    heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(Math.atan2(ty, tx) - heading)));
    const sp = Math.max(p.speed, Math.hypot(o.vx, o.vy) * 1.3);
    p.vx = Math.cos(heading) * sp; p.vy = Math.sin(heading) * sp;
  }
  if (p.homing) {
    const target = lureOf(world, p.owner);
    let heading = Math.atan2(p.vy, p.vx);
    if (target && !isCloaked(target)) {
      const want = Math.atan2(world.dy(p, target), world.dx(p, target));
      const maxTurn = p.homing.turnRate * DEG * dt;
      heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(want - heading)));
    }
    let sp = Math.hypot(p.vx, p.vy);
    sp = Math.min(p.homing.maxSpeed, sp + p.homing.acceleration * dt);
    p.vx = Math.cos(heading) * sp;
    p.vy = Math.sin(heading) * sp;
  }
  if (p.drift) {
    // Pulled gently toward the enemy, keeping whatever speed it already had.
    const target = lureOf(world, p.owner);
    if (target && !isCloaked(target)) {
      const d = Math.max(1e-6, world.dist(p, target));
      const before = Math.hypot(p.vx, p.vy);
      p.vx += (world.dx(p, target) / d) * p.drift.acceleration * dt;
      p.vy += (world.dy(p, target) / d) * p.drift.acceleration * dt;
      const cap = Math.max(before, p.drift.maxSpeed), sp = Math.hypot(p.vx, p.vy);
      if (sp > cap) { p.vx *= cap / sp; p.vy *= cap / sp; }
    }
  }
  world.integrate(p, p.gravity);
  if (p.vx || p.vy) p.angle = Math.atan2(p.vy, p.vx);

  // Proximity mines.
  if (p.triggerRadius && p.age > world.game.combat.projectileArmTime * 2) {
    for (const t of world.hostileTargets(p.owner)) {
      if (world.dist(p, t) < p.triggerRadius + t.r) {
        p.alive = false;
        world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.triggerRadius, color: p.color, debris: true, what: 'mine' });
        for (const u of world.hostileTargets(p.owner)) {
          if (world.dist(p, u) < p.triggerRadius + u.r) damage(world, u, p.damage, p.x, p.y, p.owner);
        }
        break;
      }
    }
  }
}

/**
 * A knife missile circling its ship (orbit {radius, degPerSecond, strikeRange, strikeTime}).
 * When an enemy comes within strikeRange it breaks off and homes in, for strikeTime seconds.
 */
export function orbitProjectile(world: World, p: Projectile): void {
  const o = p.owner, ob = p.orbit!;
  if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
  p.theta = normAngle(p.theta + ob.degPerSecond * DEG * world.dt);
  const w = ob.degPerSecond * DEG;
  p.x = wrapCoord(o.x + Math.cos(p.theta) * ob.radius, world.W);
  p.y = wrapCoord(o.y + Math.sin(p.theta) * ob.radius, world.H);
  p.vx = o.vx - Math.sin(p.theta) * ob.radius * w;
  p.vy = o.vy + Math.cos(p.theta) * ob.radius * w;
  p.angle = Math.atan2(p.vy - o.vy, p.vx - o.vx);
  const t = lureOf(world, o);
  if (!t || isCloaked(t) || world.dist(p, t) > ob.strikeRange) return;
  p.launched = true;
  if (ob.strikeTime) p.age = Math.max(0, p.lifetime - ob.strikeTime); // it has world long to find its mark
  const a = Math.atan2(world.dy(p, t), world.dx(p, t));
  p.vx = o.vx + Math.cos(a) * p.speed; p.vy = o.vy + Math.sin(a) * p.speed;
  p.angle = a;
  world.emit({ type: 'launch', id: o.id, x: p.x, y: p.y, color: p.color });
}

export function spawnProjectile(world: World, owner: Ship, o: ShotLaunch): Projectile {
  const ab = o.ab;
  const p: Projectile = {
    id: world.nextId++, kind: 'projectile', owner, ability: o.ability ?? null,
    x: wrapCoord(o.x, world.W), y: wrapCoord(o.y, world.H),
    vx: Math.cos(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vx ?? 0),
    vy: Math.sin(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vy ?? 0),
    angle: o.angle, r: ab.radius * (o.size ?? 1), mass: ab.mass ?? 0, damage: (o.damage ?? ab.damage) * (o.mult ?? 1),
    age: 0, lifetime: ab.lifetime, gravity: !!ab.gravity, homing: ab.homing ?? null, drift: ab.drift ?? null,
    shootable: !!ab.shootable, destroysProjectiles: !!ab.destroysProjectiles,
    triggerRadius: ab.triggerRadius ?? 0, burst: ab.burst ?? null,
    tether: ab.tether ?? null, well: ab.well ?? null,
    speed: o.speed ?? ab.speed ?? 0, mult: o.mult ?? 1,
    explode: ab.explode ?? null, fuse: !!ab.fuse, zone: ab.zone ?? null,
    corrode: ab.corrode ?? null, status: ab.status ?? null,
    pierces: !!ab.pierces, hits: ab.pierces ? new Set() : null,
    orbit: ab.orbit ?? null, launched: false, theta: o.theta ?? 0,
    returns: ab.returns ?? null, returning: false, bounces: ab.bounces ?? 0,
    noFriendly: !!(o.noFriendly || ab.orbit || ab.returns),
    color: ab.color, look: ab.look ?? 'bolt', alive: true,
  };
  world.projectiles.push(p);
  return p;
}

export function fireProjectiles(world: World, s: Ship, ab: ProjectileAbility, mult = 1, size = 1): void {
  if (ab.spawnAt === 'enemy') { beamIn(world, s, ab, mult); return; }
  if (ab.orbit) {
    // Knife missiles take up evenly spaced places around the ship.
    const n = countActive(world, s, ab);
    spawnProjectile(world, s, { x: s.x, y: s.y, angle: s.angle, vx: s.vx, vy: s.vy, ab, ability: ab, mult, theta: s.angle + Math.PI + (n * Math.PI * 2) / (ab.maxActive || 6) });
    return;
  }
  const cos = Math.cos(s.angle), sin = Math.sin(s.angle);
  const count = ab.count ?? 1;
  const spread = (ab.spread ?? 0) * DEG;
  const ring = spread >= Math.PI * 2 - 1e-6;
  let kickX = 0, kickY = 0;
  // `sides` fires the same volley in several directions (90 and -90 = broadsides).
  for (const sideDeg of ab.sides?.length ? ab.sides : [0]) {
    const side = sideDeg * DEG, fc = Math.cos(side), fs = Math.sin(side);
    let muzzles = ab.muzzles?.length ? ab.muzzles : [{ x: s.r * fc, y: s.r * fs }];
    if (ab.alternateMuzzles) muzzles = [muzzles[s.muzzleIndex++ % muzzles.length]];
    for (const m of muzzles) {
      for (let i = 0; i < count; i++) {
        let off = 0, lateral = 0;
        if (count > 1) {
          if (ring) off = (i * Math.PI * 2) / count;
          else if (spread > 0) off = -spread / 2 + (spread * i) / (count - 1);
          else lateral = (i - (count - 1) / 2) * (ab.spacing ?? Math.min(10, s.r * 0.5));
        }
        if (ab.jitter) off += (world.rng() * 2 - 1) * ab.jitter * DEG;
        // Side-by-side shots line up across the firing direction.
        const mx = ring ? 0 : m.x - fs * lateral, my = m.y + fc * lateral;
        const a = s.angle + side + off;
        const startR = ring ? s.r + ab.radius + 2 : 0;
        spawnProjectile(world, s, {
          x: s.x + mx * cos - my * sin + Math.cos(a) * startR,
          y: s.y + mx * sin + my * cos + Math.sin(a) * startR,
          angle: a, vx: ab.inheritVelocity ? s.vx * (ab.inheritFraction ?? 1) : 0, vy: ab.inheritVelocity ? s.vy * (ab.inheritFraction ?? 1) : 0,
          ab, ability: ab, mult, size,
        });
        kickX += Math.cos(a); kickY += Math.sin(a);
      }
    }
  }
  if (ab.recoil && ab.mass) {
    // Momentum goes both ways: the shot's push shoves the ship backwards.
    const k = (ab.recoil * ab.mass * ab.speed) / s.mass;
    s.vx -= kickX * k; s.vy -= kickY * k;
  }
}

export function burst(world: World, p: Projectile): void {
  const b = p.burst!;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  for (let i = 0; i < b.count; i++) {
    const a = (i * Math.PI * 2) / b.count + p.angle;
    spawnProjectile(world, p.owner, {
      x: p.x, y: p.y, angle: a, speed: b.speed, vx: p.vx, vy: p.vy,
      ab: { damage: b.damage, radius: 2.5, lifetime: b.lifetime, color: p.color, look: 'shard', gravity: p.gravity, mass: 0.1 },
      noFriendly: true,
    });
  }
}

/** A shot destroyed by another weapon. Bombs go off when hit. */
export function shootDown(world: World, p: Projectile, x = p.x, y = p.y): void {
  if (!p.alive) return;
  if (p.explode) { detonate(world, p); return; }
  p.alive = false;
  world.emit({ type: 'impact', x, y, color: p.color, by: shotBy(p) });
}

/** Transporter: the shot appears right next to the enemy, drifting along with it. */
export function beamIn(world: World, s: Ship, ab: ProjectileAbility, mult: number): void {
  const t = world.enemyOf(s);
  if (!t) return;
  const a = world.rng() * Math.PI * 2;
  const off = t.r + ab.radius + (ab.spawnOffset ?? 10);
  const p = spawnProjectile(world, s, {
    x: t.x + Math.cos(a) * off, y: t.y + Math.sin(a) * off, angle: a, speed: 0,
    vx: t.vx, vy: t.vy, ab, ability: ab, mult, noFriendly: true,
  });
  world.emit({ type: 'blink', id: s.id, fromX: s.x, fromY: s.y, x: p.x, y: p.y, color: ab.color });
}

/**
 * An explosion (explode {radius, damage, push, hurtsOwner, chain}) where the shot is.
 * Hurts enemy ships and drones in the blast, cracks rocks and wipes out enemy shots.
 * With chain {radiusPerSize}, every asteroid caught in it disintegrates and
 * explodes in turn, its blast as big as the rock times radiusPerSize.
 */
export function detonate(world: World, p: Projectile): void {
  p.alive = false;
  const ex = p.explode!, owner = p.owner;
  const dmg = ex.damage * p.mult;
  const queue = [{ x: p.x, y: p.y, radius: ex.radius }];
  const done = new Set<number>();
  while (queue.length) {
    const b = queue.shift()!;
    world.emit({ type: 'explosion', x: b.x, y: b.y, size: b.radius, color: p.color, debris: true, what: 'blast' });
    const at = { x: b.x, y: b.y };
    const inBlast = (e: Body) => world.dist(at, e) < b.radius + e.r;
    const shove = (e: Body, k = 1) => {
      if (!ex.push) return;
      const dx = world.dx(at, e), dy = world.dy(at, e), d = Math.hypot(dx, dy) || 1;
      const f = ex.push * k * Math.max(0, 1 - d / (b.radius + e.r));
      e.vx += (dx / d) * f; e.vy += (dy / d) * f;
    };
    for (const t of world.ships) {
      if (!t.alive || done.has(t.id) || !inBlast(t)) continue;
      if (t.player === owner.player && !(ex.hurtsOwner && t === owner)) continue;
      done.add(t.id);
      shove(t);
      damageShip(world, t, dmg, t.x, t.y, null, BLAST);
    }
    for (const d of world.drones) {
      if (d.alive && !done.has(d.id) && d.owner.player !== owner.player && inBlast(d)) { done.add(d.id); damage(world, d, dmg, d.x, d.y, owner, BLAST); }
    }
    for (const q of world.projectiles) {
      if (q.alive && q !== p && q.owner.player !== owner.player && inBlast(q)) { q.alive = false; world.emit({ type: 'fizzle', x: q.x, y: q.y, color: q.color }); }
    }
    for (const a of world.asteroids) {
      if (!a.alive || done.has(a.id) || !inBlast(a)) continue;
      done.add(a.id);
      if (ex.chain) {
        destroyAsteroid(world, a, false);
        queue.push({ x: a.x, y: a.y, radius: a.r * ex.chain.radiusPerSize });
      } else {
        shove(a, 0.5);
        damageAsteroid(world, a, dmg);
      }
    }
  }
}

/** A lingering field (zone {radius, damagePerSecond, duration}) where the shot stopped. */
export function openZone(world: World, p: Projectile): void {
  p.alive = false;
  const z = p.zone!;
  world.zones.push({
    id: world.nextId++, kind: 'zone', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
    radius: z.radius, dps: z.damagePerSecond, t: z.duration, duration: z.duration,
    acc: {}, color: p.color, alive: true,
  });
  world.emit({ type: 'zone', x: p.x, y: p.y, radius: z.radius, color: p.color });
}

/** A singularity: a short-lived pocket of gravity where the charge stopped. */
export function openWell(world: World, p: Projectile): void {
  const w = p.well!;
  p.alive = false;
  world.wells.push({
    id: world.nextId++, kind: 'well', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
    GM: w.strength, radius: w.radius, softening: w.softening ?? 40, t: w.duration, duration: w.duration,
    color: p.color, alive: true,
  });
  world.emit({ type: 'well', x: p.x, y: p.y, radius: w.radius, color: p.color });
}

/** Corrosion and status effects a shot leaves on the ship it hit. */
export function afflict(world: World, s: Ship, p: Projectile): void {
  if (!s.alive || s.shield > 0 || s.invuln > 0) return;
  if (p.corrode) s.dots.push({ damage: p.corrode.damage, left: p.corrode.ticks, interval: p.corrode.interval, next: p.corrode.interval, color: p.color });
  applyStatus(world, s, p.status, p.color);
}

/** A shot that stops against the planet: bombs blow, storms open, the rest just stop. */
export function stopShot(world: World, p: Projectile): void {
  if (p.explode) { detonate(world, p); return; }
  p.alive = false;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  if (p.well) openWell(world, p);
  else if (p.zone) openZone(world, p);
}

/** Bounce a shot off a round body (planet or rock), mirror-like. */
export function ricochet(world: World, p: Projectile, body: Body | Planet): void {
  const dx = world.dx(body, p), dy = world.dy(body, p);
  const d = Math.hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
  const rvx = p.vx - body.vx, rvy = p.vy - body.vy;
  const vn = rvx * nx + rvy * ny;
  if (vn < 0) { p.vx -= 2 * vn * nx; p.vy -= 2 * vn * ny; }
  const out = body.r + p.r + 1 - d;
  if (out > 0) { p.x = wrapCoord(p.x + nx * out, world.W); p.y = wrapCoord(p.y + ny * out, world.H); }
  if (p.bounces > 0) p.bounces--;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
}

/** Momentum transfer from a kinetic projectile (mass 0 = energy weapon, no push). */
export function push(world: World, target: Body, p: Projectile): void {
  if (!p.mass || !target.mass) return;
  const k = p.mass / target.mass;
  target.vx += (p.vx - target.vx) * k;
  target.vy += (p.vy - target.vy) * k;
}
