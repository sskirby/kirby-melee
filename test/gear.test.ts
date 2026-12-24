// What the gauntlet's upgrades build into a ship that changes how it plays (src/sim/gear.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel, hold, run, ships, weightless, withAbility } from './arena.ts';
import { ability, readJson } from './helpers.ts';
import { loadConfig } from '../src/config.ts';
import { withUpgrade } from '../src/gauntlet.ts';
import { fromDegrees, normAngle, radians, toDegrees } from '../src/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World, type Drone } from '../src/sim.ts';
import { scorch } from '../src/sim/fields.ts';
import { layMine } from '../src/sim/gear.ts';
import { ricochet } from '../src/sim/projectiles.ts';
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

test('split shot: every other volley of the main gun sends a shot out either side as well', () => {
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

test('bank shot: mines, storms, gravity wells and bombs that appear at the enemy do not bank', () => {
  for (const id of ['mire_leech', 'psion_arbiter', 'singularity_frigate', 'ragnarok_ark']) {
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

/** How the extra shots of a ship's first volley leave: degrees off the nose, smallest first. */
const extras = (w: World) => w.projectiles.filter((p) => p.extra).map((p) => Math.round(toDegrees(normAngle(radians(p.angle - w.ships[0].angle))))).sort((a, b) => a - b);

test('split shot: the extra shots leave outside a fan, or either side of the nose if the gun fires all round', () => {
  const { angle } = gearOf('split').splitShot!;
  const fan = pair(withAbility('talon_interceptor', 'primary', { spread: 40, count: 3 }), ['split']);
  fan.w.useAbility(fan.s, 'primary');
  assert.deepEqual(extras(fan.w), [-20 - angle, 20 + angle]);
  const ring = pair('bastion_carrier', ['split']);
  ring.w.useAbility(ring.s, 'primary');
  assert.deepEqual(extras(ring.w), [-angle, angle]);
});

test('split shot: the extra shots of a charged gun are as big and strong as the rest', () => {
  const { w, s } = pair('red_marlin', ['split']);
  for (let i = 0; i < 4 / w.dt && !w.projectiles.length; i++) w.step(i < 1 / w.dt ? FIRE : []);
  assert.equal(w.projectiles.length, 3);
  const plain = duel('red_marlin', 'bastion_carrier', { rules: weightless });
  plain.w.step(FIRE); for (let i = 0; i < 1 / w.dt && !plain.w.projectiles.length; i++) plain.w.step([]);
  assert.ok(w.projectiles[0].damage > plain.w.projectiles[0].damage, 'charged');
  for (const p of w.projectiles) assert.deepEqual([p.damage, p.r, p.mult], [w.projectiles[0].damage, w.projectiles[0].r, w.projectiles[0].mult]);
  assert.ok(s.alive);
});

test('split shot: only the main gun splits', () => {
  const { w, s } = pair('talon_interceptor', ['split']);
  w.useAbility(s, 'secondary');
  assert.equal(w.projectiles.length, 1);
});

test('split shot: only a caught disc of the ship\'s own gives energy back, not the extra ones', () => {
  const back = (...ids: string[]) => {
    const { w, s } = pair('grid_lightjet', ids);
    w.ships[1].x = -2000; w.ships[1].y = -900;
    s.energy = 10;
    w.useAbility(s, 'primary');
    const paid = s.energy;
    let caught = 0, got = 0;
    for (let i = 0; i < 6 / w.dt; i++) {
      const was = s.energy;
      w.step([]);
      const n = w.drainEvents().filter((e) => e.type === 'catch').length;
      if (n) { caught += n; got += Math.round(s.energy - was); }
    }
    assert.ok(paid < 10);
    return [caught, got];
  };
  const [one, refund] = back();
  assert.equal(one, 1);
  assert.deepEqual(back('split'), [3, refund]);
});

test('split shot: more knives than the circle has places each get one of their own', () => {
  const { w, s, t } = pair('polite_disagreement', ['split']);
  t.x = 2000; t.y = -900;
  hold(w, 9, FIRE, t);
  s.energy = s.cfg.energy.max;
  const most = ability(s.cfg, 'primary', 'projectile').maxActive!, knives = w.projectiles.filter((p) => p.orbit && !p.launched);
  assert.ok(knives.length > most, `${knives.length}`);
  for (const p of knives) for (const q of knives) assert.ok(p === q || w.arena.distance(p, q) > p.r, 'on top of each other');
  assert.equal(knives.filter((p) => !p.extra).length, most);
});

/** The ship flies nowhere, with a rock 200 ahead of it and the enemy at (x, y). */
function atRock(ship: ShipConfig | string, ids: string[], x: number, y: number, rockAt = { x: 200, y: 400, r: 30 }) {
  const { w, s, t } = pair(ship, ids);
  const rock = w.spawnAsteroid(at(rockAt.x, rockAt.y, rockAt.r));
  rock.hp = rock.maxHp = 1e6;
  t.x = x; t.y = y;
  return { w, s, t, rock };
}

test('bank shot: a shot that has bounced doesn\'t hurt the ship that fired it', () => {
  for (const [ship, x] of [['starwing_brawler', 500], ['starwing_brawler', -500], ['torch_corvette', -500]] as const) { // hidden behind the rock, or behind the ship
    const { w, s, t, rock } = atRock(ship, ['bank'], x, 400);
    hold(w, 2, ship === 'torch_corvette' ? SPECIAL : FIRE, s, t, rock);
    assert.equal(s.crew, s.cfg.crew, `${ship}, the enemy at ${x}`);
  }
});

test('bank shot: what goes through rocks still does, and a bomb made to break them does that', () => {
  const lost = (ship: string, slot: 'primary' | 'secondary', ...ids: string[]) => {
    const { w, s, t, rock } = atRock(ship, ids, 350, 400);
    w.useAbility(s, slot);
    const { crew } = t;
    hold(w, 1, [], s, t);
    return [crew - t.crew, rock.alive];
  };
  for (const [ship, slot] of [['teardrop_probe', 'primary'], ['formic_breaker', 'secondary']] as const) {
    const plain = lost(ship, slot);
    assert.ok((plain[0] as number) > 0, ship);
    assert.deepEqual(lost(ship, slot, 'bank'), plain, ship);
  }
});

test('bank shot: a needle that goes through rocks does bounce off the central body', () => {
  const { w, s, t } = pair('teardrop_probe', ['bank']);
  s.x = -400; s.y = 0; t.x = -300; t.y = 300;
  const { crew } = t;
  w.useAbility(s, 'primary');
  hold(w, 1.5, [], s, t);
  assert.ok(t.crew < crew);
});

test('bank shot: a knife bounces once it is thrown, not from its circle, and strikes for no longer than others', () => {
  const { w, s, t } = pair('polite_disagreement', ['bank']);
  t.x = 2000; t.y = -900;
  w.useAbility(s, 'primary');
  w.step([]);
  const [knife] = w.projectiles, { x, y } = knife;
  const rock = w.spawnAsteroid(at(x, y, 15));
  rock.hp = rock.maxHp = 1e6;
  run(w, 0.2);
  assert.ok(!knife.alive);
  assert.equal(rock.maxHp - rock.hp, knife.damage);

  s.cd.primary = 0;
  w.useAbility(s, 'primary');
  const strike = w.projectiles[0];
  strike.launched = true;
  strike.age = strike.lifetime - 1;
  const { age } = strike;
  ricochet(w, strike, rock);
  assert.deepEqual([strike.banks, strike.age], [1, age]);
});

test('bank shot: any other shot has all its time again', () => {
  const { w, s, rock } = atRock('talon_interceptor', ['bank'], 100, 700);
  w.useAbility(s, 'primary');
  const [p] = w.projectiles;
  p.age = p.lifetime * 0.9;
  ricochet(w, p, rock);
  assert.equal(p.age, 0);
});

test('bank shot: shots and beams turn on a decoy that looks nearer than the ship', () => {
  for (const ship of ['talon_interceptor', 'concord_explorer']) {
    const { w, s, t } = pair(ship, ['bank'], 'red_marlin');
    const rock = w.spawnAsteroid(at(200, 400, 30));
    rock.hp = rock.maxHp = 1e6;
    t.x = 100; t.y = 800;
    w.useAbility(t, 'secondary');
    const [decoy] = w.drones;
    decoy.x = 100; decoy.y = 250; decoy.crew = 99;
    const { crew } = t;
    hold(w, 0.6, FIRE, s, t, rock, decoy);
    assert.ok(decoy.crew < 99, `${ship}: the decoy is hit`);
    assert.equal(t.crew, crew);
  }
});

test('bank shot: beams bounce off the central body too, but once, and held ones not at all', () => {
  const beams = (ship: ShipConfig | string, place: (w: World) => void) => {
    const { w, s, t } = pair(ship, ['bank']);
    s.x = -400; s.y = 0; t.x = -300; t.y = 300;
    place(w);
    const { crew } = t;
    w.step(FIRE);
    return { bounced: w.drainEvents().filter((e) => e.type === 'beam' && e.arc).length, lost: crew - t.crew };
  };
  const off = beams('concord_explorer', () => {});
  assert.equal(off.bounced, 1);
  assert.ok(off.lost > 0);
  // A rock on the way from the body to the enemy: that is where it ends.
  const twice = beams('concord_explorer', (w) => { const body = w.centralBody.r, r = w.spawnAsteroid(at((-body - 300) / 2, 150, 30)); r.hp = 1e6; });
  assert.deepEqual(twice, { bounced: 1, lost: 0 });
  const { w, s, t } = pair('zealot_lantern', ['bank']);
  s.x = -400; s.y = 0; t.x = -300; t.y = 300;
  hold(w, 1, SPECIAL, s, t);
  assert.equal(t.crew, t.cfg.crew);
});

test('bank shot: a beam that goes through the enemy and bounces hits it once', () => {
  const lost = (...ids: string[]) => {
    const { w, s, t } = pair('fold_navigator', ids);
    s.x = -500; s.y = 0; t.x = -300; t.y = 0;
    const { crew } = t;
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.ok(lost() > 0);
  assert.equal(lost('bank'), lost());
});

test('bank shot: a sweeping beam goes on bouncing off a rock for as long as it is on it', () => {
  const { w, s, t, rock } = atRock('umbral_weaver', ['bank'], 150, 750, { x: 200, y: 400, r: 60 });
  let bounced = 0;
  for (let i = 0; i < 2 / w.dt; i++) {
    hold(w, w.dt, i ? [] : FIRE, s, t, rock);
    bounced += w.drainEvents().filter((e) => e.type === 'beam' && e.arc).length;
  }
  assert.ok(bounced > 5, `${bounced}`);
});

test('mine layer: with no room for a mine at the central body, none is laid, and none is lost', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines']);
  t.x = 2000; t.y = -900;
  s.x = w.centralBody.r + s.r + 5; s.y = 0; s.angle = fromDegrees(0);
  layMine(w, s);
  assert.deepEqual([w.projectiles.length, s.gear!.mine], [0, 0]);
  s.x += 100;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
});

test('mine layer: a mine can be shot down', () => {
  const { w, s, t } = pair('tomb_scythe', ['mines'], 'concord_explorer');
  layMine(w, s);
  const [mine] = w.projectiles;
  s.y = -900;
  t.x = mine.x - 300; t.y = mine.y; t.angle = fromDegrees(0);
  for (let i = 0; i < 1 / w.dt; i++) w.step([{}, { primary: true }]);
  assert.ok(!mine.alive);
  assert.equal(t.crew, t.cfg.crew);
});

test('hot exhaust: bits of fire come so far apart, and each burns a drone once', () => {
  const { w, s, t } = pair('talon_interceptor', ['exhaust']);
  t.x = 2000; t.y = -900;
  run(w, 1, THRUST);
  const { every, damage } = gearOf('exhaust').hotExhaust!;
  assert.equal(w.zones.length, Math.ceil(1 / every - 1e-6));
  const [z] = w.zones, crew = 50;
  const d = { kind: 'drone', id: w.nextId++, owner: t, x: z.x, y: z.y, vx: 0, vy: 0, r: 7, crew, alive: true } as unknown as Drone; // (only what fire reads)
  w.drones.push(d);
  for (let i = 0; i < 20; i++) scorch(w, z);
  assert.equal(crew - d.crew, damage);
  assert.ok(s.alive);
});

test('hot exhaust: a light wall laid with the fire hurts as much as without it', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = pair('grid_lightjet', ids, 'kharr_raptor');
    t.x = 0; t.y = -900;
    run(w, 1.5, [{ thrust: true, secondary: true }]);
    const wall = w.walls.at(-4)!;
    t.x = wall.x; t.y = wall.y - 60; t.vx = 0; t.vy = 300;
    run(w, 0.5);
    return t.cfg.crew - t.crew;
  };
  assert.ok(lost() >= 3);
  assert.ok(lost('exhaust') > lost());
});

test('battering ram: not even another ship\'s ramming hurts the nose, but it does the side', () => {
  const rammer = ships.find((s) => s.secondary?.type === 'buff' && s.secondary.ramDamage)!;
  const lost = (off: number) => {
    const { w, s, t } = pair('talon_interceptor', ['ram'], rammer.id);
    w.useAbility(t, 'secondary');
    s.vx = 250; s.angle = fromDegrees(off);
    run(w, 1.5);
    assert.ok(!t.buff, 'it hit');
    return s.cfg.crew - s.crew;
  };
  assert.equal(lost(0), 0);
  assert.ok(lost(90) > 0);
});

test('bank shot: a bomb that has bounced spares its own ship in the blast too', () => {
  const lost = (rockX: number) => {
    const { w, s, t, rock } = atRock('nova_ascendant', ['bank'], -500, 400, { x: rockX, y: 400, r: 30 });
    w.useAbility(s, 'secondary');
    let blasts = 0;
    for (let i = 0; i < 5 / w.dt; i++) { hold(w, w.dt, [], s, t, rock); blasts += w.drainEvents().filter((e) => e.type === 'explosion').length; }
    assert.ok(blasts, 'it went off');
    return s.cfg.crew - s.crew;
  };
  for (const x of [200, 300, 400, 500]) assert.equal(lost(x), 0, `the rock at ${x}`);
});

test('bank shot: a chain beam hits a ship with its arc or its bounce, not both', () => {
  const lost = (...ids: string[]) => {
    const { w, t } = atRock('psion_arbiter', ids, 120, 530);
    const { crew } = t;
    w.step(FIRE);
    return crew - t.crew;
  };
  assert.ok(lost() > 0);
  assert.equal(lost('bank'), lost());
});
