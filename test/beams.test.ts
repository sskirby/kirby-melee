// Beams and held channels: tractors, siphons, klaws, arcs and light walls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { ability } from './helpers.ts';
import { still, byId, duel, run, hold, withAbility } from './arena.ts';
import { beamReach } from '../src/beam-shape.ts';
import { attachTether } from '../src/sim/ships.ts';
import type { Drone, SimEvent } from '../src/sim.ts';
import type { Ability, Input } from '../src/types.ts';
import { radians, degrees, toRadians } from '../src/angles.ts';

test('tractor beam pulls the enemy closer', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
  t.x = 300;
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
  assert.ok(w.arena.distance(s, t) < d0 - 10);
  assert.ok(s.energy < s.cfg.energy.max);
});

test('the Dominion Wedge tractor reaches 800 and locks on whichever way the ship faces', () => {
  assert.equal(ability(byId('dominion_wedge'), 'secondary', 'channel').range, 800);
  // The enemy stays dead ahead at 750 while the Wedge faces each way in turn.
  for (const facing of [0, 90, 180, 270]) {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.angle = toRadians(degrees(facing));
    t.x = 750;
    const d0 = w.arena.distance(s, t);
    w.step([{ secondary: true }]);
    assert.equal(s.tractorTarget, t, `facing ${facing}`);
    for (let i = 0; i < 30; i++) w.step([{ secondary: true }]);
    assert.ok(w.arena.distance(s, t) < d0 - 10, `pulled while facing ${facing}`);
  }
});

test('siphon beam steals crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10;
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.equal(s.crew, 11);
});

test('a siphon tendril hits what its writhing band touches, not just its centre line', () => {
  const beam = ability(byId('mire_leech'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width, 120, beam.range);
  assert.ok(reach > 20, `reach ${reach}`);
  for (const [off, hit] of [[reach - 4, true], [reach + 8, false]] as const) {
    const { w, s, t } = duel('mire_leech', 'dominion_wedge');
    t.x = s.r + 120; t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
  // A plain beam of the same width only reaches as far as its bright glow.
  const laser = withAbility('mire_leech', 'primary', { look: 'laser' });
  const { w, s, t } = duel('mire_leech', 'dominion_wedge', { aCfg: laser });
  t.x = s.r + 120; t.y = 400 + t.r + beamReach('laser', beam.width, 120, beam.range) + 2;
  w.step([{ primary: true }]);
  assert.equal(t.crew, t.cfg.crew);
});

test('a beam hurts what its glow touches, as wide as it is drawn', () => {
  const beam = ability(byId('concord_explorer'), 'primary', 'beam');
  const reach = beamReach(beam.look, beam.width!, 120, beam.range);
  assert.ok(reach > 4, `reach ${reach}`);
  for (const [off, hit] of [[reach - 1, true], [reach + 1, false]] as const) {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge');
    t.x = s.r + 120; t.y = 400 + t.r + off;
    w.step([{ primary: true }]);
    assert.equal(t.crew < t.cfg.crew, hit, `${off} beside the line`);
  }
});

test('a beam stops at the hull it hits, not at the edge of its glow', () => {
  for (const look of ['phaser', 'ion', 'slice']) {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { aCfg: withAbility('concord_explorer', 'primary', { look }) });
    t.x = s.r + 200;
    const stop = w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    assert.ok(Math.abs(stop - (200 - t.r)) < 1e-6, `${look} stopped at ${stop}, hull at ${200 - t.r}`);
  }
  // One it only grazes stops it level with the target's centre.
  const { w, s, t } = duel('concord_explorer', 'dominion_wedge');
  const beam = ability(s.cfg, 'primary', 'beam');
  t.x = s.r + 200; t.y = 400 + t.r + beamReach(beam.look, beam.width!, 200, beam.range) - 1;
  const stop = w.fireBeam(s, beam, s.angle);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(Math.abs(stop - 200) < 1, `stopped at ${stop}`);
});

test('a beam that grazes a missile or a drone takes it down', () => {
  // A seeker torpedo (radius 5) passing just off the lance's line.
  const { w, s, t } = duel('concord_explorer', 'talon_interceptor');
  t.x = 600; t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles.find((p) => p.shootable)!;
  const beam = ability(s.cfg, 'primary', 'beam');
  torp.x = s.r + 150; torp.y = 400 + torp.r + beamReach(beam.look, beam.width!, 150, beam.range) - 1;
  torp.vx = torp.vy = 0;
  w.fireBeam(s, beam, s.angle);
  assert.equal(torp.alive, false);
  assert.equal(t.crew, t.cfg.crew, 'the torpedo stopped the beam');

  const w2 = new World(still, [byId('concord_explorer'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w2.ships;
  g.x = -1200; g.y = 800; g.vx = g.vy = 0; g.angle = radians(0);
  c.x = 1200; c.y = -800; c.vx = c.vy = 0; c.energy = 99;
  w2.useAbility(c, 'secondary');
  const [d, ...rest] = w2.drones as [Drone, ...Drone[]];
  for (const r of rest) r.alive = false;
  d.x = g.x + g.r + 100; d.y = g.y + d.r + beamReach(beam.look, beam.width!, 100, beam.range) - 1; d.vx = d.vy = 0;
  d.crew = beam.damage;
  w2.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
});

test('the grabba klaw hooks the enemy and reels it in', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.equal(s.tether?.target, t);
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 60; i++) w.step([{}]);
  assert.ok(w.arena.distance(s, t) < d0 - 50, `${w.arena.distance(s, t)} vs ${d0}`);
  for (let i = 0; i < ability(s.cfg, 'secondary', 'projectile').tether!.duration / w.dt; i++) w.step([{}]);
  assert.equal(s.tether, null);
});

test('a grapple without a reel speed holds the enemy where it is', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  attachTether(w, s, t, { duration: 1 });
  const d0 = w.arena.distance(s, t);
  for (let i = 0; i < 30; i++) w.step([{}]);
  assert.ok(Math.abs(w.arena.distance(s, t) - d0) < 50, `${w.arena.distance(s, t)} vs ${d0}`);
});

test('a held energy projector burns crew over time and costs energy', () => {
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge');
  for (let i = 0; i < 1 / w.dt; i++) { t.x = 250; t.y = 400; t.vx = t.vy = 0; w.step([{ secondary: true }]); }
  const lost = t.cfg.crew - t.crew;
  const ab = ability(s.cfg, 'secondary', 'channel');
  assert.ok(lost >= ab.damagePerSecond - 1 && lost <= ab.damagePerSecond, `lost ${lost}`);
  assert.ok(s.energy < s.cfg.energy.max - ab.drainPerSecond * 0.5);
});

test('beams hit enemy drones and stop on them', () => {
  const w = new World(still, [byId('concord_explorer'), byId('bastion_carrier')], { seed: 3 });
  const [g, c] = w.ships;
  g.x = -1200; g.y = 800; g.vx = g.vy = 0; g.angle = radians(0);
  c.x = 1200; c.y = -800; c.vx = c.vy = 0; c.energy = 99;
  const beam = ability(g.cfg, 'primary', 'beam');
  w.useAbility(c, 'secondary');
  const [d, ...rest] = w.drones as [Drone, ...Drone[]];
  for (const r of rest) r.alive = false;
  d.x = g.x + g.r + 60; d.y = g.y; d.vx = d.vy = 0;
  d.crew = beam.damage;
  const reach = w.fireBeam(g, beam, g.angle);
  assert.equal(d.alive, false);
  assert.ok(reach < 60, `beam should stop at the drone, reached ${reach}`);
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

test('a light wall burns a ship that flies through it and stops shots', () => {
  const { w, s, t } = duel('grid_lightjet', 'talon_interceptor');
  s.y = 600; s.vx = 300;
  for (let i = 0; i < 1 / w.dt; i++) { w.step([{ secondary: true }]); s.vy = 0; s.y = 600; }
  assert.ok(w.walls.length > 10);
  const crew = t.crew;
  // The enemy fires up through the wall, then flies through it.
  t.x = s.x - 150; t.y = 450; t.angle = radians(Math.PI / 2); t.vx = 0; t.vy = 0;
  w.step([{}, { primary: true }]);
  const shot = w.projectiles.find((p) => p.owner === t);
  run(w, 0.4);
  assert.equal(shot?.alive, false);
  assert.equal(t.crew, crew, 'the shot died on the wall');
  t.vy = 300;
  run(w, 0.6);
  assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'channel').trail!.damage);
});

test('a beam hit is marked as a beam, so it can sound like one', () => {
  const { w } = duel('mire_leech', 'dominion_wedge');
  let by: unknown;
  w.onEvent = (e: SimEvent) => { if (e.type === 'hit') by = e.by; };
  w.step([{ primary: true }]);
  assert.deepEqual(by, { look: 'beam', kinetic: false });
});

test('a shield or invulnerability stops a beam stealing crew or draining energy', () => {
  for (const guard of ['shield', 'invuln', null] as const) {
    const { w, s, t } = duel('mire_leech', 'tomb_scythe');
    t.x = 120; s.crew = 10;
    if (guard) t[guard] = 2;
    w.step([{ primary: true }]);
    assert.equal(s.crew > 10, !guard, `crew stolen, ${guard}`);

    const { w: w2, t: prey } = duel('tomb_scythe', 'dominion_wedge');
    prey.x = 120; prey.energy = 10;
    if (guard) prey[guard] = 2;
    w2.step([{ primary: true }]);
    assert.equal(prey.energy < 10, !guard, `energy drained, ${guard}`);
  }
});

test('the hit that destroys a ship still steals its crew', () => {
  const { w, s, t } = duel('mire_leech', 'dominion_wedge');
  s.crew = 10; t.crew = 1;
  w.step([{ primary: true }]);
  assert.equal(t.alive, false);
  assert.equal(s.crew, 11);
});

test('a holo-field lets psionic arcs pass too, and they leap on from there', () => {
  let hits = 0, rockHits = 0;
  const tries = 200;
  for (let seed = 0; seed < tries; seed++) {
    const w = new World(still, [byId('psion_arbiter'), byId('wraithsong_corsair')], { seed });
    const [s, t] = w.ships;
    s.x = 0; s.y = 600; s.vx = s.vy = 0; s.angle = radians(0);
    t.x = 200; t.y = 720; t.vx = t.vy = 0; // off the beam's line
    t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 3 };
    w.spawnAsteroid({ r: 15, x: 200, y: 600, vx: 0, vy: 0 }); // what the beam hits
    const beyond = w.spawnAsteroid({ r: 15, x: 200, y: 830, vx: 0, vy: 0 }); // nearer to the ship than to the first rock
    const hp = beyond.hp;
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    if (t.crew < t.cfg.crew) hits++;
    if (!beyond.alive || beyond.hp < hp) rockHits++;
  }
  // evadeChance is 0.6, so about 80 of 200 get through.
  assert.ok(hits > 50 && hits < 110, `${hits} of ${tries} hit`);
  assert.equal(rockHits, tries);
});

test('a ship that dodges a psionic beam is not hit by the arc of the same beam', () => {
  let dodged = 0;
  for (let seed = 0; seed < 50; seed++) {
    const w = new World(still, [byId('psion_arbiter'), byId('wraithsong_corsair')], { seed });
    const [s, t] = w.ships;
    s.x = 0; s.y = 600; s.vx = s.vy = 0; s.angle = radians(0);
    t.x = 200; t.y = 600; t.vx = t.vy = 0;
    t.buff = { ab: ability(t.cfg, 'secondary', 'buff'), t: 3 };
    w.spawnAsteroid({ r: 15, x: 280, y: 600, vx: 0, vy: 0 }); // right behind it, for the arc to leap back from
    let phased = false;
    w.onEvent = (e: SimEvent) => { if (e.type === 'phase') phased = true; };
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    if (!phased) continue;
    dodged++;
    assert.equal(t.crew, t.cfg.crew, `seed ${seed}`);
  }
  assert.ok(dodged > 10, `${dodged} dodged`);
});

test('a sweeping beam keeps the damage bonus it was fired with', () => {
  const lost = (cloaked: boolean) => {
    const cfg = { ...byId('umbral_weaver'), secondary: byId('kharr_raptor').secondary };
    const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', { aCfg: cfg });
    t.x = 200;
    if (cloaked) s.cloak = 5;
    w.step([{ primary: true }]);
    hold(w, 0.6, [{}], s, t);
    return t.cfg.crew - t.crew;
  };
  const plain = lost(false);
  assert.ok(plain > 0);
  assert.equal(lost(true), plain * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier);
});

test('a ship that jumps while laying a light wall starts a new one where it lands', () => {
  /** The longest stretch of wall seen while the Lightjet lays one and `jump` moves it. */
  const longest = (w: World, input: (step: number) => Partial<Input>[]) => {
    let most = 0;
    for (let i = 0; i < 1 / w.dt; i++) {
      w.step(input(i));
      for (const wall of w.walls) most = Math.max(most, Math.hypot(wall.dx, wall.dy));
    }
    assert.ok(w.walls.length > 0);
    return most;
  };
  const swapper = withAbility('golden_improbability', 'secondary', { effects: [{ kind: 'swap', weight: 1 }] });
  const { w, s, t } = duel('golden_improbability', 'grid_lightjet', { aCfg: swapper });
  s.x = -600; t.x = 600; t.vx = 200;
  const wall = longest(w, (i) => [{ secondary: i === 30 }, { secondary: true, thrust: true }]);
  assert.ok(t.x < 0, 'they swapped');
  assert.ok(wall < 30, `swapped: ${wall}`);

  // Modded Lightjets that can blink, fold in behind the enemy, jump away at random or go back in time.
  const fold = byId('fold_navigator').secondary as object;
  const jumps: Record<string, object> = {
    blink: byId('umbral_weaver').secondary!,
    fold: { ...fold, spoolTime: 0 },
    'random jump': { ...fold, spoolTime: 0, destination: 'random' },
    rewind: { ...byId('paradox_box').secondary!, seconds: 0.4 },
  };
  for (const [name, primary] of Object.entries(jumps)) {
    const { w: w2, s: jet, t: other } = duel('grid_lightjet', 'dominion_wedge', { aCfg: { ...byId('grid_lightjet'), primary: primary as Ability } });
    jet.y = 900; jet.vx = 300; other.x = -900; other.y = 900;
    other.angle = radians(Math.PI / 2); // facing across, so a wall stretched to behind it wouldn't be used up by hitting it
    let blinks = 0;
    w2.onEvent = (e: SimEvent) => { if (e.type === 'blink') blinks++; };
    const blinked = longest(w2, (i) => [{ primary: i === 60, secondary: true }]);
    assert.equal(blinks, 1, name);
    assert.ok(blinked < 30, `${name}: ${blinked}`);
  }
});
