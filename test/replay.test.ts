// What a recording of a fight holds, and which part of it a replay shows (src/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { still, byId } from './arena.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { World } from '../src/sim.ts';

/** A fight in which player 1 thrusts for `seconds` and then player 2's ship is lost. */
function fight(seconds: number) {
  const setup = { game: still, ships: [byId('bastion_carrier'), byId('talon_interceptor')], humans: [true, true], options: {} };
  const world = new World(still, setup.ships, { seed: 2 });
  const recording = new Recording(setup, world);
  const step = () => { const keys = [{ thrust: true }, {}]; recording.addInputs(keys); world.step(keys); };
  for (let i = 0; i < Math.round(seconds / world.dt); i++) step();
  return { world, recording, step };
}

test('a replay starts the asked time before the end, or with a shorter fight at its start', () => {
  const { recording } = fight(6);
  const last = new Replay(recording, 2);
  assert.ok(Math.abs((recording.steps - last.from) * last.world.dt - 2) < 0.01);
  assert.equal(new Replay(recording, 60).from, 0);
  assert.equal(new Replay(recording).from, 0);
});

test('catching up leads to the part to show and leaves no events to draw or hear', () => {
  const { recording, world } = fight(6);
  const replay = new Replay(recording, 1);
  let calls = 0;
  for (; !replay.ready; calls++) replay.catchUp(1);
  assert.ok(calls > 0);
  assert.equal(replay.world.events.length, 0);
  assert.ok(Math.abs(replay.world.time - 5) < 0.02);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  const at = replay.world.time;
  replay.advance();
  assert.equal(replay.world.time, at, 'no further than the fight went');
});

test('steps after the end are not part of the fight, and a fight nobody has lost is not complete', () => {
  const { recording, world, step } = fight(1);
  assert.equal(recording.complete, false);
  world.damageShip(world.ships[1], 999);
  while (!world.over) step();
  assert.equal(recording.complete, true);
  const { steps } = recording;
  for (let i = 0; i < 5; i++) step();
  assert.equal(recording.steps, steps);
  world.loads++; // another world was loaded over it
  assert.equal(recording.complete, false);
});

test('the host\'s ending confirms a recording if ours went the same way, even if we played on past it', () => {
  for (const [late, off] of [[0, 0], [8, 0], [8, 1e-6]]) {
    const { recording, world, step } = fight(1);
    world.damageShip(world.ships[1], 999);
    while (!world.over) step();
    step(); // the host may play a step or two past the end itself
    const ending = JSON.parse(JSON.stringify(saveWorld(world))) as WorldState;
    ending.ships[0].x += off;
    for (let i = 0; i < late; i++) step();
    recording.hostEnding(ending);
    loadWorld(world, ending);
    assert.equal(recording.complete, off === 0, `${late} steps late, ${off} off`);
  }
});
