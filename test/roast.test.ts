import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { roasts } from '../src/roast.ts';
import { readJson } from './helpers.ts';

const { game: config, ships } = await loadConfig(readJson);
const game = { ...config, variety: { ...config.variety, enabled: false }, asteroids: { ...config.asteroids, count: 0 } };
const planetName = game.planet.name;

/** Ship 0, down to one crew, flies at the planet at `speed`; returns the world after the crash. */
function crash(speed: number, cfg = game, seed = 1) {
  const w = new World(cfg, [ships[0], ships[1]], { seed });
  const s = w.ships[0];
  s.crew = 1;
  s.x = w.planet.x - w.planet.r - s.r - 2; s.y = w.planet.y;
  s.vx = speed; s.vy = 0;
  for (let i = 0; i < 30 && s.alive; i++) w.step([]);
  return w;
}

test('a fast fatal crash into the planet is roasted', () => {
  const w = crash(400);
  const s = w.ships[0];
  assert.equal(s.alive, false);
  assert.equal(s.crashedInto?.what, 'planet');
  const lines = roasts(w, game.roasts);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /\{(ship|planet|speed)\}/, 'placeholders are filled in');
});

test('the same world always gets the same line, so both online players read it', () => {
  assert.deepEqual(roasts(crash(400, game, 7), game.roasts), roasts(crash(400, game, 7), game.roasts));
});

test('a slow crash, a survivor or a ship shot down is not roasted', () => {
  const slow = crash(120);
  assert.equal(slow.ships[0].alive, false);
  assert.deepEqual(roasts(slow, game.roasts), []);
  const w = new World(game, [ships[0], ships[1]], { seed: 1 });
  assert.deepEqual(roasts(w, game.roasts), []);
  w.damageShip(w.ships[0], 999);
  assert.equal(w.ships[0].alive, false);
  assert.deepEqual(roasts(w, game.roasts), []);
});

test('roasts can be turned off or rewritten in config', () => {
  assert.deepEqual(roasts(crash(400), { ...game.roasts, enabled: false }), []);
  const w = crash(400);
  assert.deepEqual(roasts(w, { planet: ['{ship} hit {planet} at {speed}'], minSpeed: 100 }), [`${w.ships[0].cfg.name} hit ${planetName} at ${Math.round(w.ships[0].crashedInto!.speed)}`]);
});

test('a fatal asteroid crash is roasted too', () => {
  const w = new World(game, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  s.crew = 1; s.x = 600; s.y = 0; s.vx = 400; s.vy = 0;
  w.spawnAsteroid({ x: 600 + s.r + 20, y: 0, vx: 0, vy: 0, r: 25 });
  w.step([]);
  assert.equal(s.crashedInto?.what, 'asteroid');
  assert.equal(roasts(w, game.roasts).length, 1);
});
