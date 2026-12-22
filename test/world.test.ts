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
import type { Input, ShipConfig } from '../src/types.ts';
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

/** One step of two ships in each other's sights with these keys down, after `ready` has set them up: `a` as player 1, then as player 2. What `read` says of each. */
function bothWays<T>(a: ShipConfig, b: ShipConfig, keys: [Partial<Input>, Partial<Input>], read: (s: Ship, w: World) => T, ready?: (a: Ship, b: Ship, w: World) => void): { a: T; b: T }[] {
  return [false, true].map((swapped) => {
    const { w } = duel(a.id, b.id, swapped ? { aCfg: b, bCfg: a } : { aCfg: a, bCfg: b });
    w.ships[1].angle = radians(Math.PI);
    const [one, two] = swapped ? [w.ships[1], w.ships[0]] : w.ships;
    ready?.(one, two, w);
    w.step(swapped ? [keys[1], keys[0]] : keys);
    return { a: read(one, w), b: read(two, w) };
  });
}
const FIRE = { primary: true }, BOTH = { primary: true, secondary: true };
const oneCrewEach = (a: Ship, b: Ship) => { a.crew = b.crew = 1; };
const crewOf = (s: Ship) => { assert.equal(s.alive, s.crew > 0); return s.crew; };
/** The same, whichever player is first. */
const same = <T>(seen: T) => [seen, seen];

test('ships that destroy each other with beams in the same step both blow up, once each, and draw', () => {
  for (const [a, b] of [['mire_leech', 'mire_leech'], ['tomb_scythe', 'mire_leech']]) {
    const worlds: World[] = [];
    const seen = bothWays(byId(a), byId(b), [FIRE, FIRE], (s, w) => { worlds.push(w); return crewOf(s); }, (s, t) => {
      oneCrewEach(s, t);
      t.energy = ability(t.cfg, 'primary', 'beam').energyCost; // the Tomb Scythe's beam drains what the other needs to fire back
    });
    assert.deepEqual(seen, same({ a: 0, b: 0 }), `${a} vs ${b}`);
    for (const w of new Set(worlds)) {
      assert.equal(w.events.filter((e) => e.type === 'explosion' && e.what === 'ship').length, 2);
      run(w, w.game.match.endDelay + 0.1);
      assert.equal(w.winner, -1);
    }
  }
  // One that doesn't fire loses.
  assert.deepEqual(bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, {}], crewOf, oneCrewEach), same({ a: 2, b: 0 }));
});

test('a shield counts from the step it is raised in, whichever player is first', () => {
  const scythe = byId('tomb_scythe'), leech = byId('mire_leech');
  assert.deepEqual(bothWays(scythe, scythe, [BOTH, BOTH], crewOf, oneCrewEach), same({ a: 1, b: 1 }), 'raised by both as they fire');
  assert.deepEqual(bothWays(scythe, leech, [BOTH, FIRE], crewOf, oneCrewEach), same({ a: 1, b: 0 }), 'raised by one');
  const ending = (s: Ship, t: Ship, w: World) => { oneCrewEach(s, t); s.shield = t.shield = w.dt / 2; };
  assert.deepEqual(bothWays(leech, leech, [FIRE, FIRE], crewOf, ending), same({ a: 0, b: 0 }), 'run out by the time they fire');
});

test('a hit that drains, shuts down or uncloaks a ship leaves it its turn in that step, whichever player is first', () => {
  const leech = byId('mire_leech'), scythe = byId('tomb_scythe'), damage = ability(leech, 'primary', 'beam').damage;
  const justEnough = (_: Ship, t: Ship) => { t.energy = ability(t.cfg, 'primary', 'beam').energyCost; };
  assert.deepEqual(bothWays(scythe, leech, [FIRE, FIRE], (s) => s.cfg.crew - s.crew, justEnough).map((r) => r.a), [damage, damage], 'drained');
  // Shut down by a pulse, then by a beam.
  const status = { kind: 'shutdown', duration: 1 };
  const pulse = bothWays(byId('hex_bloom'), leech, [{ secondary: true }, FIRE], (s) => [s.cfg.crew - s.crew, s.status.shutdown], (a, b) => { b.x = a.x + (b.x > a.x ? 150 : -150); });
  assert.deepEqual(pulse.map((r) => r.a), [[damage, 0], [damage, 0]]);
  assert.ok(pulse.every((r) => r.b[1] > 0), 'shut down all the same');
  const stunning = withAbility('tomb_scythe', 'primary', { status });
  assert.deepEqual(bothWays(stunning, leech, [FIRE, FIRE], (s) => s.cfg.crew - s.crew).map((r) => r.a), [damage, damage]);
  // Its first shot from the cloak hits harder, and the cloak is off afterwards.
  for (const crew of [1, 20]) {
    const raptor = bothWays(leech, byId('kharr_raptor'), [FIRE, FIRE], (s, w) => ({ cloak: s.cloak, shot: w.projectiles[0].damage }), (_, t) => { t.crew = crew; t.cloak = 5; });
    const shot = ability(byId('kharr_raptor'), 'primary', 'projectile').damage * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier!;
    assert.deepEqual(raptor.map((r) => r.b), same({ cloak: 0, shot }), `with ${crew} crew`);
  }
});

test('a shot let go of bursts in the step it is shot down in, and a pulse turns what it bursts into, whichever player is first', () => {
  const lattice = byId('shard_lattice');
  const shards = (foe: string, key: Partial<Input>, whose: 'a' | 'b') => bothWays(lattice, byId(foe), [{}, key], (s, w) => w.projectiles.filter((p) => p.look === 'shard' && p.owner === s && p.lifetime < 1).length, (a, b, w) => {
    w.useAbility(a, 'primary');
    a.prev = FIRE;
    a.heldShot.primary = true;
    b.x = a.x + (b.x > a.x ? 160 : -160);
    w.projectiles[0].x = (a.x + b.x) / 2;
  }).map((r) => r[whose]);
  const { count } = ability(lattice, 'primary', 'projectile').burst!;
  assert.deepEqual(shards('nova_ascendant', FIRE, 'a'), [count, count], 'shot down by a laser');
  assert.deepEqual(shards('polite_disagreement', { secondary: true }, 'b'), [count, count], 'turned by an effector');
});

test('a cloak put on in the step of a hit stays on, whichever player is first', () => {
  const raptor = byId('kharr_raptor');
  const cloaks = (foe: string, ready?: (a: Ship, b: Ship, w: World) => void) => bothWays(raptor, byId(foe), [{ secondary: true }, foe === 'iron_swarm' ? {} : FIRE], (s) => s.cloak > 0, ready).map((r) => r.a);
  assert.deepEqual(cloaks('nova_ascendant'), [true, true], 'hit by a laser that aims itself');
  assert.deepEqual(cloaks('iron_swarm', (s, _, w) => s.dots.push({ damage: 1, left: 1, interval: 1, next: w.dt / 2, color: '#fff' })), [true, true], 'by corrosion');
});

test('a ship that a storm destroys at the start of a step does not get a turn in it, nor lose crew to a beam', () => {
  const seen = bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, FIRE], crewOf, (a, b, w) => {
    oneCrewEach(a, b);
    w.zones.push({ id: w.nextId++, kind: 'zone', owner: a, x: b.x, y: b.y, vx: 0, vy: 0, look: 'storm', radius: 40, dps: 5 / w.dt, damage: 0, shredsShots: false, t: 1, duration: 1, acc: {}, hit: {}, color: '#fff', alive: true });
  });
  assert.deepEqual(seen, same({ a: 1, b: 0 }));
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
