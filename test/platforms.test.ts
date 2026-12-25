// The beam platforms that guard the Dominion's planets in the campaign (src/sim/platforms.ts): how they circle, aim and fire,
// what hurts them, and what they leave alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { degrees, radians } from '../src/angles.ts';
import { Campaign } from '../src/campaign.ts';
import { hexInfo } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import { damage } from '../src/sim/damage.ts';
import { battleTheme } from '../src/terrain.ts';
import { byId, hold, run, weightless } from './arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';
import type { PlatformConfig, ShipConfig } from '../src/types.ts';

const { game, ships, campaign, gauntlet: { upgrades } } = await loadConfig(readJson);
const shipped = campaign.platforms;

/** Two ships that do nothing, and one platform of the second one's side at the right of the planet, which stays there and is ready to aim. */
function guarded({ spec = {}, a = byId('iron_swarm'), b = byId('chrome_raider'), count = 1 }: { spec?: Partial<PlatformConfig>; a?: ShipConfig; b?: ShipConfig; count?: number } = {}) {
  const w = new World(weightless, [a, b], { seed: 2, platforms: { side: 1, count, spec: { ...shipped, orbitSpeed: degrees(0), ...spec } } }), [s, t] = w.ships, [p] = w.platforms;
  p.orbit = p.angle = radians(0);
  p.rest = 0;
  w.step([{}]);
  for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
  s.x = p.x + 400; s.y = p.y;
  t.x = -1500; t.y = 0; // (behind the planet)
  return { w, s, t, p };
}
/** What happens in the next seconds, with both ships kept where they are. */
function events(w: World, seconds: number): World['events'] {
  const all: World['events'] = [];
  for (let i = 0; i < seconds / w.dt; i++) { hold(w, w.dt, [{}], ...w.ships); all.push(...w.events); }
  return all;
}

test('platforms are spread round the planet and circle it at their height', () => {
  const w = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2, platforms: { side: 1, count: 2, spec: { ...shipped, damage: 0 } } }), [p, q] = w.platforms;
  const from = p.orbit, out = w.centralBody.r + shipped.height;
  assert.ok(Math.abs(w.arena.distance(p, q) - 2 * out) < 1e-6, 'across from each other');
  run(w, 10);
  assert.ok(Math.abs(p.orbit - from - (shipped.orbitSpeed * 10 * Math.PI) / 180) < 0.01, 'sixty degrees in ten seconds');
  assert.ok(Math.abs(w.arena.distance(p, w.centralBody) - out) < 1e-6);
});

test('a platform draws its line for a while before it fires, and then rests', () => {
  const { w, s, p } = guarded(), crew = s.crew;
  events(w, shipped.aimSeconds - 0.1);
  assert.ok(p.aim > 0);
  assert.equal(s.crew, crew, 'only a warning yet');
  events(w, 0.2);
  assert.equal(s.crew, crew - shipped.damage);
  assert.equal(p.aim, 0);
  events(w, shipped.restSeconds - 0.3);
  assert.equal(p.aim, 0, 'it rests');
  events(w, 0.5);
  assert.ok(p.aim > 0, 'and aims again');
});

test('a ship that flies out of the line is missed, as the gun turns slowly while it aims', () => {
  const { w, s, p } = guarded(), crew = s.crew;
  events(w, 0.1);
  assert.ok(p.aim > 0);
  for (let t = 0; t < shipped.aimSeconds + 0.1; t += w.dt) { s.y += 250 * w.dt; w.step([{}]); }
  assert.equal(p.aim, 0);
  assert.ok(p.rest > 0, 'it fired');
  assert.equal(s.crew, crew);
});

test('a platform waits while its enemy is too far away, cloaked or behind the planet', () => {
  const far = guarded({ spec: { range: 390 - 34 } }), cloaked = guarded(), behind = guarded();
  cloaked.s.cloak = 100;
  behind.s.x = -behind.p.x;
  for (const { w, p } of [far, cloaked, behind]) { events(w, 2); assert.equal(p.aim, 0); assert.equal(w.ships[0].crew, w.ships[0].cfg.crew); }
});

test('its beam goes by the ships of its own side, and stops at the first thing it hits', () => {
  const { w, s, t, p } = guarded();
  t.x = p.x + 200; t.y = p.y;
  const [mine, theirs] = [s.crew, t.crew];
  events(w, shipped.aimSeconds + 0.1);
  assert.deepEqual([s.crew, t.crew], [mine - shipped.damage, theirs]);
});

test('shots and beams wear a platform down until it blows up, which wins nothing', () => {
  for (const id of ['iron_swarm', 'concord_explorer']) {
    const { w, s, p } = guarded({ a: byId(id), spec: { hp: 3, damage: 0 } });
    s.x = p.x + 150; s.angle = radians(Math.PI);
    for (let i = 0; i < 12 / w.dt && p.alive; i++) { s.energy = s.cfg.energy.max; hold(w, w.dt, [{ primary: true }], ...w.ships); }
    assert.equal(p.alive, false, id);
    assert.equal(w.platforms.length, 0);
    assert.equal(w.over, false);
  }
});

test('nobody is hurt by the platforms of their own side, nor hurts them', () => {
  const { w, t, p } = guarded({ spec: { damage: 0 } });
  t.x = p.x + 150; t.y = p.y; t.angle = radians(Math.PI);
  for (let i = 0; i < 3 / w.dt; i++) { t.energy = t.cfg.energy.max; hold(w, w.dt, [{}, { primary: true }], ...w.ships); }
  assert.equal(p.hp, p.maxHp);
});

test('a fight is won while platforms are left, and they stand down', () => {
  const { w, s, t, p } = guarded();
  damage(w, t, 1000, t.x, t.y);
  events(w, 0.1);
  assert.equal(p.aim, 0);
  run(w, 5);
  assert.deepEqual([w.over, w.winner, w.platforms.length], [true, 0, 1]);
  assert.equal(s.crew, s.cfg.crew);
});

test('a ship bounces off a platform, which stays on its way; only a ram hurts it', () => {
  for (const [id, hurts] of [['chrome_raider', false], ['basilica_dreadnought', true]] as const) {
    const { w, s, p } = guarded({ a: byId(id), spec: { damage: 0 } }), { x, y } = p;
    s.x = p.x + 100; s.vx = -300; s.angle = radians(Math.PI);
    if (hurts) { s.energy = s.cfg.energy.max; }
    run(w, 0.6, [hurts ? { primary: true, secondary: true } : {}]);
    assert.ok(w.arena.distance(s, p) >= s.r + p.r - 1, `${id} is not inside it`);
    assert.deepEqual([p.x, p.y], [x, y]);
    assert.equal(p.hp < p.maxHp, hurts, id);
  }
});

test('platforms go along in a snapshot, and are part of what two games compare', () => {
  const { w, p } = guarded({ count: 2, spec: { orbitSpeed: shipped.orbitSpeed } });
  events(w, 0.5);
  const copy = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2 });
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const world of [w, copy]) run(world, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
  p.hp -= 1;
  assert.notEqual(hashWorld(copy), hashWorld(w));
});

test('a computer pilot gets out of a line that is drawn at it', () => {
  let hits = 0;
  for (let k = 0; k < 8; k++) {
    const { w, s, p } = guarded({ spec: { restSeconds: 60 } }), pilot = new AIPilot(w, s, 'hard');
    s.angle = radians((k * Math.PI) / 4);
    const crew = s.crew;
    while (p.rest === 0 && w.time < 10) w.step([pilot.update()]);
    if (s.crew < crew) hits++;
  }
  assert.ok(hits <= 3, `hit ${hits} times of 8`);
});

test('battles for the Dominion\'s planets have platforms on its side, and others have none', () => {
  let planets = 0;
  for (const kind of campaign.places) kind.options.forEach((o, option) => {
    if (!o.guards) return;
    const c = Campaign.start(campaign, ships, 3, upgrades), at = c.state.places.findIndex((p) => p.kind === kind.id);
    if (at < 0) return;
    const { row, col } = c.state.places[at];
    Object.assign(c.state, { ark: { row, col } });
    c.state.places[at].visited = true;
    c.uncover(c.state.ark);
    c.act(option);
    if (!c.battle) return;
    const w = worldOf(game, c.battle);
    assert.equal(w.platforms.length, o.guards.platforms ?? 0, kind.id);
    assert.ok(w.platforms.every((p) => p.side === 1));
    if (o.guards.platforms) { planets++; assert.equal(kind.look, 'planet'); }
    if (kind.look === 'planet') assert.equal(battleTheme(game, 'normal', c.battle.seed, c.battle.setting)!.centralBody!.kind ?? 'planet', c.setting.body ?? 'planet', 'round a planet, unless there is a star or a black hole beside it');
    const told = hexInfo(c, c.state.ark, (id) => ships.find((s) => s.id === id)).facts?.find(([name]) => name === 'Defenses')?.[1];
    assert.equal(told, o.guards.platforms ? '2 beam platforms round the planet. They aim before they fire: get out of the line.' : undefined);
  });
  assert.equal(planets, 3);
});
