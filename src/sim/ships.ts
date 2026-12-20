// Each ship's step: timers, energy, status effects, steering and thrust, the
// abilities it is using, and grapple lines.

import { wrapCoord } from '../util.ts';
import { degrees, normAngle, times, toRadians, turned, turnIn } from '../angles.ts';
import { limitSpeed, speedOf } from '../motion.ts';
import { SLOTS } from '../abilities/index.ts';
import { EMPTY_INPUT, TRAIL_STEP } from './common.ts';
import { chargeShot, useAbility, release, channel, jump } from './abilities.ts';
import { fireBeam } from './beams.ts';
import { damageShip } from './damage.ts';
import type { World } from '../sim.ts';
import type { Color, Input, StatMultipliers, StatusConfig, TetherConfig } from '../types.ts';
import type { Ship, Target } from '../entities.ts';

export function updateShip(world: World, s: Ship, input: Readonly<Partial<Input>>): void {
  const dt = world.dt;
  const c = s.cfg;

  s.cd.primary = Math.max(0, s.cd.primary - dt);
  s.cd.secondary = Math.max(0, s.cd.secondary - dt);
  s.shield = Math.max(0, s.shield - dt);
  s.invuln = Math.max(0, s.invuln - dt);
  s.planetHitCooldown = Math.max(0, s.planetHitCooldown - dt);
  s.energy = Math.min(c.energy.max, s.energy + c.energy.regenPerSecond * dt);
  if (s.cloak > 0) {
    s.cloak -= dt;
    if (s.cloak <= 0) { s.cloak = 0.0001; decloak(world, s); }
  }
  if (s.buff) {
    s.buff.t -= dt;
    if (s.buff.t <= 0) s.buff = null;
  }
  const buff = s.buff?.ab;
  s.wallHitCooldown = Math.max(0, s.wallHitCooldown - dt);
  for (const k of Object.keys(s.status) as (keyof Ship['status'])[]) s.status[k] = Math.max(0, s.status[k] - dt);
  updateDots(world, s);
  if (!s.alive) return;
  // Status effects scramble or cut the pilot's controls.
  if (s.status.shutdown > 0) {
    input = EMPTY_INPUT;
    s.holdCharge = null; // a charge being built up drains away
  } else if (s.status.invert > 0) {
    input = { ...input, left: input.right, right: input.left };
  }
  const mult = (k: keyof StatMultipliers) => statMultiplier(world, s, k);

  const turn = s.status.freeze > 0 ? 0 : (input.left ? 1 : 0) - (input.right ? 1 : 0);
  s.angle = normAngle(s.angle + turnIn(times(times(c.turnRate, turn), mult('turnMultiplier')), dt));

  s.thrusting = !!input.thrust;
  if (s.thrusting) {
    const thrust = c.thrust * mult('thrustMultiplier');
    const maxSpeed = c.maxSpeed * mult('maxSpeedMultiplier');
    const before = speedOf(s);
    s.vx += Math.cos(s.angle) * thrust * dt;
    s.vy += Math.sin(s.angle) * thrust * dt;
    // Thrust alone can't push past maxSpeed, but it can still steer.
    // Gravity (below) is free to sling you faster than that, and so is
    // thrust inside the planet's slingshot zone, so even a slow ship can
    // dive, burn and climb out of a heavy planet's pull.
    let limit = Math.max(Math.min(before, c.maxSpeed * 2.5), maxSpeed);
    limit = Math.max(limit, maxSpeed * world.slingshotMultiplier(s));
    limitSpeed(s, limit);
  }
  world.integrate(s, !buff?.ignoreGravity);
  if (s.trail) {
    s.trailTimer -= dt;
    if (s.trailTimer <= 0) {
      s.trailTimer += TRAIL_STEP;
      s.trail.push([s.x, s.y, s.vx, s.vy, s.angle]);
      if (s.trail.length > s.trailMax) s.trail.shift();
    }
  }

  updateOngoing(world, s);
  for (const slot of SLOTS) {
    const ab = c[slot];
    if (!ab) continue;
    const held = !!input[slot], was = !!s.prev[slot];
    if (ab.type === 'channel') {
      channel(world, s, ab, slot, held);
    } else if (ab.type === 'projectile' && ab.holdCharge) {
      chargeShot(world, s, ab, slot, held);
    } else if (held && !s.heldShot[slot]) {
      // A crystal that bursts on release is one shot per press: holding the
      // key keeps that one crystal flying instead of auto-repeating.
      if (useAbility(world, s, slot, !was) && ab.type === 'projectile' && ab.burstOnRelease) s.heldShot[slot] = true;
    }
    if (!held) s.heldShot[slot] = false;
    if (!held && was) release(world, s, slot);
  }
  s.prev = { ...input };
}

/** Buffs and a transformed mode multiply a ship's thrust, top speed, turning and damage. */
export function statMultiplier(world: World, s: Ship, key: keyof StatMultipliers): number {
  let m = s.buff?.ab[key] ?? 1;
  if (s.mode) m *= s.modeAb?.[key] ?? 1;
  return m;
}

/** Damage over time (corrosion) ticking away on a ship. */
export function updateDots(world: World, s: Ship): void {
  if (!s.dots.length) return;
  for (const d of s.dots) {
    d.next -= world.dt;
    if (d.next <= 0) {
      d.next += d.interval;
      d.left--;
      damageShip(world, s, d.damage, s.x, s.y);
      world.emit({ type: 'drain', id: s.id, x: s.x, y: s.y, color: d.color });
    }
  }
  s.dots = s.dots.filter((d) => d.left > 0);
}

/** Put a status effect ({ kind, duration }) on a ship that a hit got through to. */
export function applyStatus(world: World, t: Target, st: StatusConfig | null | undefined, color: Color): void {
  if (!st || t.kind !== 'ship' || !t.alive || t.shield > 0 || t.invuln > 0) return;
  t.status[st.kind] = Math.max(t.status[st.kind] ?? 0, st.duration);
  if (st.kind === 'shutdown') { t.channel = null; t.tractorTarget = null; t.charging = null; t.sweep = null; t.spool = null; }
  world.emit({ type: 'status', id: t.id, kind: st.kind, x: t.x, y: t.y, color });
}

/** Abilities that play out over time: charging beams, sweeps, jump spool. */
export function updateOngoing(world: World, s: Ship): void {
  const dt = world.dt;
  if (s.charging) {
    s.charging.t -= dt;
    if (s.charging.t <= 0) {
      const { ab, mult = 1 } = s.charging;
      s.charging = null;
      // A beam fed by the whole battery is wider as well as harder-hitting.
      fireBeam(world, s, ab, s.angle, { mult, width: (ab.width ?? 3) * Math.sqrt(mult) });
    }
  }
  if (s.sweep) {
    const sw = s.sweep;
    sw.t += dt;
    const k = Math.min(1, sw.t / sw.ab.sweepTime);
    const angle = turned(s.angle, toRadians(degrees(sw.ab.sweepArc / 2 - sw.ab.sweepArc * k)));
    fireBeam(world, s, sw.ab, angle, { hitSet: sw.hit, visualDuration: dt * 2.5 });
    if (k >= 1) s.sweep = null;
  }
  if (s.spool) {
    s.spool.t -= dt;
    if (s.spool.t <= 0) {
      const ab = s.spool.ab;
      s.spool = null;
      jump(world, s, ab);
    }
  }
}

/** A grapple line from `owner` to `target`, reeled in over time. */
export function attachTether(world: World, owner: Ship, target: Ship, cfg: TetherConfig): void {
  if (owner.tether) return; // a second claw can't renew a hold that is still on
  owner.tether = {
    target, t: cfg.duration, reel: cfg.reelSpeed ?? 0, minLength: cfg.minLength ?? 0,
    length: Math.max(cfg.minLength ?? 0, world.dist(owner, target)),
  };
  world.emit({ type: 'tether', id: owner.id, x: target.x, y: target.y });
}

/** The line can't stretch: when taut it stops the two drifting apart and reels them together. */
export function updateTether(world: World, s: Ship): void {
  const T = s.tether!, t = T.target;
  T.t -= world.dt;
  if (T.t <= 0 || !s.alive || !t.alive) {
    s.tether = null;
    world.emit({ type: 'snap', id: s.id, x: s.x, y: s.y });
    return;
  }
  T.length = Math.max(T.minLength, T.length - T.reel * world.dt);
  const dx = world.dx(s, t), dy = world.dy(s, t);
  const d = Math.hypot(dx, dy);
  if (d <= T.length || d === 0) return;
  const nx = dx / d, ny = dy / d;
  const ia = 1 / s.mass, ib = 1 / t.mass, tot = ia + ib;
  const over = (d - T.length) * 0.5; // ease back to length over a few steps
  s.x = wrapCoord(s.x + nx * over * (ia / tot), world.W); s.y = wrapCoord(s.y + ny * over * (ia / tot), world.H);
  t.x = wrapCoord(t.x - nx * over * (ib / tot), world.W); t.y = wrapCoord(t.y - ny * over * (ib / tot), world.H);
  // Relative speed along the line: positive means drifting apart. Reeling wants them closing.
  const sep = (t.vx - s.vx) * nx + (t.vy - s.vy) * ny;
  const want = T.length > T.minLength ? -T.reel : 0;
  if (sep <= want) return;
  const j = (sep - want) / tot;
  s.vx += nx * j * ia; s.vy += ny * j * ia;
  t.vx -= nx * j * ib; t.vy -= ny * j * ib;
}

export function decloak(world: World, s: Ship): void {
  if (s.cloak <= 0) return;
  s.cloak = 0;
  world.emit({ type: 'decloak', id: s.id, x: s.x, y: s.y });
}
