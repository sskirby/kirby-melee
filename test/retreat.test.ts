// Leaving a battle of the campaign (src/sim/way-out.ts): a key held for a moment opens a gate some way off, the ships that
// fly into it get away, and the ark falls back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, crewLeft, flewIn } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { Recording, Replay } from '../src/replay.ts';
import { World, type WorldOptions } from '../src/sim.ts';
import { callWayOut, stillHere, wayOutOf } from '../src/sim/way-out.ts';
import { sendHelp } from '../src/ark-help.ts';
import { AIPilot } from '../src/ai.ts';
import { holdText } from '../src/campaign-words.ts';
import type { Ship } from '../src/entities.ts';
import { starters } from '../src/sides.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { readJson } from './helpers.ts';

const { campaign, ships } = await loadConfig(readJson), { away, openSeconds } = campaign.retreat;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1];

/** Two ships and two more to come against two. */
function battle(more: WorldOptions = {}, rules = weightless): World {
  const teamFleets = more.teamFleets ?? [[A, B, B, A], [B, B, A]], w = new World(rules, starters(teamFleets, SIDES), { seed: 2, sides: SIDES, teamFleets, wayOut: campaign.retreat, ...more });
  for (const s of w.ships) s.invuln = 99;
  return w;
}

/** Put a ship into the way out, as if it had flown there. */
function into(w: World, s: Ship): void {
  const { x, y } = wayOutOf(w, s.side)!;
  w.arena.place(s, x, y);
}

/** Until the fight is over. */
const toTheEnd = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('a gate opens some way off, clear of everything, and then stands open', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const w = battle({ seed, mines: { count: 16, spec: campaign.mines } }, calm), [a, , c, d] = w.ships;
    assert.ok(callWayOut(w, 0));
    const gate = wayOutOf(w, 0)!, far = (at: { x: number; y: number }) => w.arena.distance(gate, at);
    assert.ok(Math.abs(far(a) - away) < 1);
    assert.ok(far(w.centralBody) > w.centralBody.r + gate.r + 100);
    for (const m of w.mines) assert.ok(far(w.centralBody) - w.arena.distance(m, w.centralBody) > m.spec.trigger + gate.r, 'out of the belt');
    assert.ok(Math.min(far(c), far(d)) > away / 2, 'not at the enemy');
    assert.ok(!callWayOut(w, 0), 'only once');
  }
  const w = battle();
  callWayOut(w, 0);
  into(w, w.ships[0]);
  run(w, openSeconds - 0.1);
  assert.ok(w.ships[0].alive, 'not open yet');
  assert.equal(holdText(w), 'Gate opens in 1 s');
  Object.assign(w.ships[0], { x: 0, y: -1000 });
  run(w, 20);
  assert.deepEqual([wayOutOf(w, 0)!.t, w.endTimer, stillHere(w)], [0, null, 2]);
  assert.equal(holdText(w), 'Fly into the gate: 2 ships to go');
});

test('ships that reach it leave with the crew they have, nobody comes in after them, and once all are away the others have won', () => {
  const w = battle(), [a, b] = w.ships;
  a.crew = 3;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  into(w, a);
  run(w, 0.05);
  assert.deepEqual([a.alive, a.left, w.endTimer, holdText(w)], [false, true, null, 'Fly into the gate: 1 ship to go']);
  run(w, w.game.match.gate.waitSeconds + 1);
  assert.equal(w.ships[0], a, 'nobody takes its place');
  into(w, b);
  run(w, 0.05);
  assert.deepEqual([w.endTimer !== null, holdText(w)], [true, '']);
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner, w.held, wayOutOf(w, 0)], [true, 1, false, undefined]);
  assert.deepEqual(crewLeft(w, 0), [3, B.crew, B.crew, A.crew], 'those in reserve stayed at home');
  assert.equal(flewIn(w, 0), 2);
});

test('who is shot down on the way is lost, and no enemy gets through it', () => {
  const w = battle(), [a, b, c] = w.ships;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  w.arena.place(c, wayOutOf(w, 0)!.x, wayOutOf(w, 0)!.y);
  run(w, 0.05);
  assert.ok(c.alive);
  w.arena.place(c, 0, -1000);
  into(w, a);
  b.invuln = 0;
  w.damageShip(b, 999);
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner, crewLeft(w, 0).slice(0, 2)], [true, 1, [a.crew, 0]]);
});

test('a ship that was on its way in turns back, and the ark can send none', () => {
  const w = battle({ spareSeat: false }), [a, b] = w.ships;
  b.invuln = 0;
  w.damageShip(b, 999);
  const { waitSeconds, openSeconds: opens } = w.game.match.gate;
  run(w, waitSeconds - opens / 2);
  assert.ok(w.gates.some((g) => g.t > 0), 'its gate is opening');
  callWayOut(w, 0);
  run(w, waitSeconds + 1);
  assert.deepEqual([w.gates.length, w.ships[1].alive, a.alive], [1, false, true]);
  assert.ok(!sendHelp(w, 'reserve', campaign.help));
  assert.deepEqual(crewLeft(w, 0), [A.crew, 0, B.crew, A.crew]);
});

test('those left behind can still win, also when the last ships of both sides go at once', () => {
  const w = battle({ teamFleets: [[A, B], [B, B]] }), [a, b, c, d] = w.ships;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  into(w, a);
  run(w, 0.05);
  for (const s of [c, d]) { s.invuln = 0; w.damageShip(s, 999); }
  assert.ok(b.alive);
  toTheEnd(w);
  assert.deepEqual([w.over, w.winner], [true, 0]);

  const v = battle({ teamFleets: [[A, B], [B, B]] });
  callWayOut(v, 0);
  run(v, openSeconds + 0.1);
  into(v, v.ships[0]);
  run(v, 0.05);
  for (const s of v.ships.slice(1)) { s.invuln = 0; v.damageShip(s, 999); }
  toTheEnd(v);
  assert.deepEqual([v.over, v.winner], [true, 0], 'one of ours lives');
});

test('people out in drones go home with the ship that leaves', () => {
  const D = ships.find((s) => (['primary', 'secondary'] as const).some((slot) => { const ab = s[slot]; return ab?.type === 'summon' && ab.crewFromShip; }))!;
  const w = battle({ teamFleets: [[D, B], [B, A]] }), [a] = w.ships, slot = a.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  for (let i = 0; i < 60; i++) w.step([{ [slot]: i % 20 > 3 }]);
  const out = w.drones.filter((d) => d.owner === a).reduce((n, d) => n + d.crew, 0);
  assert.ok(out > 0 && a.crew < D.crew);
  callWayOut(w, 0);
  wayOutOf(w, 0)!.t = 0;
  into(w, a);
  run(w, 0.05);
  assert.deepEqual([a.left, a.crew], [true, D.crew]);
});

test('a battle that is decided can not be left any more, nor one without a ship there, or that has no way out', () => {
  const w = battle();
  w.endTimer = 1;
  assert.ok(!callWayOut(w, 0));
  const v = battle();
  for (const s of v.ships.slice(0, 2)) s.alive = false;
  assert.ok(!callWayOut(v, 0));
  assert.ok(!callWayOut(battle({ wayOut: undefined }), 0));
});

test('whoever is away has not held out, unless somebody stayed to do so', () => {
  const holds = (stay: boolean) => {
    const w = battle({ holdOut: { side: 0, seconds: openSeconds + 1 } }), [a, b] = w.ships;
    callWayOut(w, 0);
    run(w, openSeconds + 0.1);
    into(w, a);
    if (!stay) into(w, b);
    run(w, 1);
    toTheEnd(w);
    return [w.held, w.winner];
  };
  assert.deepEqual([holds(false), holds(true)], [[false, 1], [true, 0]]);
  // (Nobody else is there: only lasting wins.)
  const w = battle({ holdOut: { side: 0, seconds: 60, toTheEnd: true }, teamFleets: [[A, B], [B, A]] });
  for (const s of w.ships.slice(2)) s.alive = false;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  for (const s of w.ships.slice(0, 2)) into(w, s);
  toTheEnd(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, -1]);
});

test('nor has a convoy been stopped, or got through', () => {
  const w = battle({ convoy: { side: 1, count: 3, spec: campaign.convoys } });
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  for (const s of w.ships.slice(0, 2)) into(w, s);
  toTheEnd(w);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, false, 1, 0]);
});

test('computer pilots of that side fly to it, and those of the other go on fighting', () => {
  const w = battle({}, calm), pilots = w.ships.map((s) => new AIPilot(w, s));
  callWayOut(w, 0);
  for (const s of w.ships) s.invuln = 99;
  while (!w.over && w.time < 40) w.step(pilots.map((p) => p.update()));
  assert.deepEqual([w.over, w.winner, w.ships.map((s) => !!s.left)], [true, 1, [true, true, false, false]]);
});

test('a snapshot has it, and so has a replay, at the same moment', () => {
  const options = { seed: 2, sides: SIDES, teamFleets: [[A, B, B, A], [B, B, A]], wayOut: campaign.retreat }, start = starters(options.teamFleets, SIDES);
  const world = new World(calm, start, options), recording = new Recording({ game: calm, ships: start, humans: [true, true, true, true], options }, world);
  for (let i = 0; i < 600; i++) {
    if (i === 90) assert.ok(recording.callWayOut());
    const inputs = world.ships.map(() => ({ thrust: i % 3 === 0 }));
    recording.addInputs(inputs);
    world.step(inputs);
  }
  assert.ok(!recording.callWayOut());
  const replay = new Replay(recording);
  for (let i = 0; i < 600; i++) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  assert.equal(replay.world.leaving, 0);
  const other = battle(), saved = JSON.parse(JSON.stringify(saveWorld(world)));
  loadWorld(other, saved);
  assert.deepEqual([other.leaving, wayOutOf(other, 0)], [0, wayOutOf(world, 0)]);
  assert.throws(() => loadWorld(other, { ...saved, leaving: 7 }), /leaves/);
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

test('its key has to be held for a moment, and then whoever flies into the gate has got away', async () => {
  const { p, c, world } = await flown(), count = c.state.fleet.length;
  assert.equal(p.text('btn-retreat'), 'Retreat (hold Q)');
  p.down('KeyQ');
  p.tick(30);
  p.up('KeyQ');
  p.tick(60);
  assert.deepEqual([world.leaving, p.shows('hold-clock')], [null, false], 'a tap does nothing');
  p.down('KeyQ');
  p.tick(70);
  p.up('KeyQ');
  assert.equal(world.leaving, 0);
  assert.ok(!p.shows('btn-retreat') && p.shows('btn-ark'), 'once, and the ark still helps');
  assert.match(p.text('hold-clock'), /^Gate opens in \d s$/);
  const gate = wayOutOf(world, 0)!;
  p.tick(60 * openSeconds);
  assert.equal(p.game.state, 'playing');
  // (One of them doesn't make it.)
  const mine = world.ships.filter((s) => s.side === 0 && s.alive);
  mine[1].invuln = 0;
  world.damageShip(mine[1], 9999);
  for (const s of mine) if (s.alive) world.arena.place(s, gate.x, gate.y);
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.match(p.text('over'), new RegExp(`You got away.*${count - 1} ships left\\. The ark falls back\\.`));
  assert.equal(c.state.fleet.length, count - 1);
  assert.ok(!c.placeAt(c.state.ark)?.guards.flat().length, 'away from there');
});

test('called for in vain: with every ship lost on the way, the battle is lost like any other', async () => {
  const { p, world } = await flown();
  p.game.retreat();
  for (const s of world.ships) if (s.side === 0) { s.invuln = 0; world.damageShip(s, 9999); }
  p.tick(60 * 4);
  assert.equal(p.game.state, 'over');
  assert.doesNotMatch(p.text('over'), /got away/);
});

test('a pause lets go of it, and there is none before the battle has begun, or in other fights', async () => {
  const { p, world } = await flown();
  p.down('KeyQ');
  p.tick(30);
  p.press('Escape');
  p.tick(60 * 3);
  assert.equal(world.leaving, null);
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
  p.tick(60 * 3);
  assert.deepEqual([p.shows('btn-retreat'), p.game.world!.leaving], [false, null]);
});

test('a crew that flies can be called back, by the button too, and flies there by itself', async () => {
  const { p, world } = await flown(true);
  assert.ok(p.shows('btn-retreat') && !p.shows('btn-ark'));
  assert.ok(p.game.holdButton('retreat'));
  p.tick(70);
  assert.equal(world.leaving, 0);
  p.tick(60 * 40);
  assert.match(p.text('over'), /You got away/);
});

test('its key gives way to whoever else has it', async () => {
  const { p } = await flown(), [one, ...others] = p.game.config.controls.players;
  Object.assign(p.game.config.controls, { players: [{ ...one, secondary: 'KeyQ' }, ...others] });
  assert.equal(p.game.retreatKey, undefined);
  p.game.render();
  assert.equal(p.text('btn-retreat'), 'Retreat (hold)');
});
