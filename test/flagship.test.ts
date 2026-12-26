// The Dominion's flagship (src/sim/flagship.ts): its parts and what each does, the three phases of its battle, what hurts it, and how it is flown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { normAngle, radians } from '../src/angles.ts';
import { Campaign } from '../src/campaign.ts';
import { hexInfo, holdText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import { damage } from '../src/sim/damage.ts';
import { hullReach, isPartGuarded, PART_NAMES, type PartName } from '../src/sim/flagship.ts';
import { statMultiplier } from '../src/sim/ships.ts';
import { byId, hold, run, weightless } from './arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';
import type { FittedShip, FlagshipFit, ShipConfig } from '../src/types.ts';

const { game, ships, campaign, gauntlet: { upgrades } } = await loadConfig(readJson);
const shipped = Campaign.start(campaign, ships, 1, upgrades).flagship, fit = shipped.flagship!;

/** Its batteries hold their fire, to see what the rest of it does. */
const quiet = (w: World) => { for (const p of w.parts) if (p.name === 'port' || p.name === 'starboard') p.rest = 1000; };
/** The flagship at the right of the planet, pointing right, with a ship that does nothing ahead of it, and an escort far away if it is to have one. It has no abilities of its own to get in the way. */
function facing({ mine = byId('concord_explorer'), escort = false, change = {} }: { mine?: ShipConfig; escort?: boolean; change?: Partial<FlagshipFit> } = {}) {
  const boss: FittedShip = { ...shipped, primary: null, secondary: null, flagship: { ...fit, ...change } } as unknown as FittedShip;
  const w = new World(weightless, [mine, boss, ...(escort ? [byId('chrome_raider')] : [])], { seed: 2, sides: [0, 1, ...(escort ? [1] : [])] }), [s, b, e] = w.ships;
  for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
  Object.assign(b, { x: 600, y: 0, angle: radians(0) });
  Object.assign(s, { x: 1100, y: 0 });
  if (e) Object.assign(e, { x: -900, y: 0 });
  for (const p of w.parts) p.angle = b.angle;
  w.step([{}]);
  return { w, s, b, e, part: (name: PartName) => w.parts.find((p) => p.name === name)! };
}
const still = (w: World, seconds: number) => hold(w, seconds, [{}], ...w.ships);
const beat = (w: World, ship: World['ships'][number]) => { damage(w, ship, 1000, ship.x, ship.y); w.step([{}]); };

test('the flagship is huge, with five parts round its middle that go where it goes', () => {
  const { w, b, part } = facing();
  assert.deepEqual(w.parts.map((p) => p.name), PART_NAMES);
  assert.ok(hullReach(b) > 3 * byId(campaign.flagship.ship).radius);
  assert.ok(part('nose').x > b.x && part('engines').x < b.x && part('port').y > b.y && part('starboard').y < b.y);
  b.angle = radians(Math.PI);
  run(w, 0.1);
  assert.ok(part('nose').x < b.x && part('port').y < b.y);
  for (const p of w.parts) assert.ok(w.arena.distance(p, b) + p.r <= hullReach(b) + fit.size * 0.1, p.name);
});

test('while an escort is left nothing hurts it, and only its nose gun fires', () => {
  const { w, s, b, e, part } = facing({ escort: true });
  still(w, 8);
  assert.equal(b.flagship!.phase, 1);
  assert.equal(holdText(w), 'Shielded: beat its last escort');
  assert.ok(isPartGuarded(part('nose')));
  for (const at of [b, part('port')]) damage(w, at, 50, at.x, at.y);
  assert.deepEqual([b.crew, part('port').hp], [b.cfg.crew, fit.hp.battery]);
  assert.ok(s.crew < s.cfg.crew, 'the nose gun');
  assert.equal(w.projectiles.length, 0, 'not the batteries');
  beat(w, e);
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
  assert.equal(holdText(w), 'Shield down: shoot it apart');
  damage(w, part('port'), 1, 0, 0);
  assert.equal(part('port').hp, fit.hp.battery - 1);
});

test('the shield waits for escorts in reserve too', () => {
  const escorts = [byId('chrome_raider'), byId('iron_swarm')], teamFleets = [[byId('concord_explorer')], [shipped, ...escorts]];
  const w = new World(weightless, [byId('concord_explorer'), shipped, escorts[0]], { seed: 2, sides: [0, 1, 1], teamFleets }), [, b, e] = w.ships;
  w.step([{}]);
  assert.equal(holdText(w), 'Shielded: beat its 2 escorts');
  e.invuln = 0;
  beat(w, e);
  assert.deepEqual([b.flagship!.phase, holdText(w)], [1, 'Shielded: beat its last escort']);
  for (let i = 0; i < 30 / w.dt && !w.ships[2].alive; i++) still(w, w.dt);
  assert.ok(w.ships[2].alive);
  still(w, 4); // (it can't be hurt as it comes in)
  assert.equal(b.flagship!.phase, 1);
  beat(w, w.ships[2]);
  assert.equal(b.flagship!.phase, 2);
});

test('badly damaged it gets its shield back for a moment, launches fighters, and its nose gun is silent', () => {
  const { w, b, part } = facing();
  still(w, 0.2);
  assert.equal(b.flagship!.phase, 2);
  b.crew = Math.floor(b.cfg.crew * fit.rage.crewShare);
  w.step([{}]);
  assert.deepEqual([b.flagship!.phase, holdText(w)], [3, 'Desperate: don\'t get rammed']);
  assert.ok(b.shield > fit.rage.shieldSeconds - 0.1);
  still(w, 0.5);
  assert.equal(w.drones.filter((d) => d.type === 'fighter').length, fit.hangar.count);
  still(w, fit.rage.shieldSeconds);
  assert.equal(b.shield, 0);
  assert.equal(part('nose').aim, 0);
  still(w, 25);
  assert.ok(w.drones.filter((d) => d.alive).length <= fit.hangar.maxActive);
  assert.equal(b.flagship!.phase, 3, 'it stays so');
});

test('each part that is shot off costs it crew and what the part does', () => {
  const lose = (name: PartName) => { const all = facing(); still(all.w, 0.1); const p = all.part(name), { crew } = all.b; damage(all.w, p, 1000, p.x, p.y); all.w.step([{}]); assert.equal(crew - all.b.crew, fit.crewPerPart, name); assert.deepEqual(all.b.flagship!.lost, [name]); assert.ok(!all.w.parts.includes(p)); return all; };
  const nose = lose('nose');
  nose.b.energy = nose.b.cfg.energy.max;
  quiet(nose.w);
  const { crew } = nose.s;
  still(nose.w, 8);
  assert.equal(nose.s.crew, crew, 'nothing else is fired ahead');
  const hangar = lose('hangar');
  hangar.b.crew = 5;
  still(hangar.w, 3);
  assert.equal(hangar.w.drones.length, 0);
  const port = lose('port'), starboard = lose('starboard');
  for (const [{ w, s, b }, fires] of [[port, false], [starboard, true]] as const) {
    Object.assign(s, { x: b.x - 80, y: b.y + 450 });
    let shots = 0;
    for (let i = 0; i < 4 / w.dt; i++) { still(w, w.dt); shots = Math.max(shots, w.projectiles.length); }
    assert.equal(shots > 0, fires, 'to its left');
  }
  const engines = lose('engines');
  assert.equal(statMultiplier(engines.b, 'thrustMultiplier'), fit.crippled.thrust);
  assert.equal(statMultiplier(engines.b, 'turnMultiplier'), fit.crippled.turnRate);
  engines.b.crew = 5;
  engines.w.step([{}]);
  assert.equal(statMultiplier(engines.b, 'thrustMultiplier'), fit.crippled.thrust, 'not even desperate');
});

test('with every part gone it fights on, and with its middle beaten all of it goes', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  for (const name of PART_NAMES) damage(w, part(name), 1000, 0, 0);
  still(w, 0.1);
  assert.deepEqual([w.parts.length, b.alive, b.flagship!.phase], [0, true, b.crew <= b.cfg.crew * fit.rage.crewShare ? 3 : 2]);
  const other = facing();
  still(other.w, 0.1);
  beat(other.w, other.b);
  assert.deepEqual([other.b.alive, other.w.parts.length], [false, 0]);
  run(other.w, 5);
  assert.deepEqual([other.w.over, other.w.winner], [true, 0]);
});

test('the nose gun draws its line before it fires, and turns only so far', () => {
  const { w, s, b, part } = facing(), nose = part('nose');
  nose.rest = 0;
  quiet(w);
  still(w, fit.nose.aimSeconds - 0.1);
  assert.ok(nose.aim > 0);
  assert.equal(s.crew, s.cfg.crew, 'only a warning yet');
  still(w, 0.3);
  assert.equal(s.crew, s.cfg.crew - fit.nose.damage);
  Object.assign(s, { x: b.x + 100, y: b.y + 700 });
  still(w, 6);
  assert.equal(nose.aim, 0, 'too far to its side');
  assert.ok(Math.abs(normAngle(nose.angle - b.angle)) <= (fit.nose.arc * Math.PI) / 360 + 1e-9);
});

test('the batteries can\'t hit what is right behind it', () => {
  const { w, s, b } = facing();
  Object.assign(s, { x: b.x - 400, y: b.y });
  still(w, 8);
  assert.equal(s.crew, s.cfg.crew);
});

test('desperate, it hurts whoever it runs into, once at a time, and its own escorts never', () => {
  const ram = (phase: 2 | 3) => {
    const { w, s, b, part } = facing({ change: { hangar: { ...fit.hangar, every: 1000 } } });
    still(w, 0.1);
    for (const p of w.parts) p.rest = 1000;
    b.flagship!.phase = phase; b.flagship!.launch = 1000;
    if (phase === 3) b.crew = 10;
    Object.assign(s, { x: part('nose').x + part('nose').r + s.r + 5, y: part('nose').y });
    b.vx = 100;
    run(w, 0.3);
    return s.cfg.crew - s.crew;
  };
  const [calm, angry] = [ram(2), ram(3)];
  assert.equal(angry - calm, fit.rage.ramDamage);
  const { w, b, e, part } = facing({ escort: true });
  Object.assign(e, { x: part('nose').x + part('nose').r + e.r + 5, y: 0 });
  b.vx = 200;
  run(w, 0.3);
  assert.equal(e.crew, e.cfg.crew);
});

test('every ship can shoot a part off it, and no use of an ability beside it breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let hurt = 0;
    for (const slot of ['primary', 'secondary'] as const) for (const [away, angle] of [[30, Math.PI], [30, 0], [250, Math.PI]]) {
      const { w, s, b, part } = facing({ mine: cfg, change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } } }), p = part('nose');
      still(w, 0.1);
      Object.assign(s, { x: p.x + p.r + s.r + away, y: p.y, angle: radians(angle) });
      for (const one of w.parts) one.rest = 1000;
      for (let i = 0; i < 4 / w.dt; i++) { s.energy = s.cfg.energy.max; hold(w, w.dt, [{ [slot]: i % 80 < 70 }], ...w.ships); }
      assert.ok(Number.isFinite(p.hp) && Number.isFinite(b.crew), `${cfg.id} ${slot}`);
      hurt += b.cfg.crew - b.crew + w.parts.reduce((sum, one) => sum + one.maxHp - one.hp, 0);
    }
    if (!hurt) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it');
});

test('it keeps all of its hull off the planet, and smashes rocks without a scratch', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  Object.assign(b, { x: w.centralBody.r + fit.size * 1.6, y: 0, angle: radians(Math.PI), vx: -150 });
  for (let i = 0; i < 3 / w.dt; i++) { w.step([{}]); assert.ok(w.arena.distance(part('nose'), w.centralBody) >= part('nose').r + w.centralBody.r - 5); }
  assert.ok(b.vx > 0, 'it bounced');
  const rocky = new World({ ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } }, [byId('iron_swarm'), shipped], { seed: 2, sides: [0, 1] }), [, r] = rocky.ships, [rock] = rocky.asteroids;
  rocky.step([{}]);
  Object.assign(r, { x: 600, y: 0, vx: 0, vy: 0, invuln: 0, shield: 0 });
  Object.assign(rock, { x: 600, y: r.r + rock.r - 1, vx: 0, vy: -300 });
  rocky.step([{}]);
  assert.equal(r.crew, r.cfg.crew);
});

test('a flagship goes along in a snapshot, and is part of what two games compare', () => {
  const { w, b, part } = facing({ escort: true });
  still(w, 3);
  beat(w, w.ships[2]);
  damage(w, part('port'), 1000, 0, 0);
  still(w, 1);
  const copy = facing({ escort: true }).w;
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const world of [w, copy]) { world.ships[1].crew = 10; run(world, 8); }
  assert.equal(b.flagship!.phase, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.ok(copy.parts.length && copy.parts.every((p) => p.owner === copy.ships[1]));
  const [p] = w.parts;
  for (const field of ['hp', 'aim', 'rest'] as const) {
    const was = p[field];
    p[field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w), field);
    p[field] = was;
  }
  for (const field of ['launch', 'ram'] as const) {
    const was = b.flagship![field];
    b.flagship![field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w), field);
    b.flagship![field] = was;
  }
});

test('its pilot holds its fire behind the escorts, and goes for the enemy once it is desperate', () => {
  const w = new World(weightless, [byId('concord_explorer'), shipped, byId('chrome_raider')], { seed: 2, sides: [0, 1, 1] }), [s, b, e] = w.ships, pilot = new AIPilot(w, b, 'hard');
  for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
  Object.assign(b, { x: 700, y: 0, angle: radians(0) });
  Object.assign(s, { x: 1100, y: 100 });
  for (let i = 0; i < 120; i++) { const input = pilot.update(); assert.ok(!input.primary && !input.secondary); w.step([{}, input]); }
  beat(w, e);
  b.crew = 10;
  w.step([{}]);
  Object.assign(b, { x: 700, y: 0, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  Object.assign(s, { x: 1300, y: 0 });
  const from = w.arena.distance(b, s);
  for (let i = 0; i < 240; i++) w.step([{}, pilot.update()]);
  assert.ok(w.arena.distance(b, s) < from - 100, 'it closes in');
});

test('pilots go for the escorts first, as nothing hurts the flagship, and then for it', () => {
  const { w, s, b, e } = facing({ escort: true });
  assert.equal(w.enemyOf(s), e, 'though it is further off');
  beat(w, e);
  assert.equal(w.enemyOf(s), b);
});

test('a campaign ends with that battle: the flagship first, then its escorts, and it is won once it is gone', () => {
  const c = Campaign.start(campaign, ships, 3, upgrades);
  c.state.alarm = campaign.alarm.max;
  assert.ok(c.attackFlagship());
  const battle = c.battle!, w = worldOf(game, battle);
  w.step([{}]);
  const [b, ...escorts] = w.ships.filter((s) => s.side === 1);
  assert.equal(b.cfg.name, campaign.flagship.name);
  assert.equal(escorts.length, c.state.escorts.length);
  assert.equal(w.parts.length, PART_NAMES.length);
  assert.match(hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id)).text, /shield holds until its escorts/);
  c.settle([[1], [0, 0, 0]], 1);
  assert.equal(c.state.over, 'won');
});
