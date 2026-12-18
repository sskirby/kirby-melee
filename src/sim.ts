// The combat simulation. Pure TypeScript with no DOM or three.js, so the same
// code drives the browser game and the headless balance simulator in tools/.
//
// Coordinates: x to the right, y up, angles in radians (0 = +x, CCW positive).
// The arena is a torus: leaving one edge brings you in at the opposite edge.

import { wrapDelta, wrapCoord, normAngle, makeRng, DEG, type Rng } from './util.ts';
import { rollTheme, type Theme } from './theme.ts';
import type {
  Ability, AreaAbility, BeamAbility, BlinkAbility, ChannelAbility, Color, GameConfig, ImprobabilityAbility, Input,
  ProjectileAbility, RewindAbility, ShipConfig, Slot, StatMultipliers, StatusConfig, SummonAbility, TeleportAbility,
  TetherConfig, DroneType,
} from './types.ts';
import type {
  Asteroid, Body, Drone, Moving, Planet, Point, Projectile, Ship, ShotSpec, SimEvent, Target, Wall, Well, Zone,
} from './entities.ts';

export type * from './entities.ts';

const EMPTY_INPUT: Readonly<Input> = Object.freeze({ thrust: false, left: false, right: false, primary: false, secondary: false });
const SLOTS: readonly Slot[] = ['primary', 'secondary'];
const TRAIL_STEP = 0.05; // seconds between the position samples a rewind jumps back to
const LATCHING = new Set<DroneType>(['leech', 'swarmer', 'boarder']); // drones that go for the hull itself

/** Options for a new World. */
export interface WorldOptions {
  seed?: number;
  /** Defaults to one rolled from the seed. */
  theme?: Theme;
  /** Per-player starting crew (null or missing = full), used by team battles to carry damage over. */
  crew?: (number | null | undefined)[];
  /** Per-player starting energy (null or missing = full). */
  energy?: (number | null | undefined)[];
}

/** How a shot is launched (see spawnProjectile). */
interface ShotLaunch {
  x: number;
  y: number;
  angle: number;
  ab: ShotSpec;
  ability?: ProjectileAbility;
  speed?: number;
  vx?: number;
  vy?: number;
  size?: number;
  damage?: number;
  mult?: number;
  theta?: number;
  noFriendly?: boolean;
}

/** What fireBeam needs: a beam ability, or a held channel beam. */
type BeamSpec = Pick<BeamAbility, 'range' | 'damage' | 'color'> & Partial<Omit<BeamAbility, 'type'>>;

/** Where a jump goes (a jump drive, or an improbable jump). */
type JumpSpec = Pick<TeleportAbility, 'destination' | 'color'> & Partial<Omit<TeleportAbility, 'type'>>;

/**
 * Anything a beam can stop on or hurt: enemy ships and drones (both hurt by
 * `damage`), asteroids, shots it can shoot down, and the planet, which only blocks it.
 */
type BeamTarget = Planet | Ship | Drone | Asteroid | Projectile;

const isCloaked = (t: { kind: string } & Partial<Pick<Ship, 'cloak'>>) => t.kind === 'ship' && (t.cloak ?? 0) > 0;

export class World {
  game: GameConfig;
  /** Arena width and height. */
  W: number;
  H: number;
  /** Fixed timestep, seconds. */
  dt: number;
  repeatInterval: number;
  seed: number;
  rng: Rng;
  theme: Theme;
  time = 0;
  nextId = 1;
  events: SimEvent[] = [];
  ships: Ship[] = [];
  projectiles: Projectile[] = [];
  drones: Drone[] = [];
  asteroids: Asteroid[] = [];
  /** Temporary gravity wells (singularity charges). */
  wells: Well[] = [];
  /** Lingering damage fields (psionic storms). */
  zones: Zone[] = [];
  /** Light-wall segments laid behind a ship. */
  walls: Wall[] = [];
  asteroidRespawnTimers: number[] = [];
  over = false;
  /** Player index, or -1 for a draw. */
  winner: number | null = null;
  endTimer: number | null = null;
  planet: Planet;
  /** Gravitational constant times the planet's mass. */
  GM: number;
  /** Called with every event as it happens (e.g. the sound system). */
  onEvent?: (ev: SimEvent, world: World) => void;

  /** `game` is config/game.json (with defaults applied); `ships` is one ship config per player. */
  constructor(game: GameConfig, ships: ShipConfig[], opts: WorldOptions = {}) {
    this.game = game;
    this.W = game.arena.width;
    this.H = game.arena.height;
    this.dt = game.physics.timestep;
    // Holding a key repeats an ability at one shared rate for every ship;
    // energy is the real limit. (Abilities may still set their own cooldown.)
    this.repeatInterval = 1 / (game.combat?.repeatsPerSecond ?? 8);
    this.seed = (opts.seed ?? Math.random() * 2 ** 32) >>> 0;
    this.rng = makeRng(this.seed);
    // This match's planet, asteroids and sky (see src/theme.js).
    this.theme = opts.theme ?? rollTheme(game, this.seed);

    const p = game.planet, tp = this.theme.planet;
    this.planet = { kind: 'planet', x: p.x, y: p.y, vx: 0, vy: 0, r: tp.radius, mass: tp.mass };
    this.GM = game.physics.gravitationalConstant * tp.mass;

    ships.forEach((cfg, i) => {
      const s = this.makeShip(cfg, i);
      const crew = opts.crew?.[i], energy = opts.energy?.[i];
      if (crew != null) s.crew = Math.max(1, Math.min(s.crewMax, crew));
      if (energy != null) s.energy = Math.max(0, Math.min(cfg.energy.max, energy));
      this.ships.push(s);
    });
    for (let i = 0; i < this.theme.asteroidCount; i++) this.spawnAsteroid();
  }

  // ---------------------------------------------------------------- spawning

  makeShip(cfg: ShipConfig, player: number): Ship {
    const start = this.game.match.startPositions[player % this.game.match.startPositions.length];
    const ship: Ship = {
      id: this.nextId++, kind: 'ship', player, cfg,
      x: start.x, y: start.y, vx: 0, vy: 0,
      angle: (start.angle ?? 0) * DEG,
      r: cfg.radius, mass: cfg.mass,
      crew: cfg.crew, crewMax: cfg.crewMax ?? cfg.crew, energy: cfg.energy.max,
      cd: { primary: 0, secondary: 0 },
      shield: 0, invuln: 0, cloak: 0, cloakBonus: 1,
      buff: null, charging: null, sweep: null, spool: null,
      channel: null, tractorTarget: null, channelAcc: 0, channelLength: 0,
      tether: null,
      // Invert swaps left and right, freeze locks the helm, shutdown kills every system.
      status: { invert: 0, freeze: 0, shutdown: 0 },
      dots: [],
      mode: 0,
      holdCharge: null,
      wallLast: null,
      wallHitCooldown: 0,
      trail: null, trailTimer: 0, trailMax: 0,
      prev: EMPTY_INPUT,
      heldShot: { primary: false, secondary: false },
      planetHitCooldown: 0, crashedInto: null, thrusting: false, alive: true, muzzleIndex: 0,
    };
    const rewind = [cfg.primary, cfg.secondary].find((a): a is RewindAbility => a?.type === 'rewind');
    if (rewind) { ship.trail = []; ship.trailMax = Math.ceil(rewind.seconds / TRAIL_STEP) + 1; }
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

  /** A new asteroid: at a given place and speed, or somewhere clear on a rough orbit. */
  spawnAsteroid(at?: Moving & { r: number }): Asteroid {
    const a = this.game.asteroids;
    const rng = this.rng;
    const r = at?.r ?? rng.range(a.minRadius, a.maxRadius);
    let x = 0, y = 0, vx: number, vy: number;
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
    const ast: Asteroid = {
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

  emit(ev: SimEvent): void {
    this.events.push(ev);
    this.onEvent?.(ev, this); // e.g. the sound system
    if (this.events.length > 4000) this.events.splice(0, this.events.length - 4000);
  }

  /** Take and clear the event queue (explosions, beams, hits...). */
  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  dx(a: Point, b: Point): number { return wrapDelta(b.x - a.x, this.W); }
  dy(a: Point, b: Point): number { return wrapDelta(b.y - a.y, this.H); }
  dist(a: Point, b: Point): number { return Math.hypot(this.dx(a, b), this.dy(a, b)); }

  /** Whether a point is close enough to the planet for thrust to pass top speed. */
  inSlingshotZone(p: Point): boolean {
    const z = this.game.planet.slingshot;
    return !!z && z.radius > 0 && this.dist(p, this.planet) < this.planet.r * z.radius;
  }

  /**
   * How far past its top speed thrust may push a ship here: 1 at the edge of
   * the slingshot zone, rising in a straight line to maxSpeedMultiplier at the
   * planet's surface, so the closer you dare to dive, the faster you leave.
   */
  slingshotMultiplier(p: Point): number {
    const z = this.game.planet.slingshot;
    if (!z || z.radius <= 1) return 1;
    const d = this.dist(p, this.planet) / this.planet.r; // in planet radii
    const t = Math.min(1, Math.max(0, (z.radius - d) / (z.radius - 1)));
    return 1 + (z.maxSpeedMultiplier - 1) * t;
  }

  gravityAt(x: number, y: number): [number, number] {
    const g = this.game.physics;
    const dx = wrapDelta(this.planet.x - x, this.W);
    const dy = wrapDelta(this.planet.y - y, this.H);
    const d2 = dx * dx + dy * dy + g.gravitySoftening * g.gravitySoftening;
    const a = this.GM / (d2 * Math.sqrt(d2));
    let ax = dx * a, ay = dy * a;
    // Singularity wells pull like small planets, but only out to their radius.
    for (const w of this.wells) {
      const wx = wrapDelta(w.x - x, this.W), wy = wrapDelta(w.y - y, this.H);
      const r2 = wx * wx + wy * wy;
      if (r2 > w.radius * w.radius) continue;
      const s2 = r2 + w.softening * w.softening;
      const k = w.GM / (s2 * Math.sqrt(s2));
      ax += wx * k; ay += wy * k;
    }
    return [ax, ay];
  }

  integrate(e: Moving, gravity: boolean): void {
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

  enemyOf(ship: { player: number } & Point): Ship | null {
    let best: Ship | null = null, bestD = Infinity;
    for (const s of this.ships) {
      if (s === ship || !s.alive || s.player === ship.player) continue;
      const d = this.dist(ship, s);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /** Things an enemy weapon can damage: ships and drones not owned by `owner`'s side. */
  hostileTargets(owner: Ship): Target[] {
    const out: Target[] = [];
    for (const s of this.ships) if (s.alive && s.player !== owner.player) out.push(s);
    for (const d of this.drones) if (d.alive && d.owner.player !== owner.player) out.push(d);
    return out;
  }

  // ---------------------------------------------------------------- main step

  /** Advance one fixed timestep. `inputs[i]` controls ships[i]. */
  step(inputs: (Partial<Input> | undefined)[] = []): void {
    this.time += this.dt;

    for (const w of this.wells) {
      w.t -= this.dt;
      if (w.t <= 0) { w.alive = false; this.emit({ type: 'collapse', x: w.x, y: w.y, color: w.color }); }
    }
    this.wells = this.wells.filter((w) => w.alive);
    this.updateZones();
    for (const wl of this.walls) { wl.t -= this.dt; if (wl.t <= 0) wl.alive = false; }

    this.ships.forEach((s, i) => { if (s.alive) this.updateShip(s, inputs[i] ?? EMPTY_INPUT); });
    for (const p of this.projectiles) if (p.alive) this.updateProjectile(p);
    for (const d of this.drones) if (d.alive) this.updateDrone(d);
    for (const a of this.asteroids) this.integrate(a, true);
    for (const s of this.ships) if (s.tether) this.updateTether(s);

    this.collide();

    this.projectiles = this.projectiles.filter((p) => p.alive);
    this.drones = this.drones.filter((d) => d.alive);
    this.asteroids = this.asteroids.filter((a) => a.alive);
    this.walls = this.walls.filter((w) => w.alive);
    this.updateAsteroidRespawn();
    this.checkEnd();
  }

  updateShip(s: Ship, input: Readonly<Partial<Input>>): void {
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
    s.wallHitCooldown = Math.max(0, s.wallHitCooldown - dt);
    for (const k of Object.keys(s.status) as (keyof Ship['status'])[]) s.status[k] = Math.max(0, s.status[k] - dt);
    this.updateDots(s);
    if (!s.alive) return;
    // Status effects scramble or cut the pilot's controls.
    if (s.status.shutdown > 0) {
      input = EMPTY_INPUT;
      s.holdCharge = null; // a charge being built up drains away
    } else if (s.status.invert > 0) {
      input = { ...input, left: input.right, right: input.left };
    }
    const mult = (k: keyof StatMultipliers) => this.statMultiplier(s, k);

    const turn = s.status.freeze > 0 ? 0 : (input.left ? 1 : 0) - (input.right ? 1 : 0);
    s.angle = normAngle(s.angle + turn * c.turnRate * mult('turnMultiplier') * DEG * dt);

    s.thrusting = !!input.thrust;
    if (s.thrusting) {
      const thrust = c.thrust * mult('thrustMultiplier');
      const maxSpeed = c.maxSpeed * mult('maxSpeedMultiplier');
      const before = Math.hypot(s.vx, s.vy);
      s.vx += Math.cos(s.angle) * thrust * dt;
      s.vy += Math.sin(s.angle) * thrust * dt;
      // Thrust alone can't push past maxSpeed, but it can still steer.
      // Gravity (below) is free to sling you faster than that, and so is
      // thrust inside the planet's slingshot zone, so even a slow ship can
      // dive, burn and climb out of a heavy planet's pull.
      const after = Math.hypot(s.vx, s.vy);
      let limit = Math.max(Math.min(before, c.maxSpeed * 2.5), maxSpeed);
      limit = Math.max(limit, maxSpeed * this.slingshotMultiplier(s));
      if (after > limit) { s.vx *= limit / after; s.vy *= limit / after; }
    }
    this.integrate(s, !buff?.ignoreGravity);
    if (s.trail) {
      s.trailTimer -= dt;
      if (s.trailTimer <= 0) {
        s.trailTimer += TRAIL_STEP;
        s.trail.push([s.x, s.y, s.vx, s.vy, s.angle]);
        if (s.trail.length > s.trailMax) s.trail.shift();
      }
    }

    this.updateOngoing(s);
    for (const slot of SLOTS) {
      const ab = c[slot];
      if (!ab) continue;
      const held = !!input[slot], was = !!s.prev[slot];
      if (ab.type === 'channel') {
        this.channel(s, ab, slot, held);
      } else if (ab.type === 'projectile' && ab.holdCharge) {
        this.chargeShot(s, ab, slot, held);
      } else if (held && !s.heldShot[slot]) {
        // A crystal that bursts on release is one shot per press: holding the
        // key keeps that one crystal flying instead of auto-repeating.
        if (this.useAbility(s, slot, !was) && ab.type === 'projectile' && ab.burstOnRelease) s.heldShot[slot] = true;
      }
      if (!held) s.heldShot[slot] = false;
      if (!held && was) this.release(s, slot);
    }
    s.prev = { ...input };
  }

  /** Buffs and a transformed mode multiply a ship's thrust, top speed, turning and damage. */
  statMultiplier(s: Ship, key: keyof StatMultipliers): number {
    let m = s.buff?.ab[key] ?? 1;
    if (s.mode) m *= s.modeAb?.[key] ?? 1;
    return m;
  }

  /**
   * A shot charged while the key is held (holdCharge {maxTime, drainPerSecond, maxMultiplier}):
   * the press pays energyCost, holding feeds it more energy for up to maxTime, and
   * letting go fires it with damage (and size) scaled by how long it charged.
   */
  chargeShot(s: Ship, ab: ProjectileAbility, slot: Slot, held: boolean): void {
    const hc = ab.holdCharge!, ch = s.holdCharge;
    if (ch && ch.slot === slot) {
      if (held) {
        const step = Math.min(this.dt, hc.maxTime - ch.t);
        const cost = (hc.drainPerSecond ?? 0) * step;
        if (step > 0 && s.energy >= cost) { s.energy -= cost; ch.t += step; }
        return;
      }
      s.holdCharge = null;
      const k = hc.maxTime > 0 ? ch.t / hc.maxTime : 1;
      const m = 1 + ((hc.maxMultiplier ?? 1) - 1) * k;
      this.fireProjectiles(s, ab, m * this.statMultiplier(s, 'damageMultiplier'), Math.sqrt(m));
      this.emit({ type: 'ability', id: s.id, slot, ability: ab.type, look: ab.look, charge: k });
      return;
    }
    if (!held || s.heldShot[slot] || s.spool || s.charging) return;
    if (!this.spend(s, slot, ab)) return;
    if (s.cloak > 0) this.decloak(s);
    s.heldShot[slot] = true;
    s.holdCharge = { ab, slot, t: 0 };
    this.emit({ type: 'charge', id: s.id, time: hc.maxTime, color: ab.color });
  }

  /** Damage over time (corrosion) ticking away on a ship. */
  updateDots(s: Ship): void {
    if (!s.dots.length) return;
    for (const d of s.dots) {
      d.next -= this.dt;
      if (d.next <= 0) {
        d.next += d.interval;
        d.left--;
        this.damageShip(s, d.damage, s.x, s.y);
        this.emit({ type: 'drain', id: s.id, x: s.x, y: s.y, color: d.color });
      }
    }
    s.dots = s.dots.filter((d) => d.left > 0);
  }

  /** Put a status effect ({ kind, duration }) on a ship that a hit got through to. */
  applyStatus(t: Target, st: StatusConfig | null | undefined, color: Color): void {
    if (!st || t.kind !== 'ship' || !t.alive || t.shield > 0 || t.invuln > 0) return;
    t.status[st.kind] = Math.max(t.status[st.kind] ?? 0, st.duration);
    if (st.kind === 'shutdown') { t.channel = null; t.tractorTarget = null; t.charging = null; t.sweep = null; t.spool = null; }
    this.emit({ type: 'status', id: t.id, kind: st.kind, x: t.x, y: t.y, color });
  }

  /**
   * The enemy a seeker goes for: the nearest enemy ship, unless a decoy is
   * louder. Decoys count as half their real distance away.
   */
  lureOf(owner: Ship): Target | null {
    let best: Target | null = this.enemyOf(owner);
    let bestD = best && !isCloaked(best) ? this.dist(owner, best) : Infinity;
    for (const d of this.drones) {
      if (!d.alive || d.type !== 'decoy' || d.owner.player === owner.player) continue;
      const dd = this.dist(owner, d) * 0.5;
      if (dd < bestD) { bestD = dd; best = d; }
    }
    return best;
  }

  /** Abilities that play out over time: charging beams, sweeps, jump spool. */
  updateOngoing(s: Ship): void {
    const dt = this.dt;
    if (s.charging) {
      s.charging.t -= dt;
      if (s.charging.t <= 0) {
        const { ab, mult = 1 } = s.charging;
        s.charging = null;
        // A beam fed by the whole battery is wider as well as harder-hitting.
        this.fireBeam(s, ab, s.angle, { mult, width: (ab.width ?? 3) * Math.sqrt(mult) });
      }
    }
    if (s.sweep) {
      const sw = s.sweep;
      sw.t += dt;
      const k = Math.min(1, sw.t / sw.ab.sweepTime);
      const angle = s.angle + (sw.ab.sweepArc / 2 - sw.ab.sweepArc * k) * DEG;
      this.fireBeam(s, sw.ab, angle, { hitSet: sw.hit, visualDuration: dt * 2.5 });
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

  updateProjectile(p: Projectile): void {
    const dt = this.dt;
    p.age += dt;
    if (p.age >= p.lifetime) {
      p.alive = false;
      if (p.burst) this.burst(p);
      else if (p.well) this.openWell(p);
      else if (p.explode) this.detonate(p);
      else if (p.zone) this.openZone(p);
      else this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
      return;
    }
    if (p.orbit && !p.launched) { this.orbitProjectile(p); return; }
    if (p.returns && !p.returning && p.age >= p.returns.after) p.returning = true;
    if (p.returning) {
      // A thrown disc flies back to the hand that threw it.
      const o = p.owner;
      if (!o.alive) { p.alive = false; this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
      const tx = this.dx(p, o), ty = this.dy(p, o);
      const d = Math.hypot(tx, ty);
      if (d < o.r + p.r + 4) {
        p.alive = false;
        o.energy = Math.min(o.cfg.energy.max, o.energy + (p.returns!.refund ?? 0));
        this.emit({ type: 'catch', id: o.id, x: p.x, y: p.y, color: p.color });
        return;
      }
      let heading = Math.atan2(p.vy, p.vx);
      const maxTurn = (p.returns!.turnRate ?? 360) * DEG * dt;
      heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(Math.atan2(ty, tx) - heading)));
      const sp = Math.max(p.speed, Math.hypot(o.vx, o.vy) * 1.3);
      p.vx = Math.cos(heading) * sp; p.vy = Math.sin(heading) * sp;
    }
    if (p.homing) {
      const target = this.lureOf(p.owner);
      let heading = Math.atan2(p.vy, p.vx);
      if (target && !isCloaked(target)) {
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

  /**
   * A knife missile circling its ship (orbit {radius, degPerSecond, strikeRange, strikeTime}).
   * When an enemy comes within strikeRange it breaks off and homes in, for strikeTime seconds.
   */
  orbitProjectile(p: Projectile): void {
    const o = p.owner, ob = p.orbit!;
    if (!o.alive) { p.alive = false; this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
    p.theta = normAngle(p.theta + ob.degPerSecond * DEG * this.dt);
    const w = ob.degPerSecond * DEG;
    p.x = wrapCoord(o.x + Math.cos(p.theta) * ob.radius, this.W);
    p.y = wrapCoord(o.y + Math.sin(p.theta) * ob.radius, this.H);
    p.vx = o.vx - Math.sin(p.theta) * ob.radius * w;
    p.vy = o.vy + Math.cos(p.theta) * ob.radius * w;
    p.angle = Math.atan2(p.vy - o.vy, p.vx - o.vx);
    const t = this.lureOf(o);
    if (!t || isCloaked(t) || this.dist(p, t) > ob.strikeRange) return;
    p.launched = true;
    if (ob.strikeTime) p.age = Math.max(0, p.lifetime - ob.strikeTime); // it has this long to find its mark
    const a = Math.atan2(this.dy(p, t), this.dx(p, t));
    p.vx = o.vx + Math.cos(a) * p.speed; p.vy = o.vy + Math.sin(a) * p.speed;
    p.angle = a;
    this.emit({ type: 'launch', id: o.id, x: p.x, y: p.y, color: p.color });
  }

  updateDrone(d: Drone): void {
    const dt = this.dt;
    d.life -= dt;
    if (!d.owner.alive) { this.killDrone(d, false); return; }
    if (d.life <= 0) {
      // Crewed drones fly home when their time is up; the rest just expire.
      if (!d.ab.crewFromShip) { this.killDrone(d, false); return; }
      d.returning = true;
    }
    if (d.returning) { this.flyHome(d); return; }
    if (d.type === 'decoy') {
      // A decoy just coasts, falling like a ship would, for enemy seekers to chase.
      this.integrate(d, true);
      return;
    }
    if (d.type === 'boarder' && d.attached) {
      // Boarders fight through the enemy's decks, then go home with whoever is left.
      const t = d.attached;
      if (!t.alive) { this.killDrone(d, false); return; }
      d.x = wrapCoord(t.x + d.offX!, this.W);
      d.y = wrapCoord(t.y + d.offY!, this.H);
      d.vx = t.vx; d.vy = t.vy;
      d.acc += d.ab.crewPerSecond * dt;
      const whole = Math.floor(d.acc);
      if (whole > 0) { d.acc -= whole; this.damageShip(t, whole, d.x, d.y); }
      d.drain -= dt;
      if (d.drain <= 0 && t.alive) {
        d.attached = null;
        d.returning = true;
        // Push off the hull so it doesn't latch straight back on.
        const a = Math.atan2(d.offY!, d.offX!);
        d.x = wrapCoord(t.x + Math.cos(a) * (t.r + d.r + 6), this.W);
        d.y = wrapCoord(t.y + Math.sin(a) * (t.r + d.r + 6), this.H);
      }
      return;
    }

    if (d.type === 'leech' && d.attached) {
      const t = d.attached;
      if (!t.alive) { this.killDrone(d, false); return; }
      d.x = wrapCoord(t.x + d.offX!, this.W);
      d.y = wrapCoord(t.y + d.offY!, this.H);
      d.vx = t.vx; d.vy = t.vy;
      t.energy = Math.max(0, t.energy - d.ab.drainPerSecond * dt);
      d.drain -= dt;
      if (d.drain <= 0) this.killDrone(d, false);
      return;
    }

    const target = d.type === 'leech' || d.type === 'boarder' ? this.enemyOf(d.owner) : this.lureOf(d.owner);
    let heading = Math.atan2(d.vy, d.vx);
    if (target && !isCloaked(target)) {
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

  /** Head back to the mothership and dock on contact, returning the crew aboard. */
  flyHome(d: Drone): void {
    const home = d.owner, dt = this.dt;
    const tx = this.dx(d, home), ty = this.dy(d, home);
    if (Math.hypot(tx, ty) < d.r + home.r + 4) { this.dock(d); return; }
    let heading = Math.atan2(d.vy, d.vx);
    const maxTurn = d.ab.turnRate * DEG * dt;
    heading += Math.max(-maxTurn, Math.min(maxTurn, normAngle(Math.atan2(ty, tx) - heading)));
    // Fast enough to catch a mothership that is running away.
    const speed = Math.max(d.ab.speed, Math.hypot(home.vx, home.vy) * 1.3);
    d.vx = Math.cos(heading) * speed;
    d.vy = Math.sin(heading) * speed;
    d.angle = heading;
    this.integrate(d, false);
  }

  dock(d: Drone): void {
    const s = d.owner;
    const crew = Math.max(0, Math.round(d.crew));
    s.crew = Math.min(s.crewMax, s.crew + crew);
    d.alive = false;
    this.emit({ type: 'dock', id: s.id, x: d.x, y: d.y, crew, color: d.color });
  }

  // ---------------------------------------------------------------- abilities

  spend(s: Ship, slot: Slot, ab: Ability): boolean {
    if (s.cd[slot] > 0 || s.energy < ab.energyCost) return false;
    s.energy -= ab.energyCost;
    s.cd[slot] = Math.max(ab.cooldown ?? 0, this.repeatInterval);
    return true;
  }

  /** `pressed` is true on the step the key went down (for toggles). */
  useAbility(s: Ship, slot: Slot, pressed = true): boolean {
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
    // Abilities that last a while can't be renewed early: a held key fires
    // again only once the current one has run out.
    if (ab.type === 'projectile' && ab.tether && s.tether) return false;
    if ((ab.type === 'projectile' || ab.type === 'summon') && ab.maxActive && this.countActive(s, ab) >= ab.maxActive) return false;
    // Crewed drones take their crew from the ship, and a ship won't launch its last hands.
    if (ab.type === 'summon' && ab.crewFromShip && s.crew <= ab.droneCrew * (ab.count ?? 1)) return false;
    // A transformation flips once per press; holding the key doesn't flicker it.
    if (ab.type === 'transform' && !pressed) return false;
    // Shots that need a target (beamed onto the enemy, auto-aimed lasers) don't waste energy without one.
    if (ab.type === 'projectile' && ab.spawnAt === 'enemy' && !this.inRange(s, this.enemyOf(s), ab.range ?? 0)) return false;
    let aim: Body | null = null;
    if (ab.type === 'beam' && ab.autoAim) { aim = this.autoTarget(s, ab); if (!aim) return false; }
    if (!this.spend(s, slot, ab)) return false;

    // Attacking reveals a cloaked ship; the first shot hits harder.
    let mult = 1;
    if (s.cloak > 0 && ab.type !== 'cloak' && ['projectile', 'beam', 'summon'].includes(ab.type)) {
      mult = SLOTS.map((k) => s.cfg[k]).find((a) => a?.type === 'cloak')?.firstShotMultiplier ?? 1;
      this.decloak(s);
    }

    if (ab.type !== 'transform') mult *= this.statMultiplier(s, 'damageMultiplier');
    if (ab.type === 'beam' && ab.scalesWithEnergy) {
      // Pours the whole battery in: damage grows with the energy spent.
      mult *= (ab.energyCost + s.energy) / Math.max(1e-6, ab.energyCost);
      s.energy = 0;
    }

    switch (ab.type) {
      case 'projectile': this.fireProjectiles(s, ab, mult); break;
      case 'beam':
        if (ab.chargeTime > 0) { s.charging = { ab, slot, t: ab.chargeTime, mult }; this.emit({ type: 'charge', id: s.id, time: ab.chargeTime, color: ab.color }); }
        else if (ab.sweepArc > 0) s.sweep = { ab, t: 0, hit: new Set() };
        else if (aim) this.fireBeam(s, ab, Math.atan2(this.dy(s, aim), this.dx(s, aim)), { mult, allShots: true });
        else this.fireBeam(s, ab, s.angle, { mult });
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
      case 'rewind': this.rewind(s, ab); break;
      case 'transform':
        s.mode = s.mode ? 0 : 1;
        s.modeAb = ab;
        this.emit({ type: 'transform', id: s.id, x: s.x, y: s.y, mode: s.mode, color: ab.color });
        break;
      case 'improbability': this.improbable(s, ab); break;
      case 'teleport':
        s.spool = { ab, t: ab.spoolTime ?? 0 };
        this.emit({ type: 'spool', id: s.id, x: s.x, y: s.y, time: ab.spoolTime ?? 0, color: ab.color });
        break;
      default: console.warn(`Unknown ability type "${(ab as Ability).type}" on ${s.cfg.id}`);
    }
    this.emit({ type: 'ability', id: s.id, slot, ability: ab.type });
    return true;
  }

  release(s: Ship, slot: Slot): void {
    const ab = s.cfg[slot];
    if (ab?.type === 'projectile' && ab.burst && ab.burstOnRelease) {
      for (const p of this.projectiles) if (p.alive && p.owner === s && p.ability === ab) { p.alive = false; this.burst(p); }
    }
  }

  countActive(s: Ship, ab: Ability): number {
    let n = 0;
    for (const p of this.projectiles) if (p.alive && p.owner === s && p.ability === ab) n++;
    for (const d of this.drones) if (d.alive && d.owner === s && d.ab === ab) n++;
    return n;
  }

  /**
   * Held abilities. A beam (damagePerSecond) burns whatever is in front of the
   * ship; otherwise it locks on to the nearest enemy in range and pulls it in
   * (pullForce) and/or bleeds off its speed (drag).
   */
  channel(s: Ship, ab: ChannelAbility, slot: Slot, held: boolean): void {
    s.channel = null;
    s.tractorTarget = null;
    if (!held || s.energy <= 0) { s.channelAcc = 0; if (ab.trail) s.wallLast = null; return; }
    s.energy = Math.max(0, s.energy - ab.drainPerSecond * this.dt);
    s.channel = ab;
    if (ab.trail) { this.layWall(s, ab); return; }
    if (ab.damagePerSecond > 0) {
      // Damage is paid out in whole crew as it builds up.
      s.channelAcc += ab.damagePerSecond * this.dt;
      const whole = Math.floor(s.channelAcc);
      s.channelAcc -= whole;
      const { type: _, ...beam } = ab;
      s.channelLength = this.fireBeam(s, { ...beam, damage: 1 }, s.angle, { mult: whole, emit: false });
      return;
    }
    const t = this.enemyOf(s);
    if (!t || isCloaked(t)) return;
    const dx = this.dx(t, s), dy = this.dy(t, s);
    const d = Math.hypot(dx, dy);
    if (d > ab.range || d < s.r + t.r + 5) return;
    s.tractorTarget = t;
    if (ab.drag) {
      // Stasis web: the target loses speed as if it flew through syrup.
      const k = Math.exp(-ab.drag * this.dt);
      t.vx *= k; t.vy *= k;
    }
    if (!ab.pullForce) return;
    const a = ab.pullForce / t.mass;
    t.vx += (dx / d) * a * this.dt;
    t.vy += (dy / d) * a * this.dt;
    // Newton's third law: the puller is tugged too.
    const b = ab.pullForce / s.mass;
    s.vx -= (dx / d) * b * this.dt;
    s.vy -= (dy / d) * b * this.dt;
  }

  spawnProjectile(owner: Ship, o: ShotLaunch): Projectile {
    const ab = o.ab;
    const p: Projectile = {
      id: this.nextId++, kind: 'projectile', owner, ability: o.ability ?? null,
      x: wrapCoord(o.x, this.W), y: wrapCoord(o.y, this.H),
      vx: Math.cos(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vx ?? 0),
      vy: Math.sin(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vy ?? 0),
      angle: o.angle, r: ab.radius * (o.size ?? 1), mass: ab.mass ?? 0, damage: (o.damage ?? ab.damage) * (o.mult ?? 1),
      age: 0, lifetime: ab.lifetime, gravity: !!ab.gravity, homing: ab.homing ?? null,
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
    this.projectiles.push(p);
    return p;
  }

  fireProjectiles(s: Ship, ab: ProjectileAbility, mult = 1, size = 1): void {
    if (ab.spawnAt === 'enemy') { this.beamIn(s, ab, mult); return; }
    if (ab.orbit) {
      // Knife missiles take up evenly spaced places around the ship.
      const n = this.countActive(s, ab);
      this.spawnProjectile(s, { x: s.x, y: s.y, angle: s.angle, vx: s.vx, vy: s.vy, ab, ability: ab, mult, theta: s.angle + Math.PI + (n * Math.PI * 2) / (ab.maxActive || 6) });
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
          if (ab.jitter) off += (this.rng() * 2 - 1) * ab.jitter * DEG;
          // Side-by-side shots line up across the firing direction.
          const mx = ring ? 0 : m.x - fs * lateral, my = m.y + fc * lateral;
          const a = s.angle + side + off;
          const startR = ring ? s.r + ab.radius + 2 : 0;
          this.spawnProjectile(s, {
            x: s.x + mx * cos - my * sin + Math.cos(a) * startR,
            y: s.y + mx * sin + my * cos + Math.sin(a) * startR,
            angle: a, vx: ab.inheritVelocity ? s.vx : 0, vy: ab.inheritVelocity ? s.vy : 0,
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

  burst(p: Projectile): void {
    const b = p.burst!;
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

  /**
   * Hit-scan along `angle`; returns how far the beam reached.
   * opts: hitSet (a sweeping beam hits each target once), visualDuration,
   * mult (damage multiplier), width, emit (false for held beams, drawn by the renderer).
   */
  fireBeam(
    s: Ship, ab: BeamSpec, angle: number,
    { hitSet = null, visualDuration = null, mult = 1, width = null, emit = true, allShots = false }:
      { hitSet?: Set<number> | null; visualDuration?: number | null; mult?: number; width?: number | null; emit?: boolean; allShots?: boolean } = {},
  ): number {
    const dirx = Math.cos(angle), diry = Math.sin(angle);
    const ox = s.x + dirx * s.r, oy = s.y + diry * s.r;
    const origin = { x: ox, y: oy };
    const hits: { t: BeamTarget; at: number }[] = [];
    let stopT = ab.range;
    const targets: BeamTarget[] = [this.planet, ...this.hostileTargets(s), ...this.asteroids, ...this.projectiles.filter((p) => (p.shootable || allShots) && p.owner.player !== s.player)];
    let first: Target | Asteroid | null = null; // the first thing the beam hurt, where a chain beam arcs on from
    for (const t of targets) {
      if (t.kind !== 'planet' && !t.alive) continue;
      const rx = this.dx(origin, t), ry = this.dy(origin, t);
      const along = rx * dirx + ry * diry;
      if (along < -t.r || along > ab.range + t.r) continue;
      const perp = Math.abs(rx * diry - ry * dirx);
      if (perp > t.r) continue;
      hits.push({ t, at: Math.max(0, along - Math.sqrt(t.r * t.r - perp * perp)) });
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
      if (dmg > 0 && h.t.kind === 'ship' && this.evades(h.t, hx, hy)) { hitSet?.add(h.t.id); continue; }
      if (!ab.pierces) stopT = h.at;
      hitSet?.add(h.t.id);
      if (h.t.kind === 'projectile') { this.shootDown(h.t, hx, hy); }
      else if (dmg <= 0) { /* a held beam between damage ticks */ }
      else if (h.t.kind === 'asteroid') { this.damageAsteroid(h.t, dmg); first ??= h.t; }
      else {
        first ??= h.t;
        this.damage(h.t, dmg, hx, hy, s);
        this.applyStatus(h.t, ab.status, ab.color);
        if (h.t.kind === 'ship') {
          if (ab.crewStolen && s.crew < s.crewMax) {
            s.crew = Math.min(s.crewMax, s.crew + ab.crewStolen);
            this.emit({ type: 'heal', id: s.id, x: s.x, y: s.y, color: ab.color });
          }
          if (ab.energyDrain) {
            h.t.energy = Math.max(0, h.t.energy - ab.energyDrain * mult);
            this.emit({ type: 'drain', id: h.t.id, x: hx, y: hy, color: ab.color });
          }
        }
      }
      if (!ab.pierces) break;
    }
    if (emit) this.emit({ type: 'beam', x: ox, y: oy, angle, length: stopT, color: ab.color, width: width ?? ab.width ?? 3, duration: visualDuration ?? ab.duration ?? 0.1, owner: s.id, look: ab.look });
    if (ab.chain && first && dmg > 0) this.chainArc(s, ab, first, dmg, hitSet);
    return stopT;
  }

  /**
   * A chain beam (chain {jumps, range}) arcs on from the first thing it hit to the
   * nearest other enemy ship, drone, shootable shot or asteroid, `jumps` times.
   */
  chainArc(s: Ship, ab: BeamSpec, from: Target | Asteroid, dmg: number, hitSet: Set<number> | null): void {
    const chain = ab.chain!;
    const done = new Set([from.id]);
    let last: Point & { id: number } = from;
    for (let j = 0; j < chain.jumps; j++) {
      let next: Target | Asteroid | Projectile | null = null, nd = Infinity;
      const pool: (Target | Asteroid | Projectile)[] = [...this.hostileTargets(s), ...this.asteroids, ...this.projectiles.filter((p) => p.shootable && p.owner.player !== s.player)];
      for (const t of pool) {
        if (!t.alive || done.has(t.id) || hitSet?.has(t.id) || isCloaked(t)) continue;
        const d = this.dist(last, t) - t.r;
        if (d < chain.range && d < nd) { nd = d; next = t; }
      }
      if (!next) break;
      done.add(next.id);
      hitSet?.add(next.id);
      const dx = this.dx(last, next), dy = this.dy(last, next);
      this.emit({ type: 'beam', x: last.x, y: last.y, angle: Math.atan2(dy, dx), length: Math.hypot(dx, dy), color: ab.color, width: (ab.width ?? 3) * 0.7, duration: ab.duration ?? 0.1, owner: s.id, arc: true, look: ab.look });
      if (next.kind === 'projectile') this.shootDown(next, next.x, next.y);
      else if (next.kind === 'asteroid') this.damageAsteroid(next, dmg);
      else { this.damage(next, dmg, next.x, next.y, s); this.applyStatus(next, ab.status, ab.color); }
      last = next;
    }
  }

  /** A shot destroyed by another weapon. Bombs go off when hit. */
  shootDown(p: Projectile, x = p.x, y = p.y): void {
    if (!p.alive) return;
    if (p.explode) { this.detonate(p); return; }
    p.alive = false;
    this.emit({ type: 'impact', x, y, color: p.color });
  }

  inRange(s: Ship, t: Target | null, range: number): boolean {
    return !!t && t.alive && !isCloaked(t) && this.dist(s, t) <= range + t.r;
  }

  /** Auto-aimed lasers pick the nearest enemy shot first, then drones, then ships. */
  autoTarget(s: Ship, ab: BeamAbility): Projectile | Drone | Ship | null {
    const nearest = <T extends Projectile | Drone | Ship>(list: T[]): T | null => {
      let best: T | null = null, bd = Infinity;
      for (const t of list) {
        if (!t.alive || (t.kind === 'ship' ? t.player : t.owner.player) === s.player || isCloaked(t)) continue;
        const d = this.dist(s, t) - t.r;
        if (d <= ab.range && d < bd) { bd = d; best = t; }
      }
      return best;
    };
    return nearest(this.projectiles) ?? nearest(this.drones) ?? nearest(this.ships);
  }

  /** Transporter: the shot appears right next to the enemy, drifting along with it. */
  beamIn(s: Ship, ab: ProjectileAbility, mult: number): void {
    const t = this.enemyOf(s);
    if (!t) return;
    const a = this.rng() * Math.PI * 2;
    const off = t.r + ab.radius + (ab.spawnOffset ?? 10);
    const p = this.spawnProjectile(s, {
      x: t.x + Math.cos(a) * off, y: t.y + Math.sin(a) * off, angle: a, speed: 0,
      vx: t.vx, vy: t.vy, ab, ability: ab, mult, noFriendly: true,
    });
    this.emit({ type: 'blink', id: s.id, fromX: s.x, fromY: s.y, x: p.x, y: p.y, color: ab.color });
  }

  /**
   * An explosion (explode {radius, damage, push, hurtsOwner, chain}) where the shot is.
   * Hurts enemy ships and drones in the blast, cracks rocks and wipes out enemy shots.
   * With chain {radiusPerSize}, every asteroid caught in it disintegrates and
   * explodes in turn, its blast as big as the rock times radiusPerSize.
   */
  detonate(p: Projectile): void {
    p.alive = false;
    const ex = p.explode!, owner = p.owner;
    const dmg = ex.damage * p.mult;
    const queue = [{ x: p.x, y: p.y, radius: ex.radius }];
    const done = new Set<number>();
    while (queue.length) {
      const b = queue.shift()!;
      this.emit({ type: 'explosion', x: b.x, y: b.y, size: b.radius, color: p.color, debris: true, what: 'blast' });
      const at = { x: b.x, y: b.y };
      const inBlast = (e: Body) => this.dist(at, e) < b.radius + e.r;
      const shove = (e: Body, k = 1) => {
        if (!ex.push) return;
        const dx = this.dx(at, e), dy = this.dy(at, e), d = Math.hypot(dx, dy) || 1;
        const f = ex.push * k * Math.max(0, 1 - d / (b.radius + e.r));
        e.vx += (dx / d) * f; e.vy += (dy / d) * f;
      };
      for (const t of this.ships) {
        if (!t.alive || done.has(t.id) || !inBlast(t)) continue;
        if (t.player === owner.player && !(ex.hurtsOwner && t === owner)) continue;
        done.add(t.id);
        shove(t);
        this.damageShip(t, dmg, t.x, t.y);
      }
      for (const d of this.drones) {
        if (d.alive && !done.has(d.id) && d.owner.player !== owner.player && inBlast(d)) { done.add(d.id); this.damage(d, dmg, d.x, d.y, owner); }
      }
      for (const q of this.projectiles) {
        if (q.alive && q !== p && q.owner.player !== owner.player && inBlast(q)) { q.alive = false; this.emit({ type: 'fizzle', x: q.x, y: q.y, color: q.color }); }
      }
      for (const a of this.asteroids) {
        if (!a.alive || done.has(a.id) || !inBlast(a)) continue;
        done.add(a.id);
        if (ex.chain) {
          this.destroyAsteroid(a, false);
          queue.push({ x: a.x, y: a.y, radius: a.r * ex.chain.radiusPerSize });
        } else {
          shove(a, 0.5);
          this.damageAsteroid(a, dmg);
        }
      }
    }
  }

  /** A lingering field (zone {radius, damagePerSecond, duration}) where the shot stopped. */
  openZone(p: Projectile): void {
    p.alive = false;
    const z = p.zone!;
    this.zones.push({
      id: this.nextId++, kind: 'zone', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
      radius: z.radius, dps: z.damagePerSecond, t: z.duration, duration: z.duration,
      acc: {}, color: p.color, alive: true,
    });
    this.emit({ type: 'zone', x: p.x, y: p.y, radius: z.radius, color: p.color });
  }

  updateZones(): void {
    for (const z of this.zones) {
      z.t -= this.dt;
      if (z.t <= 0) { z.alive = false; continue; }
      for (const t of this.hostileTargets(z.owner)) {
        if (this.dist(z, t) > z.radius + t.r) continue;
        const acc = (z.acc[t.id] ?? 0) + z.dps * this.dt;
        const whole = Math.floor(acc);
        z.acc[t.id] = acc - whole;
        if (whole > 0) this.damage(t, whole, t.x, t.y, z.owner);
      }
    }
    this.zones = this.zones.filter((z) => z.alive);
  }

  /**
   * Improbability: one effect from `effects` [{kind, weight}], picked at random:
   * swap (trade places with the enemy), petunias (every enemy shot in flight
   * turns into nothing), whale (a big rock appears in the enemy's path),
   * tea (the battery refills), spin (the enemy is turned around, course and all)
   * or jump (a random jump away).
   */
  improbable(s: Ship, ab: ImprobabilityAbility): void {
    const effects: ImprobabilityAbility['effects'] = ab.effects?.length ? ab.effects : [{ kind: 'jump', weight: 1 }];
    let roll = this.rng() * effects.reduce((n, e) => n + (e.weight ?? 1), 0);
    let kind = effects[effects.length - 1].kind;
    for (const e of effects) { roll -= e.weight ?? 1; if (roll < 0) { kind = e.kind; break; } }
    const t = this.enemyOf(s);
    if (!t && kind !== 'tea' && kind !== 'jump') kind = 'tea';
    switch (kind) {
      case 'swap': {
        const from = { x: s.x, y: s.y };
        [s.x, s.y, s.vx, s.vy, t!.x, t!.y, t!.vx, t!.vy] = [t!.x, t!.y, t!.vx, t!.vy, s.x, s.y, s.vx, s.vy];
        this.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color });
        this.emit({ type: 'blink', id: t!.id, fromX: s.x, fromY: s.y, x: t!.x, y: t!.y, color: ab.color });
        break;
      }
      case 'petunias':
        for (const p of this.projectiles) {
          if (p.alive && p.owner.player !== s.player) { p.alive = false; this.emit({ type: 'fizzle', x: p.x, y: p.y, color: '#ff7ad8' }); }
        }
        break;
      case 'whale': {
        const sp = Math.hypot(t!.vx, t!.vy);
        const dir = sp > 30 ? Math.atan2(t!.vy, t!.vx) : t!.angle;
        const d = ab.whaleDistance ?? 260, r = ab.whaleRadius ?? 40;
        const at = { x: wrapCoord(t!.x + Math.cos(dir) * d, this.W), y: wrapCoord(t!.y + Math.sin(dir) * d, this.H) };
        if (this.dist(at, this.planet) < this.planet.r + r + 20) { s.energy = s.cfg.energy.max; kind = 'tea'; break; }
        this.spawnAsteroid({ ...at, r, vx: t!.vx - Math.cos(dir) * 120, vy: t!.vy - Math.sin(dir) * 120 });
        break;
      }
      case 'spin':
        t!.angle = normAngle(t!.angle + Math.PI);
        t!.vx = -t!.vx; t!.vy = -t!.vy;
        break;
      case 'jump':
        this.jump(s, { destination: 'random', minDistanceFromEnemy: ab.jumpDistance ?? 600, color: ab.color });
        break;
      default: // tea
        kind = 'tea';
        s.energy = s.cfg.energy.max;
    }
    this.emit({ type: 'improbable', id: s.id, kind, x: (t ?? s).x, y: (t ?? s).y, color: ab.color });
  }

  /**
   * A light wall (channel with trail {duration, damage}): while held, the ship
   * lays a glowing wall behind it. Enemy ships that fly through take `damage`,
   * enemy shots and drones that hit it are destroyed, and that stretch of wall
   * goes with them.
   */
  layWall(s: Ship, ab: ChannelAbility): void {
    const tr = ab.trail!;
    const sx = wrapCoord(s.x - Math.cos(s.angle) * s.r, this.W), sy = wrapCoord(s.y - Math.sin(s.angle) * s.r, this.H);
    if (!s.wallLast) { s.wallLast = [sx, sy]; return; }
    const [lx, ly] = s.wallLast;
    const dx = wrapDelta(sx - lx, this.W), dy = wrapDelta(sy - ly, this.H);
    if (Math.hypot(dx, dy) < (tr.spacing ?? 14)) return;
    this.walls.push({ id: this.nextId++, kind: 'wall', owner: s, x: lx, y: ly, dx, dy, t: tr.duration, duration: tr.duration, damage: tr.damage, color: ab.color, alive: true });
    s.wallLast = [sx, sy];
  }

  /** Distance from a body to a wall segment, across the wrap. */
  wallDist(w: Wall, e: Point): number {
    const rx = wrapDelta(e.x - w.x, this.W), ry = wrapDelta(e.y - w.y, this.H);
    const l2 = w.dx * w.dx + w.dy * w.dy || 1;
    const k = Math.max(0, Math.min(1, (rx * w.dx + ry * w.dy) / l2));
    return Math.hypot(rx - w.dx * k, ry - w.dy * k);
  }

  collideWalls(): void {
    for (const w of this.walls) {
      if (!w.alive) continue;
      for (const s of this.ships) {
        if (!s.alive || s.player === w.owner.player || this.wallDist(w, s) > s.r) continue;
        w.alive = false;
        if (s.wallHitCooldown > 0) break;
        s.wallHitCooldown = 0.4;
        this.damageShip(s, w.damage, w.x, w.y);
        this.emit({ type: 'impact', x: s.x, y: s.y, color: w.color });
        break;
      }
      if (!w.alive) continue;
      for (const p of this.projectiles) {
        if (!p.alive || p.owner.player === w.owner.player || this.wallDist(w, p) > p.r + 2) continue;
        w.alive = false;
        this.shootDown(p);
        break;
      }
      if (!w.alive) continue;
      for (const d of this.drones) {
        if (!d.alive || d.owner.player === w.owner.player || this.wallDist(w, d) > d.r) continue;
        w.alive = false;
        this.damage(d, w.damage, d.x, d.y, w.owner);
        break;
      }
    }
  }

  /** Holo-field: a ship with an evading buff shrugs off this hit by chance. */
  evades(t: Ship, x: number, y: number): boolean {
    const buff = t.buff?.ab;
    if (!buff?.evadeChance || this.rng() >= buff.evadeChance) return false;
    this.emit({ type: 'phase', id: t.id, x, y, color: buff.color });
    return true;
  }

  blink(s: Ship, ab: BlinkAbility): void {
    const from = { x: s.x, y: s.y };
    let d = ab.distance;
    if (ab.pathDamage) this.dive(s, ab);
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

  /**
   * A dive (blink with pathDamage): everything the ship passes through on the
   * way, within its own width, takes pathDamage. Enemy shots in the way are destroyed.
   */
  dive(s: Ship, ab: BlinkAbility): void {
    const dirx = Math.cos(s.angle), diry = Math.sin(s.angle);
    const pool: (Target | Asteroid | Projectile)[] = [...this.hostileTargets(s), ...this.asteroids, ...this.projectiles.filter((p) => p.owner.player !== s.player)];
    for (const t of pool) {
      if (!t.alive) continue;
      const rx = this.dx(s, t), ry = this.dy(s, t);
      const along = rx * dirx + ry * diry;
      if (along < 0 || along > ab.distance) continue;
      if (Math.abs(rx * diry - ry * dirx) > t.r + s.r * 0.7) continue;
      const hx = s.x + dirx * along, hy = s.y + diry * along;
      if (t.kind === 'projectile') this.shootDown(t, hx, hy);
      else if (t.kind === 'asteroid') this.damageAsteroid(t, ab.pathDamage);
      else this.damage(t, ab.pathDamage, hx, hy, s);
    }
  }

  jump(s: Ship, ab: JumpSpec): void {
    const enemy = this.enemyOf(s);
    const from = { x: s.x, y: s.y };
    if (ab.destination === 'behindEnemy' && enemy) {
      // Fold space to just behind the enemy, matching its course and heading.
      const back = ab.behindDistance ?? 220;
      const c = { x: wrapCoord(enemy.x - Math.cos(enemy.angle) * back, this.W), y: wrapCoord(enemy.y - Math.sin(enemy.angle) * back, this.H) };
      if (this.dist(c, this.planet) > this.planet.r + s.r + 30) {
        s.x = c.x; s.y = c.y;
        s.vx = enemy.vx; s.vy = enemy.vy;
        s.angle = enemy.angle;
        this.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color });
        return;
      }
    }
    let best: Point | null = null, bestScore = -Infinity;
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

  /** Jump back to where the ship was `seconds` ago: place, speed and heading. Crew and energy stay as they are. */
  rewind(s: Ship, ab: RewindAbility): void {
    if (!s.trail?.length) return;
    const back = Math.round(ab.seconds / TRAIL_STEP);
    const idx = Math.max(0, s.trail.length - 1 - back);
    const from = { x: s.x, y: s.y };
    [s.x, s.y, s.vx, s.vy, s.angle] = s.trail[idx];
    s.trail.length = idx; // that stretch of history never happened
    if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
    this.emit({ type: 'blink', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color });
  }

  /** A grapple line from `owner` to `target`, reeled in over time. */
  attachTether(owner: Ship, target: Ship, cfg: TetherConfig): void {
    if (owner.tether) return; // a second claw can't renew a hold that is still on
    owner.tether = {
      target, t: cfg.duration, reel: cfg.reelSpeed ?? 0, minLength: cfg.minLength ?? 0,
      length: Math.max(cfg.minLength ?? 0, this.dist(owner, target)),
    };
    this.emit({ type: 'tether', id: owner.id, x: target.x, y: target.y });
  }

  /** The line can't stretch: when taut it stops the two drifting apart and reels them together. */
  updateTether(s: Ship): void {
    const T = s.tether!, t = T.target;
    T.t -= this.dt;
    if (T.t <= 0 || !s.alive || !t.alive) {
      s.tether = null;
      this.emit({ type: 'snap', id: s.id, x: s.x, y: s.y });
      return;
    }
    T.length = Math.max(T.minLength, T.length - T.reel * this.dt);
    const dx = this.dx(s, t), dy = this.dy(s, t);
    const d = Math.hypot(dx, dy);
    if (d <= T.length || d === 0) return;
    const nx = dx / d, ny = dy / d;
    const ia = 1 / s.mass, ib = 1 / t.mass, tot = ia + ib;
    const over = (d - T.length) * 0.5; // ease back to length over a few steps
    s.x = wrapCoord(s.x + nx * over * (ia / tot), this.W); s.y = wrapCoord(s.y + ny * over * (ia / tot), this.H);
    t.x = wrapCoord(t.x - nx * over * (ib / tot), this.W); t.y = wrapCoord(t.y - ny * over * (ib / tot), this.H);
    // Relative speed along the line: positive means drifting apart. Reeling wants them closing.
    const sep = (t.vx - s.vx) * nx + (t.vy - s.vy) * ny;
    const want = T.length > T.minLength ? -T.reel : 0;
    if (sep <= want) return;
    const j = (sep - want) / tot;
    s.vx += nx * j * ia; s.vy += ny * j * ia;
    t.vx -= nx * j * ib; t.vy -= ny * j * ib;
  }

  /** A singularity: a short-lived pocket of gravity where the charge stopped. */
  openWell(p: Projectile): void {
    const w = p.well!;
    p.alive = false;
    this.wells.push({
      id: this.nextId++, kind: 'well', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
      GM: w.strength, radius: w.radius, softening: w.softening ?? 40, t: w.duration, duration: w.duration,
      color: p.color, alive: true,
    });
    this.emit({ type: 'well', x: p.x, y: p.y, radius: w.radius, color: p.color });
  }

  summon(s: Ship, ab: SummonAbility): void {
    for (let i = 0; i < (ab.count ?? 1); i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const a = s.angle + side * (0.6 + i * 0.2);
      const d: Drone = {
        id: this.nextId++, kind: 'drone', type: ab.drone, owner: s, ab, side,
        x: wrapCoord(s.x + Math.cos(a) * (s.r + 12), this.W),
        y: wrapCoord(s.y + Math.sin(a) * (s.r + 12), this.H),
        vx: 0, vy: 0, angle: a, r: ab.droneRadius ?? 7, mass: 2,
        crew: ab.droneCrew, life: ab.droneLifetime ?? 30, fireCd: 0.5 + i * 0.2, acc: 0,
        drain: ab.drainTime ?? 0, attached: null, alive: true, color: ab.color, returning: false,
      };
      if (ab.crewFromShip) s.crew -= ab.droneCrew;
      if (ab.drone === 'decoy') {
        // A decoy looks just like the ship and flies off ahead of it.
        Object.assign(d, { x: s.x, y: s.y, angle: s.angle, r: s.r, mass: s.mass,
          vx: s.vx + Math.cos(s.angle) * ab.speed, vy: s.vy + Math.sin(s.angle) * ab.speed });
      }
      this.drones.push(d);
    }
    this.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
  }

  pulse(s: Ship, ab: AreaAbility): void {
    const look = ab.look ?? (ab.subvert ? 'glyphs' : ab.status?.kind === 'shutdown' ? 'emp' : ab.destroysEnergyProjectiles ? 'deflector' : 'plain');
    this.emit({ type: 'pulse', x: s.x, y: s.y, radius: ab.radius, color: ab.color, look });
    const push = (e: Body, k = 1) => {
      const dx = this.dx(s, e), dy = this.dy(s, e);
      const d = Math.hypot(dx, dy);
      if (d === 0 || d > ab.radius + e.r) return false;
      e.vx += (dx / d) * ab.push * k;
      e.vy += (dy / d) * ab.push * k;
      return true;
    };
    for (const t of this.ships) if (t !== s && t.alive && push(t) && t.player !== s.player) this.applyStatus(t, ab.status, ab.color);
    for (const d of this.drones) {
      if (d.owner.player === s.player) continue;
      if (ab.subvert && d.alive && this.dist(s, d) <= ab.radius + d.r) { this.subvertDrone(s, d); continue; }
      push(d);
    }
    for (const a of this.asteroids) push(a, 0.5);
    for (const p of this.projectiles) {
      if (p.owner.player === s.player) continue;
      if (this.dist(s, p) > ab.radius) continue;
      if (ab.subvert) this.subvertShot(s, p, ab);
      else if (ab.destroysEnergyProjectiles && !p.gravity) { p.alive = false; this.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); }
      else push(p);
    }
  }

  /** Effector: an enemy shot changes sides and turns on its maker. */
  subvertShot(s: Ship, p: Projectile, ab: AreaAbility): void {
    p.owner = s;
    p.noFriendly = true;
    p.missed = null;
    if (p.orbit && !p.launched) p.launched = true;
    p.returning = false; p.returns = null;
    const t = this.enemyOf(s);
    const sp = Math.max(Math.hypot(p.vx - s.vx, p.vy - s.vy), p.speed || 0, 200);
    const a = t ? Math.atan2(this.dy(p, t), this.dx(p, t)) : Math.atan2(p.vy, p.vx) + Math.PI;
    p.vx = s.vx + Math.cos(a) * sp; p.vy = s.vy + Math.sin(a) * sp;
    p.angle = a;
    p.color = ab.color;
    p.age = Math.min(p.age, p.lifetime * 0.5); // fresh legs for the trip back
    this.emit({ type: 'subvert', x: p.x, y: p.y, color: ab.color });
  }

  /** Effector: an enemy drone defects. A crewed one docks its crew with its new side. */
  subvertDrone(s: Ship, d: Drone): void {
    d.owner = s;
    d.attached = null;
    d.color = s.cfg.secondary?.color ?? d.color;
    this.emit({ type: 'subvert', x: d.x, y: d.y, color: d.color });
  }

  decloak(s: Ship): void {
    if (s.cloak <= 0) return;
    s.cloak = 0;
    this.emit({ type: 'decloak', id: s.id, x: s.x, y: s.y });
  }

  // ---------------------------------------------------------------- damage

  /** Damage a ship or drone. */
  damage(t: Target, amount: number, x?: number, y?: number, _source?: Ship): void {
    if (t.kind === 'drone') {
      t.crew -= amount;
      this.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff' });
      if (t.crew <= 0) this.killDrone(t, true);
    } else {
      this.damageShip(t, amount, x, y);
    }
  }

  killDrone(d: Drone, violent: boolean): void {
    d.alive = false;
    this.emit({ type: violent ? 'explosion' : 'fizzle', x: d.x, y: d.y, size: 20, color: d.color, debris: true, what: 'drone' });
  }

  /** `crash`: set when the damage is from flying into something, so a fatal crash can be roasted. */
  damageShip(s: Ship, amount: number, x = s.x, y = s.y, crash: Ship['crashedInto'] = null): void {
    if (!s.alive || amount <= 0) return;
    if (s.shield > 0 || s.invuln > 0) { this.emit({ type: 'deflect', id: s.id, x, y }); return; }
    s.crew = Math.max(0, s.crew - Math.round(amount));
    this.emit({ type: 'hit', id: s.id, x, y, amount });
    if (s.cloak > 0) this.decloak(s);
    if (s.crew <= 0) {
      s.alive = false;
      s.crashedInto = crash;
      s.channel = null; s.tractorTarget = null; s.charging = null; s.sweep = null; s.spool = null;
      this.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: s.cfg.model?.engine ?? '#ffaa55', id: s.id, what: 'ship' });
    }
  }

  damageAsteroid(a: Asteroid, amount: number): void {
    if (!a.alive) return;
    a.hp -= amount;
    if (a.hp <= 0) this.destroyAsteroid(a, true);
  }

  destroyAsteroid(a: Asteroid, canSplit: boolean): void {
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

  updateAsteroidRespawn(): void {
    const cfg = this.game.asteroids;
    if (cfg.respawn === false) return;
    const pending = this.asteroidRespawnTimers.length;
    for (let i = this.asteroids.length + pending; i < this.theme.asteroidCount; i++) this.asteroidRespawnTimers.push(cfg.respawnDelay);
    this.asteroidRespawnTimers = this.asteroidRespawnTimers.map((t) => t - this.dt);
    while (this.asteroidRespawnTimers.length && this.asteroidRespawnTimers[0] <= 0) {
      this.asteroidRespawnTimers.shift();
      if (this.asteroids.length < this.theme.asteroidCount) this.spawnAsteroid();
    }
  }

  // ---------------------------------------------------------------- collisions

  /** Bounce two bodies apart; returns the closing speed along the normal (0 if not touching). */
  bounce(a: Body, b: Body | Planet, restitution: number): number {
    const minD = a.r + b.r;
    // Most pairs are far apart on one axis: skip them before the full distance (same result, much faster).
    const dx = this.dx(a, b);
    if (dx >= minD || dx <= -minD) return 0;
    const dy = this.dy(a, b);
    if (dy >= minD || dy <= -minD) return 0;
    const d = Math.hypot(dx, dy);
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

  collisionDamage(speed: number): number {
    const c = this.game.collisions;
    return speed < c.minDamageSpeed ? 0 : Math.max(1, Math.round(speed * c.damagePerSpeed));
  }

  collide(): void {
    const ships = this.ships.filter((s) => s.alive);
    const rest = this.game.collisions.restitution;
    const pl = this.game.planet;

    // Ships and asteroids against the planet.
    for (const s of ships) {
      const sp = this.bounce(s, this.planet, pl.restitution);
      if (sp > 30 && s.planetHitCooldown <= 0) {
        s.planetHitCooldown = 0.4;
        this.damageShip(s, Math.max(pl.minDamage, Math.round(sp * pl.damagePerSpeed)), s.x, s.y, { what: 'planet', speed: sp });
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
        const a = ships[i], b = ships[j];
        const sp = this.bounce(a, b, rest);
        if (sp <= 0) continue;
        this.emit({ type: 'bump', x: a.x, y: a.y, speed: sp });
        const dmg = this.collisionDamage(sp);
        // A ship with a ramming buff deals its ram damage, takes none, and the buff is spent.
        const hard = sp >= this.game.collisions.minDamageSpeed;
        const ramA = hard && a.buff?.ab.ramDamage, ramB = hard && b.buff?.ab.ramDamage;
        if (ramA) { this.damageShip(b, ramA + dmg); a.buff = null; this.emit({ type: 'ram', id: a.id, x: b.x, y: b.y }); }
        else if (dmg && !ramB) this.damageShip(b, dmg);
        if (ramB) { this.damageShip(a, ramB + dmg); b.buff = null; this.emit({ type: 'ram', id: b.id, x: a.x, y: a.y }); }
        else if (dmg && !ramA) this.damageShip(a, dmg);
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
        const ram = s.buff?.ab.ramDamage;
        if (ram && sp >= this.game.collisions.minDamageSpeed) this.damageAsteroid(a, ram + dmg); // a ramming prow smashes rocks unharmed
        else if (dmg) { this.damageShip(s, dmg, s.x, s.y, { what: 'asteroid', speed: sp }); this.damageAsteroid(a, dmg); }
      }
    }
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        if (!live[i].alive || !live[j].alive) continue;
        const sp = this.bounce(live[i], live[j], rest);
        if (sp > 0) this.emit({ type: 'bump', x: live[i].x, y: live[i].y, speed: sp, rocks: true });
      }
    }

    // Drones bounce off asteroids.
    for (const d of this.drones) {
      if (!d.alive || d.attached) continue;
      for (const a of live) if (a.alive) this.bounce(d, a, rest);
    }

    // Drones: leeches and boarders latch on, swarmers blow themselves up, fighters just fly.
    for (const d of this.drones) {
      if (!d.alive || !LATCHING.has(d.type) || d.attached || d.returning) continue;
      for (const s of ships) {
        if (s.player === d.owner.player || !s.alive) continue;
        if (this.dist(d, s) < d.r + s.r && d.type === 'swarmer') {
          this.killDrone(d, true);
          this.damageShip(s, d.ab.damage, d.x, d.y);
          break;
        }
        if (this.dist(d, s) < d.r + s.r) {
          d.attached = s;
          d.offX = this.dx(s, d) * 0.8; d.offY = this.dy(s, d) * 0.8;
          d.drain = d.type === 'boarder' ? d.ab.boardTime : d.ab.drainTime;
          d.acc = 0;
          this.emit({ type: d.type === 'boarder' ? 'board' : 'impact', id: s.id, x: d.x, y: d.y, color: d.color });
          break;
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
          const killB = a.destroysProjectiles || b.shootable, killA = b.destroysProjectiles || a.shootable;
          this.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
          if (killB) this.shootDown(b);
          if (killA) { this.shootDown(a); break; }
        }
      }
    }

    // Projectiles vs everything else.
    const combat = this.game.combat;
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (this.dist(p, this.planet) < p.r + this.planet.r) {
        if (p.bounces > 0 || p.returns) { this.ricochet(p, this.planet); continue; }
        this.stopShot(p);
        continue;
      }
      if (p.triggerRadius || p.fuse) continue; // mines go off by proximity, fused bombs on their timer
      for (const s of ships) {
        if (!s.alive || !p.alive) continue;
        if (s.player === p.owner.player && (p.noFriendly || !combat.friendlyFire || s !== p.owner || p.age < combat.projectileArmTime)) continue;
        if (p.hits?.has(s.id) || (p.returning && p.hitId === s.id)) continue;
        if (this.dist(p, s) < p.r + s.r) {
          // A holo-field can let a shot pass straight through (one roll per shot).
          if (p.missed === s.id) continue;
          if (s.player !== p.owner.player && this.evades(s, p.x, p.y)) { p.missed = s.id; continue; }
          if (p.explode) { this.detonate(p); break; }
          this.push(s, p);
          this.damageShip(s, p.damage, p.x, p.y);
          if (s !== p.owner) this.afflict(s, p);
          if (p.tether && s.alive && s !== p.owner) this.attachTether(p.owner, s, p.tether);
          if (p.pierces) { p.hits!.add(s.id); continue; }
          if (p.returns) { p.returning = true; p.hitId = s.id; break; }
          p.alive = false;
          if (p.well) this.openWell(p);
          else if (p.zone) this.openZone(p);
          break;
        }
      }
      if (!p.alive) continue;
      for (const d of this.drones) {
        if (!d.alive || d.owner.player === p.owner.player || p.hits?.has(d.id)) continue;
        if (this.dist(p, d) < p.r + d.r) {
          if (p.explode) { this.detonate(p); break; }
          this.damage(d, p.damage, p.x, p.y);
          if (p.pierces) { p.hits!.add(d.id); continue; }
          if (p.returns) { p.returning = true; break; }
          p.alive = false;
          if (p.zone) this.openZone(p);
          break;
        }
      }
      if (!p.alive) continue;
      for (const a of this.asteroids) {
        if (!a.alive || p.hits?.has(a.id)) continue;
        if (this.dist(p, a) < p.r + a.r) {
          if (p.explode) { this.detonate(p); break; }
          if (p.bounces > 0 || p.returns) { this.damageAsteroid(a, p.damage); this.ricochet(p, a); break; }
          this.push(a, p);
          this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
          this.damageAsteroid(a, p.damage);
          if (p.pierces) { p.hits!.add(a.id); continue; }
          p.alive = false;
          if (p.well) this.openWell(p);
          else if (p.zone) this.openZone(p);
          break;
        }
      }
    }
    this.collideWalls();
  }

  /** Corrosion and status effects a shot leaves on the ship it hit. */
  afflict(s: Ship, p: Projectile): void {
    if (!s.alive || s.shield > 0 || s.invuln > 0) return;
    if (p.corrode) s.dots.push({ damage: p.corrode.damage, left: p.corrode.ticks, interval: p.corrode.interval, next: p.corrode.interval, color: p.color });
    this.applyStatus(s, p.status, p.color);
  }

  /** A shot that stops against the planet: bombs blow, storms open, the rest just stop. */
  stopShot(p: Projectile): void {
    if (p.explode) { this.detonate(p); return; }
    p.alive = false;
    this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
    if (p.well) this.openWell(p);
    else if (p.zone) this.openZone(p);
  }

  /** Bounce a shot off a round body (planet or rock), mirror-like. */
  ricochet(p: Projectile, body: Body | Planet): void {
    const dx = this.dx(body, p), dy = this.dy(body, p);
    const d = Math.hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
    const rvx = p.vx - body.vx, rvy = p.vy - body.vy;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) { p.vx -= 2 * vn * nx; p.vy -= 2 * vn * ny; }
    const out = body.r + p.r + 1 - d;
    if (out > 0) { p.x = wrapCoord(p.x + nx * out, this.W); p.y = wrapCoord(p.y + ny * out, this.H); }
    if (p.bounces > 0) p.bounces--;
    this.emit({ type: 'impact', x: p.x, y: p.y, color: p.color });
  }

  /** Momentum transfer from a kinetic projectile (mass 0 = energy weapon, no push). */
  push(target: Body, p: Projectile): void {
    if (!p.mass || !target.mass) return;
    const k = p.mass / target.mass;
    target.vx += (p.vx - target.vx) * k;
    target.vy += (p.vy - target.vy) * k;
  }

  checkEnd(): void {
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
