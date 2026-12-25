// The campaign's quests (src/quests.ts): the shipped cards, on small maps, with the battles settled by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type Outcome } from '../src/campaign.ts';
import { hexDistance, sameHex } from '../src/hex.ts';
import { loadConfig } from '../src/config.ts';
import { choose, lend, questsHere, stepOf, type Call } from '../src/quests.ts';
import { readJson, shipById } from './helpers.ts';
import type { CampaignQuest } from '../src/types.ts';

const { ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const places = (...ids: string[]) => shipped.places.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, count: 1 }));
const start = (list: CampaignQuest[] = shipped.quests.list, seed = 1) =>
  Campaign.start({ ...shipped, places: places('call', 'barracks', 'mine'), quests: { ...shipped.quests, list } }, ships, seed, upgrades);
const callOf = (c: Campaign) => c.state.places.find((p) => p.kind === 'call')!;

/** A campaign that has taken on this quest. */
function on(id: string, about: Omit<Call, 'id'> = {}) {
  const c = start(), call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id, ...about };
  assert.deepEqual(c.act(0), { metal: 0, crew: 0, blueprints: [], lost: [] });
  const [q] = c.state.quests!;
  return { c, q };
}
/** Bring the ark to the hex of its quest. */
function go({ c, q }: ReturnType<typeof on>) {
  const { row, col } = q.at;
  c.state.moved = 0;
  c.state.ark = c.state.from = { row, col: col ? col - 1 : col + 1 };
  assert.equal(c.move(q.at), true);
}
const crews = (c: Campaign) => c.state.fleet.map((s) => s.crew);

test('a call has a quest once the ark is there, and never the same one twice', () => {
  const c = start(), call = callOf(c), ids: string[] = [];
  assert.equal(call.quest, undefined);
  for (let i = 0; i < 6; i++) {
    c.state.ark = { row: call.row, col: call.col - 1 };
    Object.assign(c.state, { moved: 0, wrecked: ['mire_leech'], quests: [], turn: i + 1 });
    if (!c.state.places.includes(call)) { delete call.quest; c.state.places.push(call); }
    c.move(call);
    ids.push(call.quest!.id);
    assert.ok(c.act(0), ids.join());
    assert.equal(c.placeAt(call), undefined, 'and then the call is over');
    assert.equal(c.state.acted, false, 'which takes none of the ark\'s time');
  }
  assert.deepEqual([...ids].sort(), shipped.quests.list.map((q) => q.id).sort());
  delete call.quest;
  c.state.places.push(call);
  Object.assign(c.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
  c.move(call);
  assert.equal(call.quest, undefined, 'then nobody calls');
  assert.equal(c.act(0), null);
});

test('quests that make no sense now don\'t come up', () => {
  const card = (id: string, over: Partial<CampaignQuest> = {}) => ({ ...shipped.quests.list.find((q) => q.id === id)!, ...over });
  const comes = (quest: CampaignQuest, change: (c: Campaign) => void = () => {}) => {
    const c = start([quest]), call = callOf(c);
    change(c);
    c.state.ark = { row: call.row, col: call.col - 1 };
    c.move(call);
    return !!call.quest;
  };
  assert.deepEqual([comes(card('old-friends')), comes(card('old-friends'), (c) => { c.state.wrecked = ['iron_swarm']; })], [false, true]);
  assert.deepEqual([comes(card('last-duel')), comes(card('last-duel'), (c) => { c.state.blueprints.push('kharr_raptor'); })], [true, false]);
  assert.deepEqual([comes(card('trojan-freighter')), comes(card('trojan-freighter'), (c) => { for (const p of c.state.places) p.held = p.kind !== 'call'; })], [true, false]);
  assert.ok(!comes(card('trojan-freighter'), (c) => { for (const p of c.state.places) p.weak = 0.5; }), 'whose guards are weak already');
  assert.deepEqual([comes(card('borrowed-wings')), comes(card('borrowed-wings', { score: [900, 901] }))], [true, false]);
  assert.ok(!comes(card('last-duel', { ship: 'nobody' })));
  assert.ok(!comes(card('last-duel', { ship: undefined })));
  assert.ok(!comes(card('lifeboat', { steps: [{ text: 'nothing to do' }] })));
});

test('no more quests than the ark may have', () => {
  const { c } = on('lifeboat'), one = c.state.quests![0];
  c.state.quests = [one, { ...one, id: 'smugglers-run' }];
  const { row, col } = c.state.ark;
  c.state.places.push({ row, col, kind: 'call', name: '', guards: [[]], held: false, quest: { id: 'last-duel', ship: 'kharr_raptor' } });
  assert.equal(c.act(0), null);
  c.state.quests = [one];
  assert.ok(c.act(0));
});

test('a hex to go to is as far as the card says, free, and another than that of another quest', () => {
  for (let seed = 0; seed < 30; seed++) {
    const c = start(undefined, seed), call = callOf(c);
    c.state.ark = { row: call.row, col: call.col };
    c.state.wrecked = ['iron_swarm'];
    for (const id of seed % 2 ? ['smugglers-run', 'lifeboat'] : ['last-duel', 'old-friends']) {
      const { row, col } = call;
      if (!c.state.places.includes(call)) c.state.places.push(call);
      call.quest = { id, ...(seed % 2 ? {} : { ship: 'iron_swarm' }) };
      c.act(0);
      const q = c.state.quests!.at(-1)!, [least, most] = stepOf(c, q).go!.distance, n = hexDistance(q.at, { row, col });
      assert.ok(n >= least && n <= most, `${id}: ${n}, seed ${seed}`);
      assert.ok(!sameHex(q.at, c.state.flagship) && !c.placeAt(q.at));
    }
    assert.ok(!sameHex(c.state.quests![0].at, c.state.quests![1].at));
  }
});

test('the last duel: the first ship alone against the captain, then their ship or its blueprint', () => {
  for (const [ending, joined, blueprints] of [[0, ['kharr_raptor'], []], [1, undefined, ['kharr_raptor']]] as const) {
    const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
    assert.ok(!c.fightFor(q), 'not from here');
    go(at);
    c.state.acted = true;
    assert.ok(!c.fightFor(q), 'not after other work');
    c.state.acted = false;
    assert.ok(c.fightFor(q));
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
    assert.deepEqual(c.battle!.teamFleets.map((f) => f.map((s) => s.id)), [['iron_swarm'], ['kharr_raptor']]);
    const before = crews(c);
    const { scanned, quests } = c.settle([[3], [0]]);
    assert.deepEqual([crews(c), scanned?.map((s) => s.id), quests], [[3, ...before.slice(1)], ['kharr_raptor'], undefined], 'the others stay as they are');
    assert.equal(choose(c, q, 7), null);
    const came = choose(c, q, ending)!;
    assert.deepEqual([came.joined, came.blueprints, came.quests], [joined, blueprints, [{ id: 'last-duel', how: 'done' }]]);
    assert.equal(c.state.fleet.length, before.length + (joined ? 1 : 0));
    assert.deepEqual(c.state.quests, []);
  }
});

test('a blueprint that is known by the end is another', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
  go(at);
  c.fightFor(q);
  c.settle([[3], [0]]);
  c.state.blueprints.push('kharr_raptor');
  const { blueprints: [other] } = choose(c, q, 1)!;
  assert.ok(other && other !== 'kharr_raptor');
});

test('a battle that is lost ends the quest, and the ships that weren\'t in it are fine', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
  go(at);
  c.fightFor(q);
  const before = crews(c), { from } = c.state;
  const came = c.settle([[0], [4]]);
  assert.deepEqual([came.lost, came.quests, came.scanned], [['iron_swarm'], [{ id: 'last-duel', how: 'failed', ship: 'kharr_raptor' }], undefined]);
  assert.deepEqual([crews(c), c.state.quests, c.state.ark, c.state.wrecked], [before.slice(1), [], from, ['iron_swarm']]);
});

test('borrowed wings: only the ship that is lent, which stays with the crew it has left', () => {
  for (const alive of [true, false]) {
    const { c, q } = on('borrowed-wings', { ship: 'mire_leech' }), before = crews(c);
    c.fightFor(q);
    assert.deepEqual(c.battle!.teamFleets[0].map((s) => s.id), ['mire_leech']);
    const foes = c.battle!.teamFleets[1].map(() => 0), came = c.settle([[alive ? 4 : 0], foes]);
    assert.deepEqual([came.joined, came.lost, c.state.quests], [alive ? ['mire_leech'] : undefined, [], []]);
    assert.deepEqual(crews(c), alive ? [...before, 4] : before);
    assert.equal(came.quests![0].how, alive ? 'done' : 'failed');
  }
});

test('old friends: the last ship that was lost, as its blueprint makes it, is won back', () => {
  const c = start(), call = callOf(c);
  c.state.wrecked = ['starwing_brawler', 'iron_swarm'];
  c.state.improved = { iron_swarm: ['bunks'] };
  call.quest = { id: 'old-friends', ship: 'iron_swarm' };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  c.act(0);
  assert.deepEqual(c.state.wrecked, ['starwing_brawler'], 'and doesn\'t come up again');
  const at = { c, q: c.state.quests![0] };
  go(at);
  c.fightFor(at.q);
  const [, [foe, ...others]] = c.battle!.teamFleets;
  assert.deepEqual([foe.id, foe.crew > shipById(ships, 'iron_swarm').crew, others.length], ['iron_swarm', true, 1]);
  const came = c.settle([crews(c), [0, 0]]);
  assert.deepEqual([came.joined, crews(c).at(-1)], [['iron_swarm'], foe.crew]);
});

test('trojan freighter: a ship is away, and then the guards of the place have half their crew', () => {
  const c = start(), call = callOf(c), mine = c.state.places.find((p) => p.kind === 'mine')!, target = { row: mine.row, col: mine.col };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target };
  c.act(0);
  assert.ok(c.isSeen(mine), 'the player sees where it is');
  const [q] = c.state.quests!, n = c.state.fleet.length;
  assert.ok(!lend(c, q, 'mire_leech'), 'only one they have');
  assert.ok(lend(c, q, 'chrome_raider'));
  assert.deepEqual([c.state.fleet.length, q.lent!.back, questsHere(c)], [n - 1, c.state.turn + 3, []]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
  for (const last of [false, false, true]) {
    const news = c.endTurn();
    assert.ok(news);
    assert.deepEqual(news.came, last ? { metal: 0, crew: 0, blueprints: [], lost: [], quests: [{ id: q.id, how: 'done', back: 'chrome_raider' }], weakened: mine.name } : undefined);
  }
  assert.equal(c.state.fleet.at(-1)!.id, 'chrome_raider');
  c.state.ark = target;
  c.act(0);
  for (const s of c.battle!.teamFleets[1]) assert.equal(s.aboard, Math.ceil(s.crew / 2));
  assert.equal(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.state.places.find((p) => p.kind === 'mine')!.weak, 0.5);
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([mine.held, mine.weak], [true, undefined]);
});

test('a place that is taken while the ship is away is left alone', () => {
  const c = start(), call = callOf(c), mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target: { row: mine.row, col: mine.col } };
  c.act(0);
  lend(c, c.state.quests![0], 'chrome_raider');
  mine.held = true;
  c.endTurn(); c.endTurn();
  const { came } = c.endTurn() as { came: Outcome };
  assert.deepEqual([came.weakened, mine.weak, came.quests![0].back], [undefined, undefined, 'chrome_raider']);
});

test('the last ship can\'t be lent', () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet.length = 1;
  assert.ok(!lend(c, q, 'iron_swarm'));
});

test('a cargo has every patrol after the ark, and can be handed over or opened', () => {
  for (const ending of [0, 1]) {
    const at = on('smugglers-run'), { c, q } = at;
    c.state.places.push({ row: 0, col: 12, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], held: false, goal: { row: 8, col: 12 } });
    const rules = { ...shipped, places: places('call', 'barracks', 'mine', 'patrol') }, hunted = new Campaign(rules, ships, c.state, upgrades);
    hunted.endTurn();
    assert.deepEqual(hunted.patrols[0].goal, c.state.ark);
    c.state.places.pop();
    go(at);
    const { metal, alarm } = c.state, came = choose(c, q, ending)!;
    assert.deepEqual([c.state.metal - metal, came.blueprints.length, c.state.alarm - alarm], ending ? [0, 1, 2] : [45, 0, 0]);
  }
});

test('a lifeboat has seats for the families or for the engineers', () => {
  for (const ending of [0, 1]) {
    const at = on('lifeboat'), { c, q } = at;
    go(at);
    const { crew } = c.state, came = choose(c, q, ending)!;
    assert.deepEqual([c.state.crew - crew, came.offer], ending ? [5, true] : [30, undefined]);
  }
});

test('a quest is over after its last turn', () => {
  const { c, q } = on('lifeboat');
  while (c.state.turn < q.until) assert.equal((c.endTurn() as { came?: Outcome }).came, undefined);
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [{ id: 'lifeboat', how: 'failed' }]);
  assert.deepEqual(c.state.quests, []);
});

test('once the flagship comes the quests are over, and a ship that is lent is back', () => {
  const { c, q } = on('trojan-freighter'), n = c.state.fleet.length;
  lend(c, q, 'chrome_raider');
  c.state.alarm = c.rules.alarm.max - 0.1;
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [{ id: 'trojan-freighter', how: 'off', back: 'chrome_raider' }]);
  assert.deepEqual([c.state.quests, c.state.fleet.length], [[], n]);
});

test('a quest that ends with going somewhere gives what it has on arrival', () => {
  const [card] = shipped.quests.list, rules = { ...shipped, places: places('call'), quests: { ...shipped.quests, list: [{ ...card, ship: undefined, steps: [card.steps[0]], gives: { metal: 9 } }] } };
  const c = Campaign.start(rules, ships, 1, upgrades), call = callOf(c);
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: card.id };
  c.act(0);
  const [{ at }] = c.state.quests!;
  Object.assign(c.state, { ark: { row: at.row, col: at.col - 1 }, moved: 0 });
  const kept = structuredClone(c.state);
  assert.deepEqual(c.move(at), { metal: 9, crew: 0, blueprints: [], lost: [], quests: [{ id: card.id, how: 'done' }] });
  // Also if the ark gets there as it flees from a battle.
  const flee = (quests: typeof kept.quests) => {
    const patrol = { row: 4, col: 6, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], held: false, goal: { row: 4, col: 5 } };
    const d = new Campaign({ ...rules, places: places('call', 'patrol') }, ships, { ...structuredClone(kept), places: [patrol], noticed: [], ark: { row: 4, col: 5 }, quests, battle: { caughtBy: { row: 4, col: 6 } } }, upgrades);
    return { came: d.settle([crews(d).map(() => 0), [5]]), to: d.state.ark };
  };
  assert.equal(flee([{ ...kept.quests![0], at: flee([]).to }]).came.metal, 9);
});

test('a kept campaign with nonsense for quests is refused', () => {
  const { c, q } = on('last-duel', { ship: 'kharr_raptor' }), parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);
  assert.deepEqual(parse({})!.state, c.state);
  for (const quest of [{ id: 'nothing' }, { ship: 'nobody' }, { ship: undefined }, { step: 3 }, { step: 1 }, { at: { row: 99, col: 0 } }, { until: 'x' }, { guards: ['nobody'] }, { crew: -1 }, { target: { row: -1, col: 0 } }, { lent: { id: 'iron_swarm', crew: 3, back: 4 } }]) {
    assert.equal(parse({ quests: [{ ...q, ...quest }] }), null, JSON.stringify(quest));
  }
  for (const over of [{ quests: 3 }, { quests: [q, q] }, { called: ['nothing'] }, { wrecked: ['nobody'] }, { battle: { quest: 'last-duel' } }, { battle: { quest: 'nothing' } }]) assert.equal(parse(over), null, JSON.stringify(over));
  const place = c.state.places[0];
  for (const over of [{ weak: 0 }, { weak: 2 }, { quest: { id: 'lifeboat' } }]) assert.equal(parse({ places: [{ ...place, ...over }] }), null, JSON.stringify(over));
});
