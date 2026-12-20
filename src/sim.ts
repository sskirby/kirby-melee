// The combat simulation. Pure TypeScript with no DOM or three.js, so the same
// code drives the browser game and the headless balance simulator in tools/.
//
// Coordinates: x to the right, y up, angles in radians (0 = +x, CCW positive).
// The arena is a torus: leaving one edge brings you in at the opposite edge.

import { wrapDelta, wrapCoord, makeRng, type Rng } from './util.ts';
import { angleOf, degrees, toRadians, type Radians } from './angles.ts';
import { limitSpeed, pullPerDistance } from './motion.ts';
import { rollTheme, type Theme } from './theme.ts';
import { abilityOfType } from './abilities/index.ts';
import { EMPTY_INPUT, TRAIL_STEP, type BeamSpec } from './sim/common.ts';
import { useAbility } from './sim/abilities.ts';
import { fireBeam, autoTarget } from './sim/beams.ts';
import { collide } from './sim/collisions.ts';
import { damage, damageShip, damageAsteroid, updateAsteroidRespawn } from './sim/damage.ts';
import { lureOf, updateDrone } from './sim/drones.ts';
import { updateZones } from './sim/fields.ts';
import { updateProjectile } from './sim/projectiles.ts';
import { updateShip, updateTether } from './sim/ships.ts';
import type { BeamAbility, GameConfig, Input, ShipConfig, Slot } from './types.ts';
import type { Asteroid, Drone, Moving, Planet, Point, Projectile, Ship, SimEvent, Target, Wall, Well, Zone } from './entities.ts';

export type * from './entities.ts';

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
    // energy is the only other limit (there are no per-ability cooldowns).
    this.repeatInterval = 1 / (game.combat?.repeatsPerSecond ?? 8);
    this.seed = (opts.seed ?? Math.random() * 2 ** 32) >>> 0;
    this.rng = makeRng(this.seed);
    // This match's planet, asteroids and sky (see src/theme.ts).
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
      angle: toRadians(start.angle ?? degrees(0)),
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
    const rewind = abilityOfType(cfg, 'rewind');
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
  /** The direction from a to b, the short way across the wrap. */
  bearing(a: Point, b: Point): Radians { return angleOf(this.dx(a, b), this.dy(a, b)); }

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

  /** Pull a body toward the planet and any singularity wells in reach, for one step. */
  applyGravity(e: Moving): void {
    const softening = this.game.physics.gravitySoftening;
    const dx = this.dx(e, this.planet), dy = this.dy(e, this.planet);
    const pull = pullPerDistance(this.GM, dx * dx + dy * dy, softening);
    let ax = dx * pull, ay = dy * pull;
    for (const w of this.wells) {
      const wx = this.dx(e, w), wy = this.dy(e, w);
      const r2 = wx * wx + wy * wy;
      if (r2 > w.radius * w.radius) continue; // wells only pull out to their radius
      const k = pullPerDistance(w.GM, r2, w.softening);
      ax += wx * k; ay += wy * k;
    }
    e.vx += ax * this.dt;
    e.vy += ay * this.dt;
  }

  /** Move a point by (mx, my), coming back in at the opposite edge. */
  shift(p: Point, mx: number, my: number): void {
    p.x = wrapCoord(p.x + mx, this.W);
    p.y = wrapCoord(p.y + my, this.H);
  }

  integrate(e: Moving, gravity: boolean): void {
    if (gravity) this.applyGravity(e);
    limitSpeed(e, this.game.physics.absoluteMaxSpeed);
    this.shift(e, e.vx * this.dt, e.vy * this.dt);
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
    updateZones(this);
    for (const wl of this.walls) { wl.t -= this.dt; if (wl.t <= 0) wl.alive = false; }

    this.ships.forEach((s, i) => { if (s.alive) updateShip(this, s, inputs[i] ?? EMPTY_INPUT); });
    for (const p of this.projectiles) if (p.alive) updateProjectile(this, p);
    for (const d of this.drones) if (d.alive) updateDrone(this, d);
    for (const a of this.asteroids) this.integrate(a, true);
    for (const s of this.ships) if (s.tether) updateTether(this, s);

    collide(this);

    this.projectiles = this.projectiles.filter((p) => p.alive);
    this.drones = this.drones.filter((d) => d.alive);
    this.asteroids = this.asteroids.filter((a) => a.alive);
    this.walls = this.walls.filter((w) => w.alive);
    updateAsteroidRespawn(this);
    this.checkEnd();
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

  // ---------------------------------------------------------------- systems
  // What happens in a step lives in src/sim/*.ts, as functions of the world:
  // ships.ts, abilities.ts, projectiles.ts, beams.ts, drones.ts, fields.ts,
  // damage.ts and collisions.ts. These are the ones used from outside (the AI, the tests).

  useAbility(s: Ship, slot: Slot, pressed = true): boolean { return useAbility(this, s, slot, pressed); }
  fireBeam(s: Ship, ab: BeamSpec, angle: Radians, opts?: Parameters<typeof fireBeam>[4]): number { return fireBeam(this, s, ab, angle, opts); }
  autoTarget(s: Ship, ab: BeamAbility): Projectile | Drone | Ship | null { return autoTarget(this, s, ab); }
  lureOf(owner: Ship): Target | null { return lureOf(this, owner); }
  damage(t: Target, amount: number, x?: number, y?: number, source?: Ship): void { damage(this, t, amount, x, y, source); }
  damageShip(s: Ship, amount: number, x = s.x, y = s.y, crash: Ship['crashedInto'] = null): void { damageShip(this, s, amount, x, y, crash); }
  damageAsteroid(a: Asteroid, amount: number): void { damageAsteroid(this, a, amount); }
  collide(): void { collide(this); }
}
