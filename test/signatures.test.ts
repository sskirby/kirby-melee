// The rules that only signatures of the campaign's blueprints use (config/campaign.json signatures), in the fight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { withChange } from '../src/improvements.ts';
import { AIPilot } from '../src/ai.ts';
import { spawnProjectile } from '../src/sim/projectiles.ts';
import { ability, readJson, shipById } from './helpers.ts';
import { byId, duel, run, weightless, withAbility } from './arena.ts';
import type { World } from '../src/sim.ts';
import type { Projectile, Ship } from '../src/entities.ts';

const { campaign: { signatures }, ships } = await loadConfig(readJson);
/** This ship with its signature. */
const signed = (id: string) => withChange(shipById(ships, id), signatures.find((s) => s.ship === id)!.change);
/** Both kinds of the ship: as it is, and with its signature. */
const both = <T>(id: string, played: (cfg: ReturnType<typeof signed>) => T): [T, T] => [played(byId(id)), played(signed(id))];

/** A shot of the ship's, from here with this speed, that nothing steers. */
const shot = (w: World, s: Ship, slot: 'primary' | 'secondary', at: Partial<Projectile>): Projectile =>
  Object.assign(spawnProjectile(w, s, { x: 0, y: 0, angle: s.angle, ab: ability(s.cfg, slot, 'projectile') }), { homing: null, ...at });

test('Rock drill: a torpedo flies through every asteroid in its way, hits each once, and stops at the enemy', () => {
  const [plain, drill] = both('talon_interceptor', (aCfg) => {
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
    t.x = 700;
    const rocks = [150, 300].map((x) => w.spawnAsteroid({ x, y: 400, r: 40, vx: 0, vy: 0 })), hp = rocks.map((r) => (r.hp = 50));
    shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
    run(w, 2.5);
    return { rocks: rocks.map((r, i) => hp[i] - r.hp), hurt: t.cfg.crew - t.crew, left: w.projectiles.length };
  });
  assert.deepEqual([plain, drill], [{ rocks: [5, 0], hurt: 0, left: 0 }, { rocks: [5, 5], hurt: 5, left: 0 }]);
});

test('Thick plasma: a torpedo takes two hits to shoot down, by shots or by beams, and a blast still takes it at once', () => {
  const [plain, thick] = both('zealot_lantern', (aCfg) => {
    const alive = (foe: string, hit: (w: World, t: Ship, p: Projectile) => void) => {
      const { w, s, t } = duel('zealot_lantern', foe, { aCfg, rules: weightless });
      t.x = 900; s.y = 900; t.angle = Math.PI as Ship['angle'];
      const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 }), flies: boolean[] = [];
      for (let i = 0; i < 2; i++) {
        const there = p.alive;
        hit(w, t, p);
        run(w, 0.3);
        flies.push(p.alive);
        assert.ok(!there || w.projectiles.every((q) => q === p), 'whatever hit it is used up');
      }
      return flies;
    };
    const bolt = (w: World, t: Ship, p: Projectile) => shot(w, t, 'primary', { x: p.x + 60, y: 400, vx: -400, vy: 0 });
    const beam = (w: World, t: Ship, p: Projectile) => { t.x = p.x + 100; w.step([{}, { primary: true }]); };
    const bomb = (w: World, t: Ship, p: Projectile) => shot(w, t, 'secondary', { x: p.x + 60, y: 400, vx: 0, vy: 0, lifetime: 0.05 });
    return { bolt: alive('talon_interceptor', bolt), beam: alive('golden_improbability', beam), bomb: alive('nova_ascendant', bomb) };
  });
  assert.deepEqual(plain, { bolt: [false, false], beam: [false, false], bomb: [false, false] });
  assert.deepEqual(thick, { bolt: [true, false], beam: [true, false], bomb: [false, false] });
});

test('Crossed wires: the gun swaps left and right and the two abilities, for as long as it lasts', () => {
  const [plain, crossed] = both('golden_improbability', (aCfg) => {
    const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg, rules: weightless });
    t.angle = (Math.PI / 2) as Ship['angle'];
    w.step([{ primary: true }, {}]);
    const angle = t.angle;
    w.step([{}, { left: true, primary: true }]);
    const looks = w.projectiles.map((p) => p.look), turned = Math.sign(t.angle - angle);
    run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
    w.projectiles.length = 0;
    w.step([{}, { primary: true }]);
    return { looks, turned, after: w.projectiles.map((p) => p.look) };
  });
  assert.deepEqual([plain, crossed], [{ looks: ['bolt'], turned: -1, after: ['bolt'] }, { looks: ['missile'], turned: -1, after: ['bolt'] }]);
});

test('a shot held in flight is let go of when its key means something else, and the other key that is down fires one, not one after another', () => {
  const { w, s, t } = duel('psion_arbiter', 'golden_improbability', { rules: weightless });
  t.x = 900;
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  s.status.scramble = 5;
  run(w, 0.1, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 0, 'it has opened');
  s.energy = s.cfg.energy.max;
  run(w, 1.5, [{ primary: true }]);
  assert.equal(w.projectiles.length, 1);
});

test('Deep cloak: beams go through the cloaked ship, held ones too, and shots hit it', () => {
  const [plain, deep] = both('kharr_raptor', (bCfg) => ['golden_improbability', 'zealot_lantern'].map((id) => {
    const slot = id === 'zealot_lantern' ? 'secondary' : 'primary', { w, t } = duel(id, 'kharr_raptor', { bCfg, rules: weightless });
    t.cloak = 5;
    run(w, 0.5, [{ [slot]: true }]);
    return [t.crew < t.cfg.crew, t.cloak > 0];
  }));
  assert.deepEqual([plain, deep], [[[true, false], [true, false]], [[false, true], [false, true]]]);
  const { w, s, t } = duel('talon_interceptor', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  t.cloak = 5;
  shot(w, s, 'primary', { x: 200, y: 400, vx: 400, vy: 0 });
  run(w, 0.3);
  assert.deepEqual([t.crew, t.cloak], [t.cfg.crew - 1, 0]);
  t.crew = t.cfg.crew;
  const lance = duel('golden_improbability', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  run(lance.w, 0.1, [{ primary: true }]);
  assert.ok(lance.t.crew < lance.t.cfg.crew, 'once it is seen they hit it');
});

test('Jammed helm: a ship with boarders aboard turns and speeds up half as fast, however many there are, until they go', () => {
  const [plain, jammed] = both('ravager_hulk', (aCfg) => {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg, rules: weightless });
    t.crew = t.crewMax = 1000;
    /** How far it turns, and what it gains, in a tenth of a second. */
    const helm = () => { t.vx = t.vy = 0; const from = t.angle = 0 as Ship['angle']; run(w, 0.1, [{}, { left: true, thrust: true }]); return [t.angle - from, Math.hypot(t.vx, t.vy)]; };
    const free = helm();
    s.x = t.x - s.r - t.r - 40;
    run(w, 2, [{ secondary: true }]);
    assert.equal(w.drones.filter((d) => d.attached === t).length > 1, true, 'more than one is aboard');
    const aboard = helm();
    w.drones.length = 0;
    const after = helm();
    return [aboard, after].map((now) => now.map((v, i) => Number((v / free[i]).toFixed(2))));
  });
  assert.deepEqual([plain, jammed], [[[1, 1], [1, 1]], [[0.5, 0.5], [1, 1]]]);
});

test('Kamikaze: the enemy ship that it dies ramming takes 8 more, and nobody does if it lives, dies otherwise, or hits a friend', () => {
  const crash = (aCfg: ReturnType<typeof signed>, crew: number, { shield = 0, side = 1 } = {}) => {
    const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { crew, x: t.x - s.r - t.r - 5, vx: 400 });
    Object.assign(t, { shield, side });
    run(w, 0.1);
    return [s.alive, t.cfg.crew - t.crew];
  };
  const [plain, kamikaze] = both('iron_swarm', (cfg) => crash(cfg, 1));
  assert.deepEqual([plain, kamikaze], [[false, 2], [false, 10]]);
  assert.deepEqual(crash(signed('iron_swarm'), 8), [true, 2]);
  assert.deepEqual(crash(signed('iron_swarm'), 1, { shield: 5 }), [false, 0]);
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg: signed('iron_swarm'), rules: weightless });
  w.damageShip(s, 99);
  run(w, 0.1);
  assert.deepEqual([s.alive, t.crew], [false, t.cfg.crew]);
});

test('the computer flies its last few of a crew into the enemy with Kamikaze, and not with more left or behind a shield', () => {
  const charges = (crew: number, shield = 0, aCfg = signed('iron_swarm')) => {
    const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { crew }); Object.assign(t, { x: 380, shield });
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([charges(2), charges(8), charges(2, 5), charges(2, 0, byId('iron_swarm'))], [true, false, false, false]);
});

test('the computer cloaks from a beam with Deep cloak, and nobody wastes a beam on what it goes through', () => {
  const cloaks = (bCfg: ReturnType<typeof signed>) => {
    const { w, t } = duel('golden_improbability', 'kharr_raptor', { bCfg, rules: weightless });
    return !!new AIPilot(w, t).update().secondary;
  };
  assert.deepEqual(both('kharr_raptor', cloaks), [false, true]);
  const fires = (bCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('golden_improbability', 'kharr_raptor', { bCfg, rules: weightless });
    t.x = 110; t.cloak = 5;
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('kharr_raptor', fires), [true, false]);
});

test('a setting of these that is left out changes nothing', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { aCfg: withAbility('talon_interceptor', 'secondary', {}) });
  const p = shot(w, s, 'secondary', {});
  assert.deepEqual([p.piercesRocks, p.hitPoints, p.hits, s.helm], [false, 1, null, 1]);
});
