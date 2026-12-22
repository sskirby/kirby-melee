// Projectile weapons: charge shots, missiles, bombs, discs, piercing shots,
// point defense and the shots that appear somewhere else.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from './helpers.ts';
import { byId, duel, run, hold } from './arena.ts';
import type { SimEvent } from '../src/sim.ts';
import { radians } from '../src/angles.ts';

test('charged lance fires after its charge time and pierces', () => {
  const { w, s, t } = duel('veiled_crescent', 'iron_swarm');
  w.step([{ primary: true }]);
  assert.ok(s.charging);
  for (let i = 0; i < ability(s.cfg, 'primary', 'beam').chargeTime / w.dt + 2; i++) w.step([{}]);
  assert.equal(s.charging, null);
  assert.ok(t.crew < t.cfg.crew);
});

test('broadsides fire out of both flanks', () => {
  const { w, s } = duel('basilica_dreadnought', 'iron_swarm');
  w.step([{ primary: true }]);
  const shots = w.projectiles.filter((p) => p.owner === s);
  assert.equal(shots.length, 6);
  assert.equal(shots.filter((p) => p.vy - s.vy > 100).length, 3);
  assert.equal(shots.filter((p) => p.vy - s.vy < -100).length, 3);
});

test('the gauss flayer drains energy as well as crew', () => {
  const { w, s, t } = duel('tomb_scythe', 'zealot_lantern');
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(t.energy <= t.cfg.energy.max - (ability(s.cfg, 'primary', 'beam').energyDrain ?? 0) + 0.1);
});

test('the keel railgun kicks the ship backwards', () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  w.step([{ secondary: true }]);
  const ab = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(s.vy < -0.9 * (ab.mass * ab.speed) / s.mass, `vy ${s.vy}`);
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

test('a transporter charge appears beside the enemy, drifts with it and blows up', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = 600; t.vx = 30;
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  const bomb = w.projectiles[0];
  assert.ok(w.arena.distance(bomb, t) < t.r + bomb.r + 20);
  assert.equal(bomb.vx, 30);
  const crew = t.crew;
  run(w, ab.lifetime - 0.1);
  assert.equal(t.crew, crew, 'nothing until the fuse runs out');
  run(w, 0.2);
  assert.equal(w.projectiles.length, 0);
  assert.equal(t.crew, crew - ab.explode!.damage);
});

test('a transporter charge needs the enemy in range and costs nothing without it', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = ability(s.cfg, 'secondary', 'projectile').range! + 300;
  const e = s.energy;
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 0);
  assert.ok(s.energy >= e);
});

test('caustic missiles keep eating the hull after they hit', () => {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  const corrode = ab.corrode!;
  w.step([{ primary: true }]);
  let hitAt: number | null = null;
  for (let i = 0; i < 3 / w.dt && hitAt === null; i++) { w.step([{}]); if (t.crew < t.cfg.crew) hitAt = t.crew; }
  assert.equal(hitAt, t.cfg.crew - ab.damage);
  run(w, corrode.ticks * corrode.interval + 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.damage - corrode.ticks * corrode.damage);
  assert.equal(t.dots.length, 0);
});

test('knife missiles circle the ship, then strike when an enemy comes close', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  t.x = 2000; // far away
  for (let i = 0; i < 3; i++) { w.step([{ primary: true }]); run(w, 0.2); }
  run(w, 0.5);
  assert.equal(w.projectiles.length, 3);
  for (const k of w.projectiles) assert.ok(Math.abs(w.arena.distance(k, s) - ab.orbit!.radius) < 1, 'circling');
  t.x = 250;
  run(w, 0.1);
  assert.ok(w.projectiles.every((k) => k.launched));
  run(w, 1.5);
  assert.ok(t.crew <= t.cfg.crew - ab.damage * 2);
});

test('a held plasma cannon charges up and hits harder the longer it charged', () => {
  const shot = (seconds: number) => {
    const still = { ...byId('red_marlin'), energy: { ...byId('red_marlin').energy, regenPerSecond: 0 } };
    const { w, s, t } = duel('red_marlin', 'dominion_wedge', { aCfg: still });
    t.x = 400;
    for (let i = 0; i < seconds / w.dt; i++) w.step([{ primary: true }]);
    assert.equal(w.projectiles.length, 0, 'nothing fires while held');
    w.step([{}]);
    assert.equal(w.projectiles.length, 1);
    const p = w.projectiles[0];
    return { damage: p.damage, r: p.r, spent: s.cfg.energy.max - s.energy };
  };
  const tap = shot(0.05), full = shot(3);
  const ab = ability(byId('red_marlin'), 'primary', 'projectile'), hc = ab.holdCharge!;
  assert.ok(Math.abs(full.damage - ab.damage * hc.maxMultiplier) < 1e-9);
  assert.ok(tap.damage < ab.damage * 1.2);
  assert.ok(full.r > tap.r);
  assert.ok(full.spent > tap.spent + hc.drainPerSecond! * hc.maxTime * 0.9);
});

test('a decoy draws an enemy torpedo away from the ship', () => {
  const { w, s, t } = duel('red_marlin', 'talon_interceptor');
  t.x = 1300; t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // the decoy flies off sideways
  w.step([{ secondary: true }, { secondary: true }]);
  assert.equal(w.drones.length, 1);
  const decoy = w.drones[0];
  assert.equal(decoy.type, 'decoy');
  const torp = w.projectiles[0];
  hold(w, 4, [{}], s, t);
  assert.equal(torp.alive, false);
  assert.equal(decoy.alive, false, 'the torpedo got the decoy');
  assert.equal(s.crew, s.cfg.crew);
});

test('a torpedo goes for whatever is nearest to it, not nearest to the ship that fired it', () => {
  // The Marlin sits at the origin end, the Talon 600 away; the decoy and the
  // torpedo are then parked where the two ways of measuring disagree.
  const chases = (decoyX: number, torpX: number, pilotAimsAt: 'decoy' | 'ship') => {
    const { w, s, t } = duel('red_marlin', 'talon_interceptor');
    t.x = s.x + 600; t.y = s.y; t.angle = radians(Math.PI);
    w.step([{ secondary: true }, { secondary: true }]);
    const decoy = w.drones[0], torp = w.projectiles[0];
    decoy.x = t.x + decoyX; decoy.y = t.y;
    torp.x = t.x + torpX; torp.y = t.y + 50;
    const lure = w.lureOf(t, torp);
    assert.equal(w.lureOf(t), pilotAimsAt === 'decoy' ? decoy : s, 'the pilot still judges from its own ship');
    // And the torpedo really turns that way (the planet's pull on it sideways is about a hundredth of the turn).
    torp.vx = 0; torp.vy = 300;
    const side = Math.sign(w.arena.dx(torp, lure!));
    hold(w, 0.3, [{}], s, t, decoy);
    assert.equal(Math.sign(torp.vx), side, 'it turned toward its target');
    return lure === decoy ? 'decoy' : 'ship';
  };
  // Decoy 1300 beyond the Talon (too far to fool its pilot), torpedo right beside the decoy.
  assert.equal(chases(1300, 1260, 'ship'), 'decoy');
  // Decoy 250 from the Talon on the Marlin's side (its pilot is fooled), torpedo right beside the Marlin.
  assert.equal(chases(-250, -560, 'decoy'), 'ship');
});

test('a needle passes through everything in its path', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 500;
  const rock = w.spawnAsteroid({ r: 30, x: 200, y: 400, vx: 0, vy: 0 });
  w.step([{ primary: true }]);
  hold(w, 0.8, [{}], rock, t);
  assert.ok(rock.hp < rock.maxHp || !rock.alive);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'projectile').damage);
});

test('a molecular disruptor sets off a chain reaction through the rocks', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  t.x = 1800; t.y = -600;
  const rocks = [200, 330, 460, 590].map((x) => w.spawnAsteroid({ r: 30, x, y: 400, vx: 0, vy: 0 }));
  const far = w.spawnAsteroid({ r: 30, x: 900, y: 400, vx: 0, vy: 0 });
  w.step([{ secondary: true }]);
  run(w, 1);
  assert.ok(rocks.every((a) => !a.alive), 'the whole line went up');
  assert.ok(far.alive);
});

test('point-defense lasers shoot down an incoming missile before the ship', () => {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor');
  t.x = 500; t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // facing away: the lasers aim themselves
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  const range = ability(s.cfg, 'primary', 'beam').range;
  for (let i = 0; i < 2 / w.dt && torp.alive; i++) w.step([{ primary: w.arena.distance(s, torp) < range }]);
  assert.equal(torp.alive, false);
  assert.equal(s.crew, s.cfg.crew);
});

test('a nova bomb hurts everyone in the blast, its owner too', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  s.angle = radians(Math.PI); t.x = 160; // the bomb goes off on the planet side, both ships inside
  const cfgFuse = { ...ab, lifetime: 0.05 };
  s.cfg = { ...s.cfg, secondary: cfgFuse };
  w.step([{ secondary: true }]);
  run(w, 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.explode!.damage);
  assert.equal(s.crew, byId('nova_ascendant').crew - ab.explode!.damage);
});

test('an identity disc comes back to be caught and refunds energy', () => {
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge');
  t.x = 2000;
  const ab = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  const afterThrow = s.energy;
  let caught = false;
  w.onEvent = (e: SimEvent) => { if (e.type === 'catch') caught = true; };
  hold(w, 3, [{}], s);
  assert.ok(caught);
  assert.equal(disc.alive, false);
  assert.ok(s.energy > afterThrow + ab.returns!.refund! - 0.01);
});

test('an identity disc bounces off the planet', () => {
  const { w, s } = duel('grid_lightjet', 'dominion_wedge');
  s.angle = radians(-Math.PI / 2); // straight down at the planet
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  run(w, 0.5);
  assert.ok(disc.alive);
  assert.ok(disc.bounces < ability(s.cfg, 'primary', 'projectile').bounces!);
});

test('a spore mine drops out the back with 80% of the ship\'s speed, lasts, drifts toward the enemy and goes off', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.vx = 200; t.x = 1500; t.y = 900;
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  assert.ok(mine.x < s.x - s.r, 'behind the ship');
  assert.ok(Math.abs(mine.vx - 160) < 2, `80% of the ship's speed (${mine.vx})`);
  const pullBefore = mine.vy;
  w.step([{}]);
  const toEnemy = Math.atan2(w.arena.dy(mine, t), w.arena.dx(mine, t));
  assert.ok(Math.abs(toEnemy) < Math.PI / 2 && mine.vy > pullBefore - 1, 'pulled toward the enemy');
  mine.x = t.x; mine.y = t.y - 600; mine.vx = mine.vy = 0;
  hold(w, 60, [{}], t, s);
  assert.ok(mine.alive || w.arena.distance(mine, t) < ab.triggerRadius! + t.r + 5, 'still around after a minute, or went off on the enemy');
  assert.ok(Math.hypot(mine.vx, mine.vy) <= ab.drift!.maxSpeed + 1, 'drifts slowly');
});

test('a mine that has crept up to the enemy goes off', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  mine.x = 0; mine.y = 400; s.x = -900;
  t.x = 0; t.y = 400 - (ab.triggerRadius! + t.r + 30);
  const crew = t.crew;
  hold(w, 3, [{}], t, s);
  assert.equal(mine.alive, false);
  assert.equal(t.crew, crew - ab.damage);
});

test('a hit says what struck the ship, so it can sound like it', () => {
  const struck = (shooter: string) => {
    const { w } = duel(shooter, 'iron_swarm');
    const hits: SimEvent[] = [];
    w.onEvent = (e: SimEvent) => { if (e.type === 'hit' || e.type === 'deflect') hits.push(e); };
    run(w, 1, [{ primary: true }]);
    return hits[0]?.type === 'hit' ? hits[0].by : undefined;
  };
  assert.deepEqual(struck('chrome_raider'), { look: 'slug', kinetic: true });
  assert.deepEqual(struck('talon_interceptor'), { look: 'bolt', kinetic: false });
});
