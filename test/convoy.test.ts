// Convoys (src/sim/convoy.ts): transports that cross the arena with an escort, stopping them, who has won, and what the
// campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { Campaign, parseCampaign } from '../src/campaign.ts';
import { battleResult, hexInfo, holdText, optionText, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hexDistance, hexesOf, type Hex } from '../src/hex.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { starters } from '../src/sides.ts';
import { World } from '../src/sim.ts';
import { damageTransport, underWay } from '../src/sim/convoy.ts';
import { damageShip } from '../src/sim/damage.ts';
import type { CampaignConfig } from '../src/types.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { flyBattle } from './campaign-player.ts';
import { readJson } from './helpers.ts';

const { campaign, ships, game } = await loadConfig(readJson);
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor'), spec = campaign.convoys, kind = campaign.places.find((p) => p.id === 'convoy')!;
const SIDES = [0, 0, 1], ship = (id: string) => ships.find((s) => s.id === id);
const near = (a: number, b: number, off: number, what = '') => assert.ok(Math.abs(a - b) <= off, `${what}: ${a}, not ${b}`);

/** Two ships after a convoy of side 1, with one ship to escort it. Nobody is hurt, unless they are to be. */
function battle(count = 3, { seed = 2, theirs = [B] } = {}): World {
  const teamFleets = [[A, B], theirs], w = new World(weightless, starters(teamFleets, SIDES), { seed, sides: SIDES, teamFleets, convoy: { side: 1, count, spec } });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
const stop = (w: World) => damageTransport(w, w.transports[0], 1e6);
const until = (w: World, done: () => boolean) => { while (!done() && w.time < 120) run(w, 0.1); assert.ok(done()); };
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('transports come in one after another, and fly straight from gate to gate, clear of the central body', () => {
  for (let seed = 1; seed < 6; seed++) {
    const w = battle(3, { seed }), [c] = w.convoys, came: number[] = [], { arena, centralBody: body } = w;
    let last: { x: number; y: number } | null = null;
    while (c.away < 1) {
      run(w, 0.1);
      if (w.transports.length + c.away > came.length) came.push(w.time);
      const [t] = w.transports;
      if (!t || c.away) continue;
      assert.ok(arena.distance(t, body) > body.r + 300);
      if (last) near(arena.distance(last, t), spec.speed * 0.1, spec.speed * 0.02);
      last = { x: t.x, y: t.y };
    }
    came.forEach((t, k) => near(t, spec.first + k * spec.every, 0.15));
    near(arena.distance(last!, c), 0, spec.speed * 0.2, 'to the far gate');
    near(w.time, spec.first + c.length / spec.speed, 0.3);
  }
});

test('a transport whose engines are shot out is stopped, and leaves through a gate of those who did it', () => {
  const w = battle(), [c] = w.convoys;
  until(w, () => w.transports.length === 1);
  damageTransport(w, w.transports[0], spec.hp - 1);
  assert.deepEqual([w.transports[0].hp, c.caught], [1, 0]);
  w.drainEvents();
  damageTransport(w, w.transports[0], 1);
  assert.deepEqual([c.caught, w.sides[w.gates.at(-1)!.player], w.drainEvents().filter((e) => e.type === 'gate').length], [1, 0, 1]);
  run(w, 0.1);
  assert.equal(w.transports.length, 0);
  assert.equal(underWay(c), 2);
});

test('every ship can hurt a transport, and an escort\'s own weapons do nothing to it', () => {
  for (const side of [0, 1]) for (const cfg of ships) {
    const w = new World(weightless, [cfg, cfg], { seed: 1, sides: [0, 1], convoy: { side: 1, count: 1, spec: { ...spec, hp: 1000, first: 0, speed: 1 } } });
    run(w, 0.1);
    const [t] = w.transports, me = w.ships[side], pilot = new AIPilot(w, w.ships[0], 'hard');
    Object.assign(w.ships[1 - side], { x: t.x + 2000, y: -t.y, vx: 0, vy: 0 });
    w.arena.place(me, t.x, t.y - 120);
    Object.assign(me, { vx: 0, vy: 0, angle: Math.PI / 2 });
    for (const s of w.ships) s.invuln = 9999;
    for (let k = 0; k < 120 * 15 && t.hp === 1000; k++) w.step(side ? [{}, { primary: true }] : [pilot.update(), {}]);
    assert.equal(t.hp < 1000, side === 0, `${cfg.id} of side ${side}`);
  }
});

test('homing shots go for the nearest of the enemy\'s ships and transports', () => {
  const w = battle(1), [me, , foe] = w.ships;
  until(w, () => w.transports.length > 0);
  const [t] = w.transports;
  w.arena.place(me, t.x, t.y - 300);
  w.arena.place(foe, t.x, t.y + 300);
  assert.equal(w.lureOf(me), t);
  assert.equal(w.lureOf(foe)?.kind, 'ship', 'but not its own side\'s');
  w.arena.place(foe, t.x, t.y - 400);
  assert.equal(w.lureOf(me), foe);
});

test('it goes on without an escort until no transport is under way, and then it is over', () => {
  const w = battle();
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.deepEqual([w.over, w.endTimer], [false, null]);
  for (let k = 0; k < 3; k++) { until(w, () => w.transports.length > 0); stop(w); run(w, 0.1); }
  end(w);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, true, 0, 3]);
});

test('an escort that is left leaves with the last transport, and who has won goes by whether one was stopped', () => {
  for (const some of [true, false]) {
    const w = battle(2);
    until(w, () => w.transports.length > 0);
    if (some) stop(w);
    until(w, () => w.held);
    const [c] = w.convoys;
    assert.deepEqual([c.caught, c.away, w.ships[2].alive, !!w.ships[2].left], [some ? 1 : 0, some ? 1 : 2, false, true]);
    beat(w, 0, 1); // (nothing is lost in the last moments)
    end(w);
    assert.deepEqual([w.over, w.winner, w.ships[0].alive], [true, some ? 0 : 1, true]);
  }
});

test('once nobody is left to stop them the escort has won, with transports still to come', () => {
  const w = battle();
  until(w, () => w.transports.length > 0);
  stop(w);
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  assert.equal(w.convoys[0].sent, 1, 'and no more come in');
});

test('the text over the fight counts them, until it is over', () => {
  const w = battle();
  assert.equal(holdText(w), 'Transports: 3 to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), 'Transports: 2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1);
  assert.equal(holdText(w), 'Transports: 1 to stop, 1 stopped, 1 got away');
  until(w, () => w.held);
  assert.equal(holdText(w), '');
});

test('it plays the same from a snapshot, and in a replay after going back in it', () => {
  const options = { sides: SIDES, teamFleets: [[A, B], [B]], convoy: { side: 1, count: 3, spec } };
  const setup = { game: calm, ships: starters(options.teamFleets, SIDES), humans: SIDES.map(() => true), options };
  const w = new World(calm, setup.ships, { ...options, seed: 4 }), recording = new Recording(setup, w), hashes: number[] = [];
  // (What pilots did in the same fight. They draw from its random numbers, which a snapshot would not know of.)
  const flown = new World(calm, setup.ships, { ...options, seed: 4 }), pilots = flown.ships.map((s) => new AIPilot(flown, s, 'hard'));
  let other: World | null = null;
  while (!w.over && w.time < 90) {
    const inputs = pilots.map((p) => p.update());
    flown.step(inputs);
    recording.addInputs(inputs);
    w.step(inputs);
    other?.step(inputs);
    hashes.push(hashWorld(w));
    if (!other && w.transports.length === 2) loadWorld(other = new World(calm, setup.ships, { ...options, seed: 4 }), JSON.parse(JSON.stringify(saveWorld(w))));
    if (other) assert.equal(hashWorld(other), hashes.at(-1), `snapshot at ${w.time}`);
  }
  assert.ok(w.over && other && w.convoys[0].caught);
  const replay = new Replay(recording), toEnd = () => { while (!replay.over) replay.advance(); return hashWorld(replay.world); };
  assert.equal(toEnd(), hashes.at(-1));
  replay.seek(0.4);
  while (!replay.ready) replay.catchUp(1000);
  replay.land();
  assert.equal(toEnd(), hashes.at(-1));
});

test('a computer pilot goes for the transports, but turns on an escort that is on top of it', () => {
  const w = battle(1), me = w.ships[0], foe = w.ships[2], pilot = new AIPilot(w, me, 'hard');
  until(w, () => w.transports.length > 0);
  const [t] = w.transports, put = (what: Spot, dx: number) => { w.arena.place(what, t.x + dx, t.y + 100); };
  put(me, 500); put(foe, 1500);
  assert.equal(pilot.transportToStop()?.id, t.id);
  put(foe, 700);
  assert.equal(pilot.transportToStop(), null);
  assert.equal(new AIPilot(w, foe, 'hard').transportToStop(), null, 'and an escort leaves them alone');
  put(foe, 1500);
  stop(w);
  run(w, 0.1);
  assert.equal(pilot.transportToStop(), null);
});
type Spot = { x: number; y: number };

// ---------------------------------------------------------------- in the campaign

/** A campaign with the ark at a convoy that these ships escort. */
function there(guards = [A.id, C.id], change: (rules: CampaignConfig) => void = () => {}): Campaign {
  const rules: CampaignConfig = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(kind), count: 1 }] };
  change(rules);
  const c = Campaign.start(rules, ships, 1), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [guards];
  return c;
}
const full = (c: Campaign) => c.state.fleet.map((s) => s.crew), { transports, all } = kind.options[0].guards!.convoy!, { crew } = kind.options[0].gives as { crew: number };

test('each transport that is stopped brings its crew, and all of them an ace', () => {
  for (let stopped = 1; stopped <= transports; stopped++) {
    const c = there(), had = c.state.crew;
    c.act(0);
    assert.deepEqual(c.battle!.convoy, { side: 1, count: transports, spec });
    const came = c.settle([full(c), [A.crew, 0]], 2, true, stopped), every = stopped === transports;
    assert.equal(c.state.crew - had, stopped * crew);
    assert.equal(c.state.fleet.filter((s) => s.name).length, every ? all!.aces : 0);
    assert.equal(c.state.places.length, 0, 'the convoy is gone');
    assert.match(outcomeText(came, ship, campaign.quests.list), every ? /^You stopped every transport\. You got 36 crew/ : new RegExp(`^You stopped ${stopped} of ${transports} transports\\. You got ${stopped * crew} crew`));
    assert.deepEqual(came.scanned?.map((s) => s.id), [C.id], 'and only the ship that was beaten gives a scan');
    assert.ok(c.state.fleet.slice(0, 2).every((s) => s.wins === 1));
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships), 'and it can be saved');
    assert.equal(battleResult(c, 'won', true, true).title, 'Convoy stopped');
  }
});

test('a convoy that got away is gone, with nothing won but scans', () => {
  const c = there(), had = c.state.crew, { ark } = c.state;
  c.act(0);
  const came = c.settle([full(c), [A.crew, 0]], 2, true, 0);
  assert.deepEqual([c.state.crew, c.state.places.length, c.state.fleet.some((s) => s.wins || s.name)], [had, 0, false]);
  assert.match(outcomeText(came, ship, campaign.quests.list), /^Every transport got away\./);
  assert.deepEqual(c.state.ark, ark);
  assert.equal(battleResult(c, 'lost', true, true).title, 'The convoy got away');
});

test('with every ship of the ark\'s lost it flies on, with the escort that is left, or for good', () => {
  for (const left of [[A.crew, 0], [0, 0]]) {
    const c = there();
    c.act(0);
    c.settle([full(c).map(() => 0), left], 3, false, 2);
    assert.deepEqual(c.state.places.map((p) => p.guards), left[0] ? [[[A.id]]] : []);
  }
});

test('the player reads that beating the escort isn\'t enough, and from afar not what the transports carry', () => {
  const c = there(), [p] = c.state.places;
  c.state.ark = { row: (p.row + 3) % c.rules.map.height, col: p.col };
  c.uncover(p);
  const { text, facts } = hexInfo(c, p, ship), said = [text, ...facts.flat()].join(' ');
  assert.match(said, /3 unarmed transports.*shoot out the engines/);
  assert.doesNotMatch(said, /prisoner|12 crew|\bace\b/);
  assert.match(optionText(c, p, kind.options[0], 0), /^12 crew for each of the 3 transports that you stop, and an ace pilot if you stop them all, 2 ships to beat$/);
});

test('a convoy goes about the map, but never comes for the ark, tells where it is, or runs into it', () => {
  const c = there(undefined, (rules) => { rules.patrols.huntFrom = 0; }), [p] = c.state.places, was = { row: p.row, col: p.col };
  c.state.ark = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 1)!;
  c.state.alarm = 0;
  for (let k = 0; k < 40; k++) {
    // The ark stands in its way, whenever it can.
    const next: Hex | undefined = c.wayOf(p)[0];
    if (next && !c.placeAt(next)) c.state.ark = { row: next.row, col: next.col };
    assert.ok(c.endTurn());
    assert.deepEqual([c.battle, c.state.trail ?? null], [null, null]);
    c.state.alarm = 0;
  }
  assert.deepEqual({ row: p.row, col: p.col }, was, 'it waits');
  c.state.ark = { ...hexesOf(c.rules.map).find((h) => hexDistance(h, p) > 4 && !c.wayOf(p).some((w) => hexDistance(w, h) < 2))! };
  c.endTurn();
  assert.equal(hexDistance(p, was), 1, 'and goes on once the way is clear');
});

test('computer crews stop some of the transports of a convoy', () => {
  let stopped = 0;
  for (let seed = 1; seed < 5; seed++) {
    const c = there([A.id]);
    c.state.seed = seed;
    c.act(0);
    stopped += flyBattle(game, c.battle!)[3] ?? 0;
  }
  assert.ok(stopped >= 4, `${stopped} of 12`);
});

// ---------------------------------------------------------------- on the screen

test('the transports are counted over the fight, and the result says how it went', async () => {
  for (const some of [true, false]) {
    const p = await openGame();
    p.game.setMode('campaign');
    p.game.newCampaign(2);
    const c = p.game.campaign!, at = c.state.places.find((x) => x.kind === 'convoy')!;
    c.state.ark = { row: at.row, col: at.col };
    at.guards = [[A.id]];
    p.game.onMap((x) => x.act(0));
    p.game.startsIn = 0;
    p.tick(1);
    assert.equal(p.text('hold-clock'), 'Transports: 3 to stop');
    const world = p.game.world!;
    p.tickUntil(() => { for (const s of world.ships) s.invuln = 9999; for (const t of world.transports) t.hp = 9999; if (some && world.transports[0]) stop(world); return p.shows('over'); }, 6000);
    assert.match(p.html('id="over"'), some ? /Convoy stopped[^]*You stopped every transport/ : /The convoy got away[^]*Every transport got away/);
  }
});
