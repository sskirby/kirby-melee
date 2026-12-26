// Leaving a battle of the campaign (`retreat`, src/sim/hold-out.ts): a key held for some seconds while the fight goes on,
// then whoever is left gets away and the ark falls back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, crewLeft, flewIn } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { World, type WorldOptions } from '../src/sim.ts';
import { retreat } from '../src/sim/hold-out.ts';
import { starters } from '../src/sides.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { readJson } from './helpers.ts';

const { campaign, ships } = await loadConfig(readJson), { seconds } = campaign.retreat;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1];

/** Two ships and two more to come against two. */
function battle(more: WorldOptions = {}, rules = weightless): World {
  const teamFleets = [[A, B, B, A], [B, B, A]], w = new World(rules, starters(teamFleets, SIDES), { seed: 2, sides: SIDES, teamFleets, ...more });
  for (const s of w.ships) s.invuln = 99;
  return w;
}

test('the ships of that side leave with the crew they have, nobody comes in after them, and the others have won', () => {
  const w = battle(), [a, b] = w.ships;
  a.crew = 3;
  b.alive = false; b.crew = 0; b.lostFor = 0;
  assert.ok(retreat(w, 0));
  assert.deepEqual([a.alive, a.left, b.left, w.gates.length, w.endTimer], [false, true, undefined, 1, w.game.match.endDelay]);
  assert.ok(!retreat(w, 0), 'only once');
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner, w.held], [true, 1, false]);
  assert.deepEqual(crewLeft(w, 0), [3, 0, B.crew, A.crew], 'those in reserve stayed at home');
  assert.equal(flewIn(w, 0), 2);
});

test('a battle that is decided can not be left any more', () => {
  const w = battle();
  w.endTimer = 1;
  assert.ok(!retreat(w, 0));
  assert.deepEqual([w.retreated, w.ships[0].alive], [null, true]);
});

test('whoever leaves has not held out, though the time is up at that moment', () => {
  const w = battle({ holdOut: { side: 0, seconds: 1 } });
  run(w, 1 - w.dt * 1.5);
  retreat(w, 0);
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.held, w.winner], [false, 1]);
});

test('nor has a convoy been stopped, or got through', () => {
  const w = battle({ convoy: { side: 1, count: 3, spec: campaign.convoys } });
  run(w, 2);
  retreat(w, 0);
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, false, 1, 0]);
});

test('a snapshot has it, and so has a replay, at the same moment', () => {
  const options = { seed: 2, sides: SIDES, teamFleets: [[A, B, B, A], [B, B, A]] }, start = starters(options.teamFleets, SIDES);
  const world = new World(calm, start, options), recording = new Recording({ game: calm, ships: start, humans: [true, true, true, true], options }, world);
  for (let i = 0; !world.over; i++) {
    if (i === 90) assert.ok(recording.retreat());
    const inputs = world.ships.map(() => ({ thrust: i % 3 === 0 }));
    recording.addInputs(inputs);
    world.step(inputs);
  }
  assert.ok(!recording.retreat());
  const replay = new Replay(recording);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  assert.equal(replay.world.retreated, 0);
  const other = battle();
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(world))));
  assert.equal(other.retreated, 0);
});

test('the ark falls back, the ships keep their crew, and who guards the place stays, but for those that were beaten', () => {
  const mine = campaign.places.find((p) => p.id === 'mine')!, c = Campaign.start({ ...structuredClone(campaign), terrain: [], places: [{ ...mine, count: 1 }] }, ships, 1), [p] = c.state.places, { from } = c.state;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [[A.id, B.id, B.id]];
  c.act(0);
  const crew = c.state.fleet.map((f) => f.crew), [first] = crew;
  const came = c.settle([[first - 2, ...crew.slice(1)], [0, 5, B.crew]]);
  assert.deepEqual([came.lost, c.state.fleet.map((f) => f.crew)], [[], [first - 2, ...crew.slice(1)]]);
  assert.deepEqual([p.guards, c.state.ark, p.held], [[[B.id, B.id]], from, false]);
});

/** The real game in a battle of a campaign, just begun. */
async function flown(crewFlies = false, tweak: object = {}) {
  const p = await openGame({ tweaks: { 'config/campaign.json': tweak } });
  p.game.setMode('campaign');
  p.game.newCampaign(7);
  const c = p.game.campaign!, y = c.state.places.find((x) => x.kind === 'mine')!;
  c.state.ark = { row: y.row, col: y.col };
  y.guards = [[A.id, B.id]];
  p.game.onMap((x) => x.act(0), crewFlies);
  p.game.startsIn = 0;
  const world = p.game.world!;
  for (const s of world.ships) s.invuln = 999;
  p.tick();
  return { p, c, world };
}

test('its key has to be held, while the fight goes on: let go, and it counts from the start again', async () => {
  const { p, c, world } = await flown(), count = c.state.fleet.length;
  assert.equal(p.text('btn-retreat'), 'Retreat (hold Q)');
  p.down('KeyQ');
  p.tick(60 * (seconds - 1) + 2);
  assert.equal(p.text('btn-retreat'), 'Leaving in 1 (hold Q)');
  assert.ok(world.time > seconds - 1.1, 'no pause');
  p.up('KeyQ');
  p.tick(60 * 2);
  assert.deepEqual([world.retreated, p.text('btn-retreat')], [null, 'Retreat (hold Q)']);
  p.down('KeyQ');
  p.tick(60 * (seconds - 1));
  assert.equal(world.retreated, null);
  p.tick(70);
  assert.equal(world.retreated, 0);
  assert.ok(!p.shows('ark-bar'), 'nothing more to press');
  p.up('KeyQ');
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.match(p.text('over'), new RegExp(`You got away.*${count} ships left\\. The ark falls back\\.`));
  assert.equal(c.state.fleet.length, count);
  assert.ok(!c.placeAt(c.state.ark)?.guards.flat().length, 'away from there');
});

test('a pause lets go of it, and there is none before the battle has begun, or in other fights', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(60 * 3);
  p.press('Escape');
  p.tick(60 * 9);
  assert.equal(world.retreated, null);
  p.up('KeyQ');
  p.press('Escape');
  p.game.startsIn = 2;
  p.game.render();
  assert.ok(!p.shows('btn-retreat'));
  p.game.quitMatch();
  p.game.setMode('duel');
  p.game.startMatch();
  p.tick();
  p.down('KeyQ');
  p.tick(60 * 7);
  assert.deepEqual([p.shows('btn-retreat'), p.game.world!.retreated], [false, null]);
});

test('a crew that flies can be called back, by the button too, for as long as the config says', async () => {
  const { p, world } = await flown(true, { retreat: { seconds: 2 } });
  assert.ok(p.shows('btn-retreat') && !p.shows('btn-ark'));
  assert.ok(p.game.holdButton('retreat'));
  p.tick(60);
  assert.equal(world.retreated, null);
  p.tick(65);
  assert.equal(world.retreated, 0);
});

test('its key gives way to whoever else has it', async () => {
  const { p } = await flown(), [one, ...others] = p.game.config.controls.players;
  Object.assign(p.game.config.controls, { players: [{ ...one, secondary: 'KeyQ' }, ...others] });
  assert.equal(p.game.retreatKey, undefined);
  p.game.render();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold)');
});
