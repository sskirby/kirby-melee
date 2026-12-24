// The daily run in the real game: what everyone flies on a day, its lists, and what is sent of it. (Its service: test/daily-service.test.ts.)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, type BareGame } from './bare-game.ts';
import { flyRun, openReleased } from './gauntlet-player.ts';
import { loadDayRuns, parseDayRuns, parseLocalChoices, saveDayRun } from '../src/choices.ts';
import { DAYS_KEPT, dayName, type DayRun } from '../src/day.ts';
import { readDay } from '../src/daily.ts';
import { GauntletRun } from '../src/gauntlet.ts';
import { playRun } from '../src/gauntlet-replay.ts';
import { asSentRun, type SentRun, type ShownRun } from '../src/sent-run.ts';

const DAY = 20811, HOUR = 60 * 60_000;
const RUN: DayRun = { day: DAY, seed: 3, ship: 'nova_ascendant', opponents: ['iron_swarm', 'chrome_raider', 'grid_lightjet', 'mire_leech', 'kharr_raptor', 'variable_kestrel', 'concord_explorer', 'red_marlin'] };
const SHOWN: ShownRun = { id: 3, name: 'Ann', ship: RUN.ship, points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, at: 5, balance: 3 };

let asked: { url: string; body?: SentRun }[] = [];
/** What the service says of a day (undefined: today). An Error: it can't be reached. */
let days: (day?: number) => unknown;
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  days = (day = DAY) => ({ today: DAY, left: HOUR, run: day === DAY ? RUN : { ...RUN, day, ship: 'red_marlin', opponents: ['iron_swarm'] }, runs: day === DAY ? [SHOWN] : [] });
  globalThis.fetch = async (at, init) => {
    const url = new URL(String(at)), day = url.searchParams.get('day');
    asked.push({ url: `${url.pathname}${url.search}`, ...(init?.body && { body: JSON.parse(String(init.body)) }) });
    if (init?.method === 'POST') return new Response('{"taken":true}');
    const said = days(day === null ? undefined : Number(day));
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said));
  };
});
afterEach(() => { globalThis.fetch = fetch; });

const loaded = async ({ game }: BareGame) => { await sleep(1); while (game.daily.loading) await sleep(1); };
/** The game with today's run picked, somebody at the keys. */
async function openToday(): Promise<BareGame> {
  const p = await openReleased();
  p.game.setToday(true);
  void p.game.daily.loadToday(); // (the screen's own effect: they don't run here)
  await loaded(p);
  return p;
}

test('today\'s run has the ship, opponents and seed that everyone has, whatever was picked', async () => {
  const p = await openToday(), { game } = p;
  assert.match(p.text('players'), /Nova Ascendant.*Everyone flies this ship today.*Who comes today1Iron Swarm.*8Red Marlin.*Hard/);
  game.choose(0, 'red_marlin');
  game.startMatch();
  const run = game.gauntlet!;
  assert.deepEqual([run.base.id, run.seed, run.opponents.map((s) => s.id)], [RUN.ship, RUN.seed, RUN.opponents]);
  assert.deepEqual(game.world!.ships.map((s) => s.cfg.id), [RUN.ship, RUN.opponents[0]]);
  game.showMenu();
  game.setToday(false);
  game.startMatch({ seed: 5 });
  assert.deepEqual([game.gauntlet!.base.id, game.gauntlet!.seed, game.runOf], ['red_marlin', 5, null]);
});

test('players of the same run are offered the same upgrades, whatever they picked before and whichever are new in the game', async () => {
  const { game: { config: { ships, gauntlet } } } = await openGame(), ship = ships.find((s) => s.id === RUN.ship)!;
  const after = (picks: number[], rules = gauntlet) => {
    const run = new GauntletRun(ship, ships, rules, 77);
    const offered: string[][] = [];
    for (const pick of picks) { run.record(run.ship.crew); offered.push(run.offers.flatMap((o) => ('upgrade' in o ? [o.upgrade.id] : []))); run.take(pick); }
    return offered;
  };
  const a = after([0, 0, 0, 0]), b = after([2, 1, 2, 1]);
  assert.deepEqual([a[0].length, a[0]], [gauntlet.choices, b[0]]);
  // Only what one of them can't take any more may differ.
  a.forEach((ids, i) => assert.ok(ids.filter((id) => !b[i].includes(id)).length <= i, `win ${i + 1}`));
  const more = after([0], { ...gauntlet, upgrades: [{ ...gauntlet.upgrades[0], id: 'brand-new' }, ...gauntlet.upgrades] })[0];
  assert.ok(more.filter((id) => !a[0].includes(id) && id !== 'brand-new').length === 0);
  assert.notDeepEqual(new GauntletRun(ship, ships, gauntlet, 78).opponents, [], 'and another seed has others');
});

test('each try is sent with its day and a number of its own, and comes to the same when it is played again', async () => {
  const p = await openToday(), { game } = p;
  game.setMyName('Sean');
  flyRun(p, 4);
  assert.ok(game.gauntlet!.won, 'this seed brings a win');
  const sent = game.runToSend!;
  assert.deepEqual([sent.day, sent.seed, sent.ship], [DAY, 4, RUN.ship]);
  assert.deepEqual(asSentRun(asked.at(-1)!.body), sent, 'by itself');
  const { points, won } = playRun(game.config, { ...sent, of: RUN });
  assert.deepEqual([points, won], [sent.points, game.gauntlet!.won]);
  assert.throws(() => playRun(game.config, sent), /that day/);
  assert.throws(() => playRun(game.config, { ...sent, of: { ...RUN, day: DAY - 1 } }), /that day/);
  while (game.leaderboard.sending === 'sending') await sleep(1);
  assert.match(p.text('send-run'), /The day's leaderboard shows your best run/);
  assert.match(p.text('over'), /Your best run of the day!.*Try again.*To the menu/);
  assert.deepEqual([game.bestRuns.length, game.bestOf(DAY).length, game.bestOf(DAY)[0].points], [0, 1, points], 'on the day\'s list alone');
  game.startMatch();
  assert.notEqual(game.runOf!.attempt, 4);
});

test('the list is the day\'s with today\'s run, and that of all runs with a ship of one\'s own', async () => {
  const p = await openToday(), { game } = p, list = () => p.text('gauntlet');
  assert.match(list(), new RegExp(`Today, ${dayName(DAY)}.*Ann.*2 of 8300`));
  assert.match(list(), /Next run in 1 h 0 min\./);
  game.daily.go(1);
  assert.equal(game.daily.day, DAY, 'tomorrow is not known yet');
  game.daily.go(-1);
  await loaded(p);
  assert.equal(asked.at(-1)!.url, `/runs/daily?day=${DAY - 1}`);
  assert.match(list(), new RegExp(`${dayName(DAY - 1)} · Red Marlin.*Nobody is on the list of that day`));
  assert.doesNotMatch(list(), /Next run/);
  assert.equal(game.todaysShips!.ship.id, RUN.ship, 'looking back changes nothing about today\'s run');
  for (let i = 0; i < 20; i++) game.daily.go(-1);
  assert.equal(game.daily.day, DAY - DAYS_KEPT + 1);
  await loaded(p);
  game.setToday(false);
  assert.doesNotMatch(list(), /Dec/);
  assert.match(p.text('players'), /Find|Random/);
});

test('without today\'s run nothing starts, and the menu says why', async () => {
  days = () => new Error('offline');
  const p = await openToday(), { game } = p;
  assert.match(p.text('players'), /can't be reached right now\. Try again/);
  assert.match(p.html('id="btn-fight"'), /aria-disabled="true"/);
  p.press('Enter');
  assert.equal(game.state, 'menu');
  days = () => ({ today: DAY, left: HOUR, run: { ...RUN, opponents: ['from_a_newer_release'] }, runs: [] });
  await loaded(p);
  void game.daily.loadToday();
  await loaded(p);
  assert.match(p.text('players'), /Reload the page/);
  p.press('Enter');
  assert.equal(game.state, 'menu');
  game.setToday(false);
  p.press('Enter');
  assert.equal(game.state, 'playing', 'a ship of one\'s own needs no service');
});

test('once the day is over, "Try again" leads to the new day\'s run', async (t) => {
  const p = await openToday(), { game } = p;
  flyRun(p, 4);
  const later = game.daily.ends + 1;
  t.mock.method(Date, 'now', () => later);
  days = () => ({ today: DAY + 1, left: HOUR, run: { ...RUN, day: DAY + 1, ship: 'red_marlin', opponents: ['iron_swarm'] }, runs: [] });
  game.startMatch();
  assert.equal(game.overlay, 'menu');
  await loaded(p);
  assert.match(p.text('players'), /Red Marlin.*Everyone flies this ship today/);
  game.startMatch();
  assert.deepEqual([game.gauntlet!.base.id, game.runOf!.day, game.gauntlet!.length], ['red_marlin', DAY + 1, 1]);
});

test('a player\'s own key switches between the two, and the choice is remembered', async () => {
  const p = await openReleased(), { game } = p, { secondary, down } = game.config.controls.players[0];
  const { ship } = game.picks[0];
  p.press(secondary);
  assert.equal(game.today, true);
  p.press(down!);
  assert.equal(game.picks[0].ship, ship, 'the ship list is out of sight');
  assert.deepEqual([game.localChoices.today, parseLocalChoices(JSON.stringify(game.localChoices)).today, parseLocalChoices('{"today":1}').today], [true, true, undefined]);
  p.press(secondary);
  assert.equal(game.today, false);
});

test('a service that says something else is not believed', () => {
  const good = { today: DAY, left: 5, run: RUN, runs: [SHOWN] };
  assert.deepEqual(readDay(good).run, RUN);
  assert.equal(readDay({ ...good, run: null }).run, null);
  for (const bad of [null, { runs: [] }, { ...good, left: -1 }, { ...good, runs: null }, { ...good, run: { ...RUN, opponents: [] } }, { ...good, run: { ...RUN, ship: 5 } }]) assert.throws(() => readDay(bad));
});

test('the browser keeps its runs of the last days, and what makes no sense is left out', () => {
  const run = (at: number, points: number) => ({ at, ship: RUN.ship, points, won: 1, of: 8, upgrades: [], repairs: 0 });
  let all = saveDayRun(1, run(1, 10), []);
  all = saveDayRun(1, run(2, 20), all);
  for (let day = 2; day <= DAYS_KEPT; day++) all = saveDayRun(day, run(day * 10, 5), all);
  assert.deepEqual([all.length, all.at(-1)!.runs.map((r) => r.points)], [DAYS_KEPT, [20, 10]]);
  all = saveDayRun(DAYS_KEPT + 1, run(99, 5), all);
  assert.deepEqual([all.length, all.at(-1)!.day], [DAYS_KEPT, 2]);
  assert.deepEqual(parseDayRuns('[{"day":"x"},null,{"day":3,"runs":5}]'), [{ day: 3, runs: [] }]);
  assert.deepEqual(loadDayRuns().length <= DAYS_KEPT, true);
});
