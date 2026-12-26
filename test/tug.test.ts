// Tug of war (src/sim/tug.ts): a wreck that ships hook on a line and tow to a gate, who has it in the end, one that falls,
// how computers go about it, and what the campaign makes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { Campaign } from '../src/campaign.ts';
import { battleResult, hexInfo, holdText, optionText, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { hexDistance } from '../src/hex.ts';
import { questsOf, stepOf } from '../src/quests.ts';
import { starters } from '../src/sides.ts';
import { World, bodiesIn, type WorldOptions } from '../src/sim.ts';
import { damageShip } from '../src/sim/damage.ts';
import { goalOf, shareOfPush, towerOf } from '../src/sim/tug.ts';
import { callWayOut } from '../src/sim/way-out.ts';
import type { Hulk, Ship } from '../src/entities.ts';
import type { GameConfig, ShipConfig } from '../src/types.ts';
import { byId, calm, run, weightless } from './arena.ts';
import { openGame } from './bare-game.ts';
import { flyBattle, worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';

const { campaign, ships, game } = await loadConfig(readJson), spec = campaign.tugs, kind = campaign.places.find((p) => p.id === 'tug')!;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1], GO = { thrust: true };

/** Two against two with a wreck between them. Nobody is hurt, unless they are to be. */
function battle({ falls = false, rules = weightless as GameConfig, seed = 2, teamFleets = [[A, B], [B, A]] as ShipConfig[][], ...more }: WorldOptions & { falls?: boolean; rules?: GameConfig; teamFleets?: ShipConfig[][] } = {}): World & { hulk: Hulk } {
  const w = new World(rules, starters(teamFleets, SIDES), { seed, sides: SIDES, teamFleets, tug: { side: 0, spec, ...(falls ? { falls } : {}) }, ...more });
  for (const s of w.ships) s.invuln = 9999;
  return Object.assign(w, { hulk: w.hulks[0] });
}
/** Put a ship this far to the left of the wreck, both at rest. */
function beside(w: World & { hulk: Hulk }, s: Ship, off = 80): void {
  w.arena.place(s, w.hulk.x - off, w.hulk.y);
  Object.assign(s, { vx: 0, vy: 0 });
  Object.assign(w.hulk, { vx: 0, vy: 0 });
}
/** Put the wreck just outside the gate of a side, on its way in. */
function atGate(w: World & { hulk: Hulk }, side: number): void {
  const g = goalOf(w, side)!;
  w.arena.place(w.hulk, g.x, g.y - g.r - 5);
  Object.assign(w.hulk, { vx: 0, vy: 200 });
}
const beat = (w: World, ...which: number[]) => { for (const i of which) { w.ships[i].invuln = 0; damageShip(w, w.ships[i], 999); } };
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('the wreck starts as far from one side as from the other, on an orbit, and each side has a gate behind it that stays open', () => {
  const ways = new Set<string>();
  for (let seed = 1; seed <= 12; seed++) {
    const w = battle({ seed, rules: calm }), { hulk: h, arena, centralBody: body } = w, [mine, theirs] = [0, 1].map((side) => goalOf(w, side)!);
    assert.ok(Math.abs(arena.distance(h, mine) - arena.distance(h, theirs)) < 1);
    assert.deepEqual([mine, theirs].map((g) => Math.sign(arena.dx(body, g))), [w.ships[0], w.ships[2]].map((s) => Math.sign(arena.dx(body, s))));
    ways.add(`${Math.sign(h.y)} ${Math.sign(h.vx)}`);
    const out = arena.distance(h, body);
    run(w, 10);
    assert.ok(Math.abs(arena.distance(h, body) - out) < 60, 'it stays up');
    assert.deepEqual([mine.t, theirs.t, w.gates.length], [0, 0, 2]);
  }
  assert.equal(ways.size, 4, 'above or below, one way round or the other');
});

test('a ship that comes close hooks it, and tows all of its mass: a heavy one is hardly slowed', () => {
  const w = battle(), [a] = w.ships, [heavy] = ships.toSorted((x, y) => y.mass - x.mass);
  beside(w, a, spec.radius + a.r + spec.reach + 5);
  run(w, 0.1);
  assert.equal(w.hulk.by, null, 'not close enough');
  beside(w, a);
  run(w, 0.1);
  assert.equal(towerOf(w, w.hulk), a);
  /** How fast it goes to the left after two seconds of thrust, alone and with the wreck. */
  const speeds = (cfg: ShipConfig) => [false, true].map((tows) => {
    const v = battle({ teamFleets: [[cfg, B], [B, A]] }), [s] = v.ships;
    beside(v, s, tows ? 80 : 1500);
    s.angle = Math.PI as Ship['angle'];
    v.hulk.length = 0;
    run(v, 2, [GO]);
    assert.equal(v.hulk.by, tows ? s.id : null);
    return -s.vx;
  });
  const [alone, towing] = speeds(A), [fast, slowed] = speeds(heavy);
  assert.ok(towing < alone * 0.6, `${towing} of ${alone}`);
  assert.ok(slowed / fast > towing / alone + 0.2, `${slowed} of ${fast}`);
});

test('the wreck follows on its line, and the ship turns more slowly until it is rid of it', () => {
  const w = battle(), [a] = w.ships, turned = (s: Ship) => { const was = s.angle; run(w, 0.1, [{ left: true }]); return Math.abs(s.angle - was); };
  a.angle = 1 as Ship['angle'];
  const freely = turned(a);
  beside(w, a);
  run(w, 0.05);
  assert.ok(Math.abs(turned(a) / freely - spec.turnMultiplier) < 0.01);
  a.angle = Math.PI as Ship['angle'];
  run(w, 5, [GO]);
  const far = w.arena.distance(a, w.hulk);
  assert.ok(far > spec.line * 0.9 && far < spec.line + a.r + 15, `${far} behind`);
  assert.ok(w.hulk.vx < -20, 'it comes along');
  assert.ok(Math.abs(Math.cos(w.hulk.angle) + 1) < 0.02, 'bow first');
  w.arena.place(a, w.hulk.x + spec.snaps + 50, w.hulk.y);
  w.drainEvents();
  run(w, 0.02);
  assert.deepEqual([w.hulk.by, a.towing, w.drainEvents().some((e) => e.type === 'snap')], [null, undefined, true], 'a jump snaps the line');
});

test('losing the ship that tows it lets it go for others to grab', () => {
  const w = battle(), [a, , c] = w.ships;
  beside(w, a);
  run(w, 0.1);
  w.arena.place(c, w.hulk.x + 100, w.hulk.y);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id, 'nobody takes it from a line');
  assert.equal(holdText(w), 'Tow it into your gate');
  beat(w, 0);
  run(w, 0.05);
  assert.equal(w.hulk.by, c.id);
  assert.equal(holdText(w), 'They have the wreck: stop them');
});

test('of two that come close at once the nearer one has it', () => {
  const w = battle(), [a, , c] = w.ships;
  beside(w, a, 90);
  w.arena.place(c, w.hulk.x + 80, w.hulk.y);
  run(w, 0.02);
  assert.equal(w.hulk.by, c.id);
});

test('the wreck is whose gate it goes through, whoever tows it, and the others leave', () => {
  for (const side of [0, 1]) {
    const w = battle();
    atGate(w, side);
    run(w, 0.1);
    assert.deepEqual([w.towedBy, w.hulks.length, w.held], [side, 0, true]);
    assert.deepEqual(w.ships.map((s) => s.left ?? false), SIDES.map((s) => s !== side));
    end(w);
    assert.deepEqual([w.over, w.winner], [true, side]);
  }
});

test('beating the others wins too, and once it is decided the wreck changes nothing', () => {
  const w = battle();
  beat(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '');
  atGate(w, 1);
  end(w);
  assert.deepEqual([w.over, w.winner, w.towedBy], [true, 0, null]);
});

test('it bounces off the central body', () => {
  const w = battle({ rules: calm }), { hulk: h, centralBody: body } = w;
  w.arena.place(h, body.r + h.r + 50, 0);
  Object.assign(h, { vx: -200, vy: 0 });
  run(w, 0.6);
  assert.ok(h.alive && h.vx > 0);
});

test('one that falls spirals down in a while, burns up, and then the others have won', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const w = battle({ falls: true, rules: calm, seed });
    assert.deepEqual([!!goalOf(w, 0), !!goalOf(w, 1)], [true, false]);
    for (const s of w.ships) w.arena.place(s, 2200, 1200);
    while (w.hulks.length && w.time < 120) { for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, x: 2200, y: 1200 }); w.step(); }
    assert.ok(w.time > 20 && w.time < 60, `down after ${w.time} s`);
    assert.equal(w.towedBy, -1);
    end(w);
    assert.deepEqual([w.over, w.winner], [true, 1]);
  }
});

test('beating the others doesn\'t save one that falls, and they can\'t hook it', () => {
  const w = battle({ falls: true }), [a, , c] = w.ships;
  beside(w, c);
  run(w, 0.1);
  assert.equal(w.hulk.by, null);
  beat(w, 2, 3);
  run(w, 5);
  assert.equal(w.endTimer, null);
  beside(w, a);
  run(w, 0.1);
  assert.equal(w.hulk.by, a.id);
  atGate(w, 0);
  w.arena.place(a, w.hulk.x, w.hulk.y + 60);
  run(w, 0.1);
  end(w);
  assert.deepEqual([w.towedBy, w.winner], [0, 0]);
  const lost = battle({ falls: true });
  beat(lost, 0, 1);
  end(lost);
  assert.deepEqual([lost.over, lost.winner], [true, 1], 'with nobody left to save it');
  const gone = battle({ falls: true, wayOut: campaign.retreat });
  callWayOut(gone, 0);
  run(gone, campaign.retreat.openSeconds + 0.1);
  for (const s of gone.ships.slice(0, 2)) { const g = gone.gates.find((x) => x.exit)!; gone.arena.place(s, g.x, g.y); }
  beat(gone, 2, 3);
  end(gone);
  assert.notEqual(gone.winner, 0, 'nor by leaving');
});

test('a gate to tow to is no gate that a ship comes through', () => {
  const w = battle({ teamFleets: [[A, B, A], [B, A, B]] }), { waitSeconds } = w.game.match.gate;
  beat(w, 0);
  run(w, waitSeconds / 2);
  assert.ok(!w.ships[0].alive);
  run(w, waitSeconds / 2 + 0.2);
  assert.ok(w.ships[0].alive);
  assert.ok(w.arena.distance(w.ships[0], goalOf(w, 0)!) > 200);
  assert.ok(goalOf(w, 0) && goalOf(w, 1));
});

test('it plays the same from a snapshot, and a made-up side is refused', () => {
  const w = battle({ rules: game }), copy = battle({ rules: game });
  beside(w, w.ships[0]);
  run(w, 1, [GO]);
  const saved = JSON.parse(JSON.stringify(saveWorld(w)));
  loadWorld(copy, saved);
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const v of [w, copy]) run(v, 2, [GO, GO, GO, GO]);
  assert.equal(hashWorld(copy), hashWorld(w));
  copy.hulks[0].x += 1;
  assert.notEqual(hashWorld(copy), hashWorld(w));
  assert.throws(() => loadWorld(copy, { ...saved, towedBy: 7 }), /towed/);
  assert.equal(bodiesIn(w), bodiesIn({ ...w, hulks: [] }) + 1);
});

test('computers fetch it, tow it home, and go for the one that tows it', () => {
  const by = [0, 0], hooks: number[] = [];
  for (let seed = 1; seed <= 10; seed++) {
    const w = battle({ rules: game, seed }), pilots = w.ships.map((s, i) => new AIPilot(w, s, 'normal'));
    let first = 0;
    while (!w.over && w.time < 90) { w.step(pilots.map((p) => p.update())); if (w.hulks[0]?.by && !first) first = w.time; }
    hooks.push(first);
    if (w.towedBy !== null) by[w.towedBy]++;
  }
  assert.ok(hooks.every((t) => t > 0 && t < 15), `${hooks}`);
  assert.ok(by[0] + by[1] >= 8, `${by} of 10 towed home, as nobody can be hurt`);
  const w = battle({ rules: game }), [a, , c, d] = w.ships;
  beside(w, c);
  run(w, 0.05);
  w.arena.place(d, a.x + 150, a.y);
  assert.equal(new AIPilot(w, a, 'normal').thief(), c, 'before one that is nearer');
  assert.equal(new AIPilot(w, d, 'normal').thief(), null, 'not one of their own');
  assert.equal(new AIPilot(w, a, 'normal').wreckToFetch(), null, 'and it is not to be fetched');
  assert.ok(shareOfPush(w, c) < 1 && shareOfPush(w, a) === 1);
});

test('a computer with the central body in the way tows the wreck round it, and not into it', () => {
  for (const [cfg, up] of [[A, 40], [A, -40], [B, 40], [byId('starwing_brawler'), -40]] as const) {
    const w = battle({ falls: true, rules: calm, teamFleets: [[cfg, B], [B, A]] }), [s] = w.ships, pilot = new AIPilot(w, s, 'normal'), body = w.centralBody;
    const side = Math.sign(w.arena.dx(goalOf(w, 0)!, body));
    w.arena.place(w.hulk, side * (body.r + 500), up);
    Object.assign(w.hulk, { vx: 0, vy: 0 });
    w.arena.place(s, w.hulk.x + side * 100, w.hulk.y);
    Object.assign(s, { vx: 0, vy: 0 });
    for (let i = 0; !w.over && i < 90 / w.dt; i++) w.step([pilot.update()]);
    assert.equal(w.towedBy, 0, `${cfg.id}, ${up}`);
  }
});

// ---------------------------------------------------------------- the campaign

/** An ark at the wreck, with three ships. */
function atWreck() {
  const c = Campaign.start(campaign, ships, 3), y = c.state.places.find((p) => p.kind === 'tug')!;
  c.state.terrain = [];
  c.state.ark = { row: y.row, col: y.col };
  return { c, y };
}

test('a wreck on the map says what the battle is about, and whoever tows it away has it', () => {
  const { c, y } = atWreck(), [option] = kind.options;
  assert.match(optionText(c, y, option, 0), /^40 metal and 1 blueprint, 2 ships to beat$/);
  assert.ok(hexInfo(c, y, (id) => ships.find((s) => s.id === id)).facts.some(([what]) => what === 'Tug of war'));
  assert.ok(c.act(0));
  assert.deepEqual(c.battle!.tug, { side: 0, spec });
  const { metal } = c.state, n = c.state.fleet.length, came = c.settle([[8, 8, 8], [9, 9]], 3, true);
  assert.equal(c.state.metal - metal, 40);
  assert.equal(came.blueprints.length, 1);
  assert.equal(c.state.fleet.length, n);
  assert.ok(!c.state.places.includes(y));
  assert.equal(battleResult(c, 'won', true, false, false, false, 0).title, 'Towed away');
});

test('if the others tow it away it is gone, and nothing comes of it, but our ships are home and the ark stays', () => {
  const { c, y } = atWreck();
  c.act(0);
  const { metal, ark } = c.state, came = c.settle([[8, 8, 8], [9, 9]], 3, false, 0, [], true);
  assert.deepEqual([c.state.metal, c.state.fleet.length, c.state.ark, c.state.battle, came.blueprints], [metal, 3, ark, null, []]);
  assert.ok(!c.state.places.includes(y));
  assert.match(outcomeText(came, (id) => ships.find((s) => s.id === id), campaign.quests.list), new RegExp(`The Dominion has towed ${y.name} away`));
  assert.equal(battleResult(c, 'lost', true, false, false, false, 1).title, 'They got the wreck');
});

test('the tow job: find the ship, tow it out, and it is yours, or it is gone', () => {
  const card = campaign.quests.list.find((q) => q.id === 'tow-job')!;
  for (const saved of [true, false]) {
    const c = Campaign.start(campaign, ships, 3);
    c.state.terrain = [];
    c.state.places = c.state.places.filter((p) => hexDistance(p, c.state.ark) > 0);
    c.state.quests = [{ id: card.id, step: 1, at: { ...c.state.ark }, until: 9, ship: 'nova_ascendant', guards: ['chrome_raider'] }];
    const [q] = questsOf(c);
    assert.ok(stepOf(c, q).fight!.guards.tug!.falls);
    assert.ok(c.fightFor(q));
    assert.deepEqual(c.battle!.tug, { side: 0, spec, falls: true });
    const n = c.state.fleet.length, came = c.settle([[8, 8, 8], saved ? [9] : [0]], 3, saved);
    assert.equal(c.state.fleet.length, n + (saved ? 1 : 0), 'beating the guard is not enough');
    assert.deepEqual(came.quests?.map((one) => one.how), [saved ? 'done' : 'failed']);
  }
});

test('computers fly the campaign\'s own battle for it to its end', () => {
  const { c } = atWreck();
  c.act(0);
  assert.ok(worldOf(game, c.battle!).hulks.length);
  const [[ours, theirs]] = flyBattle(game, c.battle!);
  assert.ok(ours.length && theirs.length);
});

test('in the game: the wreck is brought home, or it is gone from the map', async () => {
  for (const side of [0, 1]) {
    const { game: g } = await openGame();
    g.setMode('campaign');
    g.newCampaign(3);
    const c = g.campaign!, y = c.state.places.find((p) => p.kind === 'tug')!;
    c.state.terrain = [];
    c.state.ark = { row: y.row, col: y.col };
    g.onMap((one) => one.act(0));
    g.startsIn = 0;
    const w = g.world as World & { hulk: Hulk };
    w.hulk = w.hulks[0];
    atGate(w, side);
    for (let i = 0; i < 60 * 6 && g.state === 'playing'; i++) g.tick(1 / 60);
    assert.equal(g.state, 'over');
    assert.equal('towedOff' in g.campaignNews!, side === 1);
    assert.ok(!c.state.places.includes(y));
  }
});
