// Ways of moving and hiding: cloaks, flips, folds and blinks, rewind, holo-fields,
// transforming, dives and the improbability drive.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { ability } from './helpers.ts';
import { still, byId, duel, run, hold, withAbility } from './arena.ts';
import type { SimEvent } from '../src/sim.ts';
import { degrees, radians } from '../src/angles.ts';
import { makeRng } from '../src/util.ts';

test('cloak hides the ship and attacking reveals it', () => {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  for (let i = 0; i < 10; i++) w.step([{}]);
  s.energy = s.cfg.energy.max;
  w.step([{ primary: true }]);
  assert.equal(s.cloak, 0);
});

test('the brawler\'s flip reverses its course and keeps its nose where it was', () => {
  const brawler = byId('starwing_brawler');
  assert.equal(ability(brawler, 'secondary', 'maneuver').velocity, 'reverse');
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000; s.y = 600; s.angle = radians(0.4); s.vx = 200; s.vy = 50; s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - 0.4) < 1e-9);
  assert.equal(s.vx, -200);
  assert.equal(s.vy, -50);
});

test('a reversal sends the ship back the way it came whatever its turn', () => {
  const brawler = withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity: 'reverse' });
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000; s.y = 600; s.angle = radians(0); s.vx = 200; s.vy = 50; s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - Math.PI / 2) < 1e-9);
  assert.equal(s.vx, -200);
  assert.equal(s.vy, -50);
});

test('a velocity-rotating flip turns the ship and its course together', () => {
  const brawler = withAbility('starwing_brawler', 'secondary', { rotate: degrees(90), velocity: 'rotate' });
  const w = new World(still, [brawler], { seed: 1 });
  const s = w.ships[0];
  s.x = 1000; s.y = 600; s.angle = radians(0); s.vx = 200; s.vy = 50; s.energy = 99;
  w.useAbility(s, 'secondary');
  assert.ok(Math.abs(s.angle - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(s.vx + 50) < 1e-9 && Math.abs(s.vy - 200) < 1e-9);
});

test('a holo-field lets some shots pass through', () => {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  s.cfg = { ...s.cfg, energy: { max: 999, regenPerSecond: 999 } };
  t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 99 };
  let phased = 0, hits = 0;
  for (let i = 0; i < 400; i++) {
    t.x = 250; t.y = 400; t.vx = t.vy = 0; s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = radians(0); t.crew = 99;
    w.step([{ primary: true }]);
    const ev = w.drainEvents();
    phased += ev.filter((e) => e.type === 'phase').length;
    hits += ev.filter((e) => e.type === 'hit' && e.id === t.id).length;
  }
  // evadeChance 0.6: well over half the shots should pass through.
  assert.ok(phased > hits, `phased ${phased}, hit ${hits}`);
  assert.ok(hits > 0);
});

test('folding space lands behind the enemy on its course', () => {
  const { w, s, t } = duel('fold_navigator', 'iron_swarm');
  t.x = 1200; t.y = -600; t.angle = radians(0); t.vx = 100;
  w.step([{ secondary: true }]);
  const fold = ability(s.cfg, 'secondary', 'teleport');
  for (let i = 0; i < fold.spoolTime / w.dt + 2; i++) w.step([{}]);
  assert.ok(Math.abs(w.arena.dx(s, t) - fold.behindDistance) < 30);
  assert.ok(Math.abs(s.vx - t.vx) < 20 && Math.abs(s.angle - t.angle) < 0.05);
});

test('folding space does not find a cloaked enemy: the jump goes somewhere random', () => {
  const landings = [1, 2, 3].map((seed) => {
    const { w, s, t } = duel('fold_navigator', 'kharr_raptor');
    w.rng = makeRng(seed);
    t.x = 1200; t.y = -600;
    w.step([{ secondary: true }, { secondary: true }]);
    assert.ok(t.cloak > 0, 'cloaked while the jump spools up');
    const fold = ability(s.cfg, 'secondary', 'teleport');
    for (let i = 0; i < fold.spoolTime / w.dt + 2; i++) w.step([{}]);
    assert.ok(w.arena.distance(s, { x: 0, y: 400 }) > 50, 'it still jumps');
    assert.ok(Math.abs(w.arena.distance(s, t) - fold.behindDistance) > 30, 'not to just behind the enemy');
    return s.x;
  });
  assert.equal(new Set(landings).size, 3, 'and not to the same place each time');
});

test('a shot turned by the effector goes back the way it came if its maker is cloaked', () => {
  const headingOf = (cloaked: boolean) => {
    const { w, s, t } = duel('polite_disagreement', 'kharr_raptor');
    t.x = 700;
    w.step([{}, { primary: true }]);
    const shot = w.projectiles[0];
    Object.assign(shot, { x: s.x, y: s.y + 100, vx: 0, vy: -600 });
    t.cloak = cloaked ? 3 : 0;
    w.step([{ secondary: true }]);
    assert.equal(shot.owner, s);
    return shot.angle;
  };
  assert.ok(Math.abs(headingOf(false)) < 0.3, 'at the enemy it can see, to the right');
  assert.ok(Math.abs(headingOf(true) - Math.PI / 2) < 0.1, 'back up');
});

test('rewind puts the ship back where it was seconds ago', () => {
  const { w, s } = duel('paradox_box', 'iron_swarm');
  s.x = 600; s.y = 600; s.vx = 100; s.vy = 0;
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i < 4 / w.dt; i++) { w.step([{}]); path.push({ x: s.x, y: s.y }); }
  const then = path[path.length - 1 - Math.round(ability(s.cfg, 'secondary', 'rewind').seconds / w.dt)];
  s.crew -= 3;
  w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, then) < 10, `${w.arena.distance(s, then)} from where it was`);
  assert.equal(s.crew, s.cfg.crew - 3); // time travel doesn't bring the crew back
});

test('a transformation flips once per press and changes how the ship flies and hits', () => {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'transform');
  const gun = ability(s.cfg, 'primary', 'projectile');
  w.step([{ secondary: true }]);
  assert.equal(s.mode, 1);
  run(w, 0.5, [{ secondary: true }]); // still held: no flicker back
  assert.equal(s.mode, 1);
  // Guardian mode turns faster and its gunpod hits harder.
  const a0 = s.angle;
  w.step([{ left: true }]);
  assert.ok(Math.abs(s.angle - a0 - s.cfg.turnRate * ab.turnMultiplier * Math.PI / 180 * w.dt) < 1e-9);
  s.angle = radians(0);
  const crew = t.crew;
  hold(w, 0.4, [{ primary: true }], s, t);
  assert.equal((crew - t.crew) % (gun.damage * ab.damageMultiplier), 0);
  assert.ok(crew - t.crew >= gun.damage * ab.damageMultiplier);
  w.step([{}]);
  w.step([{ secondary: true }]);
  assert.equal(s.mode, 0);
});

for (const kind of ['swap', 'petunias', 'whale', 'tea', 'spin', 'jump']) {
  test(`the improbability drive can ${kind}`, () => {
    const cfg = withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
    const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg: cfg });
    t.x = 500; t.vx = 80;
    w.step([{}, { secondary: true }]); // a torpedo in flight for the petunias
    assert.equal(w.projectiles.length, 1);
    s.energy = 15;
    const before = { s: [s.x, s.y], t: [t.x, t.y, t.vx, t.angle], rocks: w.asteroids.length };
    let seen: string | null = null;
    w.onEvent = (e: SimEvent) => { if (e.type === 'improbable') seen = e.kind; };
    w.step([{ secondary: true }]);
    assert.equal(seen, kind);
    if (kind === 'swap') { assert.ok(Math.abs(s.x - before.t[0]) < 5 && Math.abs(t.x - before.s[0]) < 5); }
    if (kind === 'petunias') assert.equal(w.projectiles.length, 0);
    if (kind === 'whale') assert.equal(w.asteroids.length, before.rocks + 1);
    if (kind === 'tea') assert.ok(s.energy > s.cfg.energy.max - 1);
    if (kind === 'spin') { assert.ok(t.vx < 0); assert.ok(Math.abs(Math.abs(t.angle - before.t[3]) - Math.PI) < 1e-9); }
    if (kind === 'jump') assert.ok(w.arena.distance(s, t) >= ability(cfg, 'secondary', 'improbability').jumpDistance);
  });
}

test('the improbability drive does not find a cloaked enemy: what needs one comes out as tea', () => {
  for (const kind of ['swap', 'petunias', 'whale', 'spin', 'jump'] as const) {
    const cfg = withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
    const { w, s, t } = duel('golden_improbability', 'kharr_raptor', { aCfg: cfg });
    t.x = 500; t.vx = 80;
    w.step([{}, { secondary: true }]);
    assert.ok(t.cloak > 0);
    s.energy = 15;
    const seen: SimEvent[] = [];
    w.onEvent = (e) => { if (e.type === 'improbable') seen.push(e); };
    const vx = t.vx;
    w.step([{ secondary: true }]);
    assert.equal(seen.length, 1);
    assert.ok(seen[0].type === 'improbable' && seen[0].kind === (kind === 'jump' ? 'jump' : 'tea'), kind);
    assert.ok(w.arena.distance(seen[0] as { x: number; y: number }, s) < 5, `${kind}: shown at the ship that used it, not at the hidden one`);
    assert.ok(Math.abs(t.x - 500) < 5 && Math.abs(t.vx - vx) < 5 && t.cloak > 0 && !w.asteroids.length, `${kind}: the cloaked ship is left alone`);
  }
});

test('a strong-interaction dive hurts what it passes through', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 200;
  w.step([{ secondary: true }]);
  assert.ok(s.x > 300);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'secondary', 'blink').pathDamage);
});

test('a dive also hurts what the ship overlaps where it sets off and where it lands', () => {
  const dive = ability(byId('teardrop_probe'), 'secondary', 'blink');
  const hurt = (ahead: number) => {
    const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
    t.x = s.x + ahead; t.y = s.y;
    w.step([{ secondary: true }]);
    return t.cfg.crew - t.crew;
  };
  const { s, t } = duel('teardrop_probe', 'dominion_wedge');
  const reach = t.r + s.r * 0.7; // how near the path a centre has to be: the dive is a little narrower than the hull
  assert.equal(hurt(dive.distance + reach - 2), dive.pathDamage, 'centre past the landing spot, within reach of it');
  assert.equal(hurt(dive.distance + reach + 2), 0, 'just out of reach of the landing spot');
  assert.equal(hurt(-(reach - 2)), dive.pathDamage, 'centre behind the start, within reach of it');
  assert.equal(hurt(-(reach + 2)), 0, 'just out of reach behind');
});

test('every blink says which ability caused it, whatever else the ship did in the same step', () => {
  const causes = (id: string, slot: 'primary' | 'secondary', patch: object = {}, input: object = {}) => {
    const { w, s, t } = duel(id, 'iron_swarm', { aCfg: withAbility(id, slot, patch) });
    const seen: { id: number; by: string }[] = [];
    w.onEvent = (e: SimEvent) => { if (e.type === 'blink') seen.push({ id: e.id, by: e.by.type }); };
    run(w, 1, [{}]); // (somewhere to rewind to)
    s.energy = s.cfg.energy.max;
    w.useAbility(s, slot);
    run(w, 1, [input]);
    return seen.map((e) => `${e.id === s.id ? 'self' : e.id === t.id ? 'enemy' : '?'}: ${e.by}`);
  };
  assert.deepEqual(causes('chrome_raider', 'secondary', {}, { primary: true }), ['self: teleport'], 'firing as the jump lands');
  assert.deepEqual(causes('fold_navigator', 'secondary'), ['self: teleport']);
  assert.deepEqual(causes('teardrop_probe', 'secondary'), ['self: blink']);
  assert.deepEqual(causes('golden_improbability', 'secondary', { effects: [{ kind: 'swap', weight: 1 }] }), ['self: improbability', 'enemy: improbability']);
  assert.deepEqual(causes('golden_improbability', 'secondary', { effects: [{ kind: 'jump', weight: 1 }] }), ['self: improbability']);
});
