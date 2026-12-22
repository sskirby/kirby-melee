// Area pulses, gravity wells and storms, and the status effects that shots and
// fields leave on a ship.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from './helpers.ts';
import { byId, duel, run, hold } from './arena.ts';
import type { SimEvent } from '../src/sim.ts';
import type { Ability } from '../src/types.ts';
import { radians } from '../src/angles.ts';
import { shootDown } from '../src/sim/projectiles.ts';

test('a singularity opens a gravity well that pulls ships in', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge');
  t.x = 2000; t.y = 900; // well out of the way
  s.angle = radians(Math.PI / 2);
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

test('the point-of-view gun swaps the target\'s left and right', () => {
  const { w, s, t } = duel('golden_improbability', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.invert > 0);
  const a0 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle < a0, 'pressing left turned it right');
  run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
  const a1 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle > a1, 'back to normal');
});

test('a shutdown field leaves the enemy drifting with no controls', () => {
  const { w, s, t } = duel('hex_bloom', 'talon_interceptor');
  w.step([{ secondary: true }, {}]);
  assert.ok(t.status.shutdown > 0);
  const e = t.energy;
  w.step([{}, { thrust: true, left: true, primary: true }]);
  assert.ok(t.vx <= 0, 'no thrust (only the planet pulling)');
  assert.equal(t.angle, 0);
  assert.equal(w.projectiles.length, 0);
  assert.ok(t.energy >= e);
  run(w, ability(s.cfg, 'secondary', 'area').status!.duration);
  const v0 = t.vx;
  w.step([{}, { thrust: true }]);
  assert.ok(t.vx > v0 + 1, 'systems back up');
});

test('the effector turns enemy missiles and drones on their owner', () => {
  const { w, s, t } = duel('polite_disagreement', 'talon_interceptor');
  t.x = 600; t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  for (let i = 0; i < 2 / w.dt && w.arena.distance(torp, s) > 150; i++) w.step([{}]);
  w.step([{ secondary: true }]);
  assert.equal(torp.owner, s);
  const crew = t.crew;
  for (let i = 0; i < 4 / w.dt && torp.alive; i++) w.step([{}]);
  assert.ok(t.crew < crew, 'its own torpedo came back for it');
  assert.equal(s.crew, s.cfg.crew);
});

test('a pulse catches a shot whose edge is inside it, as it does a ship', () => {
  const caught = (clear: number) => {
    const { w, s, t } = duel('concord_explorer', 'talon_interceptor');
    const reach = ability(s.cfg, 'secondary', 'area').radius;
    t.x = s.x + 1500; t.y = s.y; // out of the pulse itself
    w.step([{}, { primary: true }]);
    const shot = w.projectiles[0];
    // Park the shot beside the ship with its edge `clear` units outside the pulse.
    shot.r = 20;
    shot.x = s.x; shot.y = s.y + reach + shot.r + clear;
    shot.vx = s.vx; shot.vy = s.vy;
    w.step([{ secondary: true }]);
    return !shot.alive;
  };
  assert.equal(caught(-5), true, 'edge 5 inside, centre 15 outside');
  assert.equal(caught(5), false, 'edge 5 outside');
});

test('a psionic storm lingers and burns whoever stays in it', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const zone = ability(s.cfg, 'secondary', 'projectile').zone!;
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 1 / w.dt && !w.zones.length; i++) w.step([{}]);
  assert.equal(w.zones.length, 1);
  const crew = t.crew;
  hold(w, 2, [{}], t);
  assert.ok(Math.abs(crew - t.crew - zone.damagePerSecond * 2) <= 1, `lost ${crew - t.crew}`);
  run(w, zone.duration);
  assert.equal(w.zones.length, 0);
});

test('the flash rifle locks the target\'s helm', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.freeze > 0);
  w.step([{}, { left: true, thrust: true }]);
  assert.equal(t.angle, 0);
  assert.ok(t.vx > 0, 'engines still work');
});

test('each area pulse is drawn the way it works, unless its config picks a look', () => {
  const lookOf = (id: string, cfg = byId(id)) => {
    const { w } = duel(id, 'talon_interceptor', { aCfg: cfg });
    w.drainEvents();
    w.step([{ secondary: true }, {}]);
    const e = w.drainEvents().find((x: SimEvent) => x.type === 'pulse');
    return e?.type === 'pulse' ? e.look : undefined;
  };
  assert.equal(lookOf('concord_explorer'), 'deflector');
  assert.equal(lookOf('hex_bloom'), 'emp');
  assert.equal(lookOf('polite_disagreement'), 'glyphs');
  const cfg = byId('concord_explorer');
  assert.equal(lookOf('concord_explorer', { ...cfg, secondary: { ...cfg.secondary, look: 'plain' } as Ability }), 'plain');
});

/** The Bastion Carrier fires its flak ring with the dominion wedge `at` this far to its right, and steps until the first shells burst. */
function flakVolley(at: number) {
  const d = duel('bastion_carrier', 'dominion_wedge');
  const { w, t } = d;
  t.x = at;
  w.step([{ primary: true }]);
  for (let i = 0; i < 1 / w.dt && !w.zones.length; i++) w.step([{}]);
  return { ...d, flak: ability(d.s.cfg, 'primary', 'projectile').flak! };
}

test('a flak shell bursts at the end of its life into a cloud that hits each enemy once', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const shells = ability(s.cfg, 'primary', 'projectile');
  assert.equal(w.zones.length, shells.count, 'every shell of the ring burst');
  assert.ok(w.zones.every((z) => z.look === 'flak' && z.radius === flak.radius));
  assert.ok(Math.abs(w.time - shells.lifetime) < 2 * w.dt, `burst at ${w.time}`);
  const cloud = w.zones[0];
  const crew = t.crew;
  t.x = cloud.x; t.y = cloud.y;
  hold(w, flak.duration / 2, [{}], t);
  assert.equal(crew - t.crew, flak.damage, 'hit once however long it stays');
  run(w, flak.duration);
  assert.equal(w.zones.length, 0, 'the clouds clear');
});

test('a flak shell that touches an enemy bursts there, without hitting it twice', () => {
  const { w, s, t, flak } = flakVolley(250);
  assert.ok(w.time < ability(s.cfg, 'primary', 'projectile').lifetime - 0.1, `burst at ${w.time}`);
  assert.equal(w.zones.length, 1);
  hold(w, flak.duration, [{}], t);
  assert.equal(t.cfg.crew - t.crew, flak.damage);
});

test('a flak cloud shreds the enemy shots that fly into it and spares its own side', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const [home, target] = w.zones;
  // The enemy fires from outside the ring straight in through one cloud...
  const ox = s.x, oy = s.y;
  const out = Math.hypot(target.x - ox, target.y - oy);
  const ux = (target.x - ox) / out, uy = (target.y - oy) / out;
  t.x = target.x + ux * (flak.radius + 120); t.y = target.y + uy * (flak.radius + 120);
  t.angle = radians(Math.atan2(-uy, -ux)); t.vx = t.vy = 0;
  // ...while the carrier sits in another of its own.
  s.x = home.x; s.y = home.y; s.vx = s.vy = 0;
  const crew = s.crew;
  w.step([{}, { primary: true }]);
  const incoming = w.projectiles.filter((p) => p.owner === t);
  assert.ok(incoming.length > 0);
  hold(w, 0.4, [{}], s);
  assert.ok(incoming.every((p) => !p.alive), 'the enemy shots were shot down');
  assert.ok(incoming.every((p) => Math.hypot(p.x - target.x, p.y - target.y) <= flak.radius + p.r + 20), 'in the cloud');
  assert.equal(s.crew, crew, 'the carrier is not hurt by its own flak');
});

test('a flak shell that is shot down bursts', () => {
  const { w, s } = duel('bastion_carrier', 'dominion_wedge');
  w.step([{ primary: true }]);
  const shell = w.projectiles.find((p) => p.owner === s)!;
  shootDown(w, shell);
  assert.equal(w.zones.length, 1);
  assert.equal(w.zones[0].look, 'flak');
  assert.equal(w.zones[0].x, shell.x);
});

test('a singularity charge that hits a drone opens its well there', () => {
  const { w, t } = duel('singularity_frigate', 'red_marlin');
  t.x = 300;
  w.useAbility(t, 'secondary');
  const decoy = w.drones[0];
  Object.assign(decoy, { x: 150, y: 400, vx: 0, vy: 0 });
  t.y = 1000; // only the decoy is in the way
  w.step([{ secondary: true }]);
  const charge = w.projectiles[0];
  while (charge.alive) w.step([{}]);
  assert.ok(charge.age < charge.lifetime, 'it hit something');
  assert.equal(w.wells.length, 1);
  assert.ok(w.arena.distance(w.wells[0], decoy) < decoy.r + charge.r + 10);
});
