// A simple computer pilot. Each tick it looks at the world and returns the same
// input shape a keyboard player produces: { thrust, left, right, primary, secondary }.
//
// Priorities, in order: don't hit the planet, don't hit an asteroid, then fight.

import { type Rng } from './util.ts';
import { angleOf, degrees, fromDegrees, HALF_TURN, normAngle, QUARTER_TURN, radians, turned, times, toRadians, type Degrees, type Radians } from './angles.ts';
import type { World, Ship } from './sim.ts';
import type { Ability, BeamAbility, ChannelAbility, GameConfig, Input, ProjectileAbility, Slot } from './types.ts';
import { beamReach } from './beam-shape.ts';

/** What think() worked out, shared with want(). */
interface Situation {
  enemy: Ship | null;
  danger: boolean;
  /** Distance to the planet, and the distance that counts as too close. */
  pd: number;
  safe: number;
  dist: number;
  aimDiff: Radians;
  noseDiff?: Radians;
  asteroid?: boolean;
  thrustOverride?: boolean;
  ramming?: boolean;
}

export class AIPilot {
  world: World;
  ship: Ship;
  cfg: GameConfig['ai'];
  rng: Rng;
  decision: Input;
  thinkTimer: number;
  aimError: Radians;

  constructor(world: World, ship: Ship) {
    this.world = world;
    this.ship = ship;
    this.cfg = world.game.ai;
    this.rng = world.rng;
    this.decision = { thrust: false, left: false, right: false, primary: false, secondary: false };
    this.thinkTimer = 0;
    this.aimError = radians(0);
  }

  /** Called once per simulation step. Re-plans every `reactionTime` seconds. */
  update(): Input {
    this.thinkTimer -= this.world.dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer = this.cfg.reactionTime;
      this.aimError = toRadians(times(this.cfg.aimErrorDegrees, this.rng() * 2 - 1));
      this.decision = this.think();
    }
    return this.decision;
  }

  think(): Input {
    const w = this.world, s = this.ship, c = s.cfg;
    const out: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
    if (!s.alive) return out;

    let enemy = w.enemyOf(s);
    // A cloaked enemy is only noticed up close.
    if (enemy && enemy.cloak > 0 && w.arena.distance(s, enemy) > 160 + enemy.r) enemy = null;

    let desired: Radians | null = null;  // heading we want
    let wantThrust = false;
    let danger = false;

    // 1. Planet avoidance: project our path forward and see if it dips into the planet.
    const px = w.arena.dx(s, w.planet), py = w.arena.dy(s, w.planet);
    const pd = Math.hypot(px, py);
    const safe = w.planet.r + s.r + this.cfg.planetSafetyMargin;
    const approach = (s.vx * px + s.vy * py) / pd; // >0 when moving toward the planet
    const timeToSurface = approach > 0 ? (pd - safe) / approach : Infinity;
    if (pd < safe || timeToSurface < this.cfg.lookAheadTime) {
      danger = true;
      // Head out sideways (tangent), on whichever side we're already drifting toward.
      const away = angleOf(-px, -py);
      const cross = px * s.vy - py * s.vx;
      desired = turned(away, fromDegrees((cross > 0 ? -1 : 1) * 50));
      wantThrust = true;
    }
    const ctx: Situation = { enemy, danger, pd, safe, dist: Infinity, aimDiff: HALF_TURN };

    // 2. Asteroid avoidance: anything we'd hit within ~half a second.
    if (!danger) {
      for (const a of w.asteroids) {
        const ax = w.arena.dx(s, a), ay = w.arena.dy(s, a);
        const rvx = a.vx - s.vx, rvy = a.vy - s.vy;
        const rv2 = rvx * rvx + rvy * rvy;
        if (rv2 < 1) continue;
        const t = -(ax * rvx + ay * rvy) / rv2;
        if (t < 0 || t > 0.6) continue;
        const cx = ax + rvx * t, cy = ay + rvy * t;
        if (Math.hypot(cx, cy) < a.r + s.r + 8) {
          danger = ctx.danger = true;
          ctx.asteroid = true;
          desired = turned(angleOf(ax, ay), QUARTER_TURN);
          wantThrust = true;
          if (Math.abs(normAngle(angleOf(ax, ay) - s.angle)) < fromDegrees(15) && isWeapon(c.primary)) out.primary = true;
          break;
        }
      }
    }

    // 3. Fight. A decoy that looks closer than the real ship draws our aim.
    const lure = enemy && w.lureOf(s);
    if (enemy) {
      const tgt = lure?.kind === 'drone' ? lure : enemy;
      const ex = w.arena.dx(s, tgt), ey = w.arena.dy(s, tgt);
      const dist = Math.hypot(ex, ey);
      const weapon = isWeapon(c.primary) ? c.primary : c.secondary;
      let aimX = ex, aimY = ey;
      if (weapon?.type === 'projectile' && weapon.speed > 0) {
        // Lead the target: where will it be when our shot gets there?
        const relVx = tgt.vx - (weapon.inheritVelocity ? s.vx : 0);
        const relVy = tgt.vy - (weapon.inheritVelocity ? s.vy : 0);
        const t = Math.min(dist / weapon.speed, weapon.lifetime);
        aimX += relVx * t;
        aimY += relVy * t;
      }
      let aimAngle = turned(angleOf(aimX, aimY), this.aimError);
      if (weapon?.type === 'projectile' && weapon.sides?.length) {
        // Broadsides: turn whichever gun deck needs the least turning toward the target.
        const turn = (side: Degrees) => Math.abs(normAngle(aimAngle - toRadians(side) - s.angle));
        aimAngle = radians(aimAngle - toRadians(weapon.sides.reduce((a, b) => (turn(b) < turn(a) ? b : a))));
      }
      const aimDiff = normAngle(aimAngle - s.angle);
      Object.assign(ctx, { dist, aimDiff, noseDiff: normAngle(angleOf(ex, ey) - s.angle) });
      const preferred = c.ai?.preferredRange ?? 250;

      if (!danger) {
        desired = aimAngle;
        const speed = Math.hypot(s.vx, s.vy);
        const closingSpeed = (s.vx * ex + s.vy * ey) / Math.max(dist, 1);
        if (dist > preferred && Math.abs(aimDiff) < fromDegrees(40) && closingSpeed < c.maxSpeed * 0.7) wantThrust = true;
        if (dist < preferred * 0.5 && speed < c.maxSpeed * 0.3 && Math.abs(aimDiff) > fromDegrees(120)) wantThrust = true;
      }
    } else if (!danger) {
      // Nobody to fight (or they're cloaked): cruise in a loose orbit.
      desired = radians(angleOf(px, py) - QUARTER_TURN);
      wantThrust = Math.hypot(s.vx, s.vy) < Math.sqrt(w.GM / Math.max(pd, 1)) * 0.9;
    }

    out.primary = out.primary || this.want('primary', ctx);
    out.secondary = this.want('secondary', ctx);
    if (ctx.thrustOverride) wantThrust = true;
    if (ctx.ramming && enemy) desired = w.arena.bearing(s, enemy); // point the prow at them

    if (desired !== null) {
      const diff = normAngle(desired - s.angle);
      const dead = fromDegrees(3);
      if (diff > dead) out.left = true;
      else if (diff < -dead) out.right = true;
      out.thrust = wantThrust && Math.abs(diff) < fromDegrees(70);
    }
    return out;
  }

  /** Should we press (or keep holding) this ability's key right now? */
  want(slot: Slot, ctx: Situation): boolean {
    const w = this.world, s = this.ship;
    const ab = s.cfg[slot];
    if (!ab) return false;
    const { enemy, dist, aimDiff, danger } = ctx;
    const other = s.cfg[slot === 'primary' ? 'secondary' : 'primary'];
    const reserve = slot === 'secondary' && isWeapon(other) ? other.energyCost * 1.5 : 0;
    const affordable = s.energy >= ab.energyCost + reserve && s.cd[slot] <= 0;
    const range = abilityRange(ab);

    switch (ab.type) {
      case 'projectile': {
        if (ab.holdCharge) {
          const ch = s.holdCharge;
          if (ch?.slot === slot) {
            // Keep charging until it's worth it, then let go once lined up.
            if (!enemy) return false;
            const k = ch.t / ab.holdCharge.maxTime;
            const tol = Math.max(fromDegrees(4), Math.atan2(enemy.r, dist));
            return !(k >= 0.6 && Math.abs(aimDiff) < tol && dist < range);
          }
          if (s.heldShot[slot]) return false;
          return affordable && !!enemy && dist < range * 1.3 && Math.abs(aimDiff) < fromDegrees(60);
        }
        if (ab.spawnAt === 'enemy') return affordable && !!enemy && dist < (ab.range ?? 0);
        if (ab.orbit) return affordable && !!enemy && dist < 1100;
        if (ab.explode?.hurtsOwner && enemy && dist < ab.explode.radius + s.r + 60) return false; // too close to throw a nova
        if (ab.burstOnRelease) {
          // Hold while our crystal flies; let go when it is next to the enemy.
          const mine = w.projectiles.find((p) => p.owner === s && p.ability === ab);
          if (mine) return !!enemy && w.arena.distance(mine, enemy) > 90 + enemy.r && mine.age < ab.lifetime - 0.05;
          // Our crystal is gone but the key is still down: let go so the next press fires.
          if (s.heldShot[slot]) return false;
        }
        if (!enemy || !affordable) return false;
        if (ab.tether && s.tether) return false; // already hooked: save the energy
        if (ab.triggerRadius) return dist < 450;
        if ((ab.spread ?? 0) >= 180) {
          const threats = w.projectiles.some((p) => p.owner.player !== s.player && w.arena.distance(s, p) < range + 40)
            || w.drones.some((d) => d.owner.player !== s.player && w.arena.distance(s, d) < range + 40);
          return threats || dist < range + enemy.r;
        }
        const tol = ab.homing ? fromDegrees(50) : Math.max(fromDegrees(6), Math.atan2(enemy.r, dist)) + toRadians(ab.spread ?? degrees(0)) * 0.4;
        return dist < range && Math.abs(aimDiff) < tol;
      }
      case 'beam': {
        if (ab.autoAim) return affordable && !!w.autoTarget(s, ab);
        if (!enemy || !affordable) return false;
        // A battery-draining superweapon waits for a full-ish battery.
        if (ab.scalesWithEnergy && s.energy < s.cfg.energy.max * (this.cfg.superweaponCharge ?? 0.8)) return false;
        const reach = beamReach(ab.look, ab.width ?? 3, dist - s.r, ab.range); // a tendril's writhing band is wider than its line
        const tol = ab.sweepArc ? toRadians(degrees(ab.sweepArc / 2)) : Math.max(fromDegrees(5), Math.atan2(enemy.r + reach, dist));
        return dist < range + enemy.r && Math.abs(aimDiff) < tol;
      }
      case 'channel':
        if (!enemy || s.energy <= 4) return false;
        // A light wall goes up when the enemy is behind us.
        if (ab.trail) return dist < 650 && Math.abs(ctx.noseDiff ?? 0) > fromDegrees(100);
        if (ab.damagePerSecond > 0) return dist < ab.range + enemy.r && Math.abs(aimDiff) < Math.max(fromDegrees(5), Math.atan2(enemy.r, dist));
        if (!ab.pullForce) return dist < ab.range; // a web just needs the enemy in range
        return dist < ab.range && dist > s.r + enemy.r + 60;
      case 'shield':
        if (!affordable || !enemy) return false;
        return this.incoming(0.3) || this.beamOnMe(enemy, dist);
      case 'blink':
        if (!affordable) return false;
        // A damaging dive goes straight through an enemy dead ahead.
        if (ab.pathDamage && enemy && !danger && dist < ab.distance - enemy.r && Math.abs(ctx.noseDiff ?? 0) < Math.max(fromDegrees(5), Math.atan2(enemy.r * 0.8, dist))) return true;
        if (danger && !ctx.asteroid) return Math.abs(normAngle(angleOf(-w.arena.dx(s, w.planet), -w.arena.dy(s, w.planet)) - s.angle)) < fromDegrees(60);
        if (!enemy) return false;
        if (this.incoming(0.2)) return true;
        return dist > ab.distance + 120 && Math.abs(aimDiff) < fromDegrees(10) && s.cd.primary <= 0 && s.energy > ab.energyCost + (other?.energyCost ?? 0);
      case 'teleport':
        if (!affordable) return false;
        if (ab.destination === 'behindEnemy') return !!enemy && !danger && dist > 500 && s.energy >= ab.energyCost + (other?.energyCost ?? 0) * 2;
        if (ctx.pd < ctx.safe * 0.7) return true;
        return !!enemy && s.crew < s.crewMax * 0.35 && dist < 320;
      case 'summon':
        if (ab.drone === 'decoy') {
          if (!affordable) return false;
          const seekers = w.projectiles.some((p) => p.owner.player !== s.player && (p.homing || p.orbit) && w.arena.distance(s, p) < 500)
            || w.drones.some((d) => d.owner.player !== s.player && d.type !== 'decoy' && w.arena.distance(s, d) < 450);
          return seekers || (!!enemy && dist < 280);
        }
        return affordable && !!enemy && dist < 1000;
      case 'transform': {
        // Guardian mode to dogfight up close, fighter mode to get there.
        const want = enemy && !danger && dist < (s.cfg.ai?.preferredRange ?? 250) * 1.5 ? 1 : 0;
        return affordable && s.mode !== want;
      }
      case 'improbability':
        if (!affordable || !enemy) return false;
        return this.incoming(0.3) || (dist < 650 && s.energy >= s.cfg.energy.max * 0.85);
      case 'rewind':
        if (!affordable) return false;
        return this.incoming(0.2) || (danger && !ctx.asteroid && ctx.pd < ctx.safe * 0.8);
      case 'buff':
        if (!affordable) return false;
        if (ab.ramDamage) {
          if (s.buff?.ab === ab) { ctx.thrustOverride = ctx.ramming = true; return false; }
          // Line up the prow first (only when there's energy to spare), then charge.
          if (!enemy || danger || dist > 520) return false;
          if (s.energy >= ab.energyCost + 4) ctx.ramming = true;
          return Math.abs(ctx.noseDiff ?? 0) < fromDegrees(12);
        }
        if (ab.evadeChance) return this.incoming(0.4) || this.beamOnMe(enemy, dist);
        if (ab.zeroVelocity) return danger && !ctx.asteroid && ctx.pd < ctx.safe;
        if (danger) { ctx.thrustOverride = true; return true; }
        return !!enemy && dist > 600 && Math.abs(aimDiff) < fromDegrees(20);
      case 'area': {
        if (!affordable) return false;
        if (ab.status) return !!enemy && dist < ab.radius * 0.9 + enemy.r;
        let threats = 0;
        for (const p of w.projectiles) if (p.owner.player !== s.player && w.arena.distance(s, p) < ab.radius) threats++;
        for (const d of w.drones) if (d.owner.player !== s.player && w.arena.distance(s, d) < ab.radius) threats += 2;
        if (ab.subvert) return threats >= 2;
        return threats >= 2 || (!!enemy && dist < ab.radius * 0.8 + enemy.r);
      }
      case 'cloak':
        return s.cloak <= 0 && affordable && !!enemy && dist > 380;
      case 'maneuver':
        return affordable && !!enemy && Math.abs(aimDiff) > fromDegrees(140) && dist < 450;
      default:
        return false;
    }
  }

  /** Is the enemy's beam pointed at us and in range? */
  beamOnMe(enemy: Ship | null, dist: number): boolean {
    if (!enemy) return false;
    const w = this.world, s = this.ship;
    const beam = [enemy.cfg.primary, enemy.cfg.secondary].find((a): a is BeamAbility | ChannelAbility => isBeam(a) || (a?.type === 'channel' && a.damagePerSecond > 0));
    if (!beam || dist > beam.range + s.r) return false;
    if (beam.type === 'beam' && !enemy.charging && enemy.cd.primary > 0.05 && enemy.cd.secondary > 0.05) return false;
    const toMe = w.arena.bearing(enemy, s);
    return Math.abs(normAngle(toMe - enemy.angle)) < fromDegrees(10);
  }

  /** Is an enemy shot about to hit us within `t` seconds? */
  incoming(t: number): boolean {
    const w = this.world, s = this.ship;
    for (const p of w.projectiles) {
      if (p.owner.player === s.player) continue;
      const px = w.arena.dx(s, p), py = w.arena.dy(s, p);
      const d = Math.hypot(px, py);
      const rvx = p.vx - s.vx, rvy = p.vy - s.vy;
      const approach = -(px * rvx + py * rvy) / Math.max(d, 1);
      if (approach > 0 && (d - s.r) / approach < t) return true;
    }
    return false;
  }
}

function isWeapon(ab: Ability | undefined): ab is ProjectileAbility | BeamAbility {
  return !!ab && (ab.type === 'beam' || (ab.type === 'projectile' && !ab.triggerRadius));
}

function isBeam(ab: Ability | undefined): ab is BeamAbility {
  return ab?.type === 'beam';
}

function abilityRange(ab: Ability | undefined): number {
  if (!ab) return 0;
  if (ab.type === 'beam') return ab.range;
  if (ab.type === 'projectile') {
    if (ab.returns) return ab.speed * ab.returns.after * 1.3;
    return ab.speed * ab.lifetime * (ab.homing ? 1.3 : 0.85);
  }
  return 0;
}
