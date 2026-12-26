// Ambushes (src/sim/ambush.ts): ships that lie in wait and come in on both sides, and where the campaign has them. Also its supply drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import { powerUpWait } from '../src/sim/power-ups.ts';
import { starters } from '../src/sides.ts';
import { battleTheme } from '../src/terrain.ts';
import type { CampaignConfig } from '../src/types.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { readJson } from './helpers.ts';

const { campaign, ships } = await loadConfig(readJson), spec = campaign.ambushes;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1];

/** Two ships with nobody else in sight, and three of the others in wait, for whom there are two seats. */
function battle(seed = 1, rules = weightless): World {
  const teamFleets = [[A, B], [B, A, B]], w = new World(rules, starters(teamFleets, SIDES), { seed, sides: SIDES, teamFleets, ambush: { side: 1, spec }, arrivals: SIDES.map((s) => (s ? spec.after : 0)) });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}

test('nobody is there at first, then two gates open on both sides, for as long as they are said to, and the ships come through', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const w = battle(seed), [me] = w.ships;
    run(w, spec.after - spec.warning - 0.1);
    assert.deepEqual([w.gates.length, w.ships.filter((s) => s.alive).length, w.endTimer], [0, 2, null], 'the fight goes on');
    run(w, 0.2);
    assert.equal(w.gates.length, 2);
    const ways = w.gates.map((g) => Math.sign(w.arena.dx(me, g)));
    assert.deepEqual(ways.toSorted(), [-1, 1], `${seed}`);
    for (const g of w.gates) {
      const away = w.arena.distance(me, g);
      assert.ok(away > spec.away - 60 && away < spec.away * 1.25 + 60, `${away}`);
      assert.ok(Math.abs(w.arena.dx(me, g)) > Math.abs(w.arena.dy(me, g)), 'to the sides, where the screen is widest');
      assert.equal(g.open, spec.warning);
    }
    run(w, spec.warning);
    assert.deepEqual(w.ships.map((s) => s.alive), [true, true, true, true]);
    assert.deepEqual(w.ships.map((s) => s.nth), [0, 1, 0, 1]);
  }
});

test('the ship after them comes in as in any fight', () => {
  const w = battle();
  run(w, spec.after + 1);
  w.ships[2].alive = false; w.ships[2].lostFor = 0;
  const { waitSeconds, openSeconds } = w.game.match.gate;
  run(w, waitSeconds - openSeconds - 0.1);
  assert.equal(w.gates.filter((g) => g.t > 0).length, 0);
  run(w, 0.2);
  assert.deepEqual(w.gates.filter((g) => g.t > 0).map((g) => g.open), [undefined]);
});

test('it plays the same from a snapshot taken while the gates open', () => {
  const w = battle(3, calm), other = battle(3, calm);
  run(w, spec.after - 1);
  assert.equal(w.gates.length, 2);
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  run(w, 3); run(other, 3);
  assert.equal(hashWorld(other), hashWorld(w));
});

// ---------------------------------------------------------------- in the campaign

/** A campaign whose only place is one of this kind, with the ark there, and this terrain under it. */
function there(id: string, terrain?: string, change: (rules: CampaignConfig) => void = () => {}): Campaign {
  const kind = campaign.places.find((p) => p.id === id)!, rules: CampaignConfig = { ...structuredClone(campaign), places: [{ ...structuredClone(kind), count: 1 }], terrain: [] };
  change(rules);
  const c = Campaign.start(rules, ships, 1), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  if (terrain) {
    rules.terrain.push(...campaign.terrain.filter((t) => t.id === terrain));
    c.state.terrain = [{ kind: terrain, hexes: [{ row: p.row, col: p.col }] }];
  }
  p.guards = c.kindOf(p).options.map((o) => (o.guards ? [A.id, B.id] : []));
  return c;
}
const fight = (c: Campaign) => { c.act(c.kindOf(c.state.places[0]).options.findIndex((o) => o.guards)); return c.battle!; };

test('whoever is aboard a derelict lies in wait, and so do those who guard a place in a nebula', () => {
  for (const [id, terrain, waits] of [['derelict', undefined, true], ['mine', undefined, false], ['mine', 'nebula', true], ['colony', 'nebula', false], ['mine', 'belt', false], ['station', 'nebula', false], ['barracks', 'nebula', false], ['convoy', 'nebula', false]] as const) {
    const b = fight(there(id, terrain));
    assert.equal(!!b.ambush, waits, `${id} in ${terrain}`);
    if (waits) assert.deepEqual(b.arrivals, b.sides.map((s) => (s ? spec.after : 0)));
    assert.ok(!('ambush' in (b.setting ?? {})));
  }
});

test('power-ups come twice as often at a shipyard, and nowhere else', () => {
  const yard = fight(there('shipyard')), mine = fight(there('mine'));
  assert.equal(yard.setting?.powerUps, 2);
  assert.equal(mine.setting?.powerUps, undefined);
  const wait = (powerUps?: number) => powerUpWait(new World(calm, [A, B], { seed: 5, theme: battleTheme(calm, 'normal', 5, { powerUps, asteroids: 2 }) }));
  assert.equal(wait(2), wait() / 2);
  assert.equal(battleTheme(calm, 'normal', 5, { powerUps: 3 })?.powerUps, 3);
});
