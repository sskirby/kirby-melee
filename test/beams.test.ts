// Beams and held channels: tractors, siphons, klaws, arcs and light walls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { ability } from './helpers.ts';
import { still, byId, duel, run, withAbility } from './arena.ts';
import { beamReach } from '../src/beam-shape.ts';
import type { Drone, SimEvent } from '../src/sim.ts';
import { radians } from '../src/angles.ts';

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, t) < d0 - 10);
  assert.ok(s.energy < s.cfg.energy.max);
});

test('siphon beam steals crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.equal(s.crew, 11);
});

test('a siphon tendril hits what its writhing band touches, not just its centre line', () => {
  const beam = ability(byId('mire_leech'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width, 120, beam.range);
  assert.ok(reach > 20, `reach ${reach}`);
  for (const [off, hit] of [[reach - 4, true], [reach + 8, false]] as const) {
    const { w, s, t } = duel('mire_leech', 'dominion_wedge');
    t.x = s.r + 120; t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
  // A plain beam of the same width still needs its line on the target.
  const laser = withAbility('mire_leech', 'primary', { look: 'laser' });
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { aCfg: laser });
  t.x = s.r + 120; t.y = 400 + t.r + 10;
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew);
});

test('the grabba klaw hooks the enemy and reels it in', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.equal(s.tether?.target, t);
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 60; i++) w.step([{}]);
  assert.ok(w.arena.distance(s, t) < d0 - 50, `${w.arena.distance(s, t)} vs ${d0}`);
  for (let i = 0; i < ability(s.cfg, 'secondary', 'projectile').tether!.duration / w.dt; i++) w.step([{}]);
  assert.equal(s.tether, null);
});

test('a held energy projector burns crew over time and costs energy', () => {
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge');
  for (let i = 0; i < 1 / w.dt; i++) { t.x = 250; t.y = 400; t.vx = t.vy = 0; w.step([{ secondary: true }]); }
  const lost = t.cfg.crew - t.crew;
  const ab = ability(s.cfg, 'secondary', 'channel');
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.ok(s.energy < s.cfg.energy.max - ab.drainPerSecond * 0.5);
});

test('beams hit enemy drones and stop on them', () => {
  const w = new World(still, [byId('concord_explorer'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w.ships;
  g.x = -1200; g.y = 800; g.vx = g.vy = 0; g.angle = radians(0);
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

test('a psionic arc leaps from the enemy to nearby targets', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const rocks = [w.spawnAsteroid({ r: 15, x: 250, y: 520, vx: 0, vy: 0 }), w.spawnAsteroid({ r: 15, x: 330, y: 620, vx: 0, vy: 0 })];
  const hp = rocks.map((a) => a.hp);
  let arcs = 0;
  w.onEvent = (e: SimEvent) => { if (e.type === 'beam' && e.arc) arcs++; };
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'beam').damage);
  assert.equal(arcs, 2);
  rocks.forEach((a, i) => assert.ok(!a.alive || a.hp < hp[i]));
});

test('a light wall burns a ship that flies through it and stops shots', () => {
  const { w, s, t } = duel('grid_lightjet', 'talon_interceptor');
  s.y = 600; s.vx = 300;
  for (let i = 0; i < 1 / w.dt; i++) { w.step([{ secondary: true }]); s.vy = 0; s.y = 600; }
  assert.ok(w.walls.length > 10);
  const crew = t.crew;
  // The enemy fires up through the wall, then flies through it.
  t.x = s.x - 150; t.y = 450; t.angle = radians(Math.PI / 2); t.vx = 0; t.vy = 0;
  w.step([{}, { primary: true }]);
  const shot = w.projectiles.find((p) => p.owner === t);
  run(w, 0.4);
  assert.equal(shot?.alive, false);
  assert.equal(t.crew, crew, 'the shot died on the wall');
  t.vy = 300;
  run(w, 0.6);
  assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'channel').trail!.damage);
});

test('a beam hit is marked as a beam, so it can sound like one', () => {
  const { w } = duel('mire_leech', 'dominion_wedge');
  let by: unknown;
  w.onEvent = (e: SimEvent) => { if (e.type === 'hit') by = e.by; };
  w.step([{ primary: true }]);
  assert.deepEqual(by, { look: 'beam', kinetic: false });
});
