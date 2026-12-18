// Tests for the mechanics the third wave of ships brought in: status effects,
// corrosion, bombs, chain arcs, storms, knife missiles, the effector, boarders,
// decoys, charge shots, piercing needles, dives, discs, light walls,
// transforming and the improbability drive.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.ts';
import { ability, readJson, shipById } from './helpers.ts';
import type { Entity, SimEvent } from '../src/sim.ts';
import type { Ability, Input, ShipConfig, Slot } from '../src/types.ts';

const { game: config, ships } = await loadConfig(readJson);
const game = { ...config, variety: { ...config.variety, enabled: false } };
const quiet = { ...game, asteroids: { ...game.asteroids, count: 0 }, match: { ...game.match, startOrbiting: false } };
const byId = (id: string) => shipById(ships, id);

/** Two ships side by side above the planet, at rest, s facing t. */
function duel(a: string, b: string, { aCfg = byId(a), bCfg = byId(b) }: { aCfg?: ShipConfig; bCfg?: ShipConfig } = {}) {
  const w = new World(quiet, [aCfg, bCfg], { seed: 2 });
  const [s, t] = w.ships;
  s.x = 0; s.y = 400; s.vx = s.vy = 0; s.angle = 0;
  t.x = 250; t.y = 400; t.vx = t.vy = 0; t.angle = 0;
  return { w, s, t };
}
const run = (w: World, seconds: number, input: Partial<Input>[] = [{}]) => { for (let i = 0; i < seconds / w.dt; i++) w.step(input); };
/** Hold both ships still (no gravity drift) for a while. */
const hold = (w: World, seconds: number, input: Partial<Input>[], ...pinned: Entity[]) => {
  for (let i = 0; i < seconds / w.dt; i++) {
    const at = pinned.map((e) => [e.x, e.y] as const);
    w.step(input);
    pinned.forEach((e, k) => { [e.x, e.y] = at[k]; if ('vx' in e) e.vx = e.vy = 0; });
  }
};
const withAbility = (id: string, slot: Slot, patch: object): ShipConfig => ({ ...byId(id), [slot]: { ...byId(id)[slot], ...patch } as Ability });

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
  s.angle = 0;
  const crew = t.crew;
  hold(w, 0.4, [{ primary: true }], s, t);
  assert.equal((crew - t.crew) % (gun.damage * ab.damageMultiplier), 0);
  assert.ok(crew - t.crew >= gun.damage * ab.damageMultiplier);
  w.step([{}]);
  w.step([{ secondary: true }]);
  assert.equal(s.mode, 0);
});

test('a transporter charge appears beside the enemy, drifts with it and blows up', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = 600; t.vx = 30;
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  const bomb = w.projectiles[0];
  assert.ok(w.dist(bomb, t) < t.r + bomb.r + 20);
  assert.equal(bomb.vx, 30);
  const crew = t.crew;
  run(w, ab.lifetime - 0.1);
  assert.equal(t.crew, crew, 'nothing until the fuse runs out');
  run(w, 0.2);
  assert.equal(w.projectiles.length, 0);
  assert.equal(t.crew, crew - ab.explode!.damage);
});

test('a transporter charge needs the enemy in range and costs nothing without it', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = ability(s.cfg, 'secondary', 'projectile').range! + 300;
  const e = s.energy;
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 0);
  assert.ok(s.energy >= e);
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
    if (kind === 'jump') assert.ok(w.dist(s, t) >= ability(cfg, 'secondary', 'improbability').jumpDistance);
  });
}

test('caustic missiles keep eating the hull after they hit', () => {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  const corrode = ab.corrode!;
  w.step([{ primary: true }]);
  let hitAt: number | null = null;
  for (let i = 0; i < 3 / w.dt && hitAt === null; i++) { w.step([{}]); if (t.crew < t.cfg.crew) hitAt = t.crew; }
  assert.equal(hitAt, t.cfg.crew - ab.damage);
  run(w, corrode.ticks * corrode.interval + 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.damage - corrode.ticks * corrode.damage);
  assert.equal(t.dots.length, 0);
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

test('knife missiles circle the ship, then strike when an enemy comes close', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  t.x = 2000; // far away
  for (let i = 0; i < 3; i++) { w.step([{ primary: true }]); run(w, 0.2); }
  run(w, 0.5);
  assert.equal(w.projectiles.length, 3);
  for (const k of w.projectiles) assert.ok(Math.abs(w.dist(k, s) - ab.orbit!.radius) < 1, 'circling');
  t.x = 250;
  run(w, 0.1);
  assert.ok(w.projectiles.every((k) => k.launched));
  run(w, 1.5);
  assert.ok(t.crew <= t.cfg.crew - ab.damage * 2);
});

test('the effector turns enemy missiles and drones on their owner', () => {
  const { w, s, t } = duel('polite_disagreement', 'talon_interceptor');
  t.x = 600; t.angle = Math.PI;
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  for (let i = 0; i < 2 / w.dt && w.dist(torp, s) > 150; i++) w.step([{}]);
  w.step([{ secondary: true }]);
  assert.equal(torp.owner, s);
  const crew = t.crew;
  for (let i = 0; i < 4 / w.dt && torp.alive; i++) w.step([{}]);
  assert.ok(t.crew < crew, 'its own torpedo came back for it');
  assert.equal(s.crew, s.cfg.crew);
});

test('a psionic arc leaps from the enemy to nearby targets', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const rocks = [w.spawnAsteroid({ r: 15, x: 250, y: 520, vx: 0, vy: 0 }), w.spawnAsteroid({ r: 15, x: 330, y: 620, vx: 0, vy: 0 })];
  const hp = rocks.map((a) => a.hp);
  let arcs = 0;
  w.onEvent = (e: SimEvent) => { if (e.type === 'beam' && e.arc) arcs++; };
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'beam').damage);
  assert.equal(arcs, 2);
  rocks.forEach((a, i) => assert.ok(!a.alive || a.hp < hp[i]));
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

test('boarders latch on, kill crew, then fly home with whoever is left', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'summon');
  t.x = 400;
  w.step([{ secondary: true }]);
  assert.equal(s.crew, s.cfg.crew - ab.droneCrew * ab.count);
  hold(w, 1.5, [{}], s, t);
  assert.ok(w.drones.every((d) => d.attached === t));
  hold(w, ab.boardTime + 1, [{}], s, t);
  assert.ok(t.crew <= t.cfg.crew - Math.floor(ab.crewPerSecond * ab.boardTime) * ab.count);
  hold(w, 4, [{}], s, t);
  assert.equal(w.drones.length, 0);
  assert.equal(s.crew, s.cfg.crew, 'everyone came home');
});

test('a held plasma cannon charges up and hits harder the longer it charged', () => {
  const shot = (seconds: number) => {
    const still = { ...byId('red_marlin'), energy: { ...byId('red_marlin').energy, regenPerSecond: 0 } };
    const { w, s, t } = duel('red_marlin', 'dominion_wedge', { aCfg: still });
    t.x = 400;
    for (let i = 0; i < seconds / w.dt; i++) w.step([{ primary: true }]);
    assert.equal(w.projectiles.length, 0, 'nothing fires while held');
    w.step([{}]);
    assert.equal(w.projectiles.length, 1);
    const p = w.projectiles[0];
    return { damage: p.damage, r: p.r, spent: s.cfg.energy.max - s.energy };
  };
  const tap = shot(0.05), full = shot(3);
  const ab = ability(byId('red_marlin'), 'primary', 'projectile'), hc = ab.holdCharge!;
  assert.ok(Math.abs(full.damage - ab.damage * hc.maxMultiplier) < 1e-9);
  assert.ok(tap.damage < ab.damage * 1.2);
  assert.ok(full.r > tap.r);
  assert.ok(full.spent > tap.spent + hc.drainPerSecond * hc.maxTime * 0.9);
});

test('a decoy draws an enemy torpedo away from the ship', () => {
  const { w, s, t } = duel('red_marlin', 'talon_interceptor');
  t.x = 1300; t.angle = Math.PI;
  s.angle = Math.PI / 2; // the decoy flies off sideways
  w.step([{ secondary: true }, { secondary: true }]);
  assert.equal(w.drones.length, 1);
  const decoy = w.drones[0];
  assert.equal(decoy.type, 'decoy');
  const torp = w.projectiles[0];
  hold(w, 4, [{}], s, t);
  assert.equal(torp.alive, false);
  assert.equal(decoy.alive, false, 'the torpedo got the decoy');
  assert.equal(s.crew, s.cfg.crew);
});

test('a needle passes through everything in its path', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 500;
  const rock = w.spawnAsteroid({ r: 30, x: 200, y: 400, vx: 0, vy: 0 });
  w.step([{ primary: true }]);
  hold(w, 0.8, [{}], rock, t);
  assert.ok(rock.hp < rock.maxHp || !rock.alive);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'projectile').damage);
});

test('a strong-interaction dive hurts what it passes through', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 200;
  w.step([{ secondary: true }]);
  assert.ok(s.x > 300);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'secondary', 'blink').pathDamage);
});

test('the flash rifle locks the target\'s helm', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.freeze > 0);
  w.step([{}, { left: true, thrust: true }]);
  assert.equal(t.angle, 0);
  assert.ok(t.vx > 0, 'engines still work');
});

test('a molecular disruptor sets off a chain reaction through the rocks', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  t.x = 1800; t.y = -600;
  const rocks = [200, 330, 460, 590].map((x) => w.spawnAsteroid({ r: 30, x, y: 400, vx: 0, vy: 0 }));
  const far = w.spawnAsteroid({ r: 30, x: 900, y: 400, vx: 0, vy: 0 });
  w.step([{ secondary: true }]);
  run(w, 1);
  assert.ok(rocks.every((a) => !a.alive), 'the whole line went up');
  assert.ok(far.alive);
});

test('point-defense lasers shoot down an incoming missile before the ship', () => {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor');
  t.x = 500; t.angle = Math.PI;
  s.angle = Math.PI / 2; // facing away: the lasers aim themselves
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  const range = ability(s.cfg, 'primary', 'beam').range;
  for (let i = 0; i < 2 / w.dt && torp.alive; i++) w.step([{ primary: w.dist(s, torp) < range }]);
  assert.equal(torp.alive, false);
  assert.equal(s.crew, s.cfg.crew);
});

test('a nova bomb hurts everyone in the blast, its owner too', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  s.angle = Math.PI; t.x = 160; // the bomb goes off on the planet side, both ships inside
  const cfgFuse = { ...ab, lifetime: 0.05 };
  s.cfg = { ...s.cfg, secondary: cfgFuse };
  w.step([{ secondary: true }]);
  run(w, 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.explode!.damage);
  assert.equal(s.crew, byId('nova_ascendant').crew - ab.explode!.damage);
});

test('an identity disc comes back to be caught and refunds energy', () => {
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge');
  t.x = 2000;
  const ab = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  const afterThrow = s.energy;
  let caught = false;
  w.onEvent = (e: SimEvent) => { if (e.type === 'catch') caught = true; };
  hold(w, 3, [{}], s);
  assert.ok(caught);
  assert.equal(disc.alive, false);
  assert.ok(s.energy > afterThrow + ab.returns!.refund - 0.01);
});

test('an identity disc bounces off the planet', () => {
  const { w, s } = duel('grid_lightjet', 'dominion_wedge');
  s.angle = -Math.PI / 2; // straight down at the planet
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  run(w, 0.5);
  assert.ok(disc.alive);
  assert.ok(disc.bounces < ability(s.cfg, 'primary', 'projectile').bounces!);
});

test('a light wall burns a ship that flies through it and stops shots', () => {
  const { w, s, t } = duel('grid_lightjet', 'talon_interceptor');
  s.y = 600; s.vx = 300;
  for (let i = 0; i < 1 / w.dt; i++) { w.step([{ secondary: true }]); s.vy = 0; s.y = 600; }
  assert.ok(w.walls.length > 10);
  const crew = t.crew;
  // The enemy fires up through the wall, then flies through it.
  t.x = s.x - 150; t.y = 450; t.angle = Math.PI / 2; t.vx = 0; t.vy = 0;
  w.step([{}, { primary: true }]);
  const shot = w.projectiles.find((p) => p.owner === t);
  run(w, 0.4);
  assert.equal(shot?.alive, false);
  assert.equal(t.crew, crew, 'the shot died on the wall');
  t.vy = 300;
  run(w, 0.6);
  assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'channel').trail!.damage);
});

test('every new ship plays out AI vs AI, and saves and loads mid-fight for online play', () => {
  const news: [string, string][] = [];
  const ids = ['variable_kestrel', 'ragnarok_ark', 'golden_improbability', 'hex_bloom', 'polite_disagreement', 'psion_arbiter', 'ravager_hulk', 'red_marlin', 'teardrop_probe', 'formic_breaker', 'nova_ascendant', 'grid_lightjet'];
  for (let i = 0; i < ids.length; i += 2) news.push([ids[i], ids[i + 1]]);
  for (const [i, [one, two]] of news.entries()) {
    const a = new World(game, [byId(one), byId(two)], { seed: 9 + i * 2 });
    const b = new World(game, [byId(one), byId(two)], { seed: 9 + i * 2 });
    const ai = a.ships.map((s) => new AIPilot(a, s));
    for (let k = 0; k < 20 / a.dt && !a.over; k++) a.step(ai.map((p) => p.update()));
    loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
    assert.equal(hashWorld(b), hashWorld(a));
    // Scripted from here on: the pilots draw on their own world's random numbers.
    for (let k = 0; k < 120; k++) {
      const inp = [{ thrust: k % 3 === 0, left: k % 40 < 10, primary: k % 2 === 0, secondary: k % 30 === 0 }, { right: k % 50 < 15, primary: k % 3 === 0, secondary: k % 25 === 0 }];
      a.step(inp); b.step(inp);
    }
    assert.equal(hashWorld(b), hashWorld(a), `${one} vs ${two} drifted after a reload`);
  }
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
