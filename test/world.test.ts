// The world: gravity and orbits, wraparound, the central body, collisions, whole matches, and the
// limit on how many things it may hold.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODIES, World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { rollTheme } from '../src/theme.ts';
import { destroyAsteroid } from '../src/sim/damage.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../src/hazard-level.ts';
import { normalizeShip } from '../src/config.ts';
import { ability } from './helpers.ts';
import { config, ships, game, calm, still, weightless, byId, duel, run, withAbility } from './arena.ts';
import type { Projectile, Ship } from '../src/sim.ts';
import type { BeamAbility, Input } from '../src/types.ts';
import { radians } from '../src/angles.ts';

test('every ship config loads with both abilities', () => {
  assert.ok(ships.length >= 2);
  for (const s of ships) {
    assert.ok(s.primary && s.secondary, s.id);
    assert.equal(typeof s.score, 'number');
  }
  assert.throws(() => normalizeShip({ id: 'x', primary: { type: 'nope' } }), /unknown ability type/);
});

test('ships that start orbiting stay in orbit for 10 seconds when idle', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  const r0 = w.arena.distance(w.ships[0], w.centralBody);
  for (let i = 0; i < 10 / w.dt; i++) w.step([]);
  assert.ok(w.ships.every((s) => s.alive));
  assert.ok(Math.abs(w.arena.distance(w.ships[0], w.centralBody) - r0) < r0 * 0.05);
});

test('ships wrap across the arena edge', () => {
  const w = new World(still, [ships[0]], { seed: 1 });
  const s = w.ships[0];
  s.x = w.arena.width / 2 - 1; s.y = w.arena.height / 2 - 50; s.vx = 300; s.vy = 0;
  w.step([]);
  assert.ok(s.x < 0, `expected to wrap, got x=${s.x}`);
});

test('crew reaching zero destroys the ship and ends the match', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  assert.equal(w.ships[1].alive, false);
  for (let i = 0; i < (game.match.endDelay + 0.5) / w.dt; i++) w.step([]);
  assert.equal(w.over, true);
  assert.equal(w.winner, 0);
});

test('ships that die together, or within the end delay of each other, draw, and the match is over only after the delay', () => {
  /** Destroys player 1's ship at once and player 2's `later` seconds after (null = never), and steps until the match ends. */
  const end = (later: number | null) => {
    const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
    const overs: (number | null)[] = [];
    w.onEvent = (e) => { if (e.type === 'over') overs.push(e.winner); };
    w.damageShip(w.ships[0], 999);
    let took = 0;
    while (!w.over && took < 10) {
      if (later !== null && took >= later) w.damageShip(w.ships[1], 999);
      w.step([]);
      took += w.dt;
      if (!w.over) assert.equal(w.winner, null, 'undecided until then');
    }
    assert.ok(Math.abs(took - game.match.endDelay) < 0.05, `over after ${took} s`);
    run(w, 0.1);
    assert.deepEqual(overs, [w.winner], 'announced once');
    return w.winner;
  };
  assert.equal(end(0), -1, 'in the same step');
  assert.equal(end(game.match.endDelay - 0.1), -1, 'just within the delay');
  assert.equal(end(null), 1, 'the other ship lived');
});

test('ships that would destroy each other in the same step both do, whichever player is first', () => {
  /** Two ships in each other's sights with one crew left; `ready` sets them up for the step in which they fire. */
  const fight = (a: string, b: string, inputs: Partial<Input>[], ready?: (s: Ship, t: Ship) => void) => {
    const { w, s, t } = duel(a, b);
    t.angle = radians(Math.PI);
    s.crew = t.crew = 1;
    ready?.(s, t);
    w.step(inputs);
    return { w, s, t };
  };
  const fire = { primary: true };
  for (const [a, b] of [['mire_leech', 'mire_leech'], ['tomb_scythe', 'mire_leech'], ['mire_leech', 'tomb_scythe']]) {
    const { w, s, t } = fight(a, b, [fire, fire]);
    assert.deepEqual([s.alive, t.alive, s.crew, t.crew], [false, false, 0, 0], `${a} vs ${b}: crew or energy stolen changes nothing`);
    assert.equal(w.events.filter((e) => e.type === 'explosion' && e.what === 'ship').length, 2, 'each blows up once');
    run(w, w.game.match.endDelay + 0.1);
    assert.equal(w.winner, -1);
  }
  // One that doesn't fire still loses, and is gone by the end of the step.
  for (const [inputs, left] of [[[fire, {}], [true, false]], [[{}, fire], [false, true]]] as const) {
    const { s, t } = fight('mire_leech', 'mire_leech', [...inputs]);
    assert.deepEqual([s.alive, t.alive], left);
  }
  // The tomb scythe's beam drains the energy the other needs to fire back, but not from a ship it has just destroyed.
  const last = fight('tomb_scythe', 'mire_leech', [fire, fire], (_, t) => { t.energy = ability(t.cfg, 'primary', 'beam').energyCost; });
  assert.deepEqual([last.s.alive, last.t.alive], [false, false]);
});

test('a beam that shuts ships down does not stop one it has just destroyed from firing back', () => {
  const beam = byId('tomb_scythe').primary as BeamAbility;
  const aCfg = withAbility('tomb_scythe', 'primary', { ...beam, status: { kind: 'shutdown', duration: 1 } });
  const { w, s, t } = duel('tomb_scythe', 'mire_leech', { aCfg });
  t.angle = radians(Math.PI);
  s.crew = t.crew = 1;
  w.step([{ primary: true }, { primary: true }]);
  assert.deepEqual([s.alive, t.alive], [false, false]);
});

test('a ship that dies after the match is over does not change who won', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[0], 999);
  run(w, game.match.endDelay + 0.1);
  w.damageShip(w.ships[1], 999);
  run(w, game.match.endDelay + 0.1);
  assert.equal(w.winner, 1);
});

test('kinetic shots fall toward the planet, energy shots fly straight', () => {
  const w = new World(calm, [ships[0]], { seed: 1 });
  const mk = (gravity: boolean) => ({ id: 0, kind: 'projectile', owner: w.ships[0], x: 0, y: 200, vx: 100, vy: 0, r: 2, age: 0, lifetime: 9, gravity, alive: true }) as unknown as Projectile; // only the fields the physics step reads
  const kin = mk(true), en = mk(false);
  w.projectiles.push(kin, en);
  for (let i = 0; i < 30; i++) w.step([]);
  assert.ok(kin.y < 199);
  assert.equal(en.y, 200);
});

test('AI vs AI matches finish', () => {
  for (const [a, b] of [[0, 1], [1, 2], [0, 2], [3, 11], [5, 8], [6, 10], [4, 9], [7, 2]]) {
    const w = new World(game, [ships[a], ships[b]], { seed: 3 });
    const ai = w.ships.map((s) => new AIPilot(w, s));
    for (let i = 0; i < 180 / w.dt && !w.over; i++) w.step(ai.map((p) => p.update()));
    assert.ok(w.over, `${ships[a].id} vs ${ships[b].id} did not finish`);
  }
});

test('a ramming prow deals its ram damage and takes none', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'tomb_scythe');
  t.x = s.r + t.r + 40;
  w.step([{ secondary: true }]);
  assert.ok(s.buff?.ab.ramDamage);
  s.vx = 300;
  for (let i = 0; i < 60 && s.buff; i++) w.step([{}]);
  assert.equal(s.buff, null);
  assert.equal(s.crew, s.cfg.crew);
  assert.ok(t.crew <= t.cfg.crew - ability(s.cfg, 'secondary', 'buff').ramDamage);
});

test('it does not matter which player rams, and two ramming ships hurt each other', () => {
  /** Crew each ship loses when they meet head on, the first `rams` flags saying who has the ram on. */
  const collide = (...rams: [boolean, boolean]) => {
    const { w, s, t } = duel('basilica_dreadnought', 'basilica_dreadnought', { rules: weightless });
    Object.assign(t, { x: s.x + s.r + t.r + 10, vx: -150 });
    s.vx = 150;
    [s, t].forEach((ship, i) => { if (rams[i]) w.useAbility(ship, 'secondary'); });
    run(w, 0.2);
    for (const ship of [s, t]) assert.equal(ship.buff, null, 'the ram is spent');
    return [s, t].map((ship) => ship.cfg.crew - ship.crew);
  };
  const ram = ability(byId('basilica_dreadnought'), 'secondary', 'buff').ramDamage;
  const bump = Math.round(300 * game.collisions.damagePerSpeed);
  assert.deepEqual(collide(false, false), [bump, bump], 'a plain bump hurts both');
  assert.deepEqual(collide(true, false), [0, ram + bump]);
  assert.deepEqual(collide(false, true), [ram + bump, 0]);
  assert.deepEqual(collide(true, true), [ram + bump, ram + bump]);
});

test('ships that bump lose at least one crew each from minDamageSpeed up, and none below it', () => {
  const { minDamageSpeed } = game.collisions;
  const lost = (speed: number) => {
    const rules = { ...weightless, collisions: { ...game.collisions, damagePerSpeed: 0.001 } }; // rounds to nothing
    const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { rules });
    t.x = s.x + s.r + t.r - 1;
    s.vx = speed;
    w.collide();
    return [s, t].map((ship) => ship.cfg.crew - ship.crew);
  };
  assert.deepEqual(lost(minDamageSpeed + 1), [1, 1]);
  assert.deepEqual(lost(minDamageSpeed - 1), [0, 0]);
});

test('hitting the central body hurts by the speed, with a moment\'s grace before it can hurt again', () => {
  const minDamage = 3; // more than a slow crash comes to by itself
  const { w, s } = duel('iron_swarm', 'dominion_wedge', { rules: { ...weightless, centralBody: { ...weightless.centralBody, minDamage } } });
  const { damagePerSpeed } = game.centralBody;
  const crash = (speed: number) => {
    const before = s.crew;
    Object.assign(s, { x: w.centralBody.r + s.r - 1, y: 0, vx: -speed, vy: 0 });
    w.collide();
    assert.ok(s.vx > 0, 'bounces off');
    return before - s.crew;
  };
  assert.equal(crash(200), Math.round(200 * damagePerSpeed));
  assert.equal(crash(200), 0, 'straight after');
  s.x = 1000;
  run(w, 0.3);
  assert.equal(crash(200), 0, 'nor a third of a second later');
  s.x = 1000;
  run(w, 0.2);
  assert.equal(crash(35), minDamage, 'a slow one');
});

test('thrust passes top speed only inside the slingshot zone', () => {
  const zone = config.centralBody.slingshot!;
  assert.ok(zone.radiusMultiplier > 0 && zone.maxSpeedMultiplier > 1, 'game.json turns the slingshot on');
  const noGravity = { ...calm, physics: { ...calm.physics, gravitationalConstant: 0 }, match: { ...calm.match, startOrbiting: false } };
  // Outside the zone, thrust stops at top speed.
  const far = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const f = far.ships[0];
  f.x = far.centralBody.x + 1000; f.y = far.centralBody.y; f.vx = f.vy = 0; f.angle = radians(Math.PI / 2);
  let farTop = 0;
  for (let i = 0; i < 3 / far.dt; i++) { far.step([{ thrust: true }]); farTop = Math.max(farTop, Math.hypot(f.vx, f.vy)); }
  assert.ok(farTop <= f.cfg.maxSpeed + 1e-6, `outside: ${farTop} > ${f.cfg.maxSpeed}`);
  // Inside it, thrust keeps pushing: burn straight across the zone past the planet.
  const w = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const s = w.ships[0];
  const x = w.centralBody.r + s.r + 10, edge = w.centralBody.r * zone.radiusMultiplier;
  s.x = w.centralBody.x - x; s.y = w.centralBody.y - Math.sqrt(edge * edge - x * x) * 0.95;
  s.vx = s.vy = 0; s.angle = radians(Math.PI / 2);
  assert.ok(w.inSlingshotZone(s));
  let top = 0;
  while (w.inSlingshotZone(s) || s.y < w.centralBody.y) {
    w.step([{ thrust: true }]);
    if (w.inSlingshotZone(s)) top = Math.max(top, Math.hypot(s.vx, s.vy));
  }
  assert.ok(top > s.cfg.maxSpeed * 1.2, `inside the zone thrust reached only ${top}`);
  assert.ok(top <= s.cfg.maxSpeed * zone.maxSpeedMultiplier + 1e-6);
  // The cap rises in a straight line from 1x at the zone's edge to the full multiplier at the surface.
  const at = (radii: number) => w.slingshotMultiplier({ x: w.centralBody.x + w.centralBody.r * radii, y: w.centralBody.y });
  assert.equal(at(zone.radiusMultiplier), 1);
  assert.equal(at(zone.radiusMultiplier + 1), 1);
  assert.ok(Math.abs(at(1) - zone.maxSpeedMultiplier) < 1e-9);
  assert.ok(Math.abs(at((zone.radiusMultiplier + 1) / 2) - (1 + zone.maxSpeedMultiplier) / 2) < 1e-9);
});

test('every ship can climb out of the heaviest central body from a standstill', () => {
  // Zealot Lantern used to be stuck for good on a big central body: thrust stopped at
  // top speed, which is slower than the climb out needs. The densest kind (a black hole)
  // at the largest size is the hardest; its jets are left out, as they could only help or hinder by luck.
  // The highest hazard level lets the central body grow biggest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const hazardous = withHazardLevel(config, highest);
  const [, size] = hazardous.variety!.centralBodyRadiusMultiplier!;
  assert.ok(size > config.variety!.centralBodyRadiusMultiplier![1], 'more hazards, bigger bodies');
  const density = Math.max(...config.variety!.centralBodyTypes!.map((t) => t.densityMultiplier ?? 1));
  assert.ok(density > 1, 'stars and black holes are denser than planets');
  const theme = structuredClone(rollTheme(config, 1));
  theme.centralBody.kind = 'planet';
  theme.centralBody.radius = config.centralBody.radius * size;
  theme.centralBody.mass = config.centralBody.mass * size ** config.variety!.massExponent! * density;
  theme.asteroidCount = 0;
  const stuck: string[] = [];
  for (const cfg of ships) {
    const w = new World(config, [cfg], { seed: 1, theme });
    const s = w.ships[0];
    s.x = w.centralBody.x + w.centralBody.r + s.r + 1; s.y = w.centralBody.y; s.vx = s.vy = 0; s.angle = radians(0);
    let escaped = false;
    for (let i = 0; i < 30 / w.dt && !escaped; i++) {
      const dx = s.x - w.centralBody.x, dy = s.y - w.centralBody.y;
      escaped = Math.hypot(dx, dy) > 800;
      // Aim 60 degrees off straight out, toward the way we're circling, and burn.
      const want = Math.atan2(dy, dx) + (Math.PI / 3) * (dx * s.vy - dy * s.vx >= 0 ? 1 : -1);
      const d = Math.atan2(Math.sin(want - s.angle), Math.cos(want - s.angle));
      w.step([{ thrust: Math.abs(d) < Math.PI / 3, left: d > 0.03, right: d < -0.03 }]);
      s.crew = s.crewMax; // scraping the surface on the way out doesn't count here
    }
    if (!escaped) stuck.push(cfg.id);
  }
  assert.deepEqual(stuck, []);
});

/** Two Bastion Carriers, the first with its flak guns changed. */
const crowded = (patch: object, maxBodies?: number) =>
  new World(still, [withAbility('bastion_carrier', 'primary', { energyCost: 0, ...patch }), byId('bastion_carrier')], { seed: 2, maxBodies });

test('a world with a limit stops as soon as there are too many things in it, even within one step', () => {
  const huge: Record<string, () => World> = {
    'one volley': () => crowded({ count: 1e9 }, MAX_BODIES),
    'a volley from many muzzles in many directions': () => crowded({ count: 100, sides: Array(100).fill(0), muzzles: Array(100).fill({ x: 0, y: 0 }) }, MAX_BODIES),
  };
  for (const [what, make] of Object.entries(huge)) {
    const w = make();
    assert.throws(() => run(w, 2, [{ primary: true }]), /things in it/, what);
    assert.equal(w.bodies(), MAX_BODIES, what);
  }
  assert.throws(() => new World({ ...game, asteroids: { ...game.asteroids, count: [1e9, 1e9] } }, [byId('bastion_carrier'), byId('bastion_carrier')], { seed: 2, maxBodies: MAX_BODIES }), /things in it/);
});

test('a rock that breaks into endless pieces stays within the limit', () => {
  const w = new World({ ...still, asteroids: { ...still.asteroids, fragments: 1e9 } }, [byId('bastion_carrier'), byId('bastion_carrier')], { seed: 2, maxBodies: MAX_BODIES });
  const rock = w.spawnAsteroid({ x: 1000, y: 900, vx: 0, vy: 0, r: still.asteroids.splitMinRadius * 2 })!;
  assert.throws(() => destroyAsteroid(w, rock, true), /things in it/);
  assert.equal(w.bodies(), MAX_BODIES);
});

test('light walls hardly count towards the limit, so a trail that lasts minutes can be laid', () => {
  const w = crowded({}, MAX_BODIES);
  for (let i = 0; i < 7500; i++) w.add(w.walls, {} as never); // both ships, for five minutes
  assert.ok(w.bodies() < MAX_BODIES);
  assert.throws(() => { for (let i = 0; i < 7500; i++) w.add(w.walls, {} as never); }, /things in it/);
});

test('a world without a limit, as in every offline fight, takes whatever its config asks for', () => {
  const w = crowded({ count: 1500, spread: 360 });
  run(w, 0.2, [{ primary: true }]);
  assert.ok(w.bodies() > MAX_BODIES);
});
