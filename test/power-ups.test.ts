// Power-ups (src/sim/power-ups.ts): when and where they come, who gets them, what they do, and that the
// computer pilot goes for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, type SimEvent } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { radians } from '../src/angles.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { spawnPowerUp } from '../src/sim/power-ups.ts';
import { byId, calm, config, duel, game, oneBody, run, still, weightless } from './arena.ts';
import type { GameConfig, PowerUpKind } from '../src/types.ts';

/** `rules` with power-ups on. */
const withPowerUps = (rules: GameConfig, patch: Partial<GameConfig['powerUps']> = {}): GameConfig => ({ ...rules, powerUps: { ...config.powerUps, ...patch } });
const cfg = config.powerUps;
/** The shipped kind that has this effect. */
const kind = (effect: keyof PowerUpKind): PowerUpKind => cfg.kinds.find((k) => k[effect])!;

/** Two ships with nothing pulling at them, and a power-up of this kind, all there, touching the first. */
function handed(what: PowerUpKind, a = 'red_marlin') {
  const { w, s, t } = duel(a, 'bastion_carrier', { rules: weightless });
  const p = spawnPowerUp(w, what)!;
  p.presence = undefined;
  Object.assign(p, { x: s.x + s.r + p.r - 1, y: s.y, vx: 0, vy: 0 });
  return { w, s, t, p };
}

test('one at a time comes, after the wait the config gives, near the central body and about as far from both ships', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const w = new World(withPowerUps(still), [byId('red_marlin'), byId('bastion_carrier')], { seed });
    const hold = w.ships.map((s) => ({ x: s.x, y: s.y }));
    const seen: { type: string; phase: string; at: number }[] = [];
    let arrived: number | null = null;
    while (w.time < 40) {
      w.step();
      w.ships.forEach((s, i) => Object.assign(s, hold[i], { vx: 0, vy: 0 }));
      assert.ok(w.powerUps.length <= 1);
      for (const e of w.drainEvents()) if (e.type === 'powerUp') {
        seen.push({ type: e.type, phase: e.phase, at: w.time });
        if (e.phase !== 'arriving') continue;
        const [p] = w.powerUps, far = w.arena.distance(p, w.centralBody) / w.centralBody.r;
        assert.ok(far > cfg.orbitRadii[0] - 0.1 && far < cfg.orbitRadii[1] + 0.1, `${far} radii out`);
        const [a, b] = w.ships.map((s) => w.arena.distance(s, p));
        assert.ok(Math.abs(a - b) < 60, `${a} from one and ${b} from the other`);
      }
      if (arrived === null && w.powerUps[0]) arrived = w.time;
    }
    assert.ok(arrived! >= cfg.interval[0] && arrived! <= cfg.interval[1] + 0.1, `${arrived}`);
    assert.deepEqual(seen.slice(0, 3).map((e) => e.phase), ['arriving', 'gone', 'arriving']);
    assert.ok(Math.abs(seen[1].at - seen[0].at - cfg.arrivalSeconds - cfg.lifetime) < 0.1, 'it stays as long as the config says');
    const wait = seen[2].at - seen[1].at;
    assert.ok(wait >= cfg.interval[0] && wait <= cfg.interval[1] + 0.1, `${wait}`);
  }
});

test('left alone it circles the central body inside the slingshot zone, whatever the body', () => {
  for (const type of ['terran', 'star', 'blackHole']) for (const size of config.variety.centralBodyRadiusMultiplier) {
    // (Its hazards are left out: a jet does throw it out.)
    const rules = oneBody({ ...calm, variety: config.variety, centralBody: { ...calm.centralBody, solarFlares: undefined, ionJets: undefined } }, type);
    rules.variety = { ...rules.variety, centralBodyRadiusMultiplier: [size, size] };
    const w = new World(rules, [byId('red_marlin'), byId('bastion_carrier')], { seed: 3 });
    const p = spawnPowerUp(w, kind('crewShare'))!;
    w.ships.forEach((s) => { s.invuln = 99; });
    for (let i = 0; i < (cfg.arrivalSeconds + cfg.lifetime - 0.1) / w.dt; i++) {
      w.ships.forEach((s, n) => Object.assign(s, { x: n ? 1500 : -1500, y: 1000, vx: 0, vy: 0 }));
      w.step();
      const far = w.arena.distance(p, w.centralBody) / w.centralBody.r;
      assert.ok(p.alive && far > 2.5 && far < 4.6, `${far} radii from a ${type} of size ${size}`);
    }
  }
});

test('nobody can take one that is still arriving; then the first ship to touch it has it, and it is gone', () => {
  const { w, s, p } = handed(kind('crewShare'));
  s.crew = 5;
  p.presence = 0;
  const events: SimEvent[] = [];
  const go = (seconds: number) => { run(w, seconds); events.push(...w.drainEvents().filter((e) => e.type === 'powerUp')); };
  go(cfg.arrivalSeconds - 0.05);
  assert.equal(s.crew, 5);
  go(0.1);
  assert.equal(s.crew, 5 + Math.round(14 * 0.25));
  assert.deepEqual(w.powerUps, []);
  assert.deepEqual(events.map((e) => e.type === 'powerUp' && [e.phase, 'id' in e && e.id]), [['arriving', false], ['taken', s.id]]);
});

test('when both ships touch it, the nearer has it, whichever player that is', () => {
  for (const nearer of [0, 1]) {
    const { w, p } = handed(kind('damageMultiplier'));
    w.ships.forEach((s, i) => Object.assign(s, { x: p.x + (i ? 1 : -1) * (s.r + p.r - (i === nearer ? 10 : 2)), y: p.y }));
    w.step();
    assert.deepEqual(w.ships.map((s) => !!s.boost), [nearer === 0, nearer === 1]);
  }
});

test('crew never passes what the ship can hold', () => {
  const { w, s } = handed(kind('crewShare'));
  s.crew = s.crewMax - 1;
  w.step();
  assert.equal(s.crew, s.crewMax);
});

test('a power cell fills the battery, which then refills twice as fast for as long as it says', () => {
  const what = kind('energyShare'), { w, s } = handed(what);
  s.energy = 1;
  w.step();
  assert.equal(s.energy, s.cfg.energy.max);
  s.energy = 0;
  run(w, 1);
  assert.ok(Math.abs(s.energy - 2 * s.cfg.energy.regenPerSecond) < 0.1, `${s.energy}`);
  run(w, what.seconds!);
  assert.equal(s.boost, null);
  s.energy = 0;
  run(w, 1);
  assert.ok(Math.abs(s.energy - s.cfg.energy.regenPerSecond) < 0.1, `${s.energy}`);
});

test('a shield stops damage until it runs out, and never cuts short a longer one', () => {
  const what = kind('shieldSeconds'), { w, s } = handed(what), full = s.crew;
  w.step();
  w.damageShip(s, 5);
  assert.equal(s.crew, full);
  run(w, what.shieldSeconds! + 0.05);
  w.damageShip(s, 5);
  assert.equal(s.crew, full - 5);
  const other = handed(what);
  other.s.shield = 60;
  other.w.step();
  assert.ok(other.s.shield > 59);
});

test('double damage doubles shots and held beams', () => {
  const what = kind('damageMultiplier');
  const fired = (boosted: boolean) => {
    const { w, s } = duel('red_marlin', 'bastion_carrier', { rules: weightless });
    if (boosted) s.boost = { what, t: 5, duration: 5 };
    w.useAbility(s, 'primary');
    return w.projectiles.reduce((sum, p) => sum + p.damage, 0);
  };
  assert.ok(fired(false) > 0);
  assert.equal(fired(true), 2 * fired(false));
  const burnt = (boosted: boolean) => {
    const { w, s, t } = duel('zealot_lantern', 'bastion_carrier', { rules: weightless });
    if (boosted) s.boost = { what, t: 5, duration: 5 };
    const slot = s.cfg.primary!.type === 'channel' ? 'primary' : 'secondary';
    run(w, 1, [{ [slot]: true }]);
    return t.crewMax - t.crew;
  };
  assert.ok(burnt(false) > 0);
  assert.ok(Math.abs(burnt(true) - 2 * burnt(false)) <= 1, `${burnt(true)} against ${burnt(false)}`);
});

test('overdrive makes a ship faster and quicker to turn, on top of a buff of its own', () => {
  const what = kind('thrustMultiplier'), { w, s } = handed(what);
  w.step();
  Object.assign(s, { x: 0, y: 1200 }); // clear of the slingshot zone
  run(w, 2, [{ thrust: true }]);
  assert.ok(Math.abs(Math.hypot(s.vx, s.vy) - s.cfg.maxSpeed * what.maxSpeedMultiplier!) < 1);
});

test('once a ship is lost, no more come', () => {
  const w = new World(withPowerUps(weightless, { interval: [1, 1] }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  run(w, 2.4);
  assert.deepEqual(w.powerUps, []);
});

test('turned off, or with no kind to give, none come', () => {
  for (const patch of [{ enabled: false }, { kinds: [] }, { kinds: cfg.kinds.map((k) => ({ ...k, weight: 0 })) }]) {
    const w = new World(withPowerUps(weightless, { interval: [0, 0], ...patch }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 1 });
    run(w, 1);
    assert.deepEqual(w.powerUps, []);
  }
});

test('a world saved with a power-up in it, and one at work on a ship, goes on the same on the other side', () => {
  const make = () => new World(withPowerUps(game, { interval: [0, 0], arrivalSeconds: 0.5 }), [byId('red_marlin'), byId('bastion_carrier')], { seed: 4 });
  const a = make(), b = make();
  run(a, 0.3);
  a.ships[1].boost = { what: a.game.powerUps.kinds[1], t: 3, duration: 8 };
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  assert.equal(b.powerUps[0].what, b.game.powerUps.kinds.find((k) => k.name === a.powerUps[0].what.name), 'it is the other side\'s own config');
  for (let i = 0; i < 4 / a.dt; i++) { a.step(); b.step(); }
  assert.equal(hashWorld(a), hashWorld(b));
  // And the two sides notice when they disagree about one.
  if (!a.powerUps[0]) spawnPowerUp(a);
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  b.powerUps[0].t -= 0.1;
  assert.notEqual(hashWorld(a), hashWorld(b));
});

test('the computer pilot fetches one it can use, but not in vain', () => {
  /** The pilot at rest beside the central body, facing up, with the enemy far off and a power-up 250 to its right. */
  const scene = (what: PowerUpKind, setup: (w: World) => void = () => {}) => {
    const w = new World(withPowerUps(weightless), [byId('red_marlin'), byId('bastion_carrier')], { seed: 2 }), [s, t] = w.ships;
    Object.assign(s, { x: 0, y: 700, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
    Object.assign(t, { x: -1200, y: 700, vx: 0, vy: 0 });
    const p = spawnPowerUp(w, what)!;
    Object.assign(p, { x: 250, y: 700, vx: 0, vy: 0, presence: undefined });
    setup(w);
    return new AIPilot(w, s).think();
  };
  assert.ok(scene(kind('damageMultiplier')).right, 'it turns to the power-up, not to the enemy');
  assert.ok(scene(kind('crewShare')).left, 'not for crew with a full ship');
  assert.ok(scene(kind('crewShare'), (w) => { w.ships[0].crew = 4; }).right);
  assert.ok(scene(kind('damageMultiplier'), (w) => { w.powerUps[0].t = 0.2; }).left, 'not for one that will be gone');
  assert.ok(scene(kind('damageMultiplier'), (w) => { Object.assign(w.ships[1], { x: 330 }); w.powerUps[0].x = 260; w.ships[0].x = -300; }).right);
  assert.ok(scene(kind('damageMultiplier'), (w) => { w.powerUps[0].presence = 0; }).left, 'nor to wait beside one that is still arriving');
});

test('computer pilots take most of their power-ups on purpose, and seldom fall in doing it', () => {
  let taken = 0, fell = 0;
  const rules = withPowerUps(game);
  for (let seed = 1; seed <= 24; seed++) {
    const w = new World(rules, [byId('red_marlin'), byId('tomb_scythe')], { seed });
    const pilots = w.ships.map((s) => new AIPilot(w, s));
    while (!w.over && w.time < 60) {
      w.step(pilots.map((p) => p.update()));
      for (const e of w.drainEvents()) if (e.type === 'powerUp' && e.phase === 'taken') taken++;
    }
    fell += w.ships.filter((s) => s.crashedInto?.what === 'centralBody').length;
  }
  assert.ok(taken >= 15, `${taken} taken`);
  assert.ok(fell <= 3, `${fell} fell`);
});
