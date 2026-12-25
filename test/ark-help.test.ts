// What the ark does for its ships in a battle of the campaign, once (src/ark-help.ts): a repair crate, a volley, or a ship
// of the reserve early, called with a key while the fight goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { degrees, toRadians } from '../src/angles.ts';
import { canHelp, crewCallsFor, HELP_KINDS, nextInReserve, sendHelp } from '../src/ark-help.ts';
import { crewLeft, flewIn } from '../src/campaign.ts';
import { hashWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { starters } from '../src/sides.ts';
import { World } from '../src/sim.ts';
import { loadConfig } from '../src/config.ts';
import { byId, config, hold, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { readJson } from './helpers.ts';

const { help } = (await loadConfig(readJson)).campaign;
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');

/** Ships of the ark against two of the Dominion, three seats at most on its side: a fourth ship is in reserve. */
function battle(ours = [A, B, C, A], rules = weightless) {
  const spareSeat = ours.length > 3, sides = [...ours.slice(0, 3).map(() => 0), 1, 1, ...(spareSeat ? [0] : [])], teamFleets = [ours, [B, B]];
  const w = new World(rules, starters(teamFleets, sides), { seed: 2, sides, teamFleets, spareSeat });
  for (const s of w.ships) s.invuln = 0;
  return w;
}

test('a repair crate appears by the ship, clear of the planet, and gives half a crew to whoever touches it', () => {
  const { r } = battle().centralBody;
  for (const [x, y, angle] of [[0, 700, 0], [r + 80, 0, 180], [0, -r - 80, 90]]) {
    const w = battle(), [s] = w.ships;
    Object.assign(s, { x, y, angle: toRadians(degrees(angle)), crew: 1, vx: 0, vy: 0 });
    assert.ok(sendHelp(w, 'crate', help));
    const [crate] = w.powerUps;
    assert.ok(w.arena.distance(crate, w.centralBody) > w.centralBody.r + crate.r, 'not in the planet');
    assert.ok(w.arena.distance(crate, s) < 300);
    run(w, w.game.powerUps.arrivalSeconds + 0.1);
    Object.assign(s, { x: crate.x, y: crate.y });
    run(w, 0.1);
    assert.equal(s.crew, 1 + Math.round(s.crewMax * help.crate.crewShare));
    assert.equal(w.powerUps.length, 0);
  }
});

test('a volley flies past the ship at the nearest enemy, through its own ships', () => {
  const w = battle(), [s, partner, third, foe, other] = w.ships;
  Object.assign(s, { x: -1500, y: 900 }); Object.assign(partner, { x: -1400, y: 900 }); Object.assign(third, { x: -1450, y: 950 });
  Object.assign(foe, { x: -900, y: 900 }); Object.assign(other, { x: 1500, y: -900 });
  const before = w.ships.map((x) => x.crew);
  assert.ok(sendHelp(w, 'volley', help));
  assert.equal(w.projectiles.length, help.volley.rows * help.volley.shells);
  hold(w, help.volley.seconds, [{}], ...w.ships);
  assert.deepEqual([s, partner, third, other].map((x) => x.crew), [0, 1, 2, 4].map((i) => before[i]));
  assert.ok(foe.crew < before[3], 'hit');
});

test('a ship called early is a fourth beside the three, and the fleet counts it', () => {
  const w = battle(), spare = w.ships.at(-1)!;
  run(w, 8);
  assert.ok(!spare.alive, 'nobody comes by themselves');
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  assert.equal(nextInReserve(w)?.id, A.id);
  assert.equal(flewIn(w, 0), 3);
  assert.ok(sendHelp(w, 'reserve', help));
  assert.ok(!canHelp(w, 'reserve'), 'only one seat');
  run(w, w.game.match.gate.openSeconds + 1);
  assert.ok(w.ships.at(-1)!.alive);
  assert.equal(w.ships.at(-1)!.nth, 3);
  assert.equal(flewIn(w, 0), 4);
  assert.equal(crewLeft(w, 0).length, 4);
  w.ships[0].alive = false; w.ships[0].lostFor = 0;
  run(w, 8);
  assert.ok(!w.ships[0].alive, 'nobody is left for the first seat');
});

test('the empty seat keeps no battle going: without the others and a reserve, it is lost', () => {
  const w = battle();
  for (const s of w.ships.slice(0, 3)) { s.alive = false; s.nth = 3; }
  assert.deepEqual(w.sidesLeft(), [1]);
});

test('with no more than three ships there is none to send, and nothing can be called once it is decided', () => {
  const w = battle([A, B, C]);
  assert.equal(w.ships.length, 5);
  assert.ok(!canHelp(w, 'reserve') && canHelp(w, 'crate') && canHelp(w, 'volley'));
  w.endTimer = 1;
  assert.ok(!sendHelp(w, 'crate', help));
  assert.equal(w.powerUps.length, 0);
});

test('a crew that flies by itself calls for a crate at half its people', () => {
  const w = battle(), [s] = w.ships;
  assert.equal(crewCallsFor(w), null);
  s.crew = Math.floor(s.crewMax / 2);
  assert.equal(crewCallsFor(w), 'crate');
});

test('a replay has the ark\'s help in it at the same moment, also after a jump back', () => {
  for (const kind of HELP_KINDS) {
    const sides = [0, 0, 0, 1, 1, 0], options = { sides, teamFleets: [[A, B, C, A], [B, B]], spareSeat: true };
    const setup = { game: config, ships: starters(options.teamFleets, sides), humans: sides.map((_, i) => !i), options, help };
    const world = new World(config, setup.ships, { ...options, seed: 7 }), recording = new Recording(setup, world);
    const pilots = world.ships.map((s, i) => (i ? new AIPilot(world, s) : null));
    const play = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        const keys = pilots.map((p) => p?.update() ?? { thrust: true });
        recording.addInputs(keys);
        world.step(keys);
      }
    };
    play(200);
    assert.ok(recording.call(kind));
    const called = recording.steps;
    play(400);
    const end = hashWorld(world), replay = new Replay(recording);
    const toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
    assert.equal(toEnd(), end, kind);
    for (const from of [called - 100, called + 100]) {
      replay.seek(from / recording.steps);
      while (!replay.ready) replay.catchUp(1000);
      replay.land();
      assert.equal(toEnd(), end, `${kind}, again from step ${from}`);
    }
  }
});

/** The real game in a battle with the Dominion's flagship, which the player flies, or the crew does. */
async function flown({ fleet = 4, crewFlies = false, safe = true }: { fleet?: number; crewFlies?: boolean; safe?: boolean } = {}) {
  const p = await openGame();
  p.game.setMode('campaign');
  p.game.startMatch();
  p.game.newCampaign(7);
  const c = p.game.campaign!, [first] = c.state.fleet;
  while (c.state.fleet.length < fleet) c.state.fleet.push({ ...first });
  c.state.alarm = c.rules.alarm.max; // the flagship is there
  p.game.onMap((x) => x.attackFlagship(), crewFlies);
  p.game.startsIn = 0;
  const world = p.game.world!;
  if (safe) for (const s of world.ships) s.invuln = 999;
  p.tick();
  return { p, world };
}

test('a key asks the ark for help while the fight goes on, 1 to 3 pick, and that is all for this battle', async () => {
  const { p, world } = await flown();
  assert.equal(p.text('btn-ark'), 'Call the ark (E)');
  assert.ok(!p.shows('btn-help-crate'));
  p.press('Digit1');
  assert.equal(world.powerUps.length, 0, 'not before the ark is asked');
  p.press('KeyE');
  const name = nextInReserve(world)!.name, before = world.time;
  assert.deepEqual(['btn-help-crate', 'btn-help-volley', 'btn-help-reserve', 'btn-ark'].map((id) => p.text(id)), ['Repair crate (1)', 'Volley (2)', `Send in ${name} (3)`, 'Not now (E)']);
  p.tick(10);
  assert.ok(world.time > before, 'no pause');
  p.press('KeyE');
  assert.ok(!p.shows('btn-help-crate'));
  p.press('KeyE');
  p.press('Digit3');
  assert.ok(!world.ships.some((s) => s.onCall), 'called');
  assert.ok(!p.shows('ark-bar'), 'once in a battle');
  p.press('KeyE');
  p.press('Digit1');
  assert.equal(world.powerUps.length, 0);
});

test('the ark has no ship to send when all of them are in the fight', async () => {
  const { p, world } = await flown({ fleet: 3 });
  p.press('KeyE');
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  p.press('Digit3');
  assert.equal(p.game.help, 'asked', 'it can still do something else');
  p.press('Digit2');
  assert.equal(p.game.help, 'used');
  assert.ok(world.projectiles.length >= help.volley.rows * help.volley.shells);
});

test('a crew that flies has no button for it, and calls by itself', async () => {
  const { p, world } = await flown({ crewFlies: true });
  assert.ok(!p.shows('ark-bar'));
  assert.equal(p.game.help, 'ready');
  world.ships[0].crew = 1;
  p.tick(2);
  assert.equal(p.game.help, 'used');
});

test('the buttons keep up with the fight: no reserve is offered that has come in already, and none once it is decided', async () => {
  const { p, world } = await flown();
  p.press('KeyE');
  p.strike(1); // whose place the fourth ship takes
  p.tick(60 * 5);
  assert.equal(p.text('btn-help-reserve'), 'No reserve left (3)');
  world.endTimer = 1;
  p.tick();
  assert.ok(!p.shows('ark-bar'));
});

test('other fights have no ark, and neither has the next battle an old call', async () => {
  const { p } = await flown();
  p.press('KeyE');
  p.press('Digit2');
  p.game.quitMatch();
  p.game.startMatch();
  p.game.startBattle();
  assert.equal(p.game.help, 'ready');
  p.game.quitMatch();
  p.game.setMode('duel');
  p.game.startMatch();
  p.tick();
  assert.equal(p.game.help, null);
  assert.ok(!p.shows('ark-bar'));
});

test('a replay of a fight that the crew flew has the crate it called for, seen by the pilots at the same moment', async () => {
  const { p, world } = await flown({ crewFlies: true, safe: false }), recording = p.game.recording!;
  p.tickUntil(() => p.game.help === 'used', 60 * 60);
  p.tick(120);
  assert.equal(p.game.state, 'playing');
  const replay = new Replay(recording);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
});
