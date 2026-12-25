// What lies between the places of the campaign's map (src/terrain.ts), what it does to the ark and to the Dominion's ships, and probes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type CampaignState, type Outcome, type Place } from '../src/campaign.ts';
import { actionsAt, hexInfo, outcomeText, whyNot } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hexDistance, hexesOf, hexToward, sameHex, WAY_COUNT, wayTo, type Hex } from '../src/hex.ts';
import { battleTheme, type Terrain } from '../src/terrain.ts';
import { World } from '../src/sim.ts';
import { worldOf } from './campaign-player.ts';
import { readJson, shipById } from './helpers.ts';
import type { CampaignConfig, CampaignPlace } from '../src/types.ts';

const { game, ships, campaign: shipped } = await loadConfig(readJson);
const at = (row: number, col: number): Hex => ({ row, col });
const patrolKind = shipped.places.find((p) => p.id === 'patrol')!, gates = shipped.places.filter((p) => p.gate);
const spot: CampaignPlace = { id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 0, where: [0, 1], options: [{ name: 'Search', gives: { metal: 7 } }], alarm: 0 };

/** A campaign on an empty map, with the ark in the middle of it, this terrain and these places. */
function on(terrain: Terrain[], places: Partial<Place>[] = [], over: Partial<CampaignConfig> = {}): Campaign {
  const rules = { ...shipped, dominion: ['iron_swarm'], terrain: shipped.terrain.map((t) => ({ ...t, count: 0 })), places: [spot, patrolKind, ...gates].map((p) => ({ ...p, count: 0 })), ...over };
  const c = Campaign.start(rules, ships, 1);
  Object.assign(c.state, { ark: at(4, 4), from: at(4, 4), flagship: at(0, 12), terrain, seen: [], places: places.map((p) => ({ kind: 'spot', name: 'Spot', guards: [[]], held: false, ...at(0, 0), ...p })) });
  return c;
}
const lies = (kind: string, ...hexes: Hex[]): Terrain => ({ kind, hexes });
const patrol = (h: Hex, goal: Hex): Partial<Place> => ({ kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], ...h, goal });
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const info = (c: Campaign, h: Hex) => hexInfo(c, h, (id) => shipById(ships, id));

test('the six ways from a hex lead to its neighbours, and straight on', () => {
  for (const from of [at(4, 4), at(3, 4)]) {
    const beside = Array.from({ length: WAY_COUNT }, (_, way) => hexToward(from, way));
    assert.equal(new Set(beside.map((h) => `${h.row} ${h.col}`)).size, 6);
    beside.forEach((h, way) => {
      assert.equal(hexDistance(from, h), 1);
      const far = hexToward(from, way, 5);
      assert.equal(hexDistance(from, far), 5);
      assert.deepEqual([wayTo(from, h), wayTo(from, far)], [way, way]);
    });
  }
  assert.deepEqual(hexToward(at(4, 4), 0, 2), at(4, 6));
});

test('every map has terrain, which leaves the start, the places and the ways around it free', () => {
  for (let seed = 0; seed < 100; seed++) {
    const c = Campaign.start(shipped, ships, seed), { ark, flagship, places, terrain = [] } = c.state;
    for (const kind of shipped.terrain) assert.equal(terrain.filter((t) => t.kind === kind.id).length, kind.count, `${kind.id}, seed ${seed}`);
    const all = terrain.flatMap((t) => t.hexes), solid = terrain.filter((t) => c.terrainOf(t).blocks || c.terrainOf(t).leads).flatMap((t) => t.hexes);
    assert.equal(new Set(all.map((h) => `${h.row} ${h.col}`)).size, all.length, 'each on hexes of its own');
    for (const h of all) assert.ok(hexDistance(h, ark) > 2 && !sameHex(h, flagship) && h.row >= 0 && h.row < shipped.map.height && h.col >= 0 && h.col < shipped.map.width, `seed ${seed}`);
    solid.forEach((h, i) => assert.ok(!places.some((p) => sameHex(p, h)) && solid.slice(0, i).every((o) => hexDistance(o, h) > 1), `seed ${seed}`));
    for (const { hexes, kind } of terrain) assert.ok(kind === 'black-hole' ? hexDistance(hexes[0], hexes[1]) > 2 : hexes.every((h) => hexes.length === 1 || hexes.some((o) => hexDistance(o, h) === 1)), `${kind}, seed ${seed}`);
  }
  assert.deepEqual(Campaign.start(shipped, ships, 5).state.terrain, Campaign.start(shipped, ships, 5).state.terrain);
});

test('a star is in the way, and swings the ark on by two more hexes, once a turn', () => {
  const c = on([lies('star', at(4, 6))]);
  c.uncover(at(4, 6));
  assert.equal(c.canMove(at(4, 6)), false);
  assert.equal(info(c, at(4, 6)).title, 'Star');
  assert.equal(whyNot(c, at(4, 6)), '');
  assert.match(say(c.move(at(4, 5))), /^The ark swings round the star: 2 more hexes this turn\.$/);
  assert.equal(c.movesLeft, 3);
  assert.equal(c.canMove(at(4, 7)), true, 'round it, in three steps');
  assert.equal(c.move(at(3, 5)), true, 'beside it still');
  assert.equal(c.movesLeft, 2);
  c.endTurn();
  assert.equal(c.movesLeft, 2);
  assert.match(say(c.move(at(4, 5))), /swings/, 'again in another turn');
});

test('the way around a star can be too long for a turn', () => {
  const c = on([lies('star', at(4, 5)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  c.uncover(at(4, 6));
  assert.equal(c.canMove(at(4, 6)), false);
  assert.match(whyNot(c, at(4, 6)), /no way there/);
});

test('asteroid belts stop the ark, but not for good', () => {
  const c = on([lies('belt', at(4, 5), at(3, 4), at(5, 4), at(3, 5), at(5, 5))]);
  assert.equal(c.canMove(at(4, 6)), false, 'not through them');
  assert.equal(c.move(at(4, 5)), true);
  assert.equal(c.movesLeft, 0);
  assert.match(whyNot(c, at(4, 6)), /among the rocks/);
  c.endTurn();
  assert.equal(c.move(at(4, 7)), true);
});

test('a black hole takes the ark to the other one, and back', () => {
  const c = on([lies('black-hole', at(4, 5), at(1, 10))]), hole = at(4, 5);
  c.uncover(hole);
  assert.equal(c.isCharted(hole), false);
  assert.doesNotMatch(JSON.stringify(info(c, hole).facts), /Leads/);
  assert.match(say(c.move(hole)), /came out of another black hole/);
  assert.deepEqual([c.state.ark, c.state.from, c.movesLeft], [at(1, 10), at(4, 4), 1]);
  assert.ok(c.isSeen(at(1, 11)) && c.isCharted(hole) && c.isCharted(at(1, 10)));
  assert.equal(info(c, hole).facts[0][0], 'Leads to');
  const [back] = actionsAt(c, c.state.ark);
  assert.equal(back.label, 'Go back through');
  assert.match(say(back.run(c)), /came out/);
  assert.deepEqual([c.state.ark, c.movesLeft, c.exit], [hole, 0, null]);
  assert.equal(c.goThrough(), null);
});

test('a black hole ends a way: nothing goes on behind it', () => {
  const c = on([lies('black-hole', at(4, 5), at(1, 10)), lies('star', at(3, 4)), lies('star', at(5, 4))]);
  assert.equal(c.canMove(at(4, 6)), false);
});

test('in a nebula nobody sees the ark, and it sees one hex', () => {
  const c = on([lies('nebula', at(4, 5), at(4, 6))], [patrol(at(4, 8), at(4, 12))]);
  c.move(at(4, 6));
  assert.deepEqual([c.isSeen(at(4, 7)), c.isSeen(at(4, 8))], [true, false]);
  c.state.trail = null;
  c.state.alarm = shipped.patrols.huntFrom;
  c.endTurn();
  assert.equal(c.state.trail, null);
  assert.equal(c.state.battle, null);
  c.state.terrain = [];
  Object.assign(c.state.places[0], at(4, 8));
  c.endTurn();
  assert.deepEqual(c.state.trail, c.state.ark, 'seen without it');
});

test('lying low in a nebula for a whole turn lowers the alarm, and brings nothing in', () => {
  const c = on([lies('nebula', at(4, 4), at(4, 5))]);
  Object.assign(c.state, { alarm: 5, metal: 10, crew: 10 });
  assert.deepEqual(c.income, { metal: 0, crew: 0 });
  c.endTurn();
  assert.deepEqual([c.state.alarm, c.state.metal, c.state.crew], [4, 10, 10]);
  c.move(at(4, 5));
  assert.equal(c.income.metal, shipped.ark.eachTurn.metal);
  c.endTurn();
  assert.equal(c.state.alarm, 4 + shipped.alarm.eachTurn, 'not in a turn in which it moves');
  c.state.alarm = 0.3;
  c.endTurn();
  assert.equal(c.state.alarm, 0);
});

test('an ion storm drifts on, keeps patrols out and hides the ark, and comes in again on the other side', () => {
  const c = on([{ kind: 'storm', hexes: [at(4, 7), at(4, 8), at(3, 7), at(5, 7)], heading: -1 }], [patrol(at(4, 10), at(4, 6))]), [ship] = c.state.places;
  const storm = () => c.state.terrain![0].hexes;
  assert.ok(c.wayOf(ship).every((h) => !storm().some((o) => sameHex(o, h))), 'they go around it');
  assert.ok(c.wayOf(ship).length > 4);
  c.uncover(at(4, 7));
  assert.deepEqual(info(c, at(4, 7)).facts, [['Drifts', 'to the left']]);
  c.state.fleet = [];
  c.state.places = [];
  c.endTurn();
  assert.deepEqual(storm(), [at(4, 6), at(4, 7), at(3, 6), at(5, 6)]);
  for (let i = 0; i < 2; i++) c.endTurn();
  assert.ok(storm().some((h) => sameHex(h, c.state.ark)) && c.hidden);
  for (let i = 0; i < 6; i++) c.endTurn();
  assert.equal(Math.min(...storm().map((h) => h.col)), 12, 'its front is in sight on the right');
  const [a, b, up, down] = storm();
  assert.deepEqual([b.row - a.row, b.col - a.col, hexDistance(a, up), hexDistance(a, down)], [0, 1, 1, 1], 'in the same shape');
  assert.ok(storm().every((h) => h.row >= 0 && h.row < 9));
});

test('patrols go in at one gate and come out at the other, until the ark holds one', () => {
  const gate = (kind: string, h: Hex, held = false): Partial<Place> => ({ kind, name: kind, guards: [[]], held, ...h });
  const c = on([], [patrol(at(4, 11), at(4, 1)), gate('gate', at(4, 2)), gate('far-gate', at(4, 10))]), [ship, near, far] = c.state.places;
  const steps = c.wayOf(ship).length;
  assert.ok(steps <= 4, `${steps} steps through the gate`);
  c.state.ark = c.state.from = at(8, 0);
  for (let i = 0; i < steps; i++) c.endTurn();
  assert.ok(hexDistance(ship, at(4, 1)) <= 1, `it is at ${ship.row} ${ship.col}`);
  Object.assign(ship, at(4, 11), { goal: at(4, 1) });
  near.held = true;
  assert.ok(c.wayOf(ship).length >= 9, 'the long way');
  c.state.ark = at(4, 10);
  assert.equal(c.exit, null, 'the end that it doesn\'t hold');
  c.state.ark = at(4, 2);
  const [through] = actionsAt(c, c.state.ark);
  assert.equal(through.label, 'Go through the gate');
  assert.match(say(through.run(c)), /other gate/);
  assert.deepEqual([c.state.ark, c.movesLeft, far.visited], [at(4, 10), 1, true]);
});

test('battles beside a star or a black hole, in a belt or a storm are of their own kind', () => {
  const fight = (terrain: Terrain[]) => { const c = on(terrain, [{ ...patrol(at(4, 4), at(4, 4)) }]); c.act(0); return c.battle!; };
  const plain = fight([]);
  assert.equal(plain.setting, undefined);
  assert.equal(battleTheme(game, 'normal', 1), undefined);
  for (let seed = 1; seed < 9; seed++) {
    assert.equal(worldOf(game, { ...fight([lies('star', at(4, 5))]), seed }).theme.centralBody.kind, 'star');
    assert.equal(worldOf(game, { ...fight([lies('black-hole', at(3, 4), at(0, 0))]), seed }).theme.centralBody.kind, 'blackHole');
  }
  assert.equal(fight([lies('star', at(4, 5))]).hazards, 'high');
  const rocks = (b: typeof plain) => worldOf(game, b).asteroids.length;
  assert.ok(Math.abs(rocks(fight([lies('belt', at(4, 4))])) - 2 * rocks(plain)) <= 1, 'twice the rocks');
  const storm = fight([lies('storm', at(4, 4))]), regen = (b: typeof plain) => b.teamFleets.flat().map((s) => s.energy.regenPerSecond);
  assert.deepEqual(regen(storm), regen(plain).map((n) => n / 2), 'for both sides');
  assert.deepEqual(new World(game, plain.ships, { seed: plain.seed, hazardLevel: plain.hazards }).theme, worldOf(game, plain).theme, 'anywhere else as ever');
  assert.equal(fight([lies('belt', at(4, 5))]).setting, undefined, 'rocks beside it are no matter');
});

test('a battle in terrain without a body of that kind, as in a mod, is fought around another', () => {
  const planets = { ...game, variety: { ...game.variety, centralBodyTypes: game.variety.centralBodyTypes.filter((t) => !t.kind || t.kind === 'planet') } };
  assert.equal(battleTheme(planets, 'normal', 1, { body: 'star' })!.centralBody.kind, 'planet');
});

test('a probe uncovers a straight line up to what it runs into, and takes none of the ark\'s time', () => {
  const c = on([lies('nebula', at(4, 7)), lies('belt', at(6, 3))], [{ ...at(4, 9), name: 'Rime' }]), way = wayTo(c.state.ark, at(4, 9));
  assert.deepEqual(c.probeWay(way).length, 8, 'as far as anybody knows');
  assert.equal(say(c.sendProbe(way)), 'The probe hit something: Rime.');
  assert.deepEqual([5, 6, 7, 8, 9, 10].map((col) => c.isSeen(at(4, col))), [true, true, true, true, true, false]);
  assert.ok(c.isNoticed(c.state.places[0]) && !c.isKnown(c.state.places[0]), 'what is there to find stays hidden');
  assert.equal(c.probeWay(way).length, 5, 'now it is known');
  assert.deepEqual([c.movesLeft, c.probes.left], [2, 1]);
  assert.equal(say(c.sendProbe(wayTo(c.state.ark, at(6, 3)))), 'The probe hit something: Asteroid belt.');
  assert.equal(c.canProbe, false);
  assert.equal(c.sendProbe(way), null);
  assert.deepEqual(actionsAt(c, at(4, 5), true), []);
});

test('a probe that nothing stops flies off the map, and from the edge it goes nowhere', () => {
  const c = on([]);
  c.state.ark = at(4, 0);
  assert.equal(c.sendProbe(3), null);
  assert.equal(c.probes.left, 2);
  assert.equal(say(c.sendProbe(0)), 'The probe flew off the map, with nothing in its way.');
});

test('the ark builds a new probe every few turns, up to what it carries', () => {
  const c = on([]), { every } = shipped.probes, left: number[] = [];
  c.sendProbe(0);
  c.endTurn();
  c.sendProbe(1);
  for (let i = 0; i < 3 * every; i++) { c.endTurn(); left.push(c.probes.left); }
  assert.deepEqual(left.indexOf(1), every - 2, 'the first, counted from the turn when one was sent');
  assert.deepEqual(left.indexOf(2), 2 * every - 2);
  assert.equal(left.at(-1), 2);
});

test('terrain and probes are kept, nonsense in them is refused, and an older campaign goes on without terrain', () => {
  const c = Campaign.start(shipped, ships, 7), parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), shipped, ships);
  c.sendProbe(0);
  assert.deepEqual(parse({})!.state, c.state);
  const [first] = c.state.terrain!;
  for (const over of [{ terrain: [{ ...first, kind: 'gone' }] }, { terrain: [{ ...first, hexes: [] }] }, { terrain: [{ ...first, hexes: [{ row: 'x', col: 0 }] }] }, { terrain: [{ ...first, heading: 5 }] }, { terrain: 4 }, { probes: { left: -1, next: 1 } }, { probes: {} }, { charted: ['x'] }, { swung: 'x' }]) {
    assert.equal(parse(over), null, JSON.stringify(over));
  }
  const { terrain, probes, ...old } = c.state as CampaignState, kept = parseCampaign(JSON.stringify(old), shipped, ships)!;
  assert.deepEqual([kept.terrain, kept.probes.left, kept.hidden], [[], shipped.probes.carried, false]);
  assert.ok(kept.endTurn());
  assert.ok(hexesOf(shipped.map).every((h) => !kept.terrainAt(h).length));
});
