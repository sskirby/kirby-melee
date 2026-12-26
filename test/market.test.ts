// The smugglers' market (src/market.ts): its rules on a small map, and its list in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { Campaign, parseCampaign } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { buy, canBuy, marketOf, onTheTable, swapGoods, swapPlans, type Lot } from '../src/market.ts';
import { hasWorkLeft } from '../src/campaign-words.ts';
import { readJson } from './helpers.ts';
import type { CampaignMarket } from '../src/types.ts';

const { ships, campaign: shipped } = await loadConfig(readJson);
const kind = shipped.places.find((p) => p.id === 'market')!, market = kind.options[0].market!;

/** The ark at a market, which is all there is on the map. */
function trading(over: Partial<CampaignMarket> = {}, seed = 1): Campaign {
  const rules = { ...structuredClone(shipped), terrain: [], places: [{ ...structuredClone(kind), rare: false, options: [{ name: 'Trade', market: { ...structuredClone(market), ...over } }] }] };
  const c = Campaign.start(rules, ships, seed), { row, col } = c.state.places[0], beside = c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!;
  c.state.ark = beside;
  assert.ok(c.move({ row, col }));
  Object.assign(c.state, { metal: 500, crew: 500 });
  return c;
}
const has = (c: Campaign) => [c.state.metal, c.state.crew];
const stalls = (c: Campaign) => marketOf(c)!.stalls;
const lotWith = (c: Campaign, what: keyof Lot['gives']) => stalls(c).shop.find((l) => l.gives[what] !== undefined)!;

test('metal and crew are swapped as often as the player likes, for as much as there is', () => {
  const c = trading();
  Object.assign(c.state, { metal: 31, crew: 0 });
  assert.deepEqual(swapGoods(c, 0), { metal: 0, crew: 10, blueprints: [], lost: [] });
  assert.ok(swapGoods(c, 0));
  assert.deepEqual(has(c), [1, 20]);
  assert.equal(swapGoods(c, 0), null, 'too little metal');
  assert.ok(swapGoods(c, 1));
  assert.deepEqual(has(c), [11, 5]);
  assert.equal(swapGoods(c, 2), null, 'there is no such swap');
});

test('swapping to and fro gains nothing', () => {
  const [a, b] = market.swaps;
  assert.ok((a.gives.crew! / a.takes.metal!) * (b.gives.metal! / b.takes.crew!) < 1);
});

test('a blueprint goes for one on the table, once, and the ships that were built from it stay', () => {
  const c = trading(), [wanted, other] = onTheTable(c), fleet = structuredClone(c.state.fleet), [mine, ...rest] = c.state.blueprints;
  assert.equal(stalls(c).table.length, 2);
  c.state.scans = { [wanted]: 1 };
  assert.equal(swapPlans(c, wanted, other), null, 'only one that the ark has');
  assert.equal(swapPlans(c, 'nothing', mine), null, 'only what is on the table');
  assert.deepEqual(swapPlans(c, wanted, mine), { metal: 0, crew: 0, blueprints: [wanted], lost: [], swapped: mine });
  assert.deepEqual([c.state.blueprints, c.state.fleet, onTheTable(c), c.state.scans], [[...rest, wanted], fleet, [other], {}]);
  assert.equal(c.canBuild(mine), false);
  assert.equal(swapPlans(c, wanted, rest[0]), null);
  assert.deepEqual(has(c), [500, 500]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

test('the shop sells one each of its goods for the price, and does with each what it says', () => {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), goods = stalls(c).shop, plans = goods.filter((l) => l.gives.blueprint).map((l) => l.gives.blueprint!);
  assert.equal(goods.length, market.shop.goods.length);
  assert.equal(new Set([...plans, ...stalls(c).table, ...c.state.blueprints]).size, plans.length + 2 + c.state.blueprints.length, 'every blueprint is another, and new');
  const ship = lotWith(c, 'blueprint'), part = lotWith(c, 'refit'), probe = lotWith(c, 'probes'), crew = lotWith(c, 'crew'), { left } = c.probes;
  assert.deepEqual(buy(c, ship), { metal: 0, crew: 0, blueprints: [ship.gives.blueprint], lost: [] });
  assert.ok(c.state.blueprints.includes(ship.gives.blueprint!));
  assert.equal(c.state.metal, 500 - 35);
  assert.equal(buy(c, ship), null, 'there was only one');
  assert.deepEqual(buy(c, part)!.fitted!.map((p) => p.name), [c.rules.refits.find((r) => r.id === part.gives.refit)!.name]);
  assert.ok(c.refits.some((r) => r.id === part.gives.refit));
  assert.ok(c.rules.refits.find((r) => r.id === part.gives.refit)!.rare);
  assert.equal(buy(c, probe)!.probes, 1);
  assert.equal(c.probes.left, left + 1);
  buy(c, crew);
  assert.deepEqual(has(c), [500 - 35 - 60 - 10 - 25, 520]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
});

test('nothing is sold that the ark can not pay for, has found elsewhere, or that is not this market\'s', () => {
  const c = trading({ shop: { ...market.shop, stock: 9 } }), ship = lotWith(c, 'blueprint'), part = lotWith(c, 'refit');
  c.state.metal = 34;
  assert.equal(buy(c, ship), null);
  c.state.metal = 500;
  assert.equal(buy(c, structuredClone(ship)), null);
  c.learnFrom(ship.gives.blueprint!);
  c.fitPart(part.gives.refit!);
  assert.deepEqual([canBuy(c, ship), canBuy(c, part), c.state.metal], [false, false, 500]);
});

test('new goods come after some turns, and until then what is sold is gone', () => {
  const c = trading(), first = structuredClone(stalls(c)), { every } = market.shop;
  buy(c, stalls(c).shop[0]);
  for (let i = 1; i < every; i++) {
    c.endTurn();
    assert.deepEqual([stalls(c).table, stalls(c).shop.map((l) => !!l.sold)], [first.table, first.shop.map((_, k) => !k)]);
  }
  c.endTurn();
  assert.ok(stalls(c).shop.every((l) => !l.sold));
  assert.notDeepEqual(stalls(c).table, first.table);
  assert.equal(stalls(c).next, first.next + every);
});

test('there is one deal a turn, another each time, and it can be taken once', () => {
  const c = trading(), seen = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const { deal, shop, table } = stalls(c), { blueprint } = deal!.gives;
    seen.add(JSON.stringify(deal!.takes));
    assert.ok(!blueprint || ![...table, ...c.state.blueprints, ...shop.map((l) => l.gives.blueprint)].includes(blueprint), 'not what it has for sale anyway');
    assert.ok(buy(c, deal!));
    assert.equal(buy(c, deal!), null);
    Object.assign(c.state, { metal: 500, crew: 500, alarm: 0 });
    c.endTurn();
  }
  assert.ok(seen.size > 3, `${seen.size} different ones`);
  assert.deepEqual(stalls(trading({}, 5)), stalls(trading({}, 5)), 'loading the page again gives no other');
});

test('with every blueprint and part there is, the market has other things left', () => {
  const c = trading();
  c.state.blueprints = ships.map((s) => s.id);
  c.state.refits = c.rules.refits.map((r) => r.id);
  for (let i = 0; i < 6; i++) { c.state.alarm = 0; c.endTurn(); }
  assert.deepEqual(stalls(c).table, []);
  for (const lot of [...stalls(c).shop, stalls(c).deal!]) assert.ok(!lot.gives.blueprint && !lot.gives.refit);
});

test('trading takes none of the ark\'s time and leaves the market open, but not in a battle or with the flagship on its way', () => {
  const c = trading(), left = c.movesLeft;
  swapGoods(c, 0);
  buy(c, stalls(c).deal!);
  assert.deepEqual([c.movesLeft, c.state.acted, c.state.places.length, c.state.alarm], [left, false, 1, 0]);
  assert.equal(c.act(0), null, 'nothing else to do there');
  c.state.acted = true;
  assert.ok(marketOf(c), 'also after the work of the turn');
  c.state.battle = 'flagship';
  assert.equal(marketOf(c), null);
  c.state.battle = null;
  c.state.alarm = c.rules.alarm.max;
  assert.equal(marketOf(c), null);
  assert.equal(swapGoods(c, 0), null);
});

test('a kept campaign with nonsense in its market is not gone on with', () => {
  const c = trading(), broken = (over: object) => parseCampaign(JSON.stringify({ ...c.state, places: [{ ...c.state.places[0], market: { ...stalls(c), ...over } }] }), c.rules, ships);
  assert.ok(broken({}));
  for (const over of [{ table: ['nobody'] }, { next: -1 }, { shop: [{ takes: { metal: -5 }, gives: {} }] }, { deal: { takes: {}, gives: { refit: 'nothing' } } }, { shop: null }]) assert.equal(broken(over), null, JSON.stringify(over));
});

// ---------------------------------------------------------------- on the map

async function atMarket(): Promise<{ p: BareGame; c: Campaign }> {
  const p = await openGame({ tweaks: { 'config/campaign.json': { map: { rare: 99 } } } });
  p.game.setMode('campaign');
  p.game.newCampaign(7);
  const c = p.game.campaign!, place = c.state.places.find((x) => x.kind === 'market')!, beside = c.freeHexes.find((h) => h.row === place.row && Math.abs(h.col - place.col) === 1)!;
  c.state.ark = beside;
  c.state.terrain = [];
  p.game.onMap((x) => x.move({ row: place.row, col: place.col }));
  return { p, c };
}

test('Space opens the market, and its list sells, swaps and says what came of it', async () => {
  const { p, c } = await atMarket();
  assert.equal(hasWorkLeft(c), false, 'ending the turn takes no long press for it');
  assert.equal(p.text('map-trade'), 'Trade (Space)');
  p.press('Space');
  assert.match(p.text('map-panel'), /Always open, and it takes none of your turn\. You have 40 metal and 60 crew\..*Today's deal.*Swap.*Blueprints for one of yours, new in 5 turns.*For sale, new in 5 turns/);
  p.game.onMap((x) => swapGoods(x, 0));
  assert.deepEqual([c.state.metal, c.state.crew], [25, 70]);
  assert.equal(p.text('market-said'), 'You got 10 crew.');
  const [wanted] = onTheTable(c), [mine] = c.state.blueprints, name = (id: string) => p.game.shipById(id)!.name;
  assert.ok(!p.shows(`market-give-${mine}`));
  p.game.wantPlans(wanted);
  assert.equal(p.text(`market-give-${mine}`), name(mine));
  p.game.onMap((x) => swapPlans(x, wanted, mine));
  assert.equal(p.text('market-said'), `The blueprint of the ${name(mine)} is theirs now. You can now build the ${name(wanted)}.`);
  assert.ok(!p.shows(`market-plans-${wanted}`));
  c.state.metal = c.state.crew = 500;
  const { deal } = marketOf(c)!.stalls;
  p.game.onMap((x) => buy(x, deal!));
  assert.equal(p.text('market-deal'), 'Sold');
  p.game.showList(null);
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('what a market has is not told before the ark has been there', async () => {
  const { p, c } = await atMarket(), place = c.here!;
  place.visited = false;
  c.state.ark = c.freeHexes.find((h) => h.row !== place.row)!;
  p.game.pointAt(place);
  assert.match(p.text('hex-info'), /under lamps of every color/);
  assert.doesNotMatch(p.text('map-panel'), /Smugglers|Trade/);
});
