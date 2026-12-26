// Pilots that others wrote (src/guest-pilot.ts): what they see, what they can do to their ship, and what they can't do to us.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { byId, still } from './arena.ts';
import { GuestPilot, STEPS_PER_DECISION } from '../src/guest-pilot.ts';
import { matchInfo, pilotView } from '../src/pilot-view.ts';
import { World } from '../src/sim.ts';
import { normAngle, radians } from '../src/angles.ts';

const duelOf = (ship = 'talon_interceptor') => new World(still, [byId(ship), byId(ship)], { seed: 7 });
const board = (code: string, world = duelOf()) => GuestPilot.board(world, 0, code, { seconds: 180 });
/** Fly a pilot against nobody for so many decisions. */
function fly(pilot: GuestPilot, world: World, decisions = 1) {
  for (let i = 0; i < decisions * STEPS_PER_DECISION; i++) world.step([pilot.update()]);
}
/** What the code logs at its first decision. */
async function logged(code: string): Promise<string[]> {
  const pilot = await board(code);
  pilot.update();
  const lines = pilot.log();
  assert.equal(pilot.faults.first, null);
  pilot.close();
  return lines;
}

test('a pilot finds nothing in its sandbox to get out with, and no clock', async () => {
  const names = ['process', 'require', 'fetch', 'XMLHttpRequest', 'WebSocket', 'setTimeout', 'Worker', 'window', 'document', 'performance', 'Date', 'Promise', 'WebAssembly', 'std', 'os'];
  const [found] = await logged(`function think() { log([${names.map((n) => `'${n}'`)}].filter((n) => n in globalThis)); }`);
  assert.equal(found, '[]');
  assert.deepEqual(await logged('function think() { log(typeof (function () {}).constructor("return this")().process); }'), ['undefined']);
});

for (const [what, code, why] of [
  ['loops for ever', 'function think() { while (true) {} }', /too long/],
  ['loops for ever and catches being stopped', 'function think() { while (true) try { while (true) {} } catch {} finally { while (true) {} } }', /too long/],
  ['fills the memory', 'function think() { const a = []; while (true) a.push("x".repeat(1e6) + a.length); }', /out of memory/],
  ['calls itself for ever', 'function think() { return think(); }', /overflow/],
  ['throws', 'function think() { throw new Error("oh no"); }', /oh no/],
  ['throws something that throws', 'function think() { throw { get message() { throw this; } }; }', /can't be shown/],
  ['throws something that never says what it is', 'function think() { throw { get message() { while (true) {} } }; }', /too long/],
  ['answers with something that throws', 'function think() { return { get turn() { throw new Error("gotcha"); } }; }', /gotcha/],
  ['breaks what the sandbox uses', 'JSON.parse = JSON.stringify = null; String.prototype.slice = () => { throw 1; }; function think() { throw new Error("oh no"); }', /can't be shown/],
] as const) test(`a pilot that ${what} does nothing, and is asked again`, async () => {
  const world = duelOf(), pilot = await board(code, world);
  fly(pilot, world, 3);
  assert.equal(pilot.faults.count, 3);
  assert.match(pilot.faults.first!, why);
  assert.deepEqual(pilot.update(), { left: false, right: false, thrust: false, primary: false, secondary: false });
  pilot.close();
});

for (const [what, code, why] of [
  ['is no JavaScript', 'function think( {', /SyntaxError/],
  ['has no think', 'function thinks() {}', /no function called think/],
  ['fails as it loads', 'nothing.at.all; function think() {}', /nothing/],
  ['never finishes loading', 'while (true) {} function think() {}', /too long/],
  ['fails in start', 'function start() { throw new Error("not ready"); } function think() { return { thrust: true }; }', /not ready/],
  ['is too long', `// ${'x'.repeat(100_000)}\nfunction think() {}`, /longer than/],
] as const) test(`code that ${what} flies nothing, and says why`, async () => {
  const pilot = await board(code);
  assert.deepEqual([pilot.faults.count, pilot.update().thrust], [1, false]);
  assert.match(pilot.faults.first!, why);
  pilot.close();
});

test('a pilot gets no more than 32 MB', async () => {
  // In blocks of 1 MB, so that few loops are needed: it is the memory that has to stop it.
  const lines = await logged('function think() { const a = []; try { while (true) a.push("x".repeat(1e6) + a.length); } catch { log(a.length); } }');
  assert.ok(Number(lines[0]) > 10 && Number(lines[0]) < 32, lines[0]);
});

test('a pilot that ran over a limit once goes on with what it knew', async () => {
  const world = duelOf(), pilot = await board('let n = 0; function think() { if (n++ === 1) while (true) {} return { thrust: n === 3 }; }', world);
  fly(pilot, world, 2);
  assert.equal(pilot.faults.count, 1);
  assert.equal(pilot.update().thrust, true);
  pilot.close();
});

test('think and start can be written as constants too', async () => {
  assert.deepEqual(await logged('let m; const start = (match) => { m = match; }; const think = () => { log(m.arena.width, m.stepsPerDecision); };'), [`${still.arena.width} ${STEPS_PER_DECISION}`]);
});

for (const turn of [0.25, -0.1, 0.02]) test(`a ship turns by the ${turn} that its pilot asks for`, async () => {
  const world = duelOf(), pilot = await board(`let n = 0; function think() { return n++ ? {} : { turn: ${turn} }; }`, world);
  const [ship] = world.ships, before = ship.angle, perStep = ship.cfg.turnRate * Math.PI / 180 * world.dt;
  fly(pilot, world, 2);
  assert.ok(Math.abs(normAngle(ship.angle - before) - turn) <= perStep / 2 + 1e-9, `turned ${ship.angle - before}`);
  pilot.close();
});

test('a pilot turns as far as it can when it asks for more, and nonsense counts as nothing', async () => {
  for (const [answer, left] of [['{ turn: 1e9 }', true], ['{ turn: NaN }', false], ['{ turn: "left" }', false], ['{ turn: Infinity }', false], ['"turn"', false], ['null', false]] as const) {
    const pilot = await board(`function think() { return ${answer}; }`);
    const pressed = Array.from({ length: STEPS_PER_DECISION }, () => pilot.update().left);
    assert.ok(pressed.every((p) => p === left), answer);
    assert.equal(pilot.faults.count, 0);
    pilot.close();
  }
});

test('Math.random gives a pilot the same numbers in the same seat of the same match, and others elsewhere', async () => {
  const draw = async (seed: number, seat: number) => {
    const pilot = await GuestPilot.board(new World(still, [byId('iron_swarm'), byId('iron_swarm')], { seed }), seat, 'function think() { log(Math.random(), Math.random()); }', { seconds: 180 });
    pilot.update();
    const [line] = pilot.log();
    pilot.close();
    return line;
  };
  const drawn = [await draw(1, 0), await draw(1, 1), await draw(2, 0)];
  assert.equal(new Set(drawn).size, 3);
  assert.equal(await draw(1, 0), drawn[0]);
});

test('a pilot sees things at their copy nearest to its ship', () => {
  const world = duelOf(), [me, enemy] = world.ships;
  me.x = world.arena.width / 2 - 50;
  enemy.x = -world.arena.width / 2 + 50;
  enemy.y = me.y;
  const view = pilotView(world, 0);
  assert.equal(view.enemy!.x - view.me.x, 100);
});

test('a pilot sees a cloaked enemy only from close by, and a dead one not at all', () => {
  const world = duelOf(), [me, enemy] = world.ships;
  Object.assign(enemy, { cloak: 5, x: me.x + 600, y: me.y });
  assert.equal(pilotView(world, 0).enemy, null);
  enemy.x = me.x + 100;
  assert.equal(pilotView(world, 0).enemy!.cloak, 5);
  Object.assign(enemy, { cloak: 0, alive: false });
  assert.equal(pilotView(world, 0).enemy, null);
});

test('the guide for pilots names every field they are given', async () => {
  const guide = await readFile(new URL('../pilots/PILOTS.md', import.meta.url), 'utf8');
  const world = duelOf(), [me] = world.ships;
  // One of everything, so that every list has something in it.
  world.spawnAsteroid({ x: 500, y: 500, vx: 0, vy: 0, r: 20 });
  Object.assign(world, {
    wells: [{ alive: true, owner: me, x: 0, y: 0, vx: 0, vy: 0, r: 1, GM: 1, radius: 1, t: 1 }],
    projectiles: [{ alive: true, owner: me, id: 1, x: 0, y: 0, vx: 0, vy: 0, r: 1, damage: 1, lifetime: 1, age: 0 }],
    drones: [{ alive: true, owner: me, id: 1, type: 'leech', x: 0, y: 0, vx: 0, vy: 0, r: 1, crew: 1, life: 1, attached: me }],
    zones: [{ alive: true, owner: me, look: 'storm', x: 0, y: 0, vx: 0, vy: 0, radius: 1, t: 1 }],
    walls: [{ alive: true, owner: me, x: 0, y: 0, dx: 1, dy: 1, t: 1 }],
    hazards: [{ alive: true, type: 'flare', phase: 'calm', t: 1, angle: radians(0), front: 0 }],
    powerUps: [{ alive: true, what: { name: 'Repair' }, x: 0, y: 0, vx: 0, vy: 0, r: 1, t: 1 }],
  });
  const names = new Set<string>();
  const collect = (v: unknown, empty: string): void => {
    if (Array.isArray(v)) { assert.ok(v.length, `${empty} is empty: put one in this test`); v.forEach((one) => collect(one, empty)); } else if (v && typeof v === 'object') for (const [k, one] of Object.entries(v)) { names.add(k); collect(one, k); }
  };
  collect(pilotView(world, 0), 'view');
  for (const k of Object.keys(matchInfo(world, 0, { stepsPerDecision: 12, seconds: 180 }))) names.add(k);
  const missing = [...names].filter((n) => !new RegExp(`\`[^\`]*\\b${n}\\b[^\`]*\``).test(guide));
  assert.deepEqual(missing, []);
});
