// Ships that fight on the same side (Ship.side): who counts as an enemy, and when a fight is over.
// Everywhere else in the tests each player is a side of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { loadWorld, saveWorld } from '../src/netstate.ts';
import { radians } from '../src/angles.ts';
import type { Input } from '../src/types.ts';
import { byId, calm, run, ships, weightless } from './arena.ts';

/** Without gravity, or damage from bumping into things: only weapons hurt. */
const rules = { ...weightless, collisions: { ...weightless.collisions, minDamageSpeed: Infinity } };

const FIRE: Partial<Input> = { primary: true, secondary: true };

/** Ship 0 points at its ally 250 to its right. Their enemy is far off, straight behind ship 0. */
function allies(id: string, sides = [0, 0, 1]) {
  const w = new World(rules, [byId(id), byId('bastion_carrier'), byId('bastion_carrier')], { seed: 2, sides });
  const [s, ally, enemy] = w.ships;
  Object.assign(s, { x: 0, y: 800, angle: radians(0) });
  Object.assign(ally, { x: 250, y: 800, angle: radians(0) });
  Object.assign(enemy, { x: -1500, y: 800, angle: radians(0) });
  return { w, s, ally, enemy };
}

test('without sides, every player is a side of their own', () => {
  const w = new World(calm, [byId('talon_interceptor'), byId('talon_interceptor'), byId('talon_interceptor')], { seed: 1 });
  assert.deepEqual(w.ships.map((s) => s.side), [0, 1, 2]);
});

test('no ship can hurt an ally with its weapons, whatever they are', () => {
  let hurtAsEnemy = 0;
  for (const { id } of ships) {
    for (const sides of [[0, 0, 1], [0, 1, 1]]) {
      const { w, s, ally } = allies(id, sides);
      for (let i = 0; i < 4 / w.dt; i++) {
        s.energy = s.cfg.energy.max;
        // Held for a second, then let go for a moment, so that what fires on release does.
        w.step([i * w.dt % 1.2 < 1 ? FIRE : {}]);
        // (Pinned, so that they stay in each other's reach.)
        Object.assign(s, { x: 0, y: 800, vx: 0, vy: 0, angle: radians(0) });
        Object.assign(ally, { x: 250, y: 800, vx: 0, vy: 0 });
      }
      if (sides[1] === 0) assert.equal(ally.crew, ally.crewMax, `${id} leaves its ally alone`);
      else if (ally.crew < ally.crewMax) hurtAsEnemy++;
    }
  }
  // The same shots do hurt an enemy in that place, for most ships.
  assert.ok(hurtAsEnemy > ships.length * 0.7, `${hurtAsEnemy} of ${ships.length} hurt an enemy there`);
});

test('the nearest enemy is never an ally, for a ship or its computer pilot', () => {
  const { w, s, ally, enemy } = allies('talon_interceptor');
  assert.equal(w.enemyOf(s), enemy);
  assert.equal(w.enemyOf(ally), enemy);
  assert.equal(w.enemyOf(enemy), s);
  const pilot = new AIPilot(w, s);
  for (let i = 0; i < 2 / w.dt; i++) w.step([pilot.update()]);
  assert.ok(s.x < 0, 'it flew at the enemy, away from the ally in front of it');
});

test('a fight goes on until one side is left, and that side wins, however many of it live', () => {
  const four = ['talon_interceptor', 'talon_interceptor', 'talon_interceptor', 'talon_interceptor'].map(byId);
  const w = new World(calm, four, { seed: 1, sides: [0, 1, 0, 1] });
  const lose = (n: number) => w.damageShip(w.ships[n], 1000);
  lose(1);
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  run(w, 0.5);
  assert.equal(w.endTimer, null, 'three ships, two sides: it goes on');
  lose(3);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, 0]);
});

test('a fight that both sides lose at once is a draw', () => {
  const w = new World(calm, ['talon_interceptor', 'talon_interceptor', 'talon_interceptor'].map(byId), { seed: 1, sides: [0, 0, 1] });
  for (const s of w.ships) w.damageShip(s, 1000);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, -1]);
});

test('a saved world keeps the sides, and one with others is refused', () => {
  const saved = JSON.parse(JSON.stringify(saveWorld(allies('talon_interceptor').w)));
  const { w } = allies('talon_interceptor');
  loadWorld(w, saved);
  assert.deepEqual(w.ships.map((s) => s.side), [0, 0, 1]);
  assert.throws(() => loadWorld(allies('talon_interceptor', [0, 1, 1]).w, saved), /other ships in it/);
});
