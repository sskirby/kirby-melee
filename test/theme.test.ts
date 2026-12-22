// What each match rolls from its seed: the central body and its look, and the asteroid field (src/theme.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { rollTheme, samePower } from '../src/theme.ts';
import { config, ships, game } from './arena.ts';
import type { CentralBodyType } from '../src/types.ts';

test('each match rolls its planet and asteroids from the seed', () => {
  const { centralBodyRadiusMultiplier, massExponent, centralBodyTypes } = config.variety ?? {};
  assert.ok(centralBodyRadiusMultiplier && massExponent && centralBodyTypes, 'game.json sets every variety field');
  const count = config.asteroids.count;
  assert.ok(Array.isArray(count), 'game.json rolls the asteroid count from a range');
  const counts = new Set<number>(), layouts = new Set<string>();
  const looks = new Set<string | undefined>();
  for (let seed = 1; seed <= 200; seed++) {
    const a = rollTheme(config, seed), b = rollTheme(config, seed);
    assert.deepEqual(a, b, 'same seed, same look');
    const p = a.centralBody;
    looks.add(p.type);
    const rolled: CentralBodyType = centralBodyTypes.find((t) => t.type === p.type)!;
    assert.equal(p.kind, rolled.kind ?? 'planet');
    assert.ok(p.size >= centralBodyRadiusMultiplier[0] && p.size <= centralBodyRadiusMultiplier[1], `size ${p.size}`);
    assert.ok(Math.abs(p.radius - config.centralBody.radius * p.size) < 1e-9);
    assert.ok(Math.abs(p.mass - config.centralBody.mass * p.size ** massExponent * (rolled.densityMultiplier ?? 1)) < 1e-3);
    assert.ok(a.asteroidCount >= count[0] && a.asteroidCount <= count[1]);
    counts.add(a.asteroidCount);
    layouts.add(a.asteroidField.layout);
  }
  assert.deepEqual([...looks].sort(), centralBodyTypes.map((t) => t.type).sort());
  assert.equal(counts.size, count[1] - count[0] + 1, 'every count in the range comes up');
  assert.deepEqual([...layouts].sort(), ['belt', 'shower']);
});

test('a type that leaves its looks out gets the defaults, and no types at all gives a plain grey planet', () => {
  const bare = rollTheme({ ...game, variety: { ...game.variety, centralBodyTypes: [{ type: 'rock' }] } }, 1);
  assert.deepEqual(
    { name: bare.centralBody.name, kind: bare.centralBody.kind, look: bare.centralBody.look, colors: bare.centralBody.colors, atmosphereColor: bare.centralBody.atmosphereColor, clouds: bare.centralBody.clouds, rotationSpeed: bare.centralBody.rotationSpeed, asteroidColor: bare.asteroidColor },
    { name: 'rock', kind: 'planet', look: 'rock', colors: ['#555555', '#888888', '#aaaaaa', '#dddddd'], atmosphereColor: '#ffffff', clouds: 0.75, rotationSpeed: 6, asteroidColor: '#888888' },
  );
  const none = rollTheme({ ...game, variety: { ...game.variety, centralBodyTypes: [] } }, 1).centralBody;
  assert.equal(none.look, 'terran');
  assert.deepEqual(none.colors, ['#555555', '#888888', '#aaaaaa', '#dddddd']);
});

test('the world uses the rolled centralBody: size, gravity and asteroid count', () => {
  const w = new World(config, [ships[0], ships[1]], { seed: 12345 });
  const t = rollTheme(config, 12345);
  assert.equal(w.centralBody.r, t.centralBody.radius);
  assert.equal(w.GM, config.physics.gravitationalConstant * t.centralBody.mass);
  assert.equal(w.asteroids.length, t.asteroidCount);
  const fixed = new World(game, [ships[0], ships[1]], { seed: 12345 });
  assert.equal(fixed.centralBody.r, game.centralBody.radius);
  assert.equal(fixed.GM, config.physics.gravitationalConstant * game.centralBody.mass, 'one plain type at size 1 pulls with centralBody.mass as given');
  assert.equal(fixed.theme.centralBody.kind, 'planet');
  assert.equal(fixed.asteroids.length, rollTheme(game, 12345).asteroidCount, 'one type still rolls the asteroid count');
  const exact = new World({ ...game, asteroids: { ...game.asteroids, count: [7, 7] as [number, number] } }, [ships[0], ships[1]], { seed: 12345 });
  assert.equal(exact.asteroids.length, 7, '[n, n] is an exact count');
});

test('a planet\'s mass is multiplied out rather than left to Math.pow', () => {
  // Multiplication is rounded the same way on every engine; Math.pow is not.
  for (const size of [0.7, 0.8317, 1, 1.1, 1.2345678, 1.4]) {
    assert.equal(samePower(size, 3), size * size * size);
    assert.equal(samePower(size, 2), size * size);
    assert.equal(samePower(size, 1), size);
    assert.equal(samePower(size, 0), 1);
    // Not a whole number: rounded to single precision, where engines agree.
    const rough = samePower(size, 2.5);
    assert.equal(rough, Math.fround(rough));
    assert.ok(Math.abs(rough - size ** 2.5) < 1e-6 * rough);
  }
  const exponent = config.variety!.massExponent!;
  assert.ok(Number.isInteger(exponent), 'game.json keeps massExponent whole, so the mass is multiplied out');
  for (let seed = 1; seed <= 50; seed++) {
    const { size, mass, type } = rollTheme(config, seed).centralBody;
    let power = 1;
    for (let i = 0; i < exponent; i++) power *= size;
    const density = config.variety!.centralBodyTypes!.find((t) => t.type === type)!.densityMultiplier ?? 1;
    assert.equal(mass, config.centralBody.mass * power * density);
  }
});
