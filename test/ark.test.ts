// What makes the campaign's ark better (rules.refits), and the aces of its fleet: names and perks for ships that win.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type FleetShip, type Outcome } from '../src/campaign.ts';
import { optionText, outcomeText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { lend, nextTurn, questsOf } from '../src/quests.ts';
import { readJson, shipById } from './helpers.ts';
import type { CampaignConfig, CampaignGift, CampaignPlace } from '../src/types.ts';

const { ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const say = (came: unknown) => outcomeText(came as Outcome, (id) => shipById(ships, id), []);
const spot = (gives: CampaignGift = {}, guarded = false): CampaignPlace => ({
  id: 'spot', look: 'wrecks', names: ['Spot'], description: '', count: 1, where: [0, 1], alarm: 0,
  options: [{ name: 'Go', gives, ...(guarded ? { guards: { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' } } : {}) }],
});
/** A campaign with the ark at its only place, and plenty of metal. */
function at(places = [spot()], over: Partial<CampaignConfig> = {}, seed = 1): Campaign {
  const c = Campaign.start({ ...shipped, dominion: ['iron_swarm'], terrain: [], places, ...over }, ships, seed, upgrades), { row, col } = c.state.places[0];
  Object.assign(c.state, { ark: { row, col }, metal: 500, crew: 100 });
  return c;
}
const reload = (c: Campaign) => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
/** Win a battle, with this much crew left. */
function win(c: Campaign, crew = c.state.fleet.map((s) => s.crew)): Outcome {
  Object.assign(c.state, { battle: { option: 0 }, acted: true });
  c.state.places.splice(0, 1, { ...c.state.ark, kind: 'spot', name: 'Spot', held: false, visited: true, guards: [['iron_swarm']] });
  return c.settle([crew, [0]]);
}
const guarded = () => at([spot({}, true)]);

test('the ark can be made better for metal, each part once', () => {
  const c = at(), before = c.ark, common = shipped.refits.filter((r) => !r.rare);
  assert.deepEqual(c.knownRefits, common, 'rare ones are not in the list');
  const cost = common.reduce((sum, r) => sum + r.metal, 0), seen = c.state.seen.length;
  for (const { id } of common) {
    assert.ok(c.refit(id), id);
    assert.equal(c.refit(id), false, `${id} twice`);
  }
  assert.equal(c.state.metal, 500 - cost);
  assert.deepEqual(c.ark, { ...before, moves: before.moves + 1, sight: before.sight + 1, signals: before.signals + 1, docks: before.docks + 2, probes: before.probes + 1 });
  assert.equal(c.movesLeft, before.moves + 1);
  assert.ok(c.state.seen.length > seen, 'it sees more at once');
  assert.deepEqual(reload(c)!.state, c.state);
  assert.equal(reload({ ...c, state: { ...c.state, refits: ['nothing'] } } as Campaign), null);
  const poor = at();
  poor.state.metal = 0;
  assert.ok(!poor.canRefit('docks'));
  poor.state.metal = 500;
  poor.state.battle = 'flagship';
  assert.ok(!poor.canRefit('docks'), 'not in a battle');
});

test('bigger docks have room for more ships, and one probe more is there at once', () => {
  const c = at();
  while (c.build('iron_swarm'));
  assert.equal(c.state.fleet.length, shipped.ark.docks);
  c.refit('docks');
  assert.ok(c.build('iron_swarm'));
  c.sendProbe(0) ?? c.sendProbe(3);
  c.refit('probe');
  assert.equal(c.probes.left, shipped.probes.carried);
  for (let i = 0; i < shipped.probes.every; i++) c.endTurn();
  assert.equal(c.probes.left, shipped.probes.carried + 1, 'it is built again too');
});

test('a sick bay saves half of the crew lost in a battle', () => {
  const c = guarded(), [a, b] = c.state.fleet.map((s) => s.crew);
  assert.equal(win(c, [a - 1, 0, 3]).saved, undefined);
  c.refit('sickbay');
  const crew = c.state.crew, lost = c.state.fleet[0].crew - 2 + c.state.fleet[1].crew, came = win(c, [2, 0]);
  assert.ok(b > 0);
  assert.deepEqual([came.saved, c.state.crew], [Math.floor(lost / 2), crew + Math.floor(lost / 2)]);
  assert.match(say(came), /The sick bay saved \d+ of the crew\./);
});

test('rare parts are found: whole, and fitted for nothing, or as plans to build from', () => {
  const free = at([spot({ refits: 1 })]), came = free.act(0) as Outcome, [part] = free.refits;
  assert.ok(part.rare);
  assert.deepEqual([came.fitted!.map((r) => r.name), free.state.metal], [[part.name], 500]);
  assert.match(say(came), new RegExp(`The ark has a part that nobody builds any more\\. ${part.name}: `));
  assert.ok(free.knownRefits.includes(part));
  const copied = at([spot({ plans: 1 })]), plans = copied.act(0) as Outcome, [id] = copied.state.plans!, one = shipped.refits.find((r) => r.id === id)!;
  assert.match(say(plans), new RegExp(`You can now build this into the ark\\. ${one.name}: `));
  assert.deepEqual([copied.refits, copied.knownRefits.includes(one)], [[], true]);
  assert.deepEqual(reload(copied)!.state, copied.state);
  assert.ok(copied.refit(id));
  assert.equal(copied.state.metal, 500 - one.metal);
  assert.equal(reload({ ...copied, state: { ...copied.state, plans: ['nothing'] } } as Campaign), null);
  const drawn = Array.from({ length: 12 }, (_, seed) => { const c = at([spot({ refits: 1 })], {}, seed); c.act(0); return c.refits[0].id; });
  assert.ok(new Set(drawn).size > 1, 'not always the same');
});

test('a second find is of another part, and with nothing left to find there is none', () => {
  const rare = shipped.refits.filter((r) => r.rare), c = at();
  c.give({ plans: 1 }, []);
  c.give({ refits: 1 }, []);
  assert.ok(!c.state.plans!.includes(c.refits[0].id), 'first those without plans');
  c.give({ refits: 9 }, []);
  assert.deepEqual(new Set(c.refits), new Set(rare));
  const came = c.give({ refits: 1, plans: 1 }, []);
  assert.deepEqual([came.fitted, came.plans], [undefined, undefined]);
});

test('what the shipyard gives is told only as far as anybody can know', () => {
  const yard = shipped.places.find((p) => p.id === 'shipyard')!, c = at([{ ...yard, count: 1, where: [0, 1] }]), [place] = c.state.places;
  assert.deepEqual(yard.options.map((o, i) => optionText(c, place, o, i).replace(/\d+ ships/, 'N ships')), ['the plans of a rare part for the ark', 'a rare part for the ark, fitted for free, N ships to beat']);
});

test('each rare part does what it says', () => {
  const has = (id: string) => { const c = guarded(); c.state.refits = [id]; return c; };
  assert.equal(has('smelter').income.metal, guarded().income.metal + 3);
  const quiet = has('jammer');
  quiet.endTurn();
  assert.equal(quiet.state.alarm, shipped.alarm.eachTurn / 2);
  const school = has('school');
  assert.equal(school.winsForAce, shipped.aces.wins - 1);
  // The Dominion's ships see the ark from beside it, and no further.
  const patrol = shipped.places.find((p) => p.id === 'patrol')!;
  for (const [parts, col, seen] of [[[], 7, true], [['plating'], 7, false], [['plating'], 5, true]] as const) {
    const c = at([{ ...patrol, count: 1 }]);
    Object.assign(c.state, { ark: { row: 4, col: 4 }, refits: parts, trail: null, fleet: [] });
    Object.assign(c.state.places[0], { row: 4, col: col + 1, goal: { row: 4, col } });
    c.endTurn();
    assert.equal(!!c.state.trail, seen, `${parts} ${col}`);
  }
});

test('a ship that wins often enough gets a name, and one perk of three', () => {
  const c = guarded(), [ship] = c.state.fleet, { wins } = shipped.aces;
  for (let i = 1; i < wins; i++) assert.equal(win(c).aces, undefined);
  assert.equal(ship.wins, wins - 1);
  const came = win(c), { name, perks } = ship;
  assert.equal(came.aces!.length, 3, 'all three of the wing');
  assert.equal(new Set(c.state.fleet.map((s) => s.name)).size, 3, 'each a name of its own');
  assert.ok(shipped.aces.names.includes(name!));
  assert.match(say(came), new RegExp(`The Iron Swarm is an ace now: ${name}\\.`));
  assert.equal(perks!.length, 3);
  assert.deepEqual(reload(c)!.state, c.state);
  assert.equal(c.newAce!.ship, ship);
  assert.equal(c.choosePerk('nothing'), false);
  assert.ok(c.choosePerk(perks![0]));
  assert.deepEqual([ship.perk, ship.perks, c.builtAs(ship).name], [perks![0], undefined, name]);
  assert.notDeepEqual(c.builtAs(ship), { ...c.builtOf(ship.id), name }, 'it is better');
  assert.notEqual(c.newAce!.ship, ship, 'on to the next one');
  assert.equal(win(c).aces, undefined, 'once');
});

test('only ships that fought count as winners, and only in a battle that is won', () => {
  const c = guarded();
  c.state.fleet = ['iron_swarm', 'iron_swarm', 'iron_swarm', 'iron_swarm', 'iron_swarm'].map((id) => ({ id, crew: 8 }));
  win(c, [8, 0, 8, 8, 8]);
  assert.deepEqual(c.state.fleet.map((s) => s.wins), [1, 1, 1, undefined], 'the one that came in for the one that was lost, but not the last');
  Object.assign(c.state, { battle: { option: 0 } });
  c.state.places.splice(0, 1, { ...c.state.ark, kind: 'spot', name: 'Spot', held: false, visited: true, guards: [['iron_swarm']] });
  c.settle([[8, 8, 8, 8], [5]]);
  assert.equal(c.state.fleet[0].wins, 1, 'no win');
});

test('an ace fights under its name with its perk, more bunks are full at once, and it is lost with the ship', () => {
  const c = guarded(), [ship] = c.state.fleet, full = c.builtOf(ship.id).crew;
  Object.assign(ship, { wins: 3, name: 'Lucky Penny', perks: ['bunks'], crew: full - 1 });
  c.choosePerk('bunks');
  const more = c.builtAs(ship).crew;
  assert.ok(more > full);
  assert.deepEqual([ship.crew, c.shortOf(ship)], [more - 1, 1]);
  assert.equal(reload(c)!.state.fleet[0].crew, more - 1, 'also after a reload');
  Object.assign(c.state, { battle: { option: 0 } });
  c.state.places[0].guards = [['iron_swarm']];
  const [flown, other] = c.battle!.teamFleets[0];
  assert.deepEqual([flown.name, flown.crew, flown.aboard, other.name], ['Lucky Penny', more, more - 1, 'Chrome Raider']);
  assert.match(say(c.settle([[0, 5, 5], [1]])), /You lost the Iron Swarm\. Lucky Penny won't come home\./);
  assert.ok(c.state.fleet.every((s) => s.name !== 'Lucky Penny'));
});

test('an improved blueprint is good for the aces of its kind too', () => {
  const c = guarded(), [ship] = c.state.fleet;
  Object.assign(ship, { name: 'Plan B', perk: 'bunks' });
  ship.crew = c.builtAs(ship).crew;
  c.state.offers = [['bunks']];
  c.improve(ship.id, 'bunks');
  assert.equal(ship.crew, c.builtAs(ship).crew);
  assert.ok(ship.crew > c.builtOf(ship.id).crew);
});

test('an ace is lent last of its kind, and comes back as it was', () => {
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!, c = at(), step = card.steps.findIndex((s) => s.lend);
  const ace: FleetShip = { id: 'iron_swarm', crew: 5, wins: 4, name: 'Old Grudge', perk: 'gyros' };
  c.state.fleet = [{ id: 'chrome_raider', crew: 9 }, { id: 'iron_swarm', crew: 8 }, { ...ace }];
  c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 9 }];
  lend(c, c.state.quests[0], 'iron_swarm');
  assert.deepEqual(c.state.fleet[1], ace, 'the other one went');
  c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 9 }];
  lend(c, c.state.quests[0], 'iron_swarm');
  assert.equal(c.state.fleet.length, 1);
  assert.ok(reload(c));
  c.state.turn = questsOf(c)[0].lent!.back;
  nextTurn(c);
  assert.deepEqual(c.state.fleet[1], ace);
});

test('nonsense about aces is refused', () => {
  const c = at(), [ship] = c.state.fleet;
  for (const over of [{ wins: -1 }, { wins: 'x' }, { name: 5 }, { perk: 'nothing' }, { perks: [] }, { perks: ['nothing'] }]) {
    c.state.fleet[0] = { ...ship, ...over } as FleetShip;
    assert.equal(reload(c), null, JSON.stringify(over));
  }
});
