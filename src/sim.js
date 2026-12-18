// The combat simulation. Pure JavaScript with no DOM or three.js, so the same
// code drives the browser game and the headless balance simulator in tools/.
//
// Coordinates: x to the right, y up, angles in radians (0 = +x, CCW positive).
// The arena is a torus: leaving one edge brings you in at the opposite edge.

import { wrapDelta, wrapCoord, normAngle, makeRng, DEG } from './util.js';

const EMPTY_INPUT = Object.freeze({ thrust: false, left: false, right: false, primary: false, secondary: false });
const SLOTS = ['primary', 'secondary'];

export class World {
  /**
   * @param {object} game     contents of config/game.json (with defaults applied)
   * @param {object[]} ships  one ship config per player
   * @param {object} [opts]   { seed }
   */
  constructor(game, ships, opts = {}) {
    this.game = game;
    this.W = game.arena.width;
    this.H = game.arena.height;
    this.dt = game.physics.timestep;
    // Holding a key repeats an ability at one shared rate for every ship;
    // energy is the real limit. (Abilities may still set their own cooldown.)
    this.repeatInterval = 1 / (game.combat?.repeatsPerSecond ?? 8);
    this.rng = makeRng(opts.seed ?? (Math.random() * 2 ** 32));
    this.time = 0;
    this.nextId = 1;
    this.events = [];
    this.ships = [];
    this.projectiles = [];
    this.drones = [];
    this.asteroids = [];
    this.asteroidRespawnTimers = [];
    this.over = false;
    this.winner = null; // player index, or -1 for a draw
    this.endTimer = null;

    const p = game.planet;
    this.planet = { kind: 'planet', x: p.x, y: p.y, vx: 0, vy: 0, r: p.radius, mass: p.mass };
    this.GM = game.physics.gravitationalConstant * p.mass;

    ships.forEach((cfg, i) => this.ships.push(this.makeShip(cfg, i)));
    for (let i = 0; i < game.asteroids.count; i++) this.spawnAsteroid();
  }

  // ---------------------------------------------------------------- spawning

  makeShip(cfg, player) {
    const start = this.game.match.startPositions[player % this.game.match.startPositions.length];
    const ship = {
      id: this.nextId++, kind: 'ship', player, cfg,
      x: start.x, y: start.y, vx: 0, vy: 0,
      angle: (start.angle ?? 0) * DEG,
      r: cfg.radius, mass: cfg.mass,
      crew: cfg.crew, crewMax: cfg.crewMax ?? cfg.crew, energy: cfg.energy.max,
      cd: { primary: 0, secondary: 0 },
      shield: 0, invuln: 0, cloak: 0, cloakBonus: 1,
      buff: null,          // { ab, t }
      charging: null,      // { ab, slot, t }  beam charging up
      sweep: null,         // { ab, t, hit:Set } sweeping beam
      spool: null,         // { ab, t } jump drive spooling
      channel: null,       // ability currently channelled (tractor beam)
      tractorTarget: null,
      prev: EMPTY_INPUT,
      heldShot: { primary: false, secondary: false },
      planetHitCooldown: 0, thrusting: false, alive: true, muzzleIndex: 0,
    };
    if (this.game.match.startOrbiting) {
      // Start on a circular counter-clockwise orbit so nobody falls straight in.
      const dx = ship.x - this.planet.x, dy = ship.y - this.planet.y;
      const r = Math.hypot(dx, dy);
      if (r > 0) {
        const v = Math.sqrt(this.GM / r);
        ship.vx = (-dy / r) * v;
        ship.vy = (dx / r) * v;
      }
    }
    return ship;
  }

  spawnAsteroid(at) {
    const a = this.game.asteroids;
    const rng = this.rng;
    const r = at?.r ?? rng.range(a.minRadius, a.maxRadius);
    let x, y, vx, vy;
    if (at) {
      ({ x, y, vx, vy } = at);
    } else {
      // Pick a spot away from the planet and the ships, on a rough orbit.
      const maxDist = Math.min(this.W, this.H) / 2 - r;
      for (let tries = 0; tries < 30; tries++) {
        const dist = rng.range(a.spawnMinDistanceFromPlanet, maxDist);
        const th = rng() * Math.PI * 2;
        x = this.planet.x + Math.cos(th) * dist;
        y = this.planet.y + Math.sin(th) * dist;
        if (this.ships.every((s) => !s.alive || this.dist(s, { x, y }) > 160 + s.r)) break;
      }
      const dx = x - this.planet.x, dy = y - this.planet.y;
      const d = Math.hypot(dx, dy);
      const v = Math.sqrt(this.GM / d) * rng.range(a.orbitalFraction[0], a.orbitalFraction[1]);
      const dir = rng() < 0.5 ? 1 : -1;
      vx = (-dy / d) * v * dir;
      vy = (dx / d) * v * dir;
    }
    const ast = {
      id: this.nextId++, kind: 'asteroid',
      x, y, vx, vy, r,
      mass: a.density * r * r,
      hp: Math.max(1, Math.ceil(r * a.hpPerRadius)),
      maxHp: Math.max(1, Math.ceil(r * a.hpPerRadius)),
      alive: true,
    };
    this.asteroids.push(ast);
    return ast;
  }

  // ---------------------------------------------------------------- helpers

  emit(ev) {
    this.events.push(ev);
    this.onEvent?.(ev, this); // e.g. the sound system
    if (this.events.length > 4000) this.events.splice(0, this.events.length - 4000);
  }

  /** Take and clear the event queue (explosions, beams, hits...). */
  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }

  dx(a, b) { return wrapDelta(b.x - a.x, this.W); }
  dy(a, b) { return wrapDelta(b.y - a.y, this.H); }
  dist(a, b) { return Math.hypot(this.dx(a, b), this.dy(a, b)); }

  gravityAt(x, y) {
    const g = this.game.physics;
    const dx = wrapDelta(this.planet.x - x, this.W);
    const dy = wrapDelta(this.planet.y - y, this.H);
    const d2 = dx * dx + dy * dy + g.gravitySoftening * g.gravitySoftening;
    const a = this.GM / (d2 * Math.sqrt(d2));
    return [dx * a, dy * a];
  }

  integrate(e, gravity) {
    const dt = this.dt;
    if (gravity) {
      const [ax, ay] = this.gravityAt(e.x, e.y);
      e.vx += ax * dt;
      e.vy += ay * dt;
    }
    const cap = this.game.physics.absoluteMaxSpeed;
    const sp = Math.hypot(e.vx, e.vy);
    if (sp > cap) { e.vx *= cap / sp; e.vy *= cap / sp; }
    e.x = wrapCoord(e.x + e.vx * dt, this.W);
    e.y = wrapCoord(e.y + e.vy * dt, this.H);
  }

  enemyOf(ship) {
    let best = null, bestD = Infinity;
    for (const s of this.ships) {
      if (s === ship || !s.alive || s.player === ship.player) continue;
      const d = this.dist(ship, s);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /** Things an enemy weapon can damage: ships and drones not owned by `owner`'s side. */
  hostileTargets(owner) {
    const out = [];
    for (const s of this.ships) if (s.alive && s.player !== owner.player) out.push(s);
    for (const d of this.drones) if (d.alive && d.owner.player !== owner.player) out.push(d);
    return out;
  }

  // ---------------------------------------------------------------- main step

  /** Advance one fixed timestep. `inputs[i]` controls ships[i]. */
  step(inputs = []) {
    this.time += this.dt;

    this.ships.forEach((s, i) => { if (s.alive) this.updateShip(s, inputs[i] ?? EMPTY_INPUT); });
    for (const p of this.projectiles) if (p.alive) this.updateProjectile(p);
    for (const d of this.drones) if (d.alive) this.updateDrone(d);
    for (const a of this.asteroids) this.integrate(a, true);

    this.collide();

    this.projectiles = this.projectiles.filter((p) => p.alive);
    this.drones = this.drones.filter((d) => d.alive);
    this.asteroids = this.asteroids.filter((a) => a.alive);
    this.updateAsteroidRespawn();
    this.checkEnd();
  }

  updateShip(s, input) {
    const dt = this.dt;
    const c = s.cfg;

    s.cd.primary = Math.max(0, s.cd.primary - dt);
    s.cd.secondary = Math.max(0, s.cd.secondary - dt);
    s.shield = Math.max(0, s.shield - dt);
    s.invuln = Math.max(0, s.invuln - dt);
    s.planetHitCooldown = Math.max(0, s.planetHitCooldown - dt);
    s.energy = Math.min(c.energy.max, s.energy + c.energy.regenPerSecond * dt);
    if (s.cloak > 0) {
      s.cloak -= dt;
      if (s.cloak <= 0) { s.cloak = 0.0001; this.decloak(s); }
    }
    if (s.buff) {
      s.buff.t -= dt;
      if (s.buff.t <= 0) s.buff = null;
    }
    const buff = s.buff?.ab;

    const turn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    s.angle = normAngle(s.angle + turn * c.turnRate * DEG * dt);

    s.thrusting = !!input.thrust;
    if (s.thrusting) {
      const thrust = c.thrust * (buff?.thrustMultiplier ?? 1);
      const maxSpeed = c.maxSpeed * (buff?.maxSpeedMultiplier ?? 1);
      const before = Math.hypot(s.vx, s.vy);
      s.vx += Math.cos(s.angle) * thrust * dt;
      s.vy += Math.sin(s.angle) * thrust * dt;
      // Thrust alone can't push past maxSpeed, but it can still steer.
      // Gravity (below) is free to sling you faster than that.
      const after = Math.hypot(s.vx, s.vy);
      const limit = Math.max(Math.min(before, c.maxSpeed * 2.5), maxSpeed);
      if (after > limit) { s.vx *= limit / after; s.vy *= limit / after; }
    }
    this.integrate(s, !buff?.ignoreGravity);

    this.updateOngoing(s, input);
    for (const slot of SLOTS) {
      const ab = c[slot];
      if (!ab) continue;
      const held = !!input[slot], was = !!s.prev[slot];
      if (ab.type === 'channel') {
        this.channel(s, ab, slot, held);
      } else if (held && !s.heldShot[slot]) {
        // A crystal that bursts on release is one shot per press: holding the
        // key keeps that one crystal flying instead of auto-repeating.
        if (this.useAbility(s, slot, !was) && ab.burstOnRelease) s.heldShot[slot] = true;
      }
      if (!held) s.heldShot[slot] = false;
      if (!held && was) this.release(s, slot);
    }
    s.prev = { ...input };
  }

  /** Abilities that play out over time: charging beams, sweeps, jump spool. */
  updateOngoing(s) {
    const dt = this.dt;
    if (s.charging) {
      s.charging.t -= dt;
      if (s.charging.t <= 0) {
        const { ab } = s.charging;
        s.charging = null;
        this.fireBeam(s, ab, s.angle);
      }
    }
    if (s.sweep) {
      const sw = s.sweep;
      sw.t += dt;
      const k = Math.min(1, sw.t / sw.ab.sweepTime);
      const angle = s.angle + (sw.ab.sweepArc / 2 - sw.ab.sweepArc * k) * DEG;
      this.fireBeam(s, sw.ab, angle, sw.hit, dt * 2.5);
      if (k >= 1) s.sweep = null;
    }
    if (s.spool) {
      s.spool.t -= dt;
      if (s.spool.t <= 0) {
        const ab = s.spool.ab;
        s.spool = null;
        this.jump(s, ab);
      }
    }
  }

  updateProjectile(p) {
    const dt = this.dt;
    p.age += dt;
    if (p.age >= p.lifetime) {
      p.alive = false;
      if (p.burst) this.burst(p);
      else this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
      return;
    }
    if (p.homing) {
      const target = this.enemyOf(p.owner);
      let heading = Math.atan2(p.vy, p.vx);
      if (target && target.cloak <= 0) {
        const want = Math.atan2(this.dy(p, target), this.dx(p, target));
        const maxTurn = p.homing.turnRate * DEG * dt;
        heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(want - heading)));
      }
      let sp = Math.hypot(p.vx, p.vy);
      sp = Math.min(p.homing.maxSpeed, sp + p.homing.acceleration * dt);
      p.vx = Math.cos(heading) * sp;
      p.vy = Math.sin(heading) * sp;
    }
    this.integrate(p, p.gravity);
    if (p.vx || p.vy) p.angle = Math.atan2(p.vy, p.vx);

    // Proximity mines.
    if (p.triggerRadius && p.age > this.game.combat.projectileArmTime * 2) {
      for (const t of this.hostileTargets(p.owner)) {
        if (this.dist(p, t) < p.triggerRadius + t.r) {
          p.alive = false;
          this.emit({ type: 'explosion', x: p.x, y: p.y, size: p.triggerRadius, color: p.color, debris: true, what: 'mine' });
          for (const u of this.hostileTargets(p.owner)) {
            if (this.dist(p, u) < p.triggerRadius + u.r) this.damage(u, p.damage, p.x, p.y, p.owner);
          }
          break;
        }
      }
    }
  }

  updateDrone(d) {
    const dt = this.dt;
    d.life -= dt;
    if (d.life <= 0 || !d.owner.alive) { this.killDrone(d, false); return; }

    if (d.type === 'leech' && d.attached) {
      const t = d.attached;
      if (!t.alive) { this.killDrone(d, false); return; }
      d.x = wrapCoord(t.x + d.offX, this.W);
      d.y = wrapCoord(t.y + d.offY, this.H);
      d.vx = t.vx; d.vy = t.vy;
      t.energy = Math.max(0, t.energy - d.ab.drainPerSecond * dt);
      d.drain -= dt;
      if (d.drain <= 0) this.killDrone(d, false);
      return;
    }

    const target = this.enemyOf(d.owner);
    let heading = Math.atan2(d.vy, d.vx);
    if (target && target.cloak <= 0) {
      let tx = this.dx(d, target), ty = this.dy(d, target);
      if (d.type === 'fighter') {
        // Circle the target at a short distance rather than ramming it.
        const dist = Math.hypot(tx, ty);
        const orbit = 110 + target.r;
        if (dist < orbit * 1.5) { const s = d.side; const nx = -ty * s, ny = tx * s; tx = nx; ty = ny; }
      }
      const want = Math.atan2(ty, tx);
      const maxTurn = d.ab.turnRate * DEG * dt;
      heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(want - heading)));

      if (d.type === 'fighter') {
        d.fireCd -= dt;
        const ax = this.dx(d, target), ay = this.dy(d, target);
        const aim = Math.atan2(ay, ax);
        if (d.fireCd <= 0 && Math.hypot(ax, ay) < 320) {
          d.fireCd = d.ab.fireCooldown;
          this.spawnProjectile(d.owner, {
            x: d.x, y: d.y, angle: aim, speed: 600, vx: d.vx, vy: d.vy,
            ab: { damage: d.ab.damage, radius: 2.5, lifetime: 0.6, color: d.ab.color, look: 'bolt', gravity: false, mass: 0 },
            noFriendly: true,
          });
        }
      }
    }
    d.vx = Math.cos(heading) * d.ab.speed;
    d.vy = Math.sin(heading) * d.ab.speed;
    d.angle = heading;
    this.integrate(d, false);
  }

  // ---------------------------------------------------------------- abilities

  spend(s, slot, ab) {
    if (s.cd[slot] > 0 || s.energy < ab.energyCost) return false;
    s.energy -= ab.energyCost;
    s.cd[slot] = Math.max(ab.cooldown ?? 0, this.repeatInterval);
    return true;
  }

  /** `pressed` is true on the step the key went down (for toggles). */
  useAbility(s, slot, pressed = true) {
    const ab = s.cfg[slot];
    if (!ab) return false;
    if (s.spool || s.charging) return false;

    if (ab.type === 'cloak' && s.cloak > 0) {
      if (pressed) this.decloak(s);
      return false;
    }
    if (ab.type === 'shield' && s.shield > 0) return false;
    if (ab.type === 'buff' && s.buff) return false;
    if (ab.type === 'beam' && s.sweep) return false;
    if (ab.maxActive && this.countActive(s, ab) >= ab.maxActive) return false;
    if (!this.spend(s, slot, ab)) return false;

    // Attacking reveals a cloaked ship; the first shot hits harder.
    let mult = 1;
    if (s.cloak > 0 && ab.type !== 'cloak' && ['projectile', 'beam', 'summon'].includes(ab.type)) {
      mult = SLOTS.map((k) => s.cfg[k]).find((a) => a?.type === 'cloak')?.firstShotMultiplier ?? 1;
      this.decloak(s);
    }

    switch (ab.type) {
      case 'projectile': this.fireProjectiles(s, ab, mult); break;
      case 'beam':
        if (ab.chargeTime > 0) { s.charging = { ab, slot, t: ab.chargeTime }; this.emit({ type: 'charge', id: s.id, time: ab.chargeTime, color: ab.color }); }
        else if (ab.sweepArc > 0) s.sweep = { ab, t: 0, hit: new Set() };
        else this.fireBeam(s, ab, s.angle, null, null, mult);
        break;
      case 'shield':
        s.shield = ab.duration;
        break;
      case 'blink': this.blink(s, ab); break;
      case 'summon': this.summon(s, ab); break;
      case 'buff':
        s.buff = { ab, t: ab.duration };
        if (ab.zeroVelocity) { s.vx = 0; s.vy = 0; }
        this.emit({ type: 'buff', id: s.id, color: ab.color });
        break;
      case 'area': this.pulse(s, ab); break;
      case 'cloak':
        s.cloak = ab.duration;
        this.emit({ type: 'cloak', id: s.id, x: s.x, y: s.y, color: ab.color });
        break;
      case 'maneuver': {
        const turn = (ab.rotate ?? 180) * DEG;
        s.angle = normAngle(s.angle + turn);
        // velocity: "keep" (drift on as before), "rotate" (turn the velocity with
        // the ship, so a 180 flip reverses course) or "stop".
        if (ab.velocity === 'stop') { s.vx = 0; s.vy = 0; }
        else if (ab.velocity === 'rotate') {
          const c = Math.cos(turn), sn = Math.sin(turn);
          [s.vx, s.vy] = [s.vx * c - s.vy * sn, s.vx * sn + s.vy * c];
        }
        this.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
        break;
      }
      case 'teleport':
        s.spool = { ab, t: ab.spoolTime ?? 0 };
        this.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime ?? 0, color: ab.color });
        break;
      default: console.warn(`Unknown ability type "${ab.type}" on ${s.cfg.id}`);
    }
    this.emit({ type: 'ability', id: s.id, slot, ability: ab.type });
    return true;
  }

  release(s, slot) {
    const ab = s.cfg[slot];
    if (ab?.burst && ab.burstOnRelease) {
      for (const p of this.projectiles) if (p.alive && p.owner === s && p.ability === ab) { p.alive = false; this.burst(p); }
    }
  }

  countActive(s, ab) {
    let n = 0;
    for (const p of this.projectiles) if (p.alive && p.owner === s && p.ability === ab) n++;
    for (const d of this.drones) if (d.alive && d.owner === s && d.ab === ab) n++;
    return n;
  }

  channel(s, ab, slot, held) {
    s.channel = null;
    s.tractorTarget = null;
    if (!held || s.energy <= 0) return;
    s.energy = Math.max(0, s.energy - ab.drainPerSecond * this.dt);
    s.channel = ab;
    const t = this.enemyOf(s);
    if (!t || t.cloak > 0) return;
    const dx = this.dx(t, s), dy = this.dy(t, s);
    const d = Math.hypot(dx, dy);
    if (d > ab.range || d < s.r + t.r + 5) return;
    s.tractorTarget = t;
    const a = ab.pullForce / t.mass;
    t.vx += (dx / d) * a * this.dt;
    t.vy += (dy / d) * a * this.dt;
    // Newton's third law: the puller is tugged too.
    const b = ab.pullForce / s.mass;
    s.vx -= (dx / d) * b * this.dt;
    s.vy -= (dy / d) * b * this.dt;
  }

  spawnProjectile(owner, o) {
    const ab = o.ab;
    const p = {
      id: this.nextId++, kind: 'projectile', owner, ability: o.ability ?? null,
      x: wrapCoord(o.x, this.W), y: wrapCoord(o.y, this.H),
      vx: Math.cos(o.angle) * (o.speed ?? ab.speed) + (o.vx ?? 0),
      vy: Math.sin(o.angle) * (o.speed ?? ab.speed) + (o.vy ?? 0),
      angle: o.angle, r: ab.radius, mass: ab.mass ?? 0, damage: (o.damage ?? ab.damage) * (o.mult ?? 1),
      age: 0, lifetime: ab.lifetime, gravity: !!ab.gravity, homing: ab.homing ?? null,
      shootable: !!ab.shootable, destroysProjectiles: !!ab.destroysProjectiles,
      triggerRadius: ab.triggerRadius ?? 0, burst: ab.burst ?? null,
      noFriendly: !!o.noFriendly,
      color: ab.color, look: ab.look ?? 'bolt', alive: true,
    };
    this.projectiles.push(p);
    return p;
  }

  fireProjectiles(s, ab, mult = 1) {
    const cos = Math.cos(s.angle), sin = Math.sin(s.angle);
    let muzzles = ab.muzzles?.length ? ab.muzzles : [{ x: s.r, y: 0 }];
    if (ab.alternateMuzzles) muzzles = [muzzles[s.muzzleIndex++ % muzzles.length]];
    const count = ab.count ?? 1;
    const spread = (ab.spread ?? 0) * DEG;
    const ring = spread >= Math.PI * 2 - 1e-6;
    for (const m of muzzles) {
      for (let i = 0; i < count; i++) {
        let off = 0, lateral = 0;
        if (count > 1) {
          if (ring) off = (i * Math.PI * 2) / count;
          else if (spread > 0) off = -spread / 2 + (spread * i) / (count - 1);
          else lateral = (i - (count - 1) / 2) * Math.min(10, s.r * 0.5);
        }
        const mx = ring ? 0 : m.x, my = m.y + lateral;
        const a = s.angle + off;
        const startR = ring ? s.r + ab.radius + 2 : 0;
        this.spawnProjectile(s, {
          x: s.x + mx * cos - my * sin + Math.cos(a) * startR,
          y: s.y + mx * sin + my * cos + Math.sin(a) * startR,
          angle: a, vx: ab.inheritVelocity ? s.vx : 0, vy: ab.inheritVelocity ? s.vy : 0,
          ab, ability: ab, mult,
        });
      }
    }
  }

  burst(p) {
    const b = p.burst;
    this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
    for (let i = 0; i < b.count; i++) {
      const a = (i * Math.PI * 2) / b.count + p.angle;
      this.spawnProjectile(p.owner, {
        x: p.x, y: p.y, angle: a, speed: b.speed, vx: p.vx, vy: p.vy,
        ab: { damage: b.damage, radius: 2.5, lifetime: b.lifetime, color: p.color, look: 'shard', gravity: p.gravity, mass: 0.1 },
        noFriendly: true,
      });
    }
  }

  /** Hit-scan along `angle`. `hitSet` makes a sweeping beam hit each target once. */
  fireBeam(s, ab, angle, hitSet = null, visualDuration = null, mult = 1) {
    const dirx = Math.cos(angle), diry = Math.sin(angle);
    const ox = s.x + dirx * s.r, oy = s.y + diry * s.r;
    const origin = { x: ox, y: oy };
    const hits = [];
    let stopT = ab.range;
    const targets = [this.planet, ...this.hostileTargets(s), ...this.asteroids, ...this.projectiles.filter((p) => p.shootable && p.owner.player !== s.player)];
    for (const t of targets) {
      if (!t.alive && t.kind !== 'planet') continue;
      const rx = this.dx(origin, t), ry = this.dy(origin, t);
      const along = rx * dirx + ry * diry;
      if (along < -t.r || along > ab.range + t.r) continue;
      const perp = Math.abs(rx * diry - ry * dirx);
      if (perp > t.r) continue;
      hits.push({ t, at: Math.max(0, along - Math.sqrt(t.r * t.r - perp * perp)) });
    }
    hits.sort((a, b) => a.at - b.at);
    for (const h of hits) {
      if (h.at > stopT) break;
      if (h.t.kind === 'planet') { stopT = h.at; break; }
      if (!ab.pierces) stopT = h.at;
      if (!hitSet || !hitSet.has(h.t.id)) {
        hitSet?.add(h.t.id);
        const hx = ox + dirx * h.at, hy = oy + diry * h.at;
        if (h.t.kind === 'asteroid') this.damageAsteroid(h.t, ab.damage * mult);
        else if (h.t.kind === 'projectile') { h.t.alive = false; this.emit({ type: 'impact', x: hx, y: hy, color: h.t.color }); }
        else {
          this.damage(h.t, ab.damage * mult, hx, hy, s);
          if (ab.crewStolen && h.t.kind === 'ship' && s.crew < s.crewMax) {
            s.crew = Math.min(s.crewMax, s.crew + ab.crewStolen);
            this.emit({ type: 'heal', id: s.id, x: s.x, y: s.y, color: ab.color });
          }
        }
      }
      if (!ab.pierces) break;
    }
    this.emit({ type: 'beam', x: ox, y: oy, angle, length: stopT, color: ab.color, width: ab.width ?? 3, duration: visualDuration ?? ab.duration ?? 0.1, owner: s.id });
  }

  blink(s, ab) {
    const from = { x: s.x, y: s.y };
    let d = ab.distance;
    // Never land inside the planet: keep going until clear of it.
    for (let i = 0; i < 20; i++) {
      const nx = wrapCoord(s.x + Math.cos(s.angle) * d, this.W);
      const ny = wrapCoord(s.y + Math.sin(s.angle) * d, this.H);
      if (this.dist({ x: nx, y: ny }, this.planet) > this.planet.r + s.r + 10) {
        s.x = nx; s.y = ny;
        break;
      }
      d += 40;
    }
    if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
    this.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color });
  }

  jump(s, ab) {
    const enemy = this.enemyOf(s);
    const from = { x: s.x, y: s.y };
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 40; i++) {
      const c = { x: this.rng.range(-this.W / 2, this.W / 2), y: this.rng.range(-this.H / 2, this.H / 2) };
      const dp = this.dist(c, this.planet);
      if (dp < this.planet.r + s.r + 120) continue;
      const de = enemy ? this.dist(c, enemy) : Infinity;
      const ok = de >= (ab.minDistanceFromEnemy ?? 0);
      const score = (ok ? 1e6 : 0) + Math.min(de, 5000) - i;
      if (score > bestScore) { bestScore = score; best = c; }
      if (ok) break;
    }
    if (best) { s.x = best.x; s.y = best.y; }
    this.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color });
  }

  summon(s, ab) {
    for (let i = 0; i < (ab.count ?? 1); i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const a = s.angle + side * (0.6 + i * 0.2);
      const d = {
        id: this.nextId++, kind: 'drone', type: ab.drone, owner: s, ab, side,
        x: wrapCoord(s.x + Math.cos(a) * (s.r + 12), this.W),
        y: wrapCoord(s.y + Math.sin(a) * (s.r + 12), this.H),
        vx: 0, vy: 0, angle: a, r: ab.droneRadius ?? 7, mass: 2,
        crew: ab.droneCrew, life: ab.droneLifetime ?? 30, fireCd: 0.5 + i * 0.2,
        drain: ab.drainTime ?? 0, attached: null, alive: true, color: ab.color,
      };
      this.drones.push(d);
    }
    this.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
  }

  pulse(s, ab) {
    this.emit({ type: 'pulse', x: s.x, y: s.y, radius: ab.radius, color: ab.color });
    const push = (e, k = 1) => {
      const dx = this.dx(s, e), dy = this.dy(s, e);
      const d = Math.hypot(dx, dy);
      if (d === 0 || d > ab.radius + e.r) return false;
      e.vx += (dx / d) * ab.push * k;
      e.vy += (dy / d) * ab.push * k;
      return true;
    };
    for (const t of this.ships) if (t !== s && t.alive) push(t);
    for (const d of this.drones) if (d.owner.player !== s.player) push(d);
    for (const a of this.asteroids) push(a, 0.5);
    for (const p of this.projectiles) {
      if (p.owner.player === s.player) continue;
      if (this.dist(s, p) > ab.radius) continue;
      if (ab.destroysEnergyProjectiles && !p.gravity) { p.alive = false; this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); }
      else push(p);
    }
  }

  decloak(s) {
    if (s.cloak <= 0) return;
    s.cloak = 0;
    this.emit({ type: 'decloak', id: s.id, x: s.x, y: s.y });
  }

  // ---------------------------------------------------------------- damage

  /** Damage a ship or drone. */
  damage(t, amount, x, y, source) {
    if (t.kind === 'drone') {
      t.crew -= amount;
      this.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff' });
      if (t.crew <= 0) this.killDrone(t, true);
    } else {
      this.damageShip(t, amount, x, y);
    }
  }

  killDrone(d, violent) {
    d.alive = false;
    this.emit({ type: violent ? 'explosion' : 'fizzle', x: d.x, y: d.y, size: 20, color: d.color, debris: true, what: 'drone' });
  }

  damageShip(s, amount, x = s.x, y = s.y) {
    if (!s.alive || amount <= 0) return;
    if (s.shield > 0 || s.invuln > 0) { this.emit({ type: 'deflect', id: s.id, x, y }); return; }
    s.crew = Math.max(0, s.crew - Math.round(amount));
    this.emit({ type: 'hit', id: s.id, x, y, amount });
    if (s.cloak > 0) this.decloak(s);
    if (s.crew <= 0) {
      s.alive = false;
      s.channel = null; s.tractorTarget = null; s.charging = null; s.sweep = null; s.spool = null;
      this.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: s.cfg.model?.engine ?? '#ffaa55', id: s.id, what: 'ship' });
    }
  }

  damageAsteroid(a, amount) {
    if (!a.alive) return;
    a.hp -= amount;
    if (a.hp <= 0) this.destroyAsteroid(a, true);
  }

  destroyAsteroid(a, canSplit) {
    a.alive = false;
    this.emit({ type: 'explosion', x: a.x, y: a.y, size: a.r * 1.5, color: '#c8b8a0', id: a.id, debris: true, what: 'asteroid' });
    const cfg = this.game.asteroids;
    if (canSplit && a.r >= cfg.splitMinRadius && cfg.fragments > 0) {
      const n = cfg.fragments;
      const r = a.r * Math.sqrt(1 / n) * 0.9;
      const base = this.rng() * Math.PI * 2;
      for (let i = 0; i < n; i++) {
        const th = base + (i * Math.PI * 2) / n;
        const kick = 40 + this.rng() * 40;
        this.spawnAsteroid({
          r,
          x: wrapCoord(a.x + Math.cos(th) * r, this.W),
          y: wrapCoord(a.y + Math.sin(th) * r, this.H),
          vx: a.vx + Math.cos(th) * kick,
          vy: a.vy + Math.sin(th) * kick,
        });
      }
    }
  }

  updateAsteroidRespawn() {
    const cfg = this.game.asteroids;
    if (cfg.respawn === false) return;
    const pending = this.asteroidRespawnTimers.length;
    for (let i = this.asteroids.length + pending; i < cfg.count; i++) this.asteroidRespawnTimers.push(cfg.respawnDelay);
    this.asteroidRespawnTimers = this.asteroidRespawnTimers.map((t) => t - this.dt);
    while (this.asteroidRespawnTimers.length && this.asteroidRespawnTimers[0] <= 0) {
      this.asteroidRespawnTimers.shift();
      if (this.asteroids.length < cfg.count) this.spawnAsteroid();
    }
  }

  // ---------------------------------------------------------------- collisions

  /** Bounce two bodies apart; returns the closing speed along the normal (0 if not touching). */
  bounce(a, b, restitution) {
    const dx = this.dx(a, b), dy = this.dy(a, b);
    const d = Math.hypot(dx, dy);
    const minD = a.r + b.r;
    if (d >= minD || d === 0) return 0;
    const nx = dx / d, ny = dy / d;
    const ima = a.mass > 0 && Number.isFinite(a.mass) ? 1 / a.mass : 0;
    const imb = b.mass > 0 && Number.isFinite(b.mass) && b.kind !== 'planet' ? 1 / b.mass : 0;
    const total = ima + imb;
    if (total === 0) return 0;
    // Push apart so they no longer overlap.
    const overlap = minD - d;
    a.x = wrapCoord(a.x - nx * overlap * (ima / total), this.W);
    a.y = wrapCoord(a.y - ny * overlap * (ima / total), this.H);
    b.x = wrapCoord(b.x + nx * overlap * (imb / total), this.W);
    b.y = wrapCoord(b.y + ny * overlap * (imb / total), this.H);
    const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
    if (closing <= 0) return 0;
    const j = ((1 + restitution) * closing) / total;
    a.vx -= j * ima * nx; a.vy -= j * ima * ny;
    b.vx += j * imb * nx; b.vy += j * imb * ny;
    return closing;
  }

  collisionDamage(speed) {
    const c = this.game.collisions;
    return speed < c.minDamageSpeed ? 0 : Math.max(1, Math.round(speed * c.damagePerSpeed));
  }

  collide() {
    const ships = this.ships.filter((s) => s.alive);
    const rest = this.game.collisions.restitution;
    const pl = this.game.planet;

    // Ships and asteroids against the planet.
    for (const s of ships) {
      const sp = this.bounce(s, this.planet, pl.restitution);
      if (sp > 30 && s.planetHitCooldown <= 0) {
        s.planetHitCooldown = 0.4;
        this.damageShip(s, Math.max(pl.minDamage, Math.round(sp * pl.damagePerSpeed)));
        this.emit({ type: 'impact', x: s.x, y: s.y, color: '#ffffff' });
      }
    }
    for (const a of this.asteroids) {
      if (this.dist(a, this.planet) < a.r + this.planet.r) this.destroyAsteroid(a, false);
    }
    for (const d of this.drones) {
      if (d.alive && !d.attached && this.dist(d, this.planet) < d.r + this.planet.r) this.killDrone(d, true);
    }

    // Ship vs ship.
    for (let i = 0; i < ships.length; i++) {
      for (let j = i + 1; j < ships.length; j++) {
        const sp = this.bounce(ships[i], ships[j], rest);
        if (sp > 0) this.emit({ type: 'bump', x: ships[i].x, y: ships[i].y, speed: sp });
        const dmg = this.collisionDamage(sp);
        if (dmg) { this.damageShip(ships[i], dmg); this.damageShip(ships[j], dmg); }
      }
    }

    // Ship vs asteroid, asteroid vs asteroid.
    const live = this.asteroids.filter((a) => a.alive);
    for (const s of ships) {
      if (!s.alive) continue;
      for (const a of live) {
        if (!a.alive) continue;
        const sp = this.bounce(s, a, rest);
        if (sp > 0) this.emit({ type: 'bump', x: s.x, y: s.y, speed: sp });
        const dmg = this.collisionDamage(sp);
        if (dmg) { this.damageShip(s, dmg); this.damageAsteroid(a, dmg); }
      }
    }
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        if (!live[i].alive || !live[j].alive) continue;
        const sp = this.bounce(live[i], live[j], rest);
        if (sp > 0) this.emit({ type: 'bump', x: live[i].x, y: live[i].y, speed: sp, rocks: true });
      }
    }

    // Drones: leeches latch on, everything else just flies.
    for (const d of this.drones) {
      if (!d.alive || d.type !== 'leech' || d.attached) continue;
      for (const s of ships) {
        if (s.player === d.owner.player || !s.alive) continue;
        if (this.dist(d, s) < d.r + s.r) {
          d.attached = s;
          d.offX = this.dx(s, d) * 0.8; d.offY = this.dy(s, d) * 0.8;
          d.drain = d.ab.drainTime;
          this.emit({ type: 'impact', x: d.x, y: d.y, color: d.color });
        }
      }
    }

    // Projectiles vs projectiles: flak and shootable missiles/mines.
    const shots = this.projectiles;
    for (let i = 0; i < shots.length; i++) {
      const a = shots[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < shots.length; j++) {
        const b = shots[j];
        if (!b.alive || a.owner.player === b.owner.player) continue;
        if (!(a.destroysProjectiles || b.destroysProjectiles || a.shootable || b.shootable)) continue;
        if (this.dist(a, b) < a.r + b.r + 2) {
          if (a.destroysProjectiles || b.shootable) b.alive = false;
          if (b.destroysProjectiles || a.shootable) a.alive = false;
          this.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
          if (!a.alive) break;
        }
      }
    }

    // Projectiles vs everything else.
    const combat = this.game.combat;
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (this.dist(p, this.planet) < p.r + this.planet.r) {
        p.alive = false;
        this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
        continue;
      }
      if (p.triggerRadius) continue; // mines only go off by proximity
      for (const s of ships) {
        if (!s.alive) continue;
        if (s.player === p.owner.player && (p.noFriendly || !combat.friendlyFire || s !== p.owner || p.age < combat.projectileArmTime)) continue;
        if (this.dist(p, s) < p.r + s.r) {
          p.alive = false;
          this.push(s, p);
          this.damageShip(s, p.damage, p.x, p.y);
          break;
        }
      }
      if (!p.alive) continue;
      for (const d of this.drones) {
        if (!d.alive || d.owner.player === p.owner.player) continue;
        if (this.dist(p, d) < p.r + d.r) {
          p.alive = false;
          this.damage(d, p.damage, p.x, p.y);
          break;
        }
      }
      if (!p.alive) continue;
      for (const a of this.asteroids) {
        if (!a.alive) continue;
        if (this.dist(p, a) < p.r + a.r) {
          p.alive = false;
          this.push(a, p);
          this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
          this.damageAsteroid(a, p.damage);
          break;
        }
      }
    }
  }

  /** Momentum transfer from a kinetic projectile (mass 0 = energy weapon, no push). */
  push(target, p) {
    if (!p.mass || !target.mass) return;
    const k = p.mass / target.mass;
    target.vx += (p.vx - target.vx) * k;
    target.vy += (p.vy - target.vy) * k;
  }

  checkEnd() {
    if (this.over) return;
    const alive = this.ships.filter((s) => s.alive);
    if (alive.length <= 1 && this.endTimer === null) this.endTimer = this.game.match.endDelay;
    if (this.endTimer !== null) {
      this.endTimer -= this.dt;
      if (this.endTimer <= 0) {
        this.over = true;
        const survivors = this.ships.filter((s) => s.alive);
        this.winner = survivors.length === 1 ? survivors[0].player : -1;
        this.emit({ type: 'over', winner: this.winner });
      }
    }
  }
}
