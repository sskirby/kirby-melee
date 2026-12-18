import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig, normalizeShip } from '../src/config.js';
import { World } from '../src/sim.js';
import { AIPilot } from '../src/ai.js';
import { wrapDelta, wrapCoord } from '../src/util.js';

const readJson = async (p) => JSON.parse(await readFile(new URL(`../${p}`, import.meta.url), 'utf8'));
const { game, ships } = await loadConfig(readJson);
const quiet = { ...game, asteroids: { ...game.asteroids, count: 0 } };

test('wraparound helpers', () => {
  assert.equal(wrapDelta(900, 1600), -700);
  assert.equal(wrapCoord(810, 1600), -790);
  assert.equal(wrapCoord(-810, 1600), 790);
});

test('every ship config loads with both abilities', () => {
  assert.ok(ships.length >= 2);
  for (const s of ships) {
    assert.ok(s.primary && s.secondary, s.id);
    assert.equal(typeof s.score, 'number');
  }
  assert.throws(() => normalizeShip({ id: 'x', primary: { type: 'nope' } }), /unknown ability type/);
});

test('ships that start orbiting stay in orbit for 10 seconds when idle', () => {
  const w = new World(quiet, [ships[0], ships[1]], { seed: 1 });
  const r0 = w.dist(w.ships[0], w.planet);
  for (let i = 0; i < 10 / w.dt; i++) w.step([]);
  assert.ok(w.ships.every((s) => s.alive));
  assert.ok(Math.abs(w.dist(w.ships[0], w.planet) - r0) < r0 * 0.05);
});

test('ships wrap across the arena edge', () => {
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [ships[0]], { seed: 1 });
  const s = w.ships[0];
  s.x = w.W / 2 - 1; s.y = w.H / 2 - 50; s.vx = 300; s.vy = 0;
  w.step([]);
  assert.ok(s.x < 0, `expected to wrap, got x=${s.x}`);
});

test('energy is spent by abilities and regenerates', () => {
  const w = new World(quiet, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  const full = s.energy;
  w.step([{ primary: true }]);
  assert.ok(s.energy < full);
  const after = s.energy;
  for (let i = 0; i < 60; i++) w.step([]);
  assert.ok(s.energy > after);
});

test('crew reaching zero destroys the ship and ends the match', () => {
  const w = new World(quiet, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  assert.equal(w.ships[1].alive, false);
  for (let i = 0; i < (game.match.endDelay + 0.5) / w.dt; i++) w.step([]);
  assert.equal(w.over, true);
  assert.equal(w.winner, 0);
});

test('kinetic shots fall toward the planet, energy shots fly straight', () => {
  const w = new World(quiet, [ships[0]], { seed: 1 });
  const mk = (gravity) => ({ id: 0, kind: 'projectile', owner: w.ships[0], x: 0, y: 200, vx: 100, vy: 0, r: 2, age: 0, lifetime: 9, gravity, alive: true });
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

const byId = (id) => ships.find((s) => s.id === id);
const duel = (a, b) => {
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [byId(a), byId(b)], { seed: 2 });
  const [s, t] = w.ships;
  s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = 0;
  t.x = 250; t.y = 400; t.vx = t.vy = 0;
  return { w, s, t };
};

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.dist(s, t);
  for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
  assert.ok(w.dist(s, t) < d0 - 10);
  assert.ok(s.energy < s.cfg.energy.max);
});

test('cloak hides the ship and attacking reveals it', () => {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  for (let i = 0; i < 10; i++) w.step([{}]);
  s.energy = s.cfg.energy.max;
  w.step([{ primary: true }]);
  assert.equal(s.cloak, 0);
});

test('summoned fighters appear and respect maxActive', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  for (let i = 0; i < 4; i++) { s.energy = 99; s.cd.secondary = 0; w.step([{ secondary: true }]); }
  assert.equal(w.drones.length, s.cfg.secondary.maxActive);
});

test('holding fire repeats at the shared rate for every ship', () => {
  const { w, s } = duel('iron_swarm', 'chrome_raider');
  const { w: w2, s: s2 } = duel('chrome_raider', 'iron_swarm');
  for (const [world, ship] of [[w, s], [w2, s2]]) {
    ship.energy = 999; ship.cfg = { ...ship.cfg, energy: { ...ship.cfg.energy, max: 999 } };
    let uses = 0;
    world.onEvent = null;
    for (let i = 0; i < 120; i++) { world.step([{ primary: true }]); uses += world.events.filter((e) => e.type === 'ability' && e.id === ship.id).length; world.events.length = 0; }
    assert.equal(uses, 8, ship.cfg.id);
  }
});

test('energy, not a cooldown, limits firing', () => {
  const { w, s } = duel('chrome_raider', 'iron_swarm');
  s.angle = Math.PI / 2;
  s.energy = 3;
  let fired = 0;
  for (let i = 0; i < 120; i++) { w.step([{ primary: true }]); fired += w.events.filter((e) => e.type === 'ability' && e.id === s.id).length; w.events.length = 0; }
  assert.ok(fired >= 3 && fired < 8, `fired ${fired}`);
  assert.ok(s.energy < 1);
});

test('siphon beam steals crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.equal(s.crew, 11);
});

test('burst crystal shatters into shards on release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = Math.PI / 2;
  w.step([{ primary: true }]);
  for (let i = 0; i < 10; i++) w.step([{ primary: true }]);
  w.step([{}]);
  assert.equal(w.projectiles.filter((p) => p.look === 'shard').length, s.cfg.primary.burst.count);
});

test('holding the burst crystal key keeps one crystal until release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = Math.PI / 2;
  const crystals = () => w.projectiles.filter((p) => p.alive && p.owner === s && p.ability === s.cfg.primary);
  for (let i = 0; i < 0.5 / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
  // Still held after the crystal expires: no new crystal until the key is pressed again.
  for (let i = 0; i < (s.cfg.primary.lifetime + 0.5) / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 0);
  w.step([{}]);
  w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
});

test('charged lance fires after its charge time and pierces', () => {
  const { w, s, t } = duel('veiled_crescent', 'iron_swarm');
  w.step([{ primary: true }]);
  assert.ok(s.charging);
  for (let i = 0; i < s.cfg.primary.chargeTime / w.dt + 2; i++) w.step([{}]);
  assert.equal(s.charging, null);
  assert.ok(t.crew < t.cfg.crew);
});

test('asteroids can be shot to nothing and do not respawn', () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, count: 1 } }, [ships[0], ships[1]], { seed: 4 });
  for (let i = 0; i < 20 && w.asteroids.length; i++) {
    for (const a of [...w.asteroids]) w.damageAsteroid(a, 99);
    w.step([]);
  }
  assert.equal(w.asteroids.length, 0);
  for (let i = 0; i < (game.asteroids.respawnDelay + 1) / w.dt; i++) w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('a velocity-rotating flip turns the ship and reverses its course', () => {
  const brawler = ships.find((s) => s.id === 'starwing_brawler');
  assert.equal(brawler.secondary.velocity, 'rotate');
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000; s.y = 600; s.angle = 0; s.vx = 200; s.vy = 50; s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(Math.abs(s.angle) - Math.PI) < 1e-9);
  assert.ok(Math.abs(s.vx + 200) < 1e-9 && Math.abs(s.vy + 50) < 1e-9);
});
