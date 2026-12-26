// The rules that only signatures of the campaign's blueprints use (config/campaign.json signatures), in the fight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { withChange } from '../src/improvements.ts';
import { AIPilot } from '../src/ai.ts';
import { spawnProjectile } from '../src/sim/projectiles.ts';
import { ability, readJson, shipById } from './helpers.ts';
import { byId, duel, run, weightless, withAbility } from './arena.ts';
import { World } from '../src/sim.ts';
import { isPowered, useAbility } from '../src/sim/abilities.ts';
import { fireBeam } from '../src/sim/beams.ts';
import { damageShip } from '../src/sim/damage.ts';
import { paceOf } from '../src/sim/fields.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import type { Drone, Projectile, Ship } from '../src/entities.ts';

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

test('Rock drill: with Bank shot as well a torpedo bounces off the central body, not off rocks, and what bounces, comes back or blows up flies through rocks too', () => {
  const drilled = (patch: object) => {
    const plain = signed('talon_interceptor'), aCfg = { ...plain, secondary: { ...plain.secondary, ...patch } as typeof plain.secondary, ...('gear' in patch ? { gear: patch.gear as object } : {}) };
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
    t.x = 0; t.y = 1000;
    const rock = w.spawnAsteroid({ x: 150, y: 400, r: 40, vx: 0, vy: 0 });
    rock.hp = 50;
    const p = shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
    if ('gear' in patch) p.banks = 1;
    run(w, 0.6);
    return [p.alive, p.x > 200, rock.hp];
  };
  for (const patch of [{ gear: { bankShot: { bounces: 1 } } }, { bounces: 2 }, { returns: { after: 5 } }, { explode: { radius: 60, damage: 3 } }]) assert.deepEqual(drilled(patch), [true, true, 45], Object.keys(patch)[0]);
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

test('Thick plasma: a shot that is not used up hits a torpedo only once, however long they touch', () => {
  for (const foe of ['grid_lightjet', 'torch_corvette', 'bastion_carrier']) {
    const { w, s, t } = duel('zealot_lantern', foe, { aCfg: signed('zealot_lantern'), rules: weightless });
    s.y = 900; t.x = 900;
    const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 });
    shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
    run(w, 0.3);
    assert.deepEqual([p.alive, p.hitPoints], [true, 1], foe);
    shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
    run(w, 0.3);
    assert.equal(p.alive, false, foe);
  }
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

test('a key held from before a shutdown is not a new press after it, for one whose keys are swapped', () => {
  const { w, s } = duel('scrap_krusha', 'dominion_wedge', { rules: weightless });
  s.status.scramble = 9;
  w.step([{ primary: true }]);
  s.status.shutdown = 0.1;
  w.step([{ primary: true }]);
  assert.deepEqual(s.heldOver, { primary: false, secondary: true });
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
  assert.deepEqual(crash(signed('iron_swarm'), 1, { side: 0 }), [false, 2]);
  const swarm = signed('iron_swarm');
  assert.deepEqual(crash({ ...swarm, primary: { ...ability(swarm, 'secondary', 'buff'), kamikaze: 0 } }, 1), [false, 10], 'whichever of two buffs has it');
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg: signed('iron_swarm'), rules: weightless });
  w.damageShip(s, 99);
  run(w, 0.1);
  assert.deepEqual([s.alive, t.crew], [false, t.cfg.crew]);
});

test('Kamikaze: whoever is player 1, and only on the ship that the last knock was from', () => {
  const second = duel('dominion_wedge', 'iron_swarm', { bCfg: signed('iron_swarm'), rules: weightless });
  Object.assign(second.t, { crew: 1, x: second.s.r + second.t.r + 5, vx: -400 });
  run(second.w, 0.1);
  assert.deepEqual([second.t.alive, second.s.cfg.crew - second.s.crew], [false, 10]);
  const w = new World(weightless, [signed('iron_swarm'), byId('dominion_wedge'), byId('dominion_wedge')], { seed: 2, sides: [0, 1, 1] }), [s, ...wedges] = w.ships;
  Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, crew: 1 });
  wedges.forEach((t, i) => Object.assign(t, { x: (i ? -1 : 1) * (s.r + t.r - 2), y: 400, vx: i ? 200 : -200, vy: 0 }));
  w.step([]);
  assert.equal(s.alive, false);
  assert.equal(wedges.reduce((sum, t) => sum + t.cfg.crew - t.crew, 0) < 16, true, 'one of them takes it, not both');
});

test('the computer flies its last few of a crew into the enemy with Kamikaze, and not with more left or behind a shield', () => {
  const charges = (crew: number, them: Partial<Ship> = {}, { friend = false, reserves = 0, aCfg = signed('iron_swarm') } = {}) => {
    const w = new World(weightless, [aCfg, byId('dominion_wedge'), byId('talon_interceptor')], { seed: 2, sides: [0, 1, friend ? 0 : 1], reserves: [Array(reserves).fill(aCfg)] }), [s, t, o] = w.ships;
    Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, angle: 0, crew });
    Object.assign(t, { x: 380, y: 400, vx: 0, vy: 0, ...them });
    Object.assign(o, { x: 0, y: 1400, vx: 0, vy: 0 });
    if (!friend) o.alive = false;
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([charges(2), charges(8), charges(2, {}, { aCfg: byId('iron_swarm') })], [true, false, false]);
  assert.deepEqual([charges(2, { shield: 5 }), charges(2, { arriving: 1 })], [false, false], 'not at one that nothing hurts');
  assert.deepEqual([charges(2, {}, { friend: true }), charges(2, { crew: 8 }, { friend: true })], [false, true], 'with friends left, only if it takes them along');
  assert.equal(charges(2, {}, { reserves: 1 }), false, 'or with another ship of ours to come');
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

/** What the computer in this ship presses, with its battery full, at a cloaked Raptor right ahead: as it is, and with Deep cloak. */
const atCloaked = (id: string, slot: 'primary' | 'secondary', set: (at: ReturnType<typeof duel>) => void = () => {}, aCfg = byId(id)) => both('kharr_raptor', (bCfg) => {
  const at = duel(id, 'kharr_raptor', { aCfg, bCfg, rules: weightless });
  at.t.x = 110;
  set(at);
  at.t.cloak = 5;
  return !!new AIPilot(at.w, at.s).update()[slot];
});

test('the computer keeps its charged beam, its lightning and its held beam for when Deep cloak is over', () => {
  for (const seconds of [0.3, 3]) assert.equal(atCloaked('veiled_crescent', 'primary', ({ w, t }) => { t.cloak = 5; t.x = 600; run(w, seconds, [{ primary: true }]); t.x = 110; t.y = 400; })[1], true, `${seconds} s of charge`);
  assert.deepEqual(atCloaked('psion_arbiter', 'primary'), [true, false]);
  assert.deepEqual(atCloaked('zealot_lantern', 'secondary'), [true, false]);
});

test('the computer still shoots down shots, and lays a light wall, beside a ship in Deep cloak', () => {
  const bolt = ({ w, s, t }: ReturnType<typeof duel>) => { shot(w, t, 'primary', { x: s.x + s.r + 15, y: 400, vx: -400, vy: 0 }); };
  assert.deepEqual(atCloaked('nova_ascendant', 'primary', bolt), [true, true]);
  const wall = withAbility('grid_lightjet', 'secondary', { damagePerSecond: 1 });
  assert.deepEqual(atCloaked('grid_lightjet', 'secondary', ({ t }) => { t.x = -110; }, wall), [true, true]);
});

test('the computer does not count on a friend in Deep cloak to stop a beam', () => {
  const covered = both('kharr_raptor', (cover) => {
    const w = new World(weightless, [byId('golden_improbability'), byId('iron_swarm'), cover], { seed: 2, sides: [0, 1, 1] });
    w.ships.forEach((s, i) => Object.assign(s, { x: [0, 200, 100][i], y: 400, vx: 0, vy: 0, angle: 0 }));
    w.ships[2].cloak = 5;
    return !new AIPilot(w, w.ships[1]).beamOnMe();
  });
  assert.deepEqual(covered, [true, false]);
});

/** What a bolt of the enemy's that comes in from this many degrees off the nose takes from a Kestrel changed to Guardian mode, bolt after bolt. */
const bolts = (aCfg: ReturnType<typeof signed>, from: number, damage: number[], between: (s: Ship) => void = () => {}) => {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 900; s.angle = 1 as Ship['angle'];
  useAbility(w, s, 'secondary');
  return damage.map((amount) => {
    const crew = s.crew, a = s.angle + (from * Math.PI) / 180;
    shot(w, t, 'primary', { x: s.x + Math.cos(a) * 45, y: s.y + Math.sin(a) * 45, vx: -Math.cos(a) * 400, vy: -Math.sin(a) * 400, damage: amount });
    run(w, 0.15);
    between(s);
    return crew - s.crew;
  });
};

test('Guardian shield: it soaks up 3 damage from the front and the left, lets the rest through, and covers no other side', () => {
  const [plain, shielded] = both('variable_kestrel', (cfg) => [60, -20, 140, -40, 160].map((from) => bolts(cfg, from, [2, 2, 2])));
  assert.deepEqual(plain, Array(5).fill([2, 2, 2]));
  assert.deepEqual(shielded, [[0, 1, 2], [0, 1, 2], [0, 1, 2], [2, 2, 2], [2, 2, 2]]);
});

test('Guardian shield: it is whole again after a change to Fighter and back, and gone in Fighter mode', () => {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', { aCfg: signed('variable_kestrel'), rules: weightless });
  const hit = () => { const crew = s.crew; damageShip(w, s, 2, s.x, s.y + 10); return crew - s.crew; };
  const change = () => { s.cd.secondary = 0; s.energy = 20; useAbility(w, s, 'secondary'); };
  s.angle = 0 as Ship['angle'];
  const taken = [hit()];
  change(); taken.push(hit(), hit());
  change(); taken.push(hit());
  change(); taken.push(hit(), hit());
  assert.deepEqual(taken, [2, 0, 1, 2, 0, 1]);
});

test('Guardian shield: blasts and boarders get past it, and a siphon takes nothing through it', () => {
  const { w, s, t } = duel('variable_kestrel', 'mire_leech', { aCfg: signed('variable_kestrel'), rules: weightless });
  s.angle = 0 as Ship['angle'];
  useAbility(w, s, 'secondary');
  damageShip(w, s, 2);
  damageShip(w, s, 1, s.x, s.y + 10, null, undefined, true);
  assert.deepEqual([s.crew, s.sideShield], [s.cfg.crew - 3, 3]);
  Object.assign(t, { x: s.x, y: s.y + 60, angle: -Math.PI / 2, crew: 5 });
  const crew = s.crew;
  fireBeam(w, t, ability(t.cfg, 'primary', 'beam'), t.angle);
  assert.deepEqual([s.crew, t.crew, s.sideShield! < 3], [crew, 5, true]);
});

test('the computer changes there and back for a new side shield, if it has the energy', () => {
  const flips = (sideShield: number, energy: number) => {
    const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', { aCfg: signed('variable_kestrel'), rules: weightless });
    t.x = 200;
    useAbility(w, s, 'secondary');
    s.cd.secondary = 0; s.sideShield = sideShield; s.energy = energy;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([flips(0, 20), flips(1, 20), flips(0, 8)], [true, false, false]);
});

/** A Brawler with its signature that has just pivoted where it is, and an enemy far away. */
const torn = () => {
  const at = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
  at.t.y = 1500;
  useAbility(at.w, at.s, 'secondary');
  return at;
};

test('Tears: a pivot leaves a tear in which enemy ships, shots and drones move at 0.35 of their speed, and its own side at full speed', () => {
  const { w, s, t } = torn(), at = { x: s.x, y: s.y };
  s.y = -500;
  assert.equal(w.zones.length, 1);
  const theirs = shot(w, t, 'primary', { ...at, vx: 200, vy: 0 }), ours = shot(w, s, 'primary', { ...at, x: at.x + 1, vx: 0, vy: 200 });
  Object.assign(t, { ...at, x: at.x - 30, vx: 0, vy: 100 });
  run(w, 0.2);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 2, `${a} is not ${b}`);
  near(theirs.x - at.x, 200 * 0.2 * 0.35);
  near(ours.y - at.y, 200 * 0.2);
  near(t.y - at.y, 100 * 0.2 * 0.35);
  assert.deepEqual([theirs.vx, t.vy], [200, 100]); // (they are as fast as before once they are out)
  const drone = { kind: 'drone', owner: t, ...at, vx: 100, vy: 0 };
  assert.deepEqual([paceOf(w, drone as unknown as Drone), paceOf(w, { ...drone, owner: s } as unknown as Drone), paceOf(w, { ...drone, x: at.x + 111 } as unknown as Drone)], [0.35, 1, 1]);
});

test('Tears: with three open the oldest closes as another opens, and each lasts 8 seconds', () => {
  const { w, s } = torn();
  const ids = () => w.zones.map((z) => z.id), first = ids()[0];
  for (let i = 0; i < 3; i++) { run(w, 0.5); s.cd.secondary = 0; s.energy = 18; useAbility(w, s, 'secondary'); }
  run(w, 0.5);
  assert.deepEqual([ids().length, ids().includes(first)], [3, false]);
  run(w, 8);
  assert.deepEqual(ids(), []);
});

test('Tears: the computer leaves one as it flies at a near enemy, and not another in the same place', () => {
  const pivots = (closing: number, tear: boolean) => {
    const { w, s, t } = tear ? torn() : duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
    Object.assign(t, { x: s.x + 380, y: s.y, vx: 0, vy: 0 });
    s.vx = closing;
    s.cd.secondary = 0; s.energy = 18;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([pivots(100, false), pivots(0, false), pivots(100, true)], [true, false, false]);
});

/** A Bastion that has all its fighters out. */
const launched = (aCfg = signed('bastion_carrier'), foe = 'talon_interceptor') => {
  const at = duel('bastion_carrier', foe, { aCfg, rules: weightless });
  at.t.y = 1600;
  for (let i = 0; i < 2; i++) { at.s.cd.secondary = 0; at.s.energy = 36; useAbility(at.w, at.s, 'secondary'); }
  at.s.cd.secondary = 0;
  return at;
};

test('Fighter screen: with all its fighters out the launch key calls them back and sends them out again, for no energy', () => {
  const told = both('bastion_carrier', (cfg) => {
    const { w, s } = launched(cfg), energy = s.energy = 5;
    const press = (pressed: boolean) => { useAbility(w, s, 'secondary', pressed); return !!s.recalled; };
    return [press(false), press(true), press(false), press(true), w.drones.length === 4 && s.energy === energy, isPowered(w, s, 'secondary')];
  });
  assert.deepEqual(told, [[false, false, false, false, true, false], [false, true, true, false, true, true]]);
});

test('Fighter screen: with some of them lost the key launches more, with too little crew left it calls them back, and new ones go for the enemy', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  s.energy = 36;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [4, true]);
  w.drones.splice(0, 2);
  s.crew = 4; s.cd.secondary = 0;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
  s.recalled = true; s.crew = 30; s.energy = 36; w.drones.length = 0;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

test('Fighter screen: fighters called back stay with their ship and shoot down missiles that come for it', () => {
  const guarded = [false, true].map((recalled) => {
    const { w, s, t } = launched();
    s.recalled = recalled;
    let hits = 0;
    run(w, 3);
    const away = Math.max(...w.drones.map((d) => w.arena.distance(s, d)));
    for (let i = 0; i < 6; i++) {
      const p = shot(w, t, 'secondary', { x: s.x + 600, y: s.y, vx: -300, vy: 0 });
      const crew = s.crew;
      run(w, 2);
      if (s.crew < crew) hits++;
      p.alive = false;
    }
    return { near: away < 300, hits };
  });
  assert.equal(guarded[1].near, true);
  assert.equal(guarded[0].near, false);
  assert.ok(guarded[1].hits < guarded[0].hits, JSON.stringify(guarded));
});

test('Fighter screen: the computer calls them back for a missile, and sends them out once it is gone', () => {
  const { w, s, t } = launched();
  const pressed = () => new AIPilot(w, s).update().secondary;
  assert.equal(pressed(), false);
  const p = shot(w, t, 'secondary', { x: s.x + 400, y: s.y, vx: -300, vy: 0 });
  assert.equal(pressed(), true);
  s.recalled = true;
  assert.equal(pressed(), false);
  p.x = s.x + 600;
  assert.equal(pressed(), false);
  p.x = s.x + 800;
  assert.equal(pressed(), true);
});

test('what these leave on a ship or in the world comes along in a snapshot and counts in its fingerprint', () => {
  const { w, s } = torn();
  s.sideShield = 2; s.recalled = true;
  const other = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless }).w;
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual([other.ships[0].sideShield, other.ships[0].recalled, other.zones[0].pace], [2, true, 0.35]);
  const hash = hashWorld(w);
  s.sideShield = 1;
  assert.notEqual(hashWorld(w), hash);
  s.sideShield = 2; s.recalled = false;
  assert.notEqual(hashWorld(w), hash);
});

test('a setting of these that is left out changes nothing', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { aCfg: withAbility('talon_interceptor', 'secondary', {}) });
  const p = shot(w, s, 'secondary', {});
  assert.deepEqual([p.piercesRocks, p.hitPoints, p.hits, s.helm], [false, 1, null, 1]);
});
