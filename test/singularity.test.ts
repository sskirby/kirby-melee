// The small black hole in the middle of a singularity's well: what crashes into it, and what it stops.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from './helpers.ts';
import { byId, duel, run, weightless, withAbility } from './arena.ts';
import { AIPilot } from '../src/ai.ts';
import { radians } from '../src/angles.ts';
import { roasts } from '../src/roast.ts';
import { World, type Ship, type Well } from '../src/sim.ts';
import type { ShipConfig } from '../src/types.ts';
import { fireBeam } from '../src/sim/beams.ts';
import { fireProjectiles, openWell, spawnProjectile } from '../src/sim/projectiles.ts';
import { spawnPowerUp } from '../src/sim/power-ups.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');
const CORE = CHARGE.well!.coreRadius!;

/** Opens a singularity of `s`'s here, which pulls at nothing unless told to. */
function open(w: World, s: Ship, x: number, y: number, pulls = false): Well {
  openWell(w, spawnProjectile(w, s, { x, y, angle: radians(0), speed: 0, ab: CHARGE }));
  w.projectiles.length = 0;
  const well = w.wells.at(-1)!;
  if (!pulls) well.GM = 0;
  return well;
}

/** Two ships without gravity, the second far off, and a singularity 300 to the right of the first. */
function scene(a = 'iron_swarm', opts: { aCfg?: ShipConfig; b?: string } = {}) {
  const d = duel(a, opts.b ?? 'dominion_wedge', { rules: weightless, aCfg: opts.aCfg });
  d.t.x = 2000; d.t.y = -900;
  return { ...d, well: open(d.w, d.t, 300, 400) };
}

test('a ship that flies into a singularity bounces off, as hurt as by the central body at that speed', () => {
  const hit = (into: 'well' | 'centralBody') => {
    const { w, s, well } = scene();
    const body = into === 'well' ? well : w.centralBody;
    Object.assign(s, { x: body.x - body.r - s.r - 5, y: body.y, vx: 250, vy: 0 });
    run(w, 0.1);
    return { lost: s.cfg.crew - s.crew, vx: s.vx };
  };
  const { lost, vx } = hit('well');
  assert.ok(lost > 0 && vx < 0, `lost ${lost}, vx ${vx}`);
  assert.deepEqual({ lost, vx }, hit('centralBody'));
});

test('it hurts the ship that made it too', () => {
  const { w, s } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
  open(w, s, 60, 400);
  s.vx = 250;
  run(w, 0.2);
  assert.ok(s.crew < s.cfg.crew);
  assert.ok(s.vx < 0);
});

test('its pull drags a ship at rest nearby into it', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
  t.x = 2000;
  open(w, t, 150, 400, true);
  run(w, 2);
  assert.ok(s.crew < s.cfg.crew);
});

test('a shield stops the harm, not the bounce', () => {
  const { w, s } = scene();
  Object.assign(s, { x: 200, vx: 250, invuln: 5 });
  run(w, 0.5);
  assert.equal(s.crew, s.cfg.crew);
  assert.ok(s.vx < 0);
});

test('once it has collapsed there is nothing left to hit', () => {
  const { w, s, well } = scene();
  run(w, well.duration + 0.1);
  s.vx = 250;
  run(w, 2);
  assert.equal(s.crew, s.cfg.crew);
  assert.equal(s.vx, 250);
});

test('a well without a coreRadius lets everything through', () => {
  const { w, s, well } = scene();
  well.r = 0;
  s.vx = 250;
  run(w, 2);
  assert.equal(s.crew, s.cfg.crew);
  assert.equal(s.vx, 250);
});

test('rocks, drones and power-ups that touch it are destroyed, and a rock leaves no pieces', () => {
  const { w, t, well } = scene('iron_swarm', { b: 'red_marlin' });
  w.spawnAsteroid({ x: well.x + CORE + 50, y: well.y, vx: -100, vy: 0, r: 40 });
  w.useAbility(t, 'secondary');
  Object.assign(w.drones[0], { x: well.x, y: well.y + CORE + 5, vx: 0, vy: 0 });
  const p = spawnPowerUp(w)!;
  Object.assign(p, { x: well.x, y: well.y - CORE - 5, vx: 0, vy: 0, presence: undefined });
  run(w, 0.3);
  assert.deepEqual([w.asteroids.length, w.drones.length, p.alive], [0, 0, false]);
});

test('it stops shots, turns back those that bounce, and a bomb goes off on it', () => {
  const at = (patch: object) => {
    const { w, s, t } = scene();
    t.x = 400; t.y = 400;
    spawnProjectile(w, s, { x: 200, y: 400, angle: radians(0), ab: { ...CHARGE, well: undefined, speed: 400, damage: 1, lifetime: 3, radius: 3, ...patch } });
    const [shot] = w.projectiles;
    run(w, 0.5);
    return { w, t, shot };
  };
  const plain = at({});
  assert.deepEqual([plain.shot.alive, plain.t.crew], [false, plain.t.cfg.crew]);
  const bounced = at({ bounces: 1 });
  assert.ok(bounced.shot.alive && bounced.shot.vx < 0);
  const bomb = at({ explode: { radius: 200, damage: 3 } });
  assert.equal(bomb.t.crew, bomb.t.cfg.crew - 3);
});

test('it stops a beam, and lightning arcs round it to nobody behind', () => {
  const { w, s, t } = scene();
  Object.assign(t, { x: 400, y: 400 });
  const beam = { range: 600, damage: 2, color: '#ffffff' };
  const length = fireBeam(w, s, beam, radians(0));
  assert.ok(Math.abs(length - (300 - CORE - s.r)) < 1e-6, `${length}`);
  fireBeam(w, s, { ...beam, chain: { jumps: 1, range: 400 } }, radians(0));
  assert.equal(t.crew, t.cfg.crew);
  w.wells.length = 0;
  fireBeam(w, s, beam, radians(0));
  assert.equal(t.crew, t.cfg.crew - 2);
});

test('a claw that touches it goes home', () => {
  const { w, s } = scene('scrap_krusha');
  fireProjectiles(w, s, ability(s.cfg, 'secondary', 'projectile'));
  const [claw] = w.projectiles;
  Object.assign(claw, { x: 300 - CORE - claw.r - 2, y: 400 });
  run(w, 0.05);
  assert.equal(claw.returning, true);
});

test('a blink never lands in it, but beyond', () => {
  const { w, s, well } = scene('teardrop_probe', { aCfg: withAbility('teardrop_probe', 'secondary', { type: 'blink', distance: 300, energyCost: 0, invulnerableTime: 0, pathDamage: 0, color: '#ffffff' }) });
  w.useAbility(s, 'secondary');
  assert.ok(s.x > well.x + well.r + s.r, `landed at ${s.x}`);
});

test('a drone on its way home flies round it', () => {
  const { w, t, well } = scene('dominion_wedge', { b: 'bastion_carrier' });
  Object.assign(t, { x: 0, y: 400 });
  w.ships[0].x = -2000;
  w.useAbility(t, 'secondary');
  const [d] = w.drones;
  assert.ok(d, 'it launched one');
  Object.assign(d, { x: well.x + 250, y: 400, vx: -d.ab.speed, vy: 0, returning: true });
  run(w, 3);
  assert.equal(w.events.some((e) => e.type === 'dock' && e.id === t.id), true);
});

test('a fast fatal crash into one is roasted, by a name of its own', () => {
  const { w, s, well } = scene();
  s.crew = 1;
  s.vx = s.cfg.maxSpeed * 0.9;
  Object.assign(s, { x: well.x - 80 });
  run(w, 0.5);
  assert.equal(s.crashedInto?.what, 'singularity');
  assert.deepEqual(roasts(w, { ...w.game.roasts, centralBody: ['{body} 1, {ship} 0.'] }), [`The singularity 1, ${s.cfg.name} 0.`]);
});

test('the computer pilot steers clear of one in its way, and of no other', () => {
  const steers = (y: number) => {
    const { w, s } = scene('dominion_wedge');
    w.ships[1].cloak = 99; // nobody to fight
    Object.assign(s, { x: 0, y, vx: 200, vy: 0, angle: radians(0) });
    const pilot = new AIPilot(w, s), hole = pilot.fallsInto();
    const { left, right } = pilot.think();
    return { hole: hole?.kind ?? null, turns: left || right };
  };
  assert.deepEqual(steers(400), { hole: 'well', turns: true });
  assert.equal(steers(800).hole, null);
});

test('the computer pilot sees that one will be gone before it gets there', () => {
  const { w, s, well } = scene('dominion_wedge');
  s.vx = 200;
  well.t = 0.3;
  assert.equal(new AIPilot(w, s).fallsInto(), null);
});

test('the computer pilot opens no singularity on an enemy so near that it would fall in too', () => {
  const throws = (distance: number) => {
    const { w, s, t } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
    t.x = distance;
    return new AIPilot(w, s).think().secondary;
  };
  assert.deepEqual([throws(200), throws(300)], [false, true]);
});

test('the computer pilot holds a beam that one would stop', () => {
  const fires = (hole: boolean) => {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
    if (hole) open(w, t, 125, 400);
    return new AIPilot(w, s).think().primary;
  };
  assert.deepEqual([fires(false), fires(true)], [true, false]);
});

test('the computer pilot flies an agile ship out of the pull, which would have it crash if it coasted', () => {
  const crashes = (flown: boolean) => {
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
    Object.assign(t, { x: 2300, y: -1300, cloak: 99 });
    const well = open(w, t, 0, 400, true), pilot = new AIPilot(w, s);
    Object.assign(s, { x: 300, y: 400, angle: radians(Math.PI), vx: -60 });
    for (let i = 0; i < well.duration / w.dt; i++) w.step([flown ? pilot.update() : {}]);
    return s.crew < s.cfg.crew;
  };
  assert.deepEqual([crashes(false), crashes(true)], [true, false]);
});
