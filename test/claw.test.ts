// The claw on a chain (src/sim/claw.ts): out and back, and what it brings home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel, run, weightless, withAbility } from './arena.ts';
import { ability } from './helpers.ts';
import { loadWorld, saveWorld, hashWorld } from '../src/netstate.ts';
import { spawnPowerUp } from '../src/sim/power-ups.ts';
import { byId } from './arena.ts';
import type { Ship, World } from '../src/sim.ts';

/** A Krusha with nobody in front of it, and its claw just thrown. */
function thrown(enemy = 'red_marlin', rules = weightless) {
  const d = duel('scrap_krusha', enemy, { rules });
  Object.assign(d.t, { x: -900, y: -900 });
  d.w.step([{ secondary: true }]);
  return { ...d, claw: d.w.projectiles[0] };
}
/** Steps until `done`, for at most `seconds`; returns whether it was. */
function until(w: World, done: () => boolean, seconds = 4): boolean {
  for (let i = 0; i < seconds / w.dt && !done(); i++) w.step([{}]);
  return done();
}
const rockAhead = (w: World, s: Ship, x: number, y = 0, r = 14) => w.spawnAsteroid({ x: s.x + x, y: s.y + y, r, vx: 0, vy: 0 });

test('a claw that meets nothing goes out, comes home and can be thrown again only then', () => {
  const { w, s, claw } = thrown();
  let far = 0;
  assert.ok(until(w, () => { far = Math.max(far, w.arena.distance(s, claw)); return claw.returning; }));
  s.energy = 99;
  assert.equal(w.useAbility(s, 'secondary'), false, 'one claw, and it is out');
  assert.ok(until(w, () => !claw.alive));
  const { speed, lifetime } = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(Math.abs(far - s.r - speed * lifetime) < 20, `${far}`);
  assert.ok(w.useAbility(s, 'secondary'));
});

test('a claw finds its ship again however fast that flies away', () => {
  const { w, s, claw } = thrown();
  s.vx = -900;
  assert.ok(until(w, () => !claw.alive));
  assert.ok(s.alive);
});

test('a claw brings home the rocks it touches on the way out, and crushes them without harm to the ship', () => {
  const { w, s, claw } = thrown();
  const rocks = [rockAhead(w, s, 150), rockAhead(w, s, 300, 12, 30)], beside = rockAhead(w, s, 220, 60);
  assert.ok(until(w, () => claw.returning));
  assert.deepEqual(rocks.map((a) => a.held?.by), [claw.id, claw.id]);
  assert.equal(beside.held, undefined);
  assert.ok(w.arena.distance(s, rocks[0]) > 400, 'carried along to the end of the chain');
  assert.ok(until(w, () => !claw.alive));
  assert.deepEqual([...rocks, beside].map((a) => a.alive), [false, false, true]);
  assert.deepEqual(w.asteroids, [beside], 'no pieces left');
  assert.equal(s.crew, s.cfg.crew);
  assert.deepEqual([s.vx, s.vy], [0, 0]);
});

test('a claw catches things on the way back too', () => {
  const { w, s, t, claw } = thrown();
  assert.ok(until(w, () => claw.returning));
  const rock = rockAhead(w, s, 250);
  assert.ok(until(w, () => !!rock.held));
  Object.assign(t, { x: s.x + 150, y: s.y });
  assert.ok(until(w, () => s.tether?.target === t));
  assert.ok(until(w, () => !claw.alive, 8));
  assert.deepEqual([rock.alive, s.tether], [false, null]);
});

test('a claw takes along enemy drones, missiles and mines, but not bolts of energy, its own side\'s shots or a drone on a hull', () => {
  const { w, s, t, claw } = thrown('talon_interceptor');
  const shoot = (id: string, slot: 'primary' | 'secondary', owner: Ship, x: number) => {
    const before = w.projectiles.length;
    const cfg = owner.cfg;
    owner.cfg = { ...cfg, [slot]: byId(id)[slot] };
    owner.energy = 99; owner.cd[slot] = 0;
    assert.ok(w.useAbility(owner, slot), id);
    owner.cfg = cfg;
    const [p, ...rest] = w.projectiles.slice(before);
    for (const r of rest) r.alive = false;
    return Object.assign(p, { x: s.x + x, y: s.y, vx: 0, vy: 0 });
  };
  const missile = shoot('talon_interceptor', 'secondary', t, 160), mine = shoot('mire_leech', 'secondary', t, 200);
  const bolt = shoot('talon_interceptor', 'primary', t, 240), ours = shoot('mire_leech', 'secondary', s, 280);
  t.cfg = { ...t.cfg, secondary: byId('bastion_carrier').secondary };
  t.energy = 99; t.crew = 30; t.cd.secondary = 0;
  assert.ok(w.useAbility(t, 'secondary'));
  const [drone, latched, ...others] = w.drones;
  for (const d of others) d.alive = false;
  Object.assign(drone, { x: s.x + 60, y: s.y, vx: 0, vy: 0 });
  Object.assign(latched, { x: s.x + 60, y: s.y, attached: t, offX: 0, offY: 0 });
  for (const p of [missile, mine, bolt, ours]) { Object.assign(claw, { x: p.x, y: p.y }); w.collide(); }
  Object.assign(claw, { x: drone.x, y: drone.y }); w.collide();
  assert.deepEqual([missile, mine, bolt, ours, drone, latched].map((e) => e.held?.by === claw.id), [true, true, false, false, true, false]);
  ours.alive = bolt.alive = latched.alive = false;
  const crew = s.crew;
  claw.returning = true;
  assert.ok(until(w, () => !claw.alive));
  assert.deepEqual([missile.alive, mine.alive, drone.alive, s.crew], [false, false, false, crew], 'scrapped, and nothing went off');
});

test('a claw brings home a power-up, which is then the ship\'s', () => {
  const { w, s, claw } = thrown();
  const crew = weightless.powerUps.kinds.find((k) => k.crewShare)!;
  const p = spawnPowerUp(w, crew)!;
  Object.assign(p, { presence: undefined, x: s.x + 300, y: s.y, vx: 0, vy: 0 });
  s.crew = 10;
  assert.ok(until(w, () => !!p.held));
  assert.ok(until(w, () => !claw.alive));
  assert.equal(p.alive, false);
  assert.ok(s.crew > 10);
});

test('a claw holds a ship until its time is up, keeps what it already carries, and then goes home', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const rock = rockAhead(w, s, 150);
  Object.assign(t, { x: s.x + 350, y: s.y });
  assert.ok(until(w, () => !!s.tether));
  assert.equal(claw.grip, t);
  run(w, 1);
  assert.ok(Math.abs(w.arena.distance(claw, t) - t.r) < 1, 'on its hull');
  assert.ok(rock.alive || !rock.held);
  assert.ok(until(w, () => !s.tether, 5));
  assert.ok(claw.alive);
  assert.ok(until(w, () => !claw.alive));
  assert.equal(s.tether, null, 'it does not catch the same ship again on the way');
  assert.equal(rock.alive, false);
});

test('a claw that is lost lets go of what it carries', () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!rock.held));
  w.damageShip(s, 999);
  w.step([{}]); w.step([{}]);
  assert.deepEqual([claw.alive, rock.alive, rock.held], [false, true, undefined]);
  assert.ok(rock.vx > 100, 'it flies on');
});

test('a claw turns back at the central body', () => {
  const { w, s } = duel('scrap_krusha', 'red_marlin', { rules: weightless });
  Object.assign(s, { x: -(w.centralBody.r + 200), y: 0 });
  w.step([{ secondary: true }]);
  const [claw] = w.projectiles;
  assert.ok(until(w, () => claw.returning, 0.5));
  assert.ok(until(w, () => !claw.alive));
});

test('an effector cannot turn a claw round: it is on its ship\'s chain', () => {
  const { w, s, t, claw } = thrown('polite_disagreement');
  Object.assign(t, { x: s.x + 200, y: s.y + 100, energy: 99 });
  assert.ok(w.useAbility(t, 'secondary'));
  run(w, 0.1);
  assert.equal(claw.owner, s);
});

test('nothing hits a claw that holds a ship, or a shot that hangs on one', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  Object.assign(t, { x: s.x + 300, y: s.y });
  assert.ok(until(w, () => !!s.tether));
  t.cfg = { ...t.cfg, secondary: { ...byId('concord_explorer').secondary!, energyCost: 0 } as never };
  t.cd.secondary = 0;
  assert.ok(w.useAbility(t, 'secondary'), 'a deflector pulse');
  w.step([{}]);
  assert.deepEqual([claw.alive, claw.grip], [true, t]);
});

test('without a returnSpeed a claw comes back as fast as it went out', () => {
  const tether = { duration: 1 };
  const d = duel('scrap_krusha', 'red_marlin', { rules: weightless, aCfg: withAbility('scrap_krusha', 'secondary', { tether }) });
  d.t.y = -900;
  d.w.step([{ secondary: true }]);
  const [claw] = d.w.projectiles;
  assert.ok(until(d.w, () => claw.returning));
  d.w.step([{}]);
  assert.ok(Math.abs(Math.hypot(claw.vx, claw.vy) - claw.speed) < 1e-6);
});

test('a saved world keeps the claw, its ship and its cargo', () => {
  const { w, s, t } = thrown('zealot_lantern');
  const rock = rockAhead(w, s, 150);
  Object.assign(t, { x: s.x + 350, y: s.y });
  assert.ok(until(w, () => !!s.tether));
  assert.ok(rock.held);
  const { w: copy } = thrown('zealot_lantern');
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(copy.projectiles[0].grip, copy.ships[1]);
  run(w, 5); run(copy, 5);
  assert.equal(hashWorld(copy), hashWorld(w));
});
