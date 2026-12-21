// Beams and held channels: tractors, siphons, klaws, arcs and light walls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { ability } from './helpers.ts';
import { still, byId, duel, run, withAbility } from './arena.ts';
import { beamReach } from '../src/beam-shape.ts';
import type { Drone, SimEvent } from '../src/sim.ts';
import { radians, degrees, toRadians } from '../src/angles.ts';

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, t) < d0 - 10);
  assert.ok(s.energy < s.cfg.energy.max);
});

test('the Dominion Wedge tractor reaches 800 and locks on whichever way the ship faces', () => {
  assert.equal(ability(byId('dominion_wedge'), 'secondary', 'channel').range, 800);
  // The enemy stays dead ahead at 750 while the Wedge faces each way in turn.
  for (const facing of [0, 90, 180, 270]) {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.angle = toRadians(degrees(facing));
    t.x = 750;
    const d0 = w.arena.distance(s, t);
    w.step([{ secondary: true }]);
    assert.equal(s.tractorTarget, t, `facing ${facing}`);
    for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
    assert.ok(w.arena.distance(s, t) < d0 - 10, `pulled while facing ${facing}`);
  }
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
  // A plain beam of the same width only reaches as far as its bright glow.
  const laser = withAbility('mire_leech', 'primary', { look: 'laser' });
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { aCfg: laser });
  t.x = s.r + 120; t.y = 400 + t.r + beamReach('laser', beam.width, 120, beam.range) + 2;
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew);
});

test('a beam hurts what its glow touches, as wide as it is drawn', () => {
  const beam = ability(byId('concord_explorer'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width!, 120, beam.range);
  assert.ok(reach > 4, `reach ${reach}`);
  for (const [off, hit] of [[reach - 1, true], [reach + 1, false]] as const) {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge');
    t.x = s.r + 120; t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
});

test('a beam stops at the hull it hits, not at the edge of its glow', () => {
  for (const look of ['phaser', 'ion', 'slice']) {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { aCfg: withAbility('concord_explorer', 'primary', { look }) });
    t.x = s.r + 200;
    const stop = w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    assert.ok(Math.abs(stop - (200 - t.r)) < 1e-6, `${look} stopped at ${stop}, hull at ${200 - t.r}`);
  }
  // One it only grazes stops it level with the target's centre.
  const { w, s, t } = duel('concord_explorer', 'dominion_wedge');
  const beam = ability(s.cfg, 'primary', 'beam');
  t.x = s.r + 200; t.y = 400 + t.r + beamReach(beam.look, beam.width!, 200, beam.range) - 1;
  const stop = w.fireBeam(s, beam, s.angle);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(Math.abs(stop - 200) < 1, `stopped at ${stop}`);
});

test('a beam that grazes a missile or a drone takes it down', () => {
  // A seeker torpedo (radius 5) passing just off the lance's line.
  const { w, s, t } = duel('concord_explorer', 'talon_interceptor');
  t.x = 600; t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles.find((p) => p.shootable)!;
  const beam = ability(s.cfg, 'primary', 'beam');
  torp.x = s.r + 150; torp.y = 400 + torp.r + beamReach(beam.look, beam.width!, 150, beam.range) - 1;
  torp.vx = torp.vy = 0;
  w.fireBeam(s, beam, s.angle);
  assert.equal(torp.alive, false);
  assert.equal(t.crew, t.cfg.crew, 'the torpedo stopped the beam');

  const w2 = new World(still, [byId('concord_explorer'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w2.ships;
  g.x = -1200; g.y = 800; g.vx = g.vy = 0; g.angle = radians(0);
  c.x = 1200; c.y = -800; c.vx = c.vy = 0; c.energy = 99;
  w2.useAbility(c, 'secondary');
  const [d, ...rest] = w2.drones as [Drone, ...Drone[]];
  for (const r of rest) r.alive = false;
  d.x = g.x + g.r + 100; d.y = g.y + d.r + beamReach(beam.look, beam.width!, 100, beam.range) - 1; d.vx = d.vy = 0;
  d.crew = beam.damage;
  w2.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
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
