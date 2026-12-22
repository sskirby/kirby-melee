// The arena: wraparound, gravity and orbits, the planet and asteroids, collisions,
// whole matches.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODIES, World } from '../src/sim.ts';
import { AIPilot, DEFAULT_MINIMUM_AIM_TOLERANCE } from '../src/ai.ts';
import { Arena } from '../src/arena.ts';
import { Ray } from '../src/ray.ts';
import { BELT_EDGE_MARGIN, beltReachAt, largestBeltRadius, rollTheme, samePower, smallestBeltRadius } from '../src/theme.ts';
import { beltReach } from '../src/sim/asteroids.ts';
import { destroyAsteroid } from '../src/sim/damage.ts';
import { cameraConfig, follow, followSight, followWorld, newSight, outOfSight, screenSpots, WIDEST, type View } from '../src/framing.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../src/hazard-level.ts';
import { normalizeShip } from '../src/config.ts';
import { ability } from './helpers.ts';
import { config, ships, game, calm, still, weightless, byId, duel, run, withAbility } from './arena.ts';
import type { Asteroid, Projectile, Ship } from '../src/sim.ts';
import type { Point } from '../src/entities.ts';
import type { CameraConfig, CentralBodyType } from '../src/types.ts';
import { makeRng } from '../src/util.ts';
import { angleOf, angularRadius, degrees, fromDegrees, normAngle, radians, toRadians, within, type Degrees } from '../src/angles.ts';
import { separationAfter, speedToward, timeOfClosestApproach } from '../src/motion.ts';

test('the arena wraps: the short way between points, and positions folded back in', () => {
  const arena = new Arena(1600, 1000);
  assert.equal(arena.shortX(900), -700);
  assert.equal(arena.wrapX(810), -790);
  assert.equal(arena.wrapX(-810), 790);
  const a = { x: 700, y: 400 }, b = { x: -700, y: -400 };
  assert.equal(arena.dx(a, b), 200); // across the right edge, not 1400 back to the left
  assert.equal(arena.dy(a, b), 200);
  assert.equal(arena.distance(a, b), Math.hypot(200, 200));
  assert.ok(arena.touching({ ...a, r: 150 }, { ...b, r: 150 }));
  assert.ok(!arena.touching({ ...a, r: 100 }, { ...b, r: 100 }));
  assert.ok(arena.touching({ ...a, r: 100 }, { ...b, r: 100 }, 100));
  const p = { x: 790, y: 0 };
  arena.shift(p, 20, 0);
  assert.equal(p.x, -790);
  assert.deepEqual(arena.pointFrom({ x: 790, y: 0 }, radians(0), 20), { x: -790, y: 0 });
});

test('screen spots: where things show on a window, the arena\'s y up the screen, and a copy across each wrapped edge in sight', () => {
  const arena = new Arena(1600, 1000);
  // 400 arena units tall on a 800 x 200 window: half a pixel a unit, 800 units across.
  const view = { x: 700, y: 0, h: 400 };
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 100, r: 20 }]), [{ x: 400, y: 50, r: 10 }]);
  // Just past the right edge of the arena: its copy shows to the right of the middle.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: -750, y: 0, r: 20 }]), [{ x: 475, y: 100, r: 10 }]);
  // Out of sight above the window: no spot, unless its edge reaches in.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 230, r: 20 }]), []);
  assert.equal(screenSpots(arena, view, 800, 200, [{ x: 700, y: 210, r: 20 }]).length, 1);
  // A view as wide as the arena sees a thing at its edge at both sides of the screen.
  const wide = { x: 0, y: 0, h: 500 };
  const both = screenSpots(arena, wide, 1600, 500, [{ x: 790, y: 0, r: 20 }]).map((s) => s.x).sort((a, b) => a - b);
  assert.deepEqual(both, [-10, 1590]);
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

test('with respawn off, asteroids can be shot to nothing and do not come back', () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, count: [1, 1] as [number, number], respawn: false } }, [ships[0], ships[1]], { seed: 4 });
  for (let i = 0; i < 20 && w.asteroids.length; i++) {
    for (const a of [...w.asteroids]) w.damageAsteroid(a, 99);
    w.step([]);
  }
  assert.equal(w.asteroids.length, 0);
  for (let i = 0; i < (game.asteroids.respawnDelay + 1) / w.dt; i++) w.step([]);
  assert.equal(w.asteroids.length, 0);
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

test('a shot rock breaks into smaller ones flying apart, a pebble and one that hits the central body just break', () => {
  const { splitMinRadius } = game.asteroids, fragments = 2; // two fly off in opposite directions
  const w = new World({ ...weightless, asteroids: { ...weightless.asteroids, fragments } }, [ships[0], ships[1]], { seed: 1 });
  const at = { x: 800, y: 800, vx: 200, vy: 100 };
  const big = w.spawnAsteroid({ ...at, r: splitMinRadius });
  w.damageAsteroid(big, big.hp);
  w.step([]);
  assert.equal(w.asteroids.length, fragments);
  for (const a of w.asteroids) {
    assert.ok(a.r < big.r && a.mass * fragments < big.mass);
    assert.ok(w.arena.distance(a, big) < big.r * 2);
  }
  const mean = (k: 'vx' | 'vy') => w.asteroids.reduce((n, a) => n + a[k], 0) / fragments;
  assert.ok(Math.abs(mean('vx') - at.vx) < 30 && Math.abs(mean('vy') - at.vy) < 30, 'carried on by the rock\'s own speed');
  const [a, b] = w.asteroids, apart = w.arena.distance(a, b);
  run(w, 0.2);
  assert.ok(w.arena.distance(a, b) > apart + 0.2 * 80 * 0.95, 'flying apart, each at 40 or more');

  w.asteroids = [];
  const pebble = w.spawnAsteroid({ ...at, r: splitMinRadius - 1 });
  w.damageAsteroid(pebble, pebble.hp);
  w.spawnAsteroid({ x: w.centralBody.r + 20, y: 0, vx: 0, vy: 0, r: 30 });
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('healthMultiplier scales the hit points of every rock, the pieces of a broken one included', () => {
  const pieces = (healthMultiplier?: number) => {
    const w = new World({ ...weightless, asteroids: { ...weightless.asteroids, hpPerRadius: 0.5, healthMultiplier, fragments: 2 } }, [ships[0], ships[1]], { seed: 1 });
    const rock = w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 40 }), hp = rock.hp;
    assert.equal(rock.maxHp, hp);
    w.damageAsteroid(rock, hp);
    w.step([]);
    return [hp, ...w.asteroids.map((a) => a.hp)];
  };
  assert.deepEqual(pieces(1), [20, 13, 13]);
  assert.deepEqual(pieces(undefined), pieces(1), 'a game.json from before the setting');
  assert.deepEqual(pieces(0.5), [10, 7, 7]);
  assert.deepEqual(pieces(2), [40, 26, 26]);
  assert.deepEqual(pieces(0), [1, 1, 1], 'at least 1');
});

test('a player\'s own hpPerRadius gives rocks just those hit points, not scaled by what the game ships', () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, hpPerRadius: 0.3 } }, [ships[0], ships[1]], { seed: 1 });
  assert.equal(w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 34 }).hp, 11);
});

test('rocks that bump into each other bounce, and say so for the sound', () => {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const a = w.spawnAsteroid({ x: 800, y: 800, vx: 100, vy: 0, r: 20 });
  const b = w.spawnAsteroid({ x: 838, y: 800, vx: -100, vy: 0, r: 20 });
  w.collide();
  assert.ok(a.vx < 0 && b.vx > 0);
  assert.deepEqual(w.drainEvents().filter((e) => e.type === 'bump').map((e) => [e.speed, e.rocks]), [[200, true]]);
});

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

test('normal hazards are the config as written; low and high scale the hazards by their multipliers', () => {
  assert.equal(withHazardLevel(config, 'normal'), config, 'normal (1x) changes nothing');
  const custom = { ...config, hazardMultipliers: { low: 0.25, normal: 1, high: 3 } };
  for (const [game, level] of [[config, 'low'], [config, 'high'], [custom, 'low'], [custom, 'high']] as const) {
    const m = hazardMultiplier(game, level);
    assert.equal(m, game.hazardMultipliers![level]);
    const g = withHazardLevel(game, level);
    const types = (c: typeof config) => c.variety!.centralBodyTypes!;
    types(g).forEach((t, i) => {
      const before = types(config)[i].weight ?? 1;
      assert.equal(t.weight, t.kind === 'star' || t.kind === 'blackHole' ? before * m : before, t.type);
    });
    const [lo, hi] = config.variety!.centralBodyRadiusMultiplier!;
    assert.deepEqual(g.variety!.centralBodyRadiusMultiplier, [lo, Math.max(lo, 1 + (hi - 1) * Math.sqrt(m))]);
    // Calm spells shrink (or grow) so whole cycles come m times as often.
    for (const k of ['solarFlares', 'ionJets'] as const) {
      const [a, b] = g.centralBody[k]!.interval, [a0, b0] = config.centralBody[k]!.interval;
      assert.ok(m > 1 ? a < a0 / m && b < b0 / m : a > a0 / m && b > b0 / m, `${k} ${a}-${b}`);
      assert.ok(a >= 0 && a <= b);
    }
    assert.deepEqual(g.asteroids.count, config.asteroids.count.map((n) => Math.round(n * m)));
    assert.equal(g.asteroids.respawnDelay, config.asteroids.respawnDelay / m);
    // Everything else is as it was, and the config itself is untouched.
    assert.equal(g.centralBody.solarFlares!.warning, config.centralBody.solarFlares!.warning);
    assert.deepEqual(g.physics, config.physics);
  }
  assert.equal(config.asteroids.count[0], 10, 'the config is not changed in place');
  // A missing or broken multiplier falls back to the usual one.
  const broken = { ...config, hazardMultipliers: { high: -1 } };
  assert.equal(hazardMultiplier(broken, 'high'), 2);
  assert.equal(hazardMultiplier(broken, 'low'), 0.5);
});

test('a world built at a hazard level plays by it: more stars and black holes, rocks and flares at high', () => {
  const tally = (level: 'low' | 'normal' | 'high') => {
    let hazardous = 0, rocks = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const w = new World(config, [ships[0], ships[1]], { seed, hazardLevel: level });
      if (w.theme.centralBody.kind !== 'planet') hazardous++;
      rocks += w.theme.asteroidCount;
      assert.equal(w.asteroids.length, w.theme.asteroidCount);
    }
    return { hazardous, rocks };
  };
  const low = tally('low'), normal = tally('normal'), high = tally('high');
  assert.ok(low.hazardous < normal.hazardous && normal.hazardous < high.hazardous, JSON.stringify([low, normal, high]));
  assert.ok(low.rocks < normal.rocks && normal.rocks < high.rocks);
  // Stars and black holes weigh 2 each beside five planets at 1: about 4 in 9 matches at normal.
  assert.ok(Math.abs(normal.hazardous / 300 - 4 / 9) < 0.08, String(normal.hazardous));
});

test('stars flare and black holes jet m times as often a minute at a level of m', () => {
  // Counted over whole cycles: calm spell, warning, then the flare or jets.
  const perMinute = (kind: 'star' | 'blackHole', level: 'low' | 'normal' | 'high') => {
    let warnings = 0, minutes = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const theme = structuredClone(rollTheme(config, seed));
      theme.centralBody.kind = kind;
      theme.asteroidCount = 0;
      const w = new World(config, [], { seed, theme, hazardLevel: level });
      for (let t = 0; t < 240 / w.dt; t++) {
        w.step([]);
        warnings += w.events.filter((e) => e.type === 'hazard' && e.phase === 'warning').length;
        w.events.length = 0;
      }
      minutes += 4;
    }
    return warnings / minutes;
  };
  for (const kind of ['star', 'blackHole'] as const) {
    const normal = perMinute(kind, 'normal');
    for (const level of ['low', 'high'] as const) {
      const ratio = perMinute(kind, level) / normal;
      assert.ok(Math.abs(ratio / hazardMultiplier(config, level) - 1) < 0.15, `${kind} ${level}: ${ratio.toFixed(2)}x as often`);
    }
  }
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

/** A world with the given asteroid layout and nothing else going on. */
function field(layout: 'belt' | 'shower', seed: number, { count = [20, 20] as [number, number], respawn = true } = {}) {
  const w = new World({ ...game, asteroids: { ...game.asteroids, layout, count, respawn, splitMinRadius: 999 } }, [ships[0], ships[1]], { seed });
  for (const s of w.ships) { s.alive = false; s.x = 5000; }
  return w;
}

/** Both ships back in the field side by side at `at`, as players watching it: the camera frames them, so some of the arena is out of sight. */
const WATCH_SPOT = { x: -1100, y: 500 };
function watched(w: World, at = WATCH_SPOT): World {
  w.ships.forEach((s, i) => { s.alive = true; s.x = at.x + i * 150; s.y = at.y; s.vx = s.vy = 0; });
  w.sight = newSight(w.arena, w.ships, w.camera); // the cameras start on them, as at a match's start
  return w;
}

/** Step, keeping the watching ships where they are and unharmed. */
function stepWatched(w: World): void {
  const at = w.ships.map((s) => [s.x, s.y] as const);
  w.step([]);
  w.ships.forEach((s, i) => { [s.x, s.y] = at[i]; s.vx = s.vy = 0; s.crew = s.crewMax; s.alive = true; });
}

/** Whether a rock is out of sight of both ships on every screen shape. */
const unseen = (w: World, a: Asteroid) => outOfSight(w.arena, w.sight, a);

/**
 * Players' cameras on windows of every shape the game is played in, following
 * the ships as the renderer does, frame by frame at 60 fps.
 */
function playerCameras(w: World) {
  const aspects = [3 / 4, 4 / 3, 16 / 9, 21 / 9, 32 / 9];
  const views = aspects.map((aspect) => {
    const view = { x: 0, y: 0, h: 0 };
    followWorld(view, w, w.camera, aspect, 0, true);
    return { aspect, view };
  });
  const shows = ({ aspect, view }: (typeof views)[number], a: Point & { r: number }) =>
    Math.abs(w.arena.dx(view, a)) < view.h * aspect / 2 + a.r && Math.abs(w.arena.dy(view, a)) < view.h / 2 + a.r;
  return {
    /** Follow the ships for one simulation step's worth of frames. */
    follow: () => { for (const { aspect, view } of views) followWorld(view, w, w.camera, aspect, w.dt); },
    /** The window shape that shows any of this rock, if one does. */
    seeing: (a: Asteroid) => views.find((v) => shows(v, a))?.aspect,
    /** The window shapes that show some of the arena the simulation takes to be out of sight. */
    beyondSight: () => views.filter(({ aspect, view: { x, y, h } }) => [[x - h * aspect / 2, y], [x + h * aspect / 2, y], [x, y - h / 2], [x, y + h / 2]]
      .some(([ex, ey]) => outOfSight(w.arena, w.sight, { x: ex, y: ey, r: 0 }))).map((v) => v.aspect),
    /** The height of arena the camera on this window shape shows. */
    heightOn: (aspect: number) => views.find((v) => v.aspect === aspect)!.view.h,
    /** The window shapes that show none of this ship. */
    missing: (s: Ship) => views.filter((v) => !shows(v, s)).map((v) => v.aspect),
  };
}

/** Rocks that started to leave in sight of a player this step, with the window shape that saw each go. */
function seenLeaving(w: World, step: () => void, cameras: ReturnType<typeof playerCameras>): string[] {
  const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
  step();
  cameras.follow();
  return w.asteroids.filter((a) => a.leaving && !going.has(a.id) && cameras.seeing(a) !== undefined)
    .map((a) => `rock ${a.id} at ${a.x.toFixed(0)}, ${a.y.toFixed(0)} (seen on a ${cameras.seeing(a)!.toFixed(2)} window)`);
}

test('an asteroid belt is a ring round the planet, all orbiting the same way, and stays one', () => {
  const belt = game.asteroids.layouts!.belt!;
  const radii = new Set<number>();
  for (const seed of [1, 2, 3]) {
    const w = field('belt', seed);
    const f = w.theme.asteroidField;
    assert.equal(f.layout, 'belt');
    if (f.layout !== 'belt') continue;
    assert.ok(f.radius >= belt.radius[0] && f.radius <= belt.radius[1], `seed ${seed}: belt radius ${f.radius}`);
    radii.add(f.radius);
    const check = (slack: number) => {
      for (const a of w.asteroids) {
        const d = w.arena.distance(a, w.centralBody);
        assert.ok(Math.abs(d - f.radius) <= belt.width / 2 + slack, `seed ${seed}: rock ${d} from the planet`);
        // Which way round it goes: the sign of the cross product of position and velocity.
        const turn = Math.sign(w.arena.dx(w.centralBody, a) * a.vy - w.arena.dy(w.centralBody, a) * a.vx);
        assert.equal(turn, f.turn, `seed ${seed}: a rock going the wrong way round`);
      }
    };
    check(0);
    run(w, 20);
    assert.ok(w.asteroids.length >= 15, `seed ${seed}: only ${w.asteroids.length} rocks left`);
    check(120); // collisions nudge a few, but the ring holds
  }
  assert.equal(radii.size, 3, 'the belt radius is rolled per match');
});

test('the belt stays off the arena edges and out of the slingshot ring, and ships start clear of it', () => {
  const belt = config.asteroids.layouts!.belt!;
  const [, hi] = config.variety!.centralBodyRadiusMultiplier!;
  const radii = Array.from({ length: 13 }, (_, i) => belt.radius[0] + ((belt.radius[1] - belt.radius[0]) * i) / 12);
  // Big and small hulls together, on small and big planets.
  for (const [radius, pair, seed] of radii.flatMap((r) => [[r, ['basilica_dreadnought', 'iron_swarm'], 1], [r, ['iron_swarm', 'dominion_wedge'], 2], [r, ['iron_swarm', 'iron_swarm'], 3]] as const)) {
    const theme = structuredClone(rollTheme(config, seed));
    theme.asteroidField = { layout: 'belt', turn: 1, radius };
    const w = new World(config, pair.map(byId), { seed, theme });
    const reach = beltReach(w)!;
    assert.ok(reach.outer > radius + belt.width / 2 && reach.inner < radius - belt.width / 2);
    // A real margin to the edges, so a bump doesn't send a rock over the seam.
    assert.ok(reach.outer + 100 < Math.min(config.arena.width, config.arena.height) / 2, `a belt at ${radius} comes near the arena edge (${reach.outer})`);
    config.match.startPositions.forEach((p, i) => {
      const s = w.ships[i];
      const d = w.arena.distance(w.centralBody, s);
      assert.ok(d - s.r > reach.outer || d + s.r < reach.inner, `belt at ${radius}: ship ${i} starts ${d} from the planet, in the belt's reach ${reach.inner}-${reach.outer}`);
      assert.ok(d > w.centralBody.r * 3, `belt at ${radius}: ship ${i} starts ${d} from the planet, too close`);
      // On the same line from the planet as its configured spot.
      assert.ok(Math.abs(normAngle(w.arena.bearing(w.centralBody, s) - w.arena.bearing(w.centralBody, p))) < 1e-9);
      // The ship isn't moved when the belt leaves its configured spot clear (by the biggest hull's size).
      const pd = Math.hypot(p.x, p.y), big = Math.max(...w.ships.map((x) => x.r));
      if (pd - big >= reach.outer + 100 || pd + big <= reach.inner - 100) assert.ok(Math.abs(s.x - p.x) < 1e-9 && Math.abs(s.y - p.y) < 1e-9);
    });
    // Both on the same side of the belt, nearer each other through the middle than round the arena's edges.
    const [a, b] = w.ships;
    assert.equal(w.arena.distance(w.centralBody, a) < reach.inner, w.arena.distance(w.centralBody, b) < reach.inner, `belt at ${radius}: ships start on opposite sides of it`);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= w.arena.distance(a, b) + 1e-6, `belt at ${radius}: ships start nearer round the edges`);
  }
  // The ring itself starts outside the biggest planet's slingshot ring.
  const inner = belt.radius[0] - belt.width / 2;
  assert.ok(inner > config.centralBody.radius * hi * config.centralBody.slingshot!.radiusMultiplier, `belt inner edge ${inner} inside the slingshot ring`);
});

test('the belt radius is held to what the arena allows', () => {
  const belt = config.asteroids.layouts!.belt!;
  assert.ok(belt.radius[1] <= largestBeltRadius(config), 'the shipped range fits the shipped arena');
  assert.ok(belt.radius[0] >= smallestBeltRadius(config), 'the shipped range clears the biggest slingshot ring');
  const slingshot = config.centralBody.radius * config.variety!.centralBodyRadiusMultiplier![1] * config.centralBody.slingshot!.radiusMultiplier;
  const withBelt = (arena: { width: number; height: number }, radius: [number, number]) =>
    ({ ...config, arena, asteroids: { ...config.asteroids, layout: 'belt' as const, layouts: { ...config.asteroids.layouts, belt: { ...belt, radius } } } });
  // Ask for far too big, or far too small, a belt: every roll still keeps its reach off the edges and the ring outside the slingshot ring.
  for (const arena of [{ width: 3840, height: 2160 }, { width: 3000, height: 2400 }, { width: 2400, height: 3000 }]) {
    for (const radius of [[700, 5000], [10, 200], [10, 5000]] as [number, number][]) {
      const tweaked = withBelt(arena, radius);
      for (let seed = 1; seed <= 30; seed++) {
        const f = rollTheme(tweaked, seed).asteroidField;
        assert.equal(f.layout, 'belt');
        if (f.layout !== 'belt') continue;
        const reach = beltReachAt(tweaked, f.radius);
        assert.ok(reach.outer + BELT_EDGE_MARGIN <= Math.min(arena.width, arena.height) / 2 + 1e-6, `${arena.width}x${arena.height}: belt at ${f.radius} too near the edge`);
        assert.ok(f.radius - belt.width / 2 >= slingshot - 1e-6, `${arena.width}x${arena.height}: belt at ${f.radius} starts inside the slingshot ring`);
      }
    }
  }
  // An arena with no room for a belt between the slingshot ring and its edges gets showers.
  for (const arena of [{ width: 2400, height: 1600 }, { width: 600, height: 400 }]) {
    for (let seed = 1; seed <= 10; seed++) assert.equal(rollTheme(withBelt(arena, belt.radius), seed).asteroidField.layout, 'shower');
  }
});

test('with the belt taken out of the config, every match is a shower', () => {
  const showersOnly = { ...config, asteroids: { ...config.asteroids, layouts: { shower: config.asteroids.layouts!.shower } } };
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(rollTheme(showersOnly, seed).asteroidField.layout, 'shower');
    const w = new World(showersOnly, [ships[0], ships[1]], { seed });
    w.step([]);
  }
});

test('a meteor shower streaks one way, and its rocks leave only once they have wrapped and are out of sight', () => {
  const shower = game.asteroids.layouts!.shower!;
  const w = watched(field('shower', 5, { respawn: false }));
  const f = w.theme.asteroidField;
  assert.equal(f.layout, 'shower');
  const heading = f.layout === 'shower' ? f.heading : radians(0);
  const offCourse = (a: { vx: number; vy: number }) => Math.abs(normAngle(angleOf(a.vx, a.vy) - heading));
  for (const a of w.asteroids) {
    assert.ok(offCourse(a) <= toRadians(shower.spread!) + 1e-9);
    const speed = Math.hypot(a.vx, a.vy);
    assert.ok(speed >= shower.speed[0] && speed <= shower.speed[1]);
  }
  const first = new Set(w.asteroids.map((a) => a.id));
  // Long enough for every rock to cross the arena and wrap: they are all new ones by then.
  // Rocks that hit the planet stay gone (respawn is off here); the rest are replaced as they leave.
  let destroyed = 0, left = 0;
  w.onEvent = (e) => { if (e.type === 'explosion' && e.what === 'asteroid') destroyed++; };
  for (let i = 0; i < 40 / w.dt; i++) {
    const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
    stepWatched(w);
    for (const a of w.asteroids) {
      if (!a.leaving || going.has(a.id)) continue;
      left++;
      assert.ok(a.lapped, `rock ${a.id} left before it wrapped round`);
      assert.ok(unseen(w, a), `rock ${a.id} started to leave at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}, in sight of the ships`);
    }
    assert.equal(w.asteroids.filter((a) => !a.leaving).length, w.theme.asteroidCount - destroyed);
  }
  assert.ok(left > 20, `only ${left} rocks left`);
  assert.ok(w.asteroids.every((a) => !first.has(a.id)), 'the first rocks have all passed through');
  // Most are still flying roughly the shower's way (the planet bends a few).
  const onCourse = w.asteroids.filter((a) => offCourse(a) < toRadians(shower.spread!) + 0.5).length;
  assert.ok(onCourse >= w.asteroids.length * 0.7, `only ${onCourse} of ${w.asteroids.length} on course`);
});

test('a shower rock that wraps in sight of a ship keeps flying, whole, until it is out of sight', () => {
  // The ships watch from just inside the right edge, so the seam there is on screen.
  const w = watched(field('shower', 8, { count: [1, 1], respawn: false }), { x: game.arena.width / 2 - 300, y: 0 });
  const a = w.asteroids[0];
  // Just short of the right edge, beside the ships, heading out through it.
  w.arena.place(a, w.arena.width / 2 - 1, 300);
  a.vx = 250; a.vy = 0;
  stepWatched(w);
  assert.ok(a.x < 0, 'wrapped to the left edge');
  assert.ok(a.lapped && !a.leaving && a.presence === undefined, 'still whole and in play');
  assert.ok(!unseen(w, a), 'the test means it to be in sight');
  assert.equal(w.solidAsteroids().length, 1);
  let steps = 0;
  while (!a.leaving && steps++ < 20 / w.dt) stepWatched(w);
  assert.ok(a.leaving, 'it leaves once out of sight');
  assert.ok(unseen(w, a));
  assert.equal(w.asteroids.filter((r) => !r.leaving).length, 1, 'and a new one comes in for it');
});

test('no shower rock starts to leave on a player\'s screen when a ship dies and the camera swings to the other', () => {
  const w = watched(field('shower', 9, { count: [30, 30], respawn: false }));
  // Far apart, so the cameras are zoomed out over both; then one dies and they close in on the other.
  w.ships[0].x = -1500; w.ships[1].x = 300; w.ships[1].y = -400;
  w.sight = newSight(w.arena, w.ships, w.camera);
  const cameras = playerCameras(w);
  const step = () => stepWatched(w);
  for (let i = 0; i < 20 / w.dt; i++) assert.deepEqual(seenLeaving(w, step, cameras), [], 'before');
  w.ships[1].alive = false;
  const step1 = () => { const at = [w.ships[0].x, w.ships[0].y]; w.step([]); [w.ships[0].x, w.ships[0].y] = at; w.ships[0].vx = w.ships[0].vy = 0; };
  let left = 0;
  w.onEvent = () => {};
  for (let i = 0; i < 20 / w.dt; i++) {
    const before = w.asteroids.filter((a) => a.leaving).length;
    assert.deepEqual(seenLeaving(w, step1, cameras), [], `${(i * w.dt).toFixed(2)} s after the death`);
    if (w.asteroids.filter((a) => a.leaving).length > before) left++;
  }
  assert.ok(left > 5, `only ${left} steps had rocks leave once the camera settled on the survivor`);
});

/** One ship just destroyed at `wreck`, the other at `from` flying off at `vx`, `vy`, and the players' cameras on them. */
function kill(wreck: Point, from: Point, vx: number, vy: number) {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const [winner, loser] = w.ships;
  Object.assign(winner, from, { vx, vy });
  Object.assign(loser, wreck, { vx: 0, vy: 0 });
  w.sight = newSight(w.arena, w.ships, w.camera);
  const cameras = playerCameras(w);
  w.damageShip(loser, 999);
  /** Play on until the result, checking after every step. */
  const untilResult = (check: (when: string) => void) => {
    for (let i = 0; i < 10 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      if (w.over) return;
      check(`${w.time.toFixed(2)} s after the death`);
    }
    assert.fail('no result');
  };
  return { w, winner, loser, cameras, untilResult };
}

test('the place a ship died stays on screen until the result, and so does the survivor', () => {
  // Along the arena, and up it from one side of the wreck to the other, where the short way between them flips.
  for (const [from, vx, vy] of [[{ x: -1000, y: 1000 }, -400, 0], [{ x: -1000, y: -200 }, 0, -300]] as const) {
    const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, from, vx, vy);
    untilResult((when) => {
      assert.deepEqual(cameras.missing(loser).filter((a) => a < 3), [], `the wreck, ${when}`); // (a 32:9 window is too low to hold the second)
      assert.deepEqual(cameras.missing(winner), [], `the survivor, ${when}`);
      assert.ok(!outOfSight(w.arena, w.sight, loser), `the simulation follows the same cameras, ${when}`);
    });
  }
});

test('once the result shows, the camera closes in on the survivor', () => {
  const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, { x: -1000, y: 1000 }, -400, 0);
  untilResult(() => {});
  for (let i = 0; i < 2 / w.dt; i++) { w.step([]); cameras.follow(); }
  assert.deepEqual(cameras.missing(winner), []);
  assert.ok(cameras.missing(loser).length === 5 && outOfSight(w.arena, w.sight, loser), 'the wreck is out of view');
});

test('where a window can\'t hold a wreck and the survivor, the survivor stays on screen', () => {
  // Too far apart for a 3:4 window, then for a 32:9 one.
  for (const from of [{ x: 1200, y: 500 }, { x: -1000, y: -750 }]) {
    const { winner, cameras, untilResult } = kill({ x: -1000, y: 500 }, from, 0, 0);
    let steps = 0;
    untilResult((when) => { if (steps++ > 60) assert.deepEqual(cameras.missing(winner), [], when); }); // (the camera has a second to reach it: no window showed it while both lived)
  }
});

test('a survivor flying far from a wreck: it stays on screen, and no window shows anything the simulation takes to be out of sight', () => {
  for (const [from, vx, vy] of [
    [{ x: 0, y: 1200 }, 0, 300], [{ x: 0, y: 1200 }, 0, 420], [{ x: 0, y: 1340 }, 0, 500], [{ x: 0, y: 1200 }, 0, 550], [{ x: 2300, y: 0 }, 500, 0],
  ] as const) {
    const { w, winner, cameras, untilResult } = kill({ x: 0, y: 0 }, from, vx, vy);
    let steps = 0;
    untilResult((when) => {
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${when}`);
      if (steps++ > 60) assert.deepEqual(cameras.missing(winner), [], `the survivor from ${from.x}, ${from.y}, ${when}`);
    });
    for (let i = 0; i < 2 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${(i * w.dt).toFixed(2)} s after the result`);
    }
  }
});

test('a ship dying just as the short way between the two flips: every camera still swings the same way round', () => {
  // `flown`: steps before the death. The short way flips in the last of them, or in the one before.
  for (const [x, y, vx, vy] of [[0, 1347, 0, 300], [2397, 0, 300, 0]]) for (const flown of [2, 3]) {
    const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
    const [winner, loser] = w.ships;
    Object.assign(winner, { x, y, vx, vy });
    Object.assign(loser, { x: 0, y: 0, vx: 0, vy: 0 });
    w.sight = newSight(w.arena, w.ships, w.camera);
    const cameras = playerCameras(w);
    for (let i = 1; i < flown; i++) { w.step([]); cameras.follow(); }
    w.step([]);
    w.damageShip(loser, 999); // before the screen shows this step
    cameras.follow();
    for (let i = 0; i < 4 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      assert.deepEqual(cameras.beyondSight(), [], `from ${x}, ${y}, killed after ${flown} steps, ${(i * w.dt).toFixed(2)} s on`);
    }
  }
});

test('when the short way between the ships flips, the camera zooms out to hold both, smoothly, then settles', () => {
  // Flying apart until the other way round is shorter: across the arena, then up it.
  for (const [x, y, vx, vy] of [[2250, 0, 300, 0], [0, 1250, 0, 300]]) {
    const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
    Object.assign(w.ships[0], { x: 0, y: 0, vx: 0, vy: 0 });
    Object.assign(w.ships[1], { x, y, vx, vy });
    w.sight = newSight(w.arena, w.ships, w.camera);
    const cameras = playerCameras(w), height = () => cameras.heightOn(16 / 9);
    const start = height();
    let lost = 0, tallest = 0;
    for (let i = 0; i < 3 / w.dt; i++) {
      const before = height();
      w.step([]);
      cameras.follow();
      assert.ok(height() < before * 1.02, 'no jump');
      tallest = Math.max(tallest, height());
      if (w.ships.some((s) => cameras.missing(s).includes(16 / 9))) lost += w.dt;
      assert.deepEqual(cameras.beyondSight(), []);
    }
    assert.ok(tallest > start * 1.2, `zoomed out from ${start} to ${tallest}`);
    assert.ok(lost < 0.3, `a ship was off screen for ${lost.toFixed(2)} s`);
    assert.ok(height() < start * 1.02, `settled at ${height()}, from ${start}`);
  }
});

test('whatever a ship jumps to, no window sees past the simulation\'s two, and one drawn at 30 frames a second hardly', () => {
  const { width, height } = config.arena, arena = new Arena(width, height), cam = cameraConfig(config), rng = makeRng(5);
  const somewhere = () => ({ x: (rng() - 0.5) * width, y: (rng() - 0.5) * height });
  for (let n = 0; n < 60; n++) {
    const pair = [0, 1].map(() => ({ ...somewhere(), r: 30, alive: true, vx: (rng() - 0.5) * 900, vy: (rng() - 0.5) * 900 }));
    const sight = newSight(arena, pair, cam);
    const views = [3 / 4, 4 / 3, 16 / 9, 21 / 9, 2.8, 32 / 9].flatMap((aspect) => [1, 4].map((every) => {
      const view = { x: 0, y: 0, h: 0 };
      follow(view, arena, pair, cam, aspect, 0, true);
      return { aspect, every, view };
    }));
    for (let i = 1; i <= 3 * 120; i++) {
      for (const s of pair) arena.place(s, s.x + s.vx / 120, s.y + s.vy / 120);
      if (i === 60) Object.assign(pair[0], somewhere());
      followSight(sight, arena, pair, cam, 1 / 120);
      for (const { aspect, every, view } of views) {
        if (i % every) continue;
        follow(view, arena, pair, cam, aspect, every / 120);
        const { x, y, h } = view, w = h * aspect;
        const when = `jump ${n}, step ${i}, a ${aspect.toFixed(2)} window drawn every ${every}`;
        if (every === 1) {
          assert.ok(Math.abs(arena.dx(sight.wide, view)) + w / 2 <= sight.wide.h * WIDEST / 2 + 1e-6, when);
          assert.ok(Math.abs(arena.dy(sight.square, view)) + h / 2 <= sight.square.h / 2 + 1e-6, when);
        }
        for (const edge of [{ x: x - w / 2, y }, { x: x + w / 2, y }, { x, y: y - h / 2 }, { x, y: y + h / 2 }]) assert.ok(!outOfSight(arena, sight, { ...edge, r: 0 }), when);
      }
    }
  }
});

test('the camera keeps to its settings: any margin round still ships, and no zoom at all with a follow speed of 0', () => {
  const arena = new Arena(config.arena.width, config.arena.height), aspect = 16 / 9;
  const pair = [0, 1].map((i) => ({ x: 0, y: i * 900, r: 30, alive: true }));
  const settle = (view: View, cam: CameraConfig) => { for (let i = 0; i < 5 * 60; i++) follow(view, arena, pair, cam, aspect, 1 / 60); };
  for (const margin of [0, 100, 200]) {
    const cam = { ...cameraConfig(config), margin }, view = { x: 0, y: 0, h: 0 };
    follow(view, arena, pair, cam, aspect, 0, true);
    settle(view, cam);
    assert.ok(Math.abs(view.h - (960 + 2 * margin)) < 1e-6, `margin ${margin}: ${view.h}`);
  }
  const fixed = { ...cameraConfig(config), followSpeed: 0 }, view = { x: 0, y: 0, h: 0 };
  follow(view, arena, pair, fixed, aspect, 0, true);
  const { h } = view;
  pair[1].x = 2000;
  settle(view, fixed);
  assert.equal(view.h, h);
});

test('in AI fights no shower rock starts to leave on any player\'s screen, however the ships fly, teleport or die', () => {
  const showers = { ...game, asteroids: { ...game.asteroids, layout: 'shower' as const, count: [20, 20] as [number, number] } };
  let left = 0;
  for (const [a, b] of [['chrome_raider', 'fold_navigator'], ['umbral_weaver', 'teardrop_probe'], ['polite_disagreement', 'talon_interceptor']]) {
    const w = new World(showers, [byId(a), byId(b)], { seed: 3 });
    const ai = w.ships.map((s) => new AIPilot(w, s));
    const cameras = playerCameras(w);
    for (let i = 0; i < 90 / w.dt && !w.over; i++) {
      const going = w.asteroids.filter((r) => r.leaving).length;
      assert.deepEqual(seenLeaving(w, () => w.step(ai.map((p) => p.update())), cameras), [], `${a} vs ${b} at ${w.time.toFixed(2)} s`);
      left += Math.max(0, w.asteroids.filter((r) => r.leaving).length - going);
    }
  }
  assert.ok(left > 20, `only ${left} rocks left`);
});

test('with no ships to frame, the camera shows the whole arena, so shower rocks wrap and stay', () => {
  const w = field('shower', 5, { respawn: false });
  let destroyed = 0;
  w.onEvent = (e) => { if (e.type === 'explosion' && e.what === 'asteroid') destroyed++; };
  run(w, 20);
  assert.ok(w.asteroids.some((a) => a.lapped), 'some rocks wrapped');
  assert.ok(w.asteroids.every((a) => !a.leaving));
  assert.equal(w.asteroids.length, w.theme.asteroidCount - destroyed);
});

test('destroyed rocks respawn after the delay, by default and in a shower too', () => {
  assert.equal(config.asteroids.respawn, true, 'game.json respawns asteroids');
  for (const layout of ['belt', 'shower'] as const) {
    const w = field(layout, 7);
    const target = w.asteroids[0];
    w.damageAsteroid(target, 999);
    w.step([]);
    const short = w.asteroids.filter((a) => !a.leaving).length;
    assert.equal(short, w.theme.asteroidCount - 1, `${layout}: the shot rock is gone`);
    run(w, game.asteroids.respawnDelay - 0.5);
    assert.ok(w.asteroids.filter((a) => !a.leaving).length <= w.theme.asteroidCount - 1, `${layout}: back too soon`);
    const full = () => w.asteroids.filter((a) => !a.leaving).length === w.theme.asteroidCount;
    for (let i = 0; i < 1 / w.dt && !full(); i++) w.step([]);
    assert.ok(full(), `${layout}: not back after the delay`);
    const back: Asteroid = w.asteroids.at(-1)!; // the newest rock
    assert.ok((back.presence ?? 1) < 0.1, `${layout}: popped up at full size`);
    for (const a of w.asteroids) if (a !== back && a.alive) assert.ok(!w.arena.touching(back, a), `${layout}: came back on top of another rock`);
  }
});

test('a shower rock shot as it crosses the far edge is not counted as passing through', () => {
  const w = field('shower', 8, { respawn: false });
  const a = w.asteroids[0];
  // Just short of the edge it is heading for, then shot.
  w.arena.place(a, a.vx > 0 ? w.arena.width / 2 - 0.1 : -w.arena.width / 2 + 0.1, a.y);
  a.vy = 0;
  w.damageAsteroid(a, 999);
  w.step([]);
  assert.equal(w.asteroids.filter((r) => !r.leaving).length, w.theme.asteroidCount - 1, 'no replacement for a shot rock with respawn off');
});

test('a meteor shower comes in at the upwind edge, out of sight', () => {
  const w = watched(field('shower', 6));
  const f = w.theme.asteroidField;
  const heading = f.layout === 'shower' ? f.heading : radians(0);
  const seen = new Set(w.asteroids.map((a) => a.id));
  let arrivals = 0;
  for (let i = 0; i < 20 / w.dt; i++) {
    stepWatched(w);
    for (const a of w.asteroids) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      arrivals++;
      assert.ok(unseen(w, a), `arrived in sight, at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}`);
      assert.ok((a.presence ?? 1) < 0.1, 'a new rock grows in rather than popping up');
      const atSide = Math.abs(Math.abs(a.x) - w.arena.width / 2) < 10, atEnd = Math.abs(Math.abs(a.y) - w.arena.height / 2) < 10;
      assert.ok(atSide || atEnd, `arrived at ${a.x}, ${a.y}, not at an edge`);
      // Upwind: moving into the arena from that edge.
      if (atSide) assert.equal(Math.sign(a.vx), -Math.sign(a.x));
      else assert.equal(Math.sign(a.vy), -Math.sign(a.y));
      assert.ok(Math.cos(angleOf(a.vx, a.vy) - heading) > 0.9, 'flying the shower\'s way');
    }
  }
  assert.ok(arrivals > 5, `only ${arrivals} new rocks in 20 s`);
  // A rock that wrapped and went out of sight shrinks away over a few steps rather than vanishing.
  let leaving: Asteroid | undefined;
  for (let i = 0; i < 10 / w.dt && !(leaving = w.asteroids.find((a) => a.leaving)); i++) stepWatched(w);
  assert.ok(leaving, 'a rock on its way out');
  const before = leaving.presence!;
  stepWatched(w);
  assert.ok(!leaving.alive || leaving.presence! < before);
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

test('a ray says how far along and aside things are, and where it first touches them', () => {
  const arena = new Arena(1600, 1000);
  const ray = new Ray(arena, 0, 0, radians(0)); // straight along +x
  const rock = { x: 300, y: 40 };
  assert.equal(ray.along(rock), 300);
  assert.equal(ray.aside(rock), 40);
  assert.deepEqual(ray.pointAt(120), { x: 120, y: 0 });
  assert.equal(ray.entry(rock, 50, 500), 270);    // enters the circle 30 short of its centre
  assert.equal(ray.entry(rock, 30, 500), null);   // passes 40 to the side of a radius of 30
  assert.equal(ray.entry(rock, 50, 200), null);   // too short to reach it
  assert.equal(ray.entry({ x: 10, y: 0 }, 50, 500), 0); // starts inside it
  assert.equal(ray.entry({ x: -40, y: 0 }, 50, 500), 0); // centre behind the start, but still overlapping it
  assert.equal(ray.entry({ x: 530, y: 0 }, 50, 500), 480); // centre past the end, reaching back over it
  // Off a corner: within 50 of the end both along and aside, but 57 from the end point itself.
  assert.equal(ray.entry({ x: 540, y: 40 }, 50, 500), null);
  assert.equal(ray.entry({ x: -40, y: 40 }, 50, 500), null);
  // Across the right-hand edge: 700 is only 100 away from -800 the short way.
  assert.equal(new Ray(arena, 700, 0, radians(0)).along({ x: -700, y: 0 }), 200);
});

test('distance to a line segment is to its nearest point, ends included', () => {
  const arena = new Arena(1600, 1000);
  const start = { x: 0, y: 0 }; // a wall from (0, 0) to (100, 0)
  assert.equal(arena.distanceToSegment({ x: 50, y: 30 }, start, 100, 0), 30);
  assert.equal(arena.distanceToSegment({ x: 130, y: 40 }, start, 100, 0), 50);  // past the far end
  assert.equal(arena.distanceToSegment({ x: -30, y: -40 }, start, 100, 0), 50); // before the start
});

test('closest approach: when two things pass, how near, and how fast a gap is closing', () => {
  // A rock 100 ahead and 30 to the side, coming straight back at us at 50 a second.
  assert.equal(timeOfClosestApproach(100, 30, -50, 0), 2);
  assert.equal(separationAfter(100, 30, -50, 0, 2), 30);
  assert.ok(timeOfClosestApproach(100, 30, 50, 0) < 0);        // going away: the closest moment is past
  assert.equal(timeOfClosestApproach(100, 30, 0.5, 0), Infinity); // hardly moving relative to us
  assert.equal(speedToward(30, 40, 100, 0, 100), 30);  // only the part of our speed that points at it counts
  assert.equal(speedToward(-30, 40, 100, 0, 100), -30);
});

test('angular radius: how far off-centre you can aim and still be pointing at something', () => {
  assert.equal(angularRadius(100, 100), fromDegrees(45));
  assert.ok(angularRadius(20, 400) < angularRadius(20, 100)); // looks smaller from further away
  assert.ok(within(fromDegrees(-10), fromDegrees(15)));
  assert.ok(!within(fromDegrees(20), fromDegrees(15)));
});

test('how far off the computer pilot may aim and still fire is a setting', () => {
  /** Does Iron Swarm's pilot fire its gun when aimed `off` degrees from a small ship 400 away? */
  const fires = (off: number, minimumAimToleranceDegrees?: { shot: Degrees }) => {
    const ai = { ...still.ai, aimErrorDegrees: degrees(0), minimumAimToleranceDegrees };
    const w = new World({ ...still, ai }, [byId('iron_swarm'), byId('talon_interceptor')], { seed: 2 });
    const [s, t] = w.ships;
    s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = fromDegrees(off);
    t.x = 400; t.y = 400; t.vx = t.vy = 0;
    return new AIPilot(w, s).update().primary;
  };
  // Without the setting the floor is the 6 degrees it always was.
  assert.equal(fires(4), true);
  assert.equal(fires(9), false);
  assert.equal(fires(9, { shot: degrees(12) }), true, 'a looser floor fires');
  assert.equal(fires(4, { shot: degrees(2) }), false, 'a tighter one holds fire (the target itself spans under 3 degrees)');
  // The stock file spells out the code's defaults, so the editor shows them.
  assert.deepEqual(config.ai.minimumAimToleranceDegrees, DEFAULT_MINIMUM_AIM_TOLERANCE);
});

test('the computer pilot reacts to a shot that will hurt it, not to one that will pass wide', () => {
  const { w, s, t } = duel('formic_breaker', 'iron_swarm'); // Iron Swarm's gun fires one plain shot
  const pilot = new AIPilot(w, s);
  const plain = { homing: null, drift: null, orbit: null, returns: null, explode: null, zone: null, well: null, triggerRadius: 0 };
  /** One enemy shot 200 to our right, flying left at 400 a second: half a second away, passing `clear` beyond our hull. */
  const threat = (clear: number, extra: Record<string, unknown> = {}) => {
    w.projectiles.length = 0;
    t.energy = t.cfg.energy.max;
    t.cd.primary = 0;
    w.useAbility(t, 'primary');
    assert.equal(w.projectiles.length, 1);
    Object.assign(w.projectiles[0], { x: s.x + 200, y: s.y + s.r + clear, vx: -400, vy: 0 }, plain, extra);
    return pilot.incoming(1);
  };
  assert.equal(threat(-s.r), true, 'dead on');
  assert.equal(threat(0), true, 'clipping the hull');
  assert.equal(threat(100), false, 'a plain shot passing 100 clear');
  assert.equal(threat(100, { vx: 400 }), false, 'flying away');
  // Things that can hurt from further off, or can still turn in, count although they would pass 100 clear.
  assert.equal(threat(100, { triggerRadius: 150 }), true, 'a mine with a 150 trigger');
  assert.equal(threat(100, { explode: { radius: 150, damage: 5 } }), true, 'a bomb with a 150 blast');
  assert.equal(threat(100, { explode: { radius: 60, damage: 5 } }), false, 'a bomb whose blast falls short');
  assert.equal(threat(100, { zone: { radius: 150 } }), true, 'a shot that leaves a storm');
  assert.equal(threat(100, { well: { radius: 150 } }), true, 'a shot that leaves a gravity well');
  assert.equal(threat(100, { homing: { turnRate: 90 } }), true, 'a homing shot');
  assert.equal(threat(100, { drift: { acceleration: 100 } }), true, 'a drifting shot');
  assert.equal(threat(100, { orbit: { radius: 50 } }), true, 'an orbiting shot');
  assert.equal(threat(100, { returns: { after: 1 } }), true, 'a disc that comes back');
});

test('the computer brawler reverses course when rushing into a close enemy, not when drawing away', () => {
  const { w, s, t } = duel('starwing_brawler', 'iron_swarm');
  const pilot = new AIPilot(w, s);
  t.x = 180; // inside 0.6 of the brawler's preferred range
  s.energy = s.cfg.energy.max;
  s.vx = 300; // rushing in
  assert.equal(pilot.think().secondary, true);
  s.vx = -300; // drawing away
  assert.equal(pilot.think().secondary, false);
});

test('an asteroid hurts by the force of the knock: light ships and small rocks less', () => {
  /** Crew lost when `id` flies at `speed` straight into a still rock of radius `r`. */
  const crash = (id: string, r: number, speed = 300) => {
    const w = new World(calm, [byId(id), byId('talon_interceptor')], { seed: 1 });
    const s = w.ships[0];
    s.x = 600; s.y = 0; s.vx = speed; s.vy = 0;
    w.spawnAsteroid({ x: 600 + s.r + r - 1, y: 0, vx: 0, vy: 0, r });
    const before = s.crew;
    w.step([]);
    return before - s.crew;
  };
  const light = crash('iron_swarm', 34), heavy = crash('dominion_wedge', 34);
  assert.ok(light < heavy, `a light ship is hurt less (${light} vs ${heavy})`);
  assert.ok(crash('dominion_wedge', 12) < heavy, 'a small rock hurts less than a big one');
  assert.ok(crash('iron_swarm', 34, 500) >= 1, 'a light ship slamming into a boulder still loses crew');
  assert.equal(crash('iron_swarm', 12), 0, 'a light ship bounces off a pebble unhurt: no 1-crew minimum');
});

test('a rock growing in or shrinking away is drawn smaller, so nothing touches it until it is whole', () => {
  const w = new World(calm, [byId('dominion_wedge'), byId('talon_interceptor')], { seed: 1 });
  const s = w.ships[0];
  s.x = 600; s.y = 0; s.vx = 300; s.vy = 0;
  const rock = w.spawnAsteroid({ x: 600 + s.r + 30, y: 0, vx: 0, vy: 0, r: 34 });
  rock.hp = 100; // enough to outlast the crash once it is whole
  rock.presence = 0.5;
  assert.ok(!w.solidAsteroids().includes(rock));
  const crew = s.crew, hp = rock.hp;
  w.step([]);
  assert.equal(s.crew, crew, 'flies through a fading rock unhurt');
  assert.equal(rock.hp, hp);
  assert.ok(Math.abs(s.vx - 300) < 1, 'and keeps going');
  // Once whole it is solid again.
  while (rock.presence !== undefined) w.step([]);
  assert.ok(w.solidAsteroids().includes(rock));
});

test('the AI reels an enemy in with a tractor only from beyond the range it likes to fight at', () => {
  const holds = (gap: number) => {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.y = t.y = 1100; // too far from the planet to be falling
    t.x = s.x + gap;
    return new AIPilot(w, s).update().secondary;
  };
  const preferred = byId('dominion_wedge').ai!.preferredRange!;
  assert.equal(holds(preferred + 150), true, 'beyond it');
  assert.equal(holds(preferred - 100), false, 'inside it');
});

test('the computer pilot does not dive or blink to somewhere close to the central body', () => {
  const dives = (bodyAhead: number, id = 'teardrop_probe') => {
    const { w, s, t } = duel(id, 'dominion_wedge');
    s.y = t.y = 0;
    s.x = -bodyAhead; t.x = s.x + 200;
    // The Weaver blinks to dodge: give it something to dodge.
    w.useAbility(t, 'primary');
    const shot = w.projectiles[0];
    Object.assign(shot, { x: s.x + s.r + 40, y: 0, vx: -400, vy: 0 });
    return new AIPilot(w, s).think().secondary;
  };
  for (const id of ['teardrop_probe', 'umbral_weaver']) {
    const jump = ability(byId(id), 'secondary', 'blink').distance;
    assert.equal(dives(jump + 40, id), false, `${id} would land inside it, and so come out beside it`);
    assert.equal(dives(jump + 180, id), false, `${id} would land in front of it`);
    assert.equal(dives(jump + 800, id), true, `${id} has room to land`);
  }
});

test('the computer pilot still blinks out of a fall when the landing is close to the central body, but further out', () => {
  const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', { aCfg: withAbility('umbral_weaver', 'secondary', { distance: 100 }) });
  t.x = -2000;
  s.x = w.centralBody.r + s.r + 20; s.y = 0; s.vx = -100; // falling in, nose pointing straight out
  assert.equal(new AIPilot(w, s).think().secondary, true);
});

test('while a beam charges, the computer pilot aims that beam and not its main gun', () => {
  const steer = (charging: boolean) => {
    const w = new World({ ...still, ai: { ...still.ai, aimErrorDegrees: degrees(0) } }, [byId('dawnstar_battleship'), byId('iron_swarm')], { seed: 2 });
    const [s, t] = w.ships;
    s.x = 0; s.y = 900; s.angle = radians(0);
    t.x = 600; t.y = 900; t.vy = 200; // straight ahead, crossing
    if (charging) s.charging = { ab: ability(s.cfg, 'secondary', 'beam'), slot: 'secondary', t: 1 };
    const { left, right } = new AIPilot(w, s).think();
    return { left, right };
  };
  assert.deepEqual(steer(false), { left: true, right: false }, 'leads the target for its bolts');
  assert.deepEqual(steer(true), { left: false, right: false }, 'keeps an instant beam right on it');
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
