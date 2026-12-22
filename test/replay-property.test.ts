// Watching a fight again (src/replay.ts): whoever flies and whatever they press, it comes out the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from './property.ts';
import { config, ships } from './arena.ts';
import { AIPilot } from '../src/ai.ts';
import { unpackInput } from '../src/net.ts';
import { hashWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { World } from '../src/sim.ts';
import { SKILLS } from '../src/skill.ts';

const ship = fc.constantFrom(...ships);

test('a replay plays every step as it was, with people or computers flying, and from saved crew and energy', () => check(fc.record({
  ships: fc.tuple(ship, ship),
  humans: fc.tuple(fc.boolean(), fc.boolean()),
  skills: fc.tuple(fc.constantFrom(...SKILLS), fc.constantFrom(...SKILLS)),
  seed: fc.nat(2 ** 32 - 1),
  hazardLevel: fc.constantFrom('low' as const, 'normal' as const, 'high' as const),
  crew: fc.option(fc.tuple(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }))),
  // Keys held for a quarter of a second at a time.
  keys: fc.array(fc.tuple(fc.nat(31), fc.nat(31)), { minLength: 1, maxLength: 40 }),
}), ({ seed, keys, crew, ...rest }) => {
  const setup = { game: config, ships: rest.ships, humans: rest.humans, skills: rest.skills, options: { hazardLevel: rest.hazardLevel, crew: crew ?? undefined } };
  const world = new World(config, setup.ships, { ...setup.options, seed });
  const pilots = world.ships.map((s, i) => (setup.humans[i] ? null : new AIPilot(world, s, setup.skills[i])));
  const recording = new Recording(setup, world);
  const hashes: number[] = [];
  for (const held of keys) for (let i = 0; i < 30 && !world.over; i++) {
    const inputs = pilots.map((p, k) => p?.update() ?? unpackInput(held[k]));
    recording.addInputs(inputs);
    world.step(inputs);
    hashes.push(hashWorld(world));
  }
  const replay = new Replay(recording);
  hashes.forEach((h, i) => {
    replay.advance();
    if (hashWorld(replay.world) !== h) assert.fail(`differs from step ${i + 1} of ${hashes.length}`);
  });
  assert.ok(replay.over);
}, { runs: 40 }));
