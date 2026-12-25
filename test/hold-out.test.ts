// Battles that are won by lasting (src/sim/hold-out.ts): ships that keep coming in through gates, the clock, who has won,
// and what the campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, crewLeft, flewIn } from '../src/campaign.ts';
import { battleResult, holdText, optionText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { starters } from '../src/sides.ts';
import { World } from '../src/sim.ts';
import type { HoldOut } from '../src/sim/hold-out.ts';
import { damageShip } from '../src/sim/damage.ts';
import { battleTheme } from '../src/terrain.ts';
import type { CampaignConfig, CampaignGuards } from '../src/types.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';

const { campaign, ships, game } = await loadConfig(readJson);
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');

const SIDES = [0, 0, 1, 1];
/** Two ships that have to last ten seconds, against two that come in after `arrivals`. */
function battle({ arrivals = [0, 0, 0, 5], theirs = [B, C], ...holdOut }: Partial<HoldOut> & { arrivals?: number[]; theirs?: typeof A[] } = {}): World {
  const teamFleets = [[A, B], theirs];
  const w = new World(weightless, starters(teamFleets, SIDES), { seed: 2, sides: SIDES, teamFleets, arrivals, holdOut: { side: 0, seconds: 10, ...holdOut } });
  for (const s of w.ships) s.invuln = 999;
  return w;
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('ships come in through gates, each at its own time', () => {
  const w = battle({ arrivals: [0, 0, 3, 6] }), alive = () => w.ships.map((s) => s.alive);
  assert.deepEqual(alive(), [true, true, false, false]);
  assert.deepEqual(w.sidesLeft(), [0, 1], 'though none of theirs is there yet');
  const came = [0, 0];
  while (w.time < 9) { run(w, 0.1); [2, 3].forEach((i, k) => { if (w.ships[i].alive) came[k] ||= w.time; }); }
  came.forEach((t, k) => assert.ok(Math.abs(t - [3, 6][k]) < 0.2, `${k}: ${t}`));
  assert.deepEqual(w.ships.slice(2).map((s) => [s.cfg.id, s.nth]), [[B.id, 0], [C.id, 1]]);
});

test('once the time is up the enemies who are left fly off, and it is won', () => {
  const w = battle();
  run(w, 9.8);
  assert.deepEqual([w.held, w.ships.map((s) => s.alive)], [false, [true, true, true, true]]);
  run(w, 0.4);
  assert.deepEqual([w.held, w.ships.map((s) => s.alive), w.ships.map((s) => !!s.left)], [true, [true, true, false, false], [false, false, true, true]]);
  assert.equal(w.gates.length, 2, 'each through a gate that closes behind it');
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 0]);
  assert.equal(w.ships.filter((s) => s.alive).length, 2, 'and nobody comes back');
  assert.ok(crewLeft(w, 1).every((n) => n > 0), 'they weren\'t beaten');
});

test('beating them all before that wins too, unless it goes on to the end', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd });
    run(w, 1);
    beat(w, 2, 3);
    end(w);
    assert.deepEqual([w.over, w.held], [!toTheEnd, false]);
    run(w, 10);
    assert.deepEqual([w.over, w.held, w.winner], [true, toTheEnd, 0]);
  }
});

test('beating those who are there is not enough while more are to come', () => {
  const w = battle({ arrivals: [0, 0, 0, 8] });
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.equal(w.over, false);
});

test('whoever has to last loses with their last ship, however long the clock still runs', () => {
  for (const toTheEnd of [false, true]) {
    const w = battle({ toTheEnd });
    run(w, 1);
    beat(w, 0, 1);
    run(w, 11 + w.game.match.endDelay);
    assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  }
});

test('a last ship that is lost with the last enemy is no win, though it had to go on to the end', () => {
  const w = battle({ arrivals: [0, 0, 0, 0], toTheEnd: true });
  run(w, 1);
  beat(w, 0, 1, 2, 3);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, -1]);
});

test('a battle that nobody has to last ends as ever, whoever comes in late', () => {
  const teamFleets = [[A, B], [B, C]], w = new World(calm, starters(teamFleets, SIDES), { seed: 2, sides: SIDES, teamFleets });
  assert.deepEqual([w.held, w.late, holdText(w)], [false, [false, false, false, false], '']);
});

test('it plays the same in a replay, also after going back in it', () => {
  const options = { sides: SIDES, teamFleets: [[A, B], [B, C]], arrivals: [0, 0, 2, 5], holdOut: { side: 0, seconds: 8 } };
  const setup = { game: calm, ships: starters(options.teamFleets, SIDES), humans: SIDES.map(() => true), options };
  const w = new World(calm, setup.ships, { ...options, seed: 4 }), recording = new Recording(setup, w), hashes: number[] = [];
  while (!w.over && w.time < 20) {
    const inputs = w.ships.map((_, i) => ({ left: i === 0, right: false, thrust: hashes.length % 90 < 30, primary: true, secondary: false }));
    recording.addInputs(inputs);
    w.step(inputs);
    hashes.push(hashWorld(w));
  }
  assert.ok(w.held);
  const replay = new Replay(recording);
  const toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
  assert.equal(toEnd(), hashes.at(-1));
  for (const from of [60, hashes.length - 40]) {
    replay.seek(from / recording.steps);
    while (!replay.ready) replay.catchUp(1000);
    replay.land();
    assert.equal(toEnd(), hashes.at(-1), `again from step ${from}`);
  }
});

test('a shower comes from outside, whatever the arena would have had', () => {
  for (let seed = 1; seed < 9; seed++) assert.equal(battleTheme(game, 'normal', seed, { shower: true })?.asteroidField.layout, 'shower');
  assert.equal(battleTheme(game, 'normal', 1, { shower: false, asteroids: 1 }), undefined);
});

// ---------------------------------------------------------------- in the campaign

const station = campaign.places.find((p) => p.id === 'station')!, { holdOut } = station.options[0].guards!;

/** A campaign with the ark at a station that these ships are after. */
function there(guards: string[], over: Partial<CampaignGuards> = {}): Campaign {
  const rules: CampaignConfig = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(station), count: 1 }] };
  Object.assign(rules.places[0].options[0].guards!, over);
  const c = Campaign.start(rules, ships, 1), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.visited = true;
  p.guards = [guards];
  return c;
}

test('at a station the ships come one after the other, and the clock is for the ark\'s side', () => {
  const c = there([A.id, B.id, C.id]);
  c.act(0);
  const { arrivals, sides, holdOut: rule } = c.battle!;
  assert.deepEqual(rule, { side: 0, seconds: holdOut!.seconds });
  assert.deepEqual(arrivals!.filter((_, i) => sides[i] === 1), [0, 1, 2].map((k) => holdOut!.first + k * holdOut!.every));
  assert.ok(arrivals!.every((t, i) => sides[i] === 1 || t === 0));
  const w = worldOf(game, c.battle!);
  assert.equal(holdText(w), `Hold out: ${holdOut!.seconds} s`);
});

test('a battle that is held is won, and only the ships that were beaten give a scan', () => {
  const c = there([C.id, B.id]);
  assert.match(optionText(c, c.state.places[0], station.options[0], 0), /2 ships to hold off for 60 seconds, or beat$/);
  c.act(0);
  const came = c.settle([c.state.fleet.map((s) => s.crew), [0, B.crew]], 2, true);
  assert.deepEqual(came.scanned?.map((s) => s.id), [C.id]);
  assert.equal(c.choices.length > 0, true, 'the scientists are aboard');
  assert.equal(c.state.places.length, 0, 'and the station is empty');
  assert.equal(battleResult(c, 'won', true).title, 'You held out');
  assert.equal(battleResult(c, 'won').title, 'Battle won');
});

test('the ship of the ark\'s that flew keeps the crew it has at the end', () => {
  const w = battle();
  run(w, 1);
  w.ships[0].crew = 3;
  run(w, 12);
  assert.deepEqual([crewLeft(w, 0), flewIn(w, 0)], [[3, B.crew], 2]);
});

test('Shower season is won by a ship that is still there when the time is up, and by nothing else', () => {
  const card = campaign.quests.list.find((q) => q.id === 'shower-season')!, step = card.steps.findIndex((s) => s.fight);
  for (const held of [true, false]) {
    const c = Campaign.start({ ...structuredClone(campaign), terrain: [] }, ships, 3);
    c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 99, guards: [A.id] }];
    c.fightFor(c.state.quests[0]);
    const { setting, holdOut: rule } = c.battle!;
    assert.deepEqual([setting?.shower, rule?.toTheEnd], [true, true]);
    const { crew } = c.state, came = c.settle([held ? c.state.fleet.map((s) => s.crew) : c.state.fleet.map(() => 0), [A.crew]], undefined, held);
    assert.deepEqual([came.won ?? false, c.state.crew - crew >= card.gives!.crew!], [held, held]);
    assert.equal(c.state.quests.length, 0);
  }
});

// ---------------------------------------------------------------- on the screen

test('the clock counts down over the fight, and the result strikes out only the ships that were beaten', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  p.game.newCampaign(2);
  const c = p.game.campaign!, at = c.state.places.find((x) => x.kind === 'station')!;
  c.state.ark = { row: at.row, col: at.col };
  Object.assign(at, { visited: true, guards: [[A.id, B.id]] });
  p.game.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  assert.equal(p.text('hold-clock'), 'Hold out: 60 s');
  const { world } = p.game;
  /** Nobody is lost, whenever they come in. */
  const safely = (done: () => boolean) => p.tickUntil(() => { for (const s of world!.ships) s.invuln = 999; return done(); }, 6000);
  safely(() => world!.time > 30);
  p.game.render();
  assert.equal(p.text('hold-clock'), 'Hold out: 30 s');
  const first = world!.ships.findIndex((s) => s.side === 1);
  world!.ships[first].invuln = 0;
  damageShip(world!, world!.ships[first], 999);
  safely(() => p.shows('over'));
  assert.match(p.html('id="over"'), /You held out/);
  assert.deepEqual([...p.html('id="over"').matchAll(/lost line-through[^>]*>([^<]+)/g)].map((m) => m[1]), [A.name]);
});
