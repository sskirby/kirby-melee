// The claw on a chain (src/sim/claw.ts): out and back, and what it brings home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel, run, weightless, withAbility } from './arena.ts';
import { ability } from './helpers.ts';
import { FULL_TURN, normAngle, radians, toRadians } from '../src/angles.ts';
import { burstFlak, spawnProjectile } from '../src/sim/projectiles.ts';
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
function until(w: World, done: () => boolean, seconds = 8): boolean {
  for (let i = 0; i < seconds / w.dt && !done(); i++) w.step([{}]);
  return done();
}
const rockAhead = (w: World, s: Ship, x: number, y = 0, r = 14) => w.spawnAsteroid({ x: s.x + x, y: s.y + y, r, vx: 0, vy: 0 });

/** A seeker torpedo of `owner`'s, hanging still. */
function missileAt(w: World, owner: Ship, x: number, y: number) {
  const ab = ability(byId('talon_interceptor'), 'secondary', 'projectile');
  return spawnProjectile(w, owner, { x, y, angle: radians(0), speed: 0, ab: { ...ab, homing: undefined, lifetime: 60 }, ability: ab });
}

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

test('a claw brings home the rocks it touches on the way out, whirls them round the ship three times and crushes them for energy', () => {
  const { w, s, claw } = thrown();
  const rocks = [rockAhead(w, s, 150), rockAhead(w, s, 300, 12, 30)], beside = rockAhead(w, s, 220, 60);
  assert.ok(until(w, () => claw.returning));
  assert.deepEqual(rocks.map((a) => a.held?.by), [claw.id, claw.id]);
  assert.equal(beside.held, undefined);
  assert.ok(w.arena.distance(s, rocks[0]) > 400, 'carried along to the end of the chain');
  assert.ok(until(w, () => !!claw.whirl));
  const { spin, crushEnergy } = ability(s.cfg, 'secondary', 'projectile').tether!, began = w.time;
  let round = 0, at = w.arena.bearing(s, claw);
  assert.ok(until(w, () => {
    const now = w.arena.bearing(s, claw);
    round += normAngle(now - at); at = now;
    if (claw.whirl && w.time > began + 0.5) for (const a of rocks) assert.ok(!w.arena.touching(a, s) && Math.abs(Math.hypot(a.vx, a.vy) / w.arena.distance(a, s) - toRadians(spin!.degPerSecond)) < 1e-6);
    return !claw.whirl;
  }));
  assert.ok(Math.abs(round - spin!.turns * FULL_TURN) < 0.2, `${round}`);
  assert.ok(rocks.every((a) => a.alive), 'they last until the spins are done');
  s.energy = 5;
  assert.ok(until(w, () => !claw.alive));
  assert.ok(s.energy >= 5 + 2 * crushEnergy! && s.energy < 6.5 + 2 * crushEnergy!, `${s.energy}`);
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
  assert.ok(Math.abs(w.arena.distance(claw, t) - t.r) < 1 && claw.x < t.x, 'on its hull, on the near side');
  assert.deepEqual([rock.alive, rock.held?.by], [true, claw.id]);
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

test('nothing touches a claw that holds a ship, or a missile that hangs on one', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const missile = missileAt(w, t, s.x + 150, s.y);
  Object.assign(t, { x: s.x + 350, y: s.y });
  assert.ok(until(w, () => !!s.tether));
  assert.equal(missile.held?.by, claw.id);
  // Flak all over them, from both sides, and a laser that shoots missiles down.
  for (const owner of [s, t]) {
    burstFlak(w, { ...missile, id: 0, owner, x: claw.x, y: claw.y, held: undefined, mult: 1, flak: { radius: 300, damage: 0, duration: 0.2 } });
    assert.equal(w.autoTarget(owner, ability(byId('nova_ascendant'), 'primary', 'beam')) === missile, false);
  }
  run(w, 0.1);
  assert.deepEqual([claw.alive, claw.grip, missile.alive], [true, t, true]);
});

test('pressing the key again during the spins lets the rocks fly, at the speed they went round, and keeps the rest', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const missile = missileAt(w, t, s.x + 150, s.y), rock = rockAhead(w, s, 250);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.7);
  assert.ok(rock.held && missile.held);
  const energy = s.energy, id = rock.id, { vx, vy } = rock;
  w.step([{ secondary: true }]);
  assert.equal(rock.held, undefined);
  assert.ok(Math.hypot(rock.vx - vx, rock.vy - vy) < 60 && Math.hypot(vx, vy) > 450, 'along the circle, fast');
  assert.ok(s.energy >= energy, 'for free');
  run(w, 0.5);
  assert.ok(w.arena.distance(s, rock) > 250 && rock.id === id && rock.alive);
  assert.equal(missile.held?.by, claw.id);
  assert.ok(until(w, () => !claw.alive));
  assert.equal(missile.alive, false);
});

test('a key that is still down from the throw does not let the rocks fly', () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok((() => { for (let i = 0; i < 8 / w.dt && !claw.whirl; i++) w.step([{ secondary: true }]); return claw.whirl; })());
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(rock.held?.by, claw.id);
});

test('a whirling rock can be shot by the enemy, not by its own ship, and the claw goes home when it has nothing left', () => {
  const { w, s, t, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.5);
  const slug = (owner: Ship) => {
    owner.energy = 99; owner.cd.primary = 0;
    const from = w.projectiles.length;
    assert.ok(w.useAbility(owner, 'primary'));
    const [p, ...rest] = w.projectiles.slice(from);
    for (const q of rest) q.alive = false;
    Object.assign(p, { x: rock.x, y: rock.y, vx: 0, vy: 0, damage: 99 });
    return p;
  };
  slug(s); w.collide();
  assert.equal(rock.alive, true);
  slug(t); w.collide();
  assert.equal(rock.alive, false);
  w.step([{}]);
  assert.equal(claw.whirl, null);
  assert.ok(until(w, () => !claw.alive, 1));
});

test('a power-up on the chain is nobody else\'s, does not run out, and is given once', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.crewShare)!)!;
  Object.assign(p, { presence: undefined, x: s.x + 200, y: s.y, vx: 0, vy: 0, t: 0.6 });
  Object.assign(t, { x: s.x + 400, y: s.y });
  s.crew = 20;
  const taken: number[] = [];
  w.onEvent = (e) => { if (e.type === 'powerUp' && e.phase === 'taken') taken.push(e.id); };
  assert.ok(until(w, () => !!s.tether));
  assert.equal(p.held?.by, claw.id);
  assert.ok(until(w, () => !claw.alive, 10));
  run(w, 0.5);
  assert.deepEqual(taken, [s.id]);
});

test('a claw that catches a ship from behind slides round its hull, without a jump', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  assert.ok(until(w, () => claw.returning));
  Object.assign(t, { x: s.x + 250, y: s.y });
  let last = { x: claw.x, y: claw.y }, most = 0;
  for (let i = 0; i < 2 / w.dt; i++) {
    w.step([{}]);
    most = Math.max(most, w.arena.distance(last, claw)); last = { x: claw.x, y: claw.y };
  }
  assert.equal(claw.grip, t);
  assert.ok(most < 20, `${most}`);
});

test('of two claws that touch a rock at once, the nearer has it, whoever threw first', () => {
  for (const first of [0, 1]) {
    const { w, s, t } = duel('scrap_krusha', 'scrap_krusha', { rules: weightless });
    for (const o of first ? [t, s] : [s, t]) assert.ok(w.useAbility(o, 'secondary'));
    const of = (o: Ship) => w.projectiles.find((p) => p.owner === o)!;
    const rock = rockAhead(w, s, 120);
    Object.assign(of(s), { x: rock.x - 15, y: rock.y }); Object.assign(of(t), { x: rock.x + 12, y: rock.y });
    w.collide();
    assert.equal(rock.held?.by, of(t).id);
  }
});

test('a claw stops bullets, passes a holo-field by its chance, and leaves alone what is still arriving', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  t.energy = 99;
  assert.ok(w.useAbility(t, 'primary'));
  const [bullet, ...rest] = w.projectiles.filter((p) => p !== claw);
  for (const p of rest) p.alive = false;
  const early = rockAhead(w, s, 60);
  early.presence = 0.5;
  Object.assign(bullet, { x: claw.x, y: claw.y }); Object.assign(early, { x: claw.x, y: claw.y });
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 9 };
  Object.assign(t, { x: claw.x, y: claw.y });
  w.collide();
  assert.deepEqual([bullet.alive, bullet.held, early.held, s.tether, claw.returning], [false, undefined, undefined, null, false]);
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
