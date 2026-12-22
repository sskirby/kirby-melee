// Fighters, swarmers, boarders and crewed drones.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { ability } from './helpers.ts';
import { ships, still, byId, duel, hold } from './arena.ts';
import type { Drone } from '../src/sim.ts';
import { radians } from '../src/angles.ts';

test('summoned fighters appear and respect maxActive', () => {
  const { w, s } = duel('bastion_carrier', 'iron_swarm');
  for (let i = 0; i < 4; i++) { s.energy = 99; s.cd.secondary = 0; w.step([{ secondary: true }]); }
  assert.equal(w.drones.length, ability(s.cfg, 'secondary', 'summon').maxActive);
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

function carrierWorld() {
  const carrier = byId('bastion_carrier');
  const other = ships.find((s) => s.id !== 'bastion_carrier')!;
  const w = new World(still, [carrier, other], { seed: 3 });
  const [c, o] = w.ships;
  c.x = -1200; c.y = 800; c.vx = c.vy = 0; c.angle = radians(0);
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
  d1.x = w.centralBody.x + w.centralBody.r - 2; d1.y = w.centralBody.y;
  const a = w.spawnAsteroid({ x: 600, y: 600, vx: 0, vy: 0, r: 30 });
  d2.x = 600 - 30 - d2.r + 2; d2.y = 600; d2.vx = 300; d2.vy = 0;
  w.collide();
  assert.equal(d1.alive, false);
  assert.ok(d2.alive);
  assert.ok(d2.vx < 0, `drone should bounce back, vx=${d2.vx}`);
  assert.ok(a.alive);
});

test('boarders latch on, kill crew, then fly home with whoever is left', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'summon');
  t.x = 400;
  w.step([{ secondary: true }]);
  assert.equal(s.crew, s.cfg.crew - ab.droneCrew * ab.count);
  hold(w, 1.5, [{}], s, t);
  assert.ok(w.drones.every((d) => d.attached === t));
  hold(w, ab.boardTime + 1, [{}], s, t);
  assert.ok(t.crew <= t.cfg.crew - Math.floor(ab.crewPerSecond * ab.boardTime) * ab.count);
  hold(w, 4, [{}], s, t);
  assert.equal(w.drones.length, 0);
  assert.equal(s.crew, s.cfg.crew, 'everyone came home');
});

test('a boarder whose time runs out while latched on lets go, so the planet can stop it on the way home', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  t.x = 400;
  w.step([{ secondary: true }]);
  hold(w, 1.5, [{}], s, t);
  const d = w.drones[0];
  assert.equal(d.attached, t);
  d.life = 0.1;
  hold(w, 0.2, [{}], s, t);
  assert.equal(d.attached, null);
  assert.equal(d.returning, true);
  assert.ok(d.alive && !w.arena.touching(d, t), 'clear of the hull');
  d.x = w.centralBody.x + w.centralBody.r; d.y = w.centralBody.y;
  w.collide();
  assert.equal(d.alive, false);
});

test('a latched leech drains energy through a shield', () => {
  /** Energy a latched leech takes in half a second. */
  const drained = (shield: number) => {
    const { w, s, t } = duel('shard_lattice', 'tomb_scythe');
    w.useAbility(s, 'secondary');
    const d = w.drones[0];
    d.x = t.x - t.r; d.y = t.y;
    w.collide();
    assert.equal(d.attached, t);
    t.shield = shield; t.energy = 10;
    hold(w, 0.5, [{}], s, t);
    return 10 + t.cfg.energy.regenPerSecond * 0.5 - t.energy;
  };
  const rate = ability(byId('shard_lattice'), 'secondary', 'summon').drainPerSecond;
  assert.ok(Math.abs(drained(2) - rate * 0.5) < 0.1, `drained ${drained(2)}`);
  assert.equal(drained(2), drained(0));
});
