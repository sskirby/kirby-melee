import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, normalizeShip } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { wrapDelta, wrapCoord } from '../src/util.ts';
import { rollTheme } from '../src/theme.ts';
import { ability, readJson, shipById } from './helpers.ts';
import type { Input, Slot } from '../src/types.ts';
import type { Drone, Projectile, Ship } from '../src/sim.ts';

const { game: config, ships } = await loadConfig(readJson);
// Most tests want the planet and asteroids exactly as configured, not a random match look.
const game = { ...config, variety: { ...config.variety, enabled: false } };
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

const byId = (id: string) => shipById(ships, id);
const duel = (a: string, b: string) => {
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
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').maxActive);
});

test('holding fire repeats at the shared rate for every ship', () => {
  const { w, s } = duel('iron_swarm', 'chrome_raider');
  const { w: w2, s: s2 } = duel('chrome_raider', 'iron_swarm');
  for (const [world, ship] of [[w, s], [w2, s2]] as const) {
    ship.energy = 999; ship.cfg = { ...ship.cfg, energy: { ...ship.cfg.energy, max: 999 } };
    let uses = 0;
    world.onEvent = undefined;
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
  assert.equal(w.projectiles.filter((p) => p.look === 'shard').length, ability(s.cfg, 'primary', 'projectile').burst?.count);
});

test('holding the burst crystal key keeps one crystal until release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = Math.PI / 2;
  const crystals = () => w.projectiles.filter((p) => p.alive && p.owner === s && p.ability === s.cfg.primary);
  for (let i = 0; i < 0.5 / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
  // Still held after the crystal expires: no new crystal until the key is pressed again.
  for (let i = 0; i < (ability(s.cfg, 'primary', 'projectile').lifetime + 0.5) / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 0);
  w.step([{}]);
  w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
});

test('charged lance fires after its charge time and pierces', () => {
  const { w, s, t } = duel('veiled_crescent', 'iron_swarm');
  w.step([{ primary: true }]);
  assert.ok(s.charging);
  for (let i = 0; i < ability(s.cfg, 'primary', 'beam').chargeTime / w.dt + 2; i++) w.step([{}]);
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
  const brawler = byId('starwing_brawler');
  assert.equal(ability(brawler, 'secondary', 'maneuver').velocity, 'rotate');
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000; s.y = 600; s.angle = 0; s.vx = 200; s.vy = 50; s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(Math.abs(s.angle) - Math.PI) < 1e-9);
  assert.ok(Math.abs(s.vx + 200) < 1e-9 && Math.abs(s.vy + 50) < 1e-9);
});

// ---------------------------------------------------------------- second-wave abilities

test('broadsides fire out of both flanks', () => {
  const { w, s } = duel('basilica_dreadnought', 'iron_swarm');
  w.step([{ primary: true }]);
  const shots = w.projectiles.filter((p) => p.owner === s);
  assert.equal(shots.length, 6);
  assert.equal(shots.filter((p) => p.vy - s.vy > 100).length, 3);
  assert.equal(shots.filter((p) => p.vy - s.vy < -100).length, 3);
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

test('the grabba klaw hooks the enemy and reels it in', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.equal(s.tether?.target, t);
  const d0 = w.dist(s, t);
  for (let i = 0; i < 60; i++) w.step([{}]);
  assert.ok(w.dist(s, t) < d0 - 50, `${w.dist(s, t)} vs ${d0}`);
  for (let i = 0; i < ability(s.cfg, 'secondary', 'projectile').tether!.duration / w.dt; i++) w.step([{}]);
  assert.equal(s.tether, null);
});

test('a holo-field lets some shots pass through', () => {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  s.cfg = { ...s.cfg, energy: { max: 999, regenPerSecond: 999 } };
  t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 99 };
  let phased = 0, hits = 0;
  for (let i = 0; i < 400; i++) {
    t.x = 250; t.y = 400; t.vx = t.vy = 0; s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = 0; t.crew = 99;
    w.step([{ primary: true }]);
    const ev = w.drainEvents();
    phased += ev.filter((e) => e.type === 'phase').length;
    hits += ev.filter((e) => e.type === 'hit' && e.id === t.id).length;
  }
  // evadeChance 0.6: well over half the shots should pass through.
  assert.ok(phased > hits, `phased ${phased}, hit ${hits}`);
  assert.ok(hits > 0);
});

test('the gauss flayer drains energy as well as crew', () => {
  const { w, s, t } = duel('tomb_scythe', 'zealot_lantern');
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(t.energy <= t.cfg.energy.max - (ability(s.cfg, 'primary', 'beam').energyDrain ?? 0) + 0.1);
});

test('spore swarmers fly into the enemy and burst', () => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge');
  t.x = 400;
  w.step([{ secondary: true }]);
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').count);
  for (let i = 0; i < 3 / w.dt && w.drones.length; i++) w.step([{}]);
  assert.equal(w.drones.length, 0);
  assert.ok(t.crew <= t.cfg.crew - ability(s.cfg, 'secondary', 'summon').damage * 2);
});

test('a held energy projector burns crew over time and costs energy', () => {
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge');
  for (let i = 0; i < 1 / w.dt; i++) { t.x = 250; t.y = 400; t.vx = t.vy = 0; w.step([{ secondary: true }]); }
  const lost = t.cfg.crew - t.crew;
  const ab = ability(s.cfg, 'secondary', 'channel');
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.ok(s.energy < s.cfg.energy.max - ab.drainPerSecond * 0.5);
});

test('the keel railgun kicks the ship backwards', () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm');
  s.angle = Math.PI / 2;
  w.step([{ secondary: true }]);
  const ab = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(s.vy < -0.9 * (ab.mass * ab.speed) / s.mass, `vy ${s.vy}`);
});

test('folding space lands behind the enemy on its course', () => {
  const { w, s, t } = duel('fold_navigator', 'iron_swarm');
  t.x = 1200; t.y = -600; t.angle = 0; t.vx = 100;
  w.step([{ secondary: true }]);
  const fold = ability(s.cfg, 'secondary', 'teleport');
  for (let i = 0; i < fold.spoolTime / w.dt + 2; i++) w.step([{}]);
  assert.ok(Math.abs(wrapDelta(t.x - s.x, w.W) - fold.behindDistance) < 30);
  assert.ok(Math.abs(s.vx - t.vx) < 20 && Math.abs(s.angle - t.angle) < 0.05);
});

test('a singularity opens a gravity well that pulls ships in', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge');
  t.x = 2000; t.y = 900; // well out of the way
  s.angle = Math.PI / 2;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 1.2 / w.dt && !w.wells.length; i++) w.step([{}]);
  assert.equal(w.wells.length, 1);
  const well = w.wells[0];
  t.x = well.x + 200; t.y = well.y; t.vx = t.vy = 0;
  for (let i = 0; i < 30; i++) w.step([{}]);
  assert.ok(t.vx < -20, `vx ${t.vx}`);
  for (let i = 0; i < well.duration / w.dt; i++) w.step([{}]);
  assert.equal(w.wells.length, 0);
});

test('a stasis web bleeds off the target\'s speed', () => {
  const { w, t } = duel('stasis_warden', 'iron_swarm');
  t.vy = 300;
  for (let i = 0; i < 0.5 / w.dt; i++) { t.x = 250; t.y = 400; w.step([{ secondary: true }]); }
  assert.ok(Math.abs(t.vy) < 300 * 0.6, `vy ${t.vy}`);
});

test('rewind puts the ship back where it was seconds ago', () => {
  const { w, s } = duel('paradox_box', 'iron_swarm');
  s.x = 600; s.y = 600; s.vx = 100; s.vy = 0;
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i < 4 / w.dt; i++) { w.step([{}]); path.push({ x: s.x, y: s.y }); }
  const then = path[path.length - 1 - Math.round(ability(s.cfg, 'secondary', 'rewind').seconds / w.dt)];
  s.crew -= 3;
  w.step([{ secondary: true }]);
  assert.ok(w.dist(s, then) < 10, `${w.dist(s, then)} from where it was`);
  assert.equal(s.crew, s.cfg.crew - 3); // time travel doesn't bring the crew back
});

test('the wave cannon pours in the whole battery and hits harder for it', () => {
  const hit = (energy: number) => {
    const { w, s, t } = duel('dawnstar_battleship', 'dominion_wedge');
    t.x = 400;
    s.energy = energy;
    w.step([{ secondary: true }]);
    assert.equal(s.energy < 1, true);
    for (let i = 0; i < ability(s.cfg, 'secondary', 'beam').chargeTime / w.dt + 2; i++) { t.x = 400; t.y = s.y; w.step([{}]); }
    return t.cfg.crew - t.crew;
  };
  const low = hit(10), full = hit(40);
  assert.equal(low, 4);
  assert.equal(full, 16);
});

test('holding a duration ability never renews it early, but fires again once it runs out', () => {
  const cases: [string, Slot, (s: Ship) => number][] = [['tomb_scythe', 'secondary', (s) => s.shield], ['wraithsong_corsair', 'secondary', (s) => s.buff?.t ?? 0]];
  for (const [id, slot, active] of cases) {
    const { w, s, t } = duel(id, 'zealot_lantern');
    t.x = 3000;
    s.energy = s.cfg.energy.max;
    const ab = s.cfg[slot];
    const dur = ab && 'duration' in ab ? ab.duration : 0;
    const held: Partial<Input> = { [slot]: true };
    w.step([held]);
    let last = active(s), uses = 1;
    assert.ok(last > 0, id);
    for (let i = 0; i < (dur * 1.5) / w.dt; i++) {
      s.energy = s.cfg.energy.max;
      w.step([held]);
      const now = active(s);
      if (now > last) uses++;
      else assert.ok(last - now < w.dt * 1.01 || now === 0, `${id} renewed early`);
      last = now;
    }
    assert.equal(uses, 2, `${id} should fire again right after it expires`);
  }
});

test('a second klaw cannot renew a hold that is still on', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.ok(s.tether);
  for (let i = 0; i < 30; i++) w.step([{}]);
  const left = s.tether!.t, e = (s.energy = s.cfg.energy.max);
  w.step([{ secondary: true }]);
  assert.equal(s.energy > e - s.cfg.secondary!.energyCost, true);
  assert.ok(s.tether!.t < left);
});

// ---------------------------------------------------------------- crewed drones

function carrierWorld() {
  const carrier = byId('bastion_carrier');
  const other = ships.find((s) => s.id !== 'bastion_carrier')!;
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [carrier, other], { seed: 3 });
  const [c, o] = w.ships;
  c.x = -1200; c.y = 800; c.vx = c.vy = 0; c.angle = 0;
  o.x = 1200; o.y = -800; o.vx = o.vy = 0;
  c.energy = 99;
  return { w, c, o };
}

test('crewed drones take crew on launch and give it back when they dock', () => {
  const { w, c } = carrierWorld();
  const ab = ability(c.cfg, 'secondary', 'summon');
  assert.equal(ab.crewFromShip, true);
  const before = c.crew;
  assert.ok(w.useAbility(c, 'secondary'));
  const launched = w.drones.filter((d) => d.owner === c);
  assert.equal(c.crew, before - ab.droneCrew * launched.length);
  // Time's up: they fly home and dock.
  for (const d of launched) d.life = 0;
  for (let i = 0; i < 10 / w.dt && w.drones.length; i++) { c.vx = c.vy = 0; w.step([]); }
  assert.equal(w.drones.length, 0);
  assert.equal(c.crew, before);
});

test('a damaged drone returns only the crew that survived', () => {
  const { w, c } = carrierWorld();
  const before = c.crew;
  const crew = ability(c.cfg, 'secondary', 'summon').droneCrew;
  w.useAbility(c, 'secondary');
  const [d1, d2] = w.drones as [Drone, Drone];
  w.damage(d1, 1, d1.x, d1.y);           // one hand lost
  w.damage(d2, 99, d2.x, d2.y);          // shot down
  assert.equal(d2.alive, false);
  d1.life = 0;
  for (let i = 0; i < 10 / w.dt && w.drones.some((d) => d.alive); i++) { c.vx = c.vy = 0; w.step([]); }
  assert.equal(c.crew, before - crew * 2 + (crew - 1));
});

test('a ship will not launch its last crew as drones', () => {
  const { w, c } = carrierWorld();
  const ab = ability(c.cfg, 'secondary', 'summon');
  c.crew = ab.droneCrew * ab.count;
  assert.equal(w.useAbility(c, 'secondary'), false);
  assert.equal(w.drones.length, 0);
});

test('drones die on the planet and bounce off asteroids', () => {
  const { w, c } = carrierWorld();
  w.useAbility(c, 'secondary');
  const [d1, d2] = w.drones as [Drone, Drone];
  d1.x = w.planet.x + w.planet.r - 2; d1.y = w.planet.y;
  const a = w.spawnAsteroid({ x: 600, y: 600, vx: 0, vy: 0, r: 30 });
  d2.x = 600 - 30 - d2.r + 2; d2.y = 600; d2.vx = 300; d2.vy = 0;
  w.collide();
  assert.equal(d1.alive, false);
  assert.ok(d2.alive);
  assert.ok(d2.vx < 0, `drone should bounce back, vx=${d2.vx}`);
  assert.ok(a.alive);
});

// ---------------------------------------------------------------- match looks

test('each match rolls its planet and asteroids from the seed', () => {
  const { planetSize, massExponent, asteroidCount, planetTypes } = config.variety ?? {};
  assert.ok(planetSize && massExponent && asteroidCount && planetTypes, 'game.json sets every variety field');
  const looks = new Set<string | undefined>();
  for (let seed = 1; seed <= 200; seed++) {
    const a = rollTheme(config, seed), b = rollTheme(config, seed);
    assert.deepEqual(a, b, 'same seed, same look');
    const p = a.planet;
    looks.add(p.type);
    assert.ok(p.size >= planetSize[0] && p.size <= planetSize[1], `size ${p.size}`);
    assert.ok(Math.abs(p.radius - config.planet.radius * p.size) < 1e-9);
    assert.ok(Math.abs(p.mass - config.planet.mass * p.size ** massExponent) < 1e-3);
    assert.ok(a.asteroidCount >= asteroidCount[0] && a.asteroidCount <= asteroidCount[1]);
  }
  assert.deepEqual([...looks].sort(), planetTypes.map((t) => t.type).sort());
});

test('the world uses the rolled planet: size, gravity and asteroid count', () => {
  const w = new World(config, [ships[0], ships[1]], { seed: 12345 });
  const t = rollTheme(config, 12345);
  assert.equal(w.planet.r, t.planet.radius);
  assert.equal(w.GM, config.physics.gravitationalConstant * t.planet.mass);
  assert.equal(w.asteroids.length, t.asteroidCount);
  const fixed = new World(game, [ships[0], ships[1]], { seed: 12345 });
  assert.equal(fixed.planet.r, game.planet.radius);
  assert.equal(fixed.asteroids.length, game.asteroids.count);
});

test('beams hit enemy drones and stop on them', () => {
  const w = new World({ ...quiet, match: { ...quiet.match, startOrbiting: false } }, [byId('concord_explorer'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w.ships;
  g.x = -1200; g.y = 800; g.vx = g.vy = 0; g.angle = 0;
  c.x = 1200; c.y = -800; c.vx = c.vy = 0; c.energy = 99;
  const beam = ability(g.cfg, 'primary', 'beam');
  w.useAbility(c, 'secondary');
  const [d, ...rest] = w.drones as [Drone, ...Drone[]];
  for (const r of rest) r.alive = false;
  d.x = g.x + g.r + 60; d.y = g.y; d.vx = d.vy = 0;
  d.crew = beam.damage;
  const reach = w.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
  assert.ok(reach < 60, `beam should stop at the drone, reached ${reach}`);
});

test('thrust passes top speed only inside the slingshot zone', () => {
  const zone = config.planet.slingshot!;
  assert.ok(zone.radius > 0 && zone.maxSpeedMultiplier > 1, 'game.json turns the slingshot on');
  const noGravity = { ...quiet, physics: { ...quiet.physics, gravitationalConstant: 0 }, match: { ...quiet.match, startOrbiting: false } };
  // Outside the zone, thrust stops at top speed.
  const far = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const f = far.ships[0];
  f.x = far.planet.x + 1000; f.y = far.planet.y; f.vx = f.vy = 0; f.angle = Math.PI / 2;
  let farTop = 0;
  for (let i = 0; i < 3 / far.dt; i++) { far.step([{ thrust: true }]); farTop = Math.max(farTop, Math.hypot(f.vx, f.vy)); }
  assert.ok(farTop <= f.cfg.maxSpeed + 1e-6, `outside: ${farTop} > ${f.cfg.maxSpeed}`);
  // Inside it, thrust keeps pushing: burn straight across the zone past the planet.
  const w = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const s = w.ships[0];
  const x = w.planet.r + s.r + 10, edge = w.planet.r * zone.radius;
  s.x = w.planet.x - x; s.y = w.planet.y - Math.sqrt(edge * edge - x * x) * 0.95;
  s.vx = s.vy = 0; s.angle = Math.PI / 2;
  assert.ok(w.inSlingshotZone(s));
  let top = 0;
  while (w.inSlingshotZone(s) || s.y < w.planet.y) {
    w.step([{ thrust: true }]);
    if (w.inSlingshotZone(s)) top = Math.max(top, Math.hypot(s.vx, s.vy));
  }
  assert.ok(top > s.cfg.maxSpeed * 1.2, `inside the zone thrust reached only ${top}`);
  assert.ok(top <= s.cfg.maxSpeed * zone.maxSpeedMultiplier + 1e-6);
  // The cap rises in a straight line from 1x at the zone's edge to the full multiplier at the surface.
  const at = (radii: number) => w.slingshotMultiplier({ x: w.planet.x + w.planet.r * radii, y: w.planet.y });
  assert.equal(at(zone.radius), 1);
  assert.equal(at(zone.radius + 1), 1);
  assert.ok(Math.abs(at(1) - zone.maxSpeedMultiplier) < 1e-9);
  assert.ok(Math.abs(at((zone.radius + 1) / 2) - (1 + zone.maxSpeedMultiplier) / 2) < 1e-9);
});

test('every ship can climb out of the heaviest planet from a standstill', () => {
  // Zealot Lantern used to be stuck for good on a big planet: thrust stopped at
  // top speed, which is slower than the climb out needs.
  const [, size] = config.variety!.planetSize!;
  const theme = structuredClone(rollTheme(config, 1));
  theme.planet.radius = config.planet.radius * size;
  theme.planet.mass = config.planet.mass * size ** config.variety!.massExponent!;
  theme.asteroidCount = 0;
  const stuck: string[] = [];
  for (const cfg of ships) {
    const w = new World(config, [cfg], { seed: 1, theme });
    const s = w.ships[0];
    s.x = w.planet.x + w.planet.r + s.r + 1; s.y = w.planet.y; s.vx = s.vy = 0; s.angle = 0;
    let escaped = false;
    for (let i = 0; i < 30 / w.dt && !escaped; i++) {
      const dx = s.x - w.planet.x, dy = s.y - w.planet.y;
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
