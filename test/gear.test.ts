// What the gauntlet's upgrades build into a ship that changes how it plays (src/sim/gear.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel, hold, run, ships, weightless, withAbility } from './arena.ts';
import { readJson } from './helpers.ts';
import { loadConfig } from '../src/config.ts';
import { withUpgrade } from '../src/gauntlet.ts';
import { fromDegrees } from '../src/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import type { FittedShip, Gear, ShipConfig } from '../src/types.ts';

const { gauntlet } = await loadConfig(readJson);
/** The ship with these of the shipped upgrades. */
const fitted = (ship: ShipConfig | string, ...ids: string[]): FittedShip =>
  ids.reduce((s, id) => withUpgrade(s, gauntlet.upgrades.find((u) => u.id === id)!), (typeof ship === 'string' ? byId(ship) : ship) as FittedShip);
const gearOf = (id: string): Gear => gauntlet.upgrades.find((u) => u.id === id)!.fit!;
/** A ship with these upgrades and an enemy 250 to its right, without gravity. */
const pair = (ship: ShipConfig | string, ids: string[], foe = 'bastion_carrier') => duel('talon_interceptor', foe, { aCfg: fitted(ship, ...ids), rules: weightless });
const FIRE = [{ primary: true }], SPECIAL = [{ secondary: true }], THRUST = [{ thrust: true }];
const at = (x: number, y: number, r: number) => ({ x, y, r, vx: 0, vy: 0 });

test('split shot: every other use of the main gun sends a shot out either side as well', () => {
  const { w, s, t } = pair('talon_interceptor', ['split']);
  t.x = -900;
  const volleys: number[] = [];
  for (let i = 0; i < 4; i++) {
    const before = w.projectiles.length;
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
    volleys.push(w.projectiles.length - before);
  }
  assert.deepEqual(volleys, [3, 1, 3, 1]);
  const [, left, right] = w.projectiles;
  assert.ok(left.vy > 0 && right.vy < 0 && Math.abs(left.vy + right.vy) < 1e-9);
  assert.equal(left.damage, w.projectiles[0].damage);
});

test('split shot: a beam splits in three, which reaches an enemy off to the side', () => {
  const lost = (...ids: string[]) => {
    const { w, s, t } = pair('concord_explorer', ids, 'kharr_raptor');
    t.x = 300 * Math.cos(fromDegrees(13)); t.y = s.y + 300 * Math.sin(fromDegrees(13));
    const { crew } = t;
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.equal(lost(), 0);
  assert.equal(lost('split'), 2);
});

test('split shot: beams that charge up, sweep or aim themselves split too', () => {
  const beams = (id: string) => {
    const { w, s } = pair(id, ['split']);
    let most = 0;
    for (let i = 0; i < 3 / w.dt && !most; i++) { w.step(i ? [] : FIRE); most = w.drainEvents().filter((e) => e.type === 'beam' && e.owner === s.id && !e.arc).length; }
    return most;
  };
  const guns = ships.filter((s) => s.primary?.type === 'beam');
  assert.ok(guns.some((s) => s.primary!.type === 'beam' && s.primary!.chargeTime) && guns.some((s) => s.primary!.type === 'beam' && s.primary!.sweepArc) && guns.some((s) => s.primary!.type === 'beam' && s.primary!.autoAim));
  for (const { id } of guns) assert.equal(beams(id), 3, id);
});

test('split shot: every ship with a gun that shoots sends out two more to a side, and they take no place of its own', () => {
  for (const cfg of ships) {
    const { primary } = cfg;
    if (primary?.type !== 'projectile') continue;
    const count = (...ids: string[]) => { const { w } = pair(cfg, ids); for (let i = 0; i < 30 && !w.projectiles.length; i++) w.step(i < 5 ? FIRE : []); return w.projectiles.length; };
    assert.equal(count('split') - count(), 2 * (primary.orbit ? 1 : primary.sides?.length || 1), cfg.id);
  }
  const { w, s } = pair('grid_lightjet', ['split']); // two discs out at most
  for (let i = 0; i < 2; i++) { s.cd.primary = 0; assert.ok(w.useAbility(s, 'primary')); }
  s.cd.primary = 0;
  assert.ok(!w.useAbility(s, 'primary'));
});

/** The ship shoots at a rock to its right, with the enemy out of its line, up and to the left of the rock. Returns the crew it lost. */
function offTheRock(ship: ShipConfig | string, ids: string[], { cloak = false, behind = false } = {}): number {
  const { w, s, t } = pair(ship, ids, 'kharr_raptor');
  const rock = w.spawnAsteroid(at(300, 400, 40));
  rock.hp = 1e6;
  t.x = behind ? 420 : 160; t.y = behind ? 400 : 600;
  t.cloak = cloak ? 99 : 0;
  const { crew } = t;
  hold(w, 1.5, FIRE, s, t, rock);
  return crew - t.crew;
}

test('bank shot: shots and beams bounce off a rock and turn on the enemy', () => {
  for (const ship of ['talon_interceptor', 'concord_explorer', 'chrome_raider']) { // a bolt, a beam and a shell that blows up
    assert.equal(offTheRock(ship, []), 0, ship);
    assert.ok(offTheRock(ship, ['bank']) > 0, ship);
  }
});

test('bank shot: nothing turns on an enemy that is cloaked, or behind the rock', () => {
  for (const ship of ['talon_interceptor', 'concord_explorer']) {
    assert.equal(offTheRock(ship, ['bank'], { cloak: true }), 0);
    assert.equal(offTheRock(ship, ['bank'], { behind: true }), 0);
  }
});

test('bank shot: a shot bounces twice, off the central body too, and then no more', () => {
  const { w, s, t } = pair('talon_interceptor', ['bank']);
  t.x = -2000; t.y = -900;
  s.x = -400; s.y = 0;
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  assert.equal(p.banks, 2);
  run(w, 0.4);
  assert.deepEqual([p.alive, p.vx < 0, p.banks as number], [true, true, 1]);
  assert.equal(p.ability, s.cfg.primary);
  p.banks = 0;
  p.x = -w.centralBody.r - 20; p.y = 0; p.vx = 800; p.vy = 0;
  run(w, 0.1);
  assert.ok(!p.alive);
});

test('bank shot: a mine and a storm still stay where they are', () => {
  for (const id of ['mire_leech', 'psion_arbiter']) {
    const { w, s } = pair(id, ['bank']);
    w.useAbility(s, 'secondary');
    assert.equal(w.projectiles[0].banks, undefined, id);
  }
});

test('mine layer: using any ship\'s special leaves a mine behind it, not more often than it may', () => {
  for (const { id } of ships) {
    const { w, s } = pair(id, ['mines']);
    const mines = () => w.projectiles.filter((p) => p.look === 'mine' && !p.ability);
    const { x } = s;
    w.step(SPECIAL); w.step([]);
    assert.equal(mines().length, 1, id);
    assert.ok(mines()[0].x < x - s.r, `${id}: behind where it was`);
    w.step(SPECIAL);
    assert.equal(mines().length, 1, id);
  }
});

test('mine layer: a special that is held lays one every so often', () => {
  const { w, s, t } = pair('grid_lightjet', ['mines']);
  t.y = -900;
  let laid = 0;
  const { nextId } = w;
  const seen = new Set<number>();
  for (let i = 0; i < 4.5 / w.dt; i++) { s.energy = s.cfg.energy.max; w.step(SPECIAL); for (const p of w.projectiles) if (p.id >= nextId && !seen.has(p.id)) { seen.add(p.id); laid++; } }
  assert.equal(laid, 1 + Math.floor(4.5 / gearOf('mines').mineLayer!.every));
});

test('mine layer: the mine hangs there and goes off under an enemy, but not under its own ship', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines'], 'kharr_raptor');
  t.x = 2000; t.y = -900;
  w.step(SPECIAL);
  const [mine] = w.projectiles, { x, y } = mine, { crew } = t;
  run(w, 2);
  assert.ok(mine.alive);
  assert.deepEqual([mine.x, mine.y], [x, y]);
  t.x = x - 60; t.y = y; t.vx = t.vy = 0;
  run(w, 0.1);
  assert.ok(!mine.alive);
  assert.equal(crew - t.crew, gearOf('mines').mineLayer!.damage);
  assert.equal(s.crew, s.cfg.crew);
});

test('hot exhaust: the engine leaves fire that burns whoever stays in it about three times a second, and then goes out', () => {
  const { w, s, t } = pair('talon_interceptor', ['exhaust']);
  t.y = -900;
  run(w, 0.5);
  assert.equal(w.zones.length, 0, 'not without thrust');
  run(w, 1, THRUST);
  assert.ok(w.zones.length >= 9 && w.zones.every((z) => z.look === 'fire'));
  const { crew } = t, [z] = w.zones;
  t.x = z.x; t.y = z.y; t.vx = t.vy = 0;
  s.y = -900;
  hold(w, 0.5, [], t);
  assert.equal(crew - t.crew, 2);
  assert.equal(s.crew, s.cfg.crew);
  run(w, 2);
  assert.equal(w.zones.length, 0);
});

test('hot exhaust: a shield keeps the fire out', () => {
  const { w, t } = pair('talon_interceptor', ['exhaust']);
  run(w, 0.3, THRUST);
  const [z] = w.zones, { crew } = t;
  t.x = z.x; t.y = z.y; t.shield = 9;
  run(w, 0.3);
  assert.equal(t.crew, crew);
});

/** The first ship flies into the second at 300, its nose `off` degrees from the way it goes. Returns the crew each lost. */
function crash(off: number, ids: string[], cfg: ShipConfig | string = 'scrap_krusha'): [number, number] {
  const { w, s, t } = pair(cfg, ids);
  s.vx = 300; s.angle = fromDegrees(off);
  run(w, 1);
  return [s.cfg.crew - s.crew, t.cfg.crew - t.crew];
}

test('battering ram: a ship hit with the nose is hurt more, and the ram\'s ship not at all', () => {
  const [mine, theirs] = crash(0, []);
  assert.ok(mine > 0);
  assert.deepEqual(crash(0, ['ram']), [0, theirs + gearOf('ram').ram!.damage]);
  assert.deepEqual(crash(40, ['ram']), [0, theirs + gearOf('ram').ram!.damage]);
});

test('battering ram: a side or the tail is hurt as ever', () => {
  for (const off of [60, 90, 180, -60]) assert.deepEqual(crash(off, ['ram']), crash(off, []), `${off}°`);
});

test('battering ram: rocks do no harm to the nose, and as much as ever to the rest', () => {
  const lost = (off: number, ...ids: string[]) => {
    const { w, s, t } = pair('scrap_krusha', ids);
    t.y = -900;
    const rock = w.spawnAsteroid(at(200, 400, 40));
    s.vx = 400; s.angle = fromDegrees(off);
    run(w, 0.8);
    return [s.cfg.crew - s.crew, rock.maxHp - rock.hp];
  };
  const [hurt, chipped] = lost(0);
  assert.ok(hurt > 0);
  const [none, broken] = lost(0, 'ram');
  assert.equal(none, 0);
  assert.ok(broken > chipped);
  assert.deepEqual(lost(90, 'ram'), lost(90));
});

test('battering ram: the central body hurts a nose all the same', () => {
  const { w, s, t } = pair('scrap_krusha', ['ram']);
  t.x = 2000;
  s.x = -600; s.y = 0; s.vx = 400;
  run(w, 1.5);
  assert.ok(s.crew < s.cfg.crew);
});

test('battering ram: it adds to a ship\'s own ramming buff, and leaves other buffs on', () => {
  const buff = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;
  const hit = (cfg: ShipConfig, ...ids: string[]) => {
    const { w, s, t } = pair(cfg, ids);
    s.x = -100; w.useAbility(s, 'secondary');
    s.vx = 300;
    run(w, 1);
    return [t.cfg.crew - t.crew, !!s.buff];
  };
  const [plain] = hit(buff);
  assert.deepEqual(hit(buff, 'ram'), [(plain as number) + gearOf('ram').ram!.damage, false]);
  const other = withAbility(buff.id, 'secondary', { ramDamage: 0, duration: 9 });
  assert.equal(hit(other, 'ram')[1], true);
});

test('a fight with every one of them comes out the same from a saved world', () => {
  const { w } = pair('talon_interceptor', ['split', 'bank', 'mines', 'exhaust', 'ram']);
  const keys = [{ thrust: true, primary: true, secondary: true, left: true }];
  run(w, 1.5, keys);
  const copy = new World(w.game, w.ships.map((s) => s.cfg), { seed: 2 });
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  for (const x of [w, copy]) run(x, 1.5, keys);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.deepEqual(copy.ships[0].gear, w.ships[0].gear);
});
