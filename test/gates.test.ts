// Players who bring several ships: the next one comes through a gate once one is lost (src/sim/gates.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODIES, World, type WorldOptions } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { framed } from '../src/framing.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../src/netstate.ts';
import { CLOSING_SECONDS } from '../src/sim/gates.ts';
import { spawnProjectile } from '../src/sim/projectiles.ts';
import { normAngle, radians } from '../src/angles.ts';
import { speedOf } from '../src/motion.ts';
import type { GameConfig, ShipConfig } from '../src/types.ts';
import { ability } from './helpers.ts';
import { byId, calm, config, run, ships, weightless } from './arena.ts';

const { waitSeconds, openSeconds, speed, guardSeconds } = config.match.gate;
const RAIDER = byId('chrome_raider'), MARLIN = byId('red_marlin'), TALON = byId('talon_interceptor');

/** A fight of four, each with these ships after the first, out of each other's way. */
function four(reserves: ShipConfig[][] = [[MARLIN], [MARLIN], [MARLIN], [MARLIN]], rules: GameConfig = weightless, options: WorldOptions = {}) {
  return new World(rules, [TALON, RAIDER, TALON, RAIDER], { seed: 3, reserves, ...options });
}
const lose = (w: World, seat: number) => { w.ships[seat].shield = w.ships[seat].invuln = w.ships[seat].arriving = 0; w.damageShip(w.ships[seat], 1000); };
const copy = (state: WorldState): WorldState => JSON.parse(JSON.stringify(state));

test('a player who loses a ship has the next one shoot out of a gate at the nearest enemy, a while after everyone sees it open', () => {
  const w = four(), lost = w.ships[1];
  lose(w, 1);
  run(w, waitSeconds - openSeconds - 0.05);
  assert.deepEqual([w.gates.length, w.ships[1]], [0, lost]);
  run(w, 0.1);
  const [gate] = w.gates, { x, y } = gate;
  assert.deepEqual([w.gates.length, gate.player], [1, 1]);
  run(w, openSeconds - 0.1);
  assert.equal(w.ships[1], lost);
  while (w.ships[1] === lost) w.step([]);
  const s = w.ships[1], enemy = w.enemyOf(s)!;
  assert.ok(Math.abs(w.time - waitSeconds) < 0.03, `it came after ${w.time} s`);
  assert.deepEqual([s.x, s.y, s.cfg, s.nth, s.player, s.side, s.alive, s.crew], [x, y, MARLIN, 1, 1, 1, true, MARLIN.crew]);
  assert.ok(Math.abs(normAngle(s.angle - w.arena.bearing(s, enemy))) < 1e-9);
  assert.ok(Math.abs(speedOf(s) - speed) < 1e-9 && Math.abs(normAngle(w.arena.bearing({ x: 0, y: 0 }, { x: s.vx, y: s.vy }) - s.angle)) < 1e-9);
  // The gate stays where it was, and closes.
  run(w, CLOSING_SECONDS / 2);
  assert.deepEqual([w.gates.length, gate.x, gate.y], [1, x, y]);
  run(w, CLOSING_SECONDS);
  assert.equal(w.gates.length, 0);
});

test('its keys fly the new ship, and nothing the lost one had is left on it', () => {
  const w = four();
  Object.assign(w.ships[0], { energy: 0, dots: [{ damage: 1, left: 9, interval: 1, next: 1, color: '#fff' }] });
  w.ships[0].status.shutdown = 99;
  lose(w, 0);
  run(w, waitSeconds + 0.05);
  const [s] = w.ships, { angle } = s;
  assert.deepEqual([s.energy, s.dots, s.status.shutdown], [MARLIN.energy.max, [], 0]);
  run(w, 0.2, [{ left: true }]);
  assert.ok(normAngle(s.angle - angle) > 0.1);
});

test('a gate opens clear of the central body, the rocks, the ships and other gates', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = four(undefined, config, { seed }), pilots = w.ships.map((s) => new AIPilot(w, s));
    run(w, 2);
    lose(w, 0); lose(w, 1);
    while (w.gates.length < 2 && !w.over) w.step(pilots.map((p) => p.update()));
    const [a, b] = w.gates, { arena } = w;
    for (const g of w.gates) {
      assert.ok(arena.distance(g, w.centralBody) > w.centralBody.r + 300, `seed ${seed}: the central body`);
      for (const r of w.asteroids) assert.ok(arena.distance(g, r) > r.r + 80, `seed ${seed}: a rock`);
      for (const s of w.ships) if (s.alive) assert.ok(arena.distance(g, { x: s.x + s.vx, y: s.y + s.vy }) > 480, `seed ${seed}: a ship`);
    }
    assert.ok(arena.distance(a, b) > 480, `seed ${seed}: each other`);
  }
});

test('with nowhere clear left, the gate opens at the place furthest from the other ships', () => {
  const small = { ...weightless, arena: { ...weightless.arena, width: 1600, height: 1000 } }, w = four(undefined, small);
  lose(w, 1); // (three ships left, whose 500 round each cover all of it)
  w.ships.forEach((s, i) => Object.assign(s, { x: -700 + i * 100, y: 0, vx: 0, vy: 0 }));
  run(w, waitSeconds - openSeconds + 0.05);
  const [gate] = w.gates;
  assert.ok(gate && w.arena.distance(gate, w.centralBody) > w.centralBody.r + 300);
  for (const s of w.ships) if (s.alive) assert.ok(w.arena.distance(gate, s) > 350, `${w.arena.distance(gate, s)} from ship ${s.player}`);
});

test('where it opens hangs only on the match and the ship: a guest\'s guess at the fight has it in the same place', () => {
  const [a, b] = [four(), four()];
  b.rng(); // (its random numbers have gone another way)
  for (const w of [a, b]) { lose(w, 2); run(w, waitSeconds - openSeconds + 0.1); }
  assert.deepEqual([a.gates[0].x, a.gates[0].y], [b.gates[0].x, b.gates[0].y]);
});

test('a new ship can\'t be hurt for a moment, or until it uses an ability', () => {
  const arrived = () => { const w = four(); lose(w, 0); run(w, waitSeconds + 0.05); return { w, s: w.ships[0] }; };
  const { w, s } = arrived();
  run(w, guardSeconds - 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax);
  run(w, 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax - 3);

  const b = arrived();
  b.s.energy = 0;
  b.w.useAbility(b.s, 'secondary');
  b.w.damageShip(b.s, 3);
  assert.equal(b.s.crew, b.s.crewMax, 'one it hasn\'t the energy for doesn\'t count');
  b.s.energy = b.s.cfg.energy.max;
  b.w.useAbility(b.s, 'secondary');
  b.w.damageShip(b.s, 3);
  assert.equal(b.s.crew, b.s.crewMax - 3);
});

test('a side is out only once its last ship is lost, and nobody comes through a gate after the end', () => {
  const w = four([[MARLIN], [], [], []], weightless, { sides: [0, 1, 1, 1] });
  lose(w, 0);
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  run(w, waitSeconds + 0.1);
  assert.equal(w.endTimer, null);
  lose(w, 1); lose(w, 2);
  run(w, 5);
  assert.deepEqual([w.gates.length, w.endTimer], [0, null], 'they have no more ships');
  lose(w, 0);
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, 1]);

  const late = four([[MARLIN], [MARLIN], [], []], weightless, { sides: [0, 1, 1, 1] });
  lose(late, 0);
  run(late, waitSeconds + 0.1);
  lose(late, 1);
  run(late, waitSeconds - 0.5);
  assert.ok(late.gates.some((g) => g.t > 0));
  lose(late, 0);
  run(late, 0.05);
  assert.ok(late.gates.every((g) => g.t <= 0), 'an open gate closes');
  run(late, 5);
  assert.deepEqual([late.over, late.winner, late.ships[1].alive, late.gates.length], [true, 1, false, 0]);
});

test('without more ships, a fight is what it was', () => {
  const w = new World(calm, [TALON, RAIDER], { seed: 1 });
  lose(w, 1);
  run(w, 0.02);
  assert.equal(w.endTimer !== null, true);
  run(w, 5);
  assert.deepEqual([w.gates, w.ships[1].alive, w.winner], [[], false, 0]);
});

test('a fight of four with three ships each goes the same way from a copy of it, at any moment', () => {
  const make = () => {
    const w = new World(config, [ships[0], ships[5], ships[9], ships[14]], { seed: 11, maxBodies: MAX_BODIES, reserves: [[ships[1], ships[2]], [ships[6], ships[7]], [ships[10], ships[11]], [ships[15], ships[16]]] });
    return { w, pilots: w.ships.map((s) => new AIPilot(w, s)) };
  };
  const a = make(), b = make(), seen = new Set<string>();
  let last = '';
  for (let i = 0; !a.w.over && i < 240 / a.w.dt; i++) {
    const inputs = a.pilots.map((p) => ({ ...p.update() }));
    b.w.rng.state = a.w.rng.state; // (the pilots draw from it too)
    a.w.step(inputs);
    b.w.step(inputs);
    assert.equal(hashWorld(b.w), hashWorld(a.w), `step ${i}`);
    // Copied over at each change, and now and then.
    const now = [a.w.ships.map((s) => `${s.nth}${s.alive}`), a.w.gates.length].join();
    if (now === last && i % 400) continue;
    last = now;
    a.w.ships.forEach((s) => seen.add(`ship ${s.nth}`));
    if (a.w.gates.length) seen.add('gate');
    if (a.w.projectiles.some((p) => !a.w.ships.includes(p.owner))) seen.add('a shot of a ship that is gone');
    loadWorld(b.w, copy(saveWorld(a.w)));
    b.w.ships.forEach((s) => assert.equal(s.cfg, b.w.fleets[s.player][s.nth]));
    assert.equal(hashWorld(b.w), hashWorld(a.w), 'just copied');
  }
  assert.ok(a.w.over, 'somebody won');
  for (const what of ['ship 0', 'ship 1', 'ship 2', 'gate']) assert.ok(seen.has(what), what);
});

test('a shot outlives the ship that fired it, in a copy of the world too', () => {
  const w = four(), [owner] = w.ships;
  const shot = spawnProjectile(w, owner, { x: 0, y: 900, angle: radians(0), ab: { ...ability(TALON, 'secondary', 'projectile'), homing: undefined, speed: 0, lifetime: 30 } });
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.ok(shot.alive && !w.ships.includes(owner));
  const other = four();
  loadWorld(other, copy(saveWorld(w)));
  assert.deepEqual([other.projectiles[0].owner.id, other.projectiles[0].owner.cfg, other.ships[0].cfg], [owner.id, TALON, MARLIN]);
});

test('a saved world with a ship or a gate that nobody has is refused', () => {
  const w = four();
  lose(w, 0);
  run(w, waitSeconds - 0.5);
  const saved = saveWorld(w), broken = (change: (s: WorldState) => void) => { const s = copy(saved); change(s); return () => loadWorld(four(), s); };
  assert.doesNotThrow(broken(() => {}));
  for (const nth of [2, -1, 'length', 0.5, undefined]) assert.throws(broken((s) => { s.ships[1].nth = nth; }), /a ship nobody brought/, `${nth}`);
  for (const player of [4, -1, 'length']) assert.throws(broken((s) => { s.gates[0].player = player; }), /a gate for nobody/, `${player}`);
  assert.throws(broken((s) => { delete s.gates; }), /without its lists/);
});

test('the camera leaves a wreck behind once the fight goes on, and holds a gate that is opening', () => {
  const w = four(), ids = () => framed(w).map((f) => f.id), [first, lost] = w.ships;
  lose(w, 1);
  run(w, 1);
  assert.ok(ids().includes(lost.id), 'its explosion is still seen');
  run(w, waitSeconds - openSeconds - 1 + 0.1);
  assert.deepEqual([ids().includes(lost.id), ids().includes(w.gates[0].id)], [false, true]);
  run(w, openSeconds);
  assert.deepEqual([ids().includes(w.gates[0].id), ids().includes(w.ships[1].id)], [false, true]);
  // At the end, the wreck that ended it, and not one from long before.
  const end = four([[], [], [], []]);
  for (const seat of [1, 2]) lose(end, seat);
  run(end, 3);
  lose(end, 3);
  run(end, 2);
  assert.deepEqual(framed(end).map((f) => f.id), [first.id, end.ships[3].id]);
});

test('a cloaked enemy, however near, does not hide the others from who looks for the nearest', () => {
  const w = four(), [me, near, far, further] = w.ships;
  [me, near, far, further].forEach((s, i) => Object.assign(s, { x: i * 300 - 600, y: 900 }));
  assert.equal(w.enemyOf(me), near);
  near.cloak = 5;
  assert.equal(w.enemyOf(me), far);
  far.cloak = further.cloak = 5;
  assert.equal(w.enemyOf(me), near, 'all cloaked');
});

test('a computer pilot flies its player\'s next ship, and holds none of the last one\'s spending against it', () => {
  const w = four(undefined, calm), pilot = new AIPilot(w, w.ships[0], 'easy');
  pilot.holdingFire = true;
  pilot.spent = 1000;
  lose(w, 0);
  while (!w.ships[0].alive) w.step([pilot.update()]);
  const { x, y } = w.ships[0];
  pilot.update();
  assert.deepEqual([pilot.ship, pilot.holdingFire], [w.ships[0], false]);
  assert.ok(pilot.spent < 1);
  let pressed = false;
  for (let i = 0; i < 3 / w.dt; i++) { const keys = pilot.update(); pressed ||= keys.thrust || keys.left || keys.right; w.step([keys]); }
  assert.ok(pressed && w.arena.distance(w.ships[0], { x, y }) > 100);
});
