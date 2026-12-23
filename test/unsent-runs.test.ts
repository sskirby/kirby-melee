// Runs that were sent to the shared leaderboard and didn't arrive: kept in the browser, and tried again by
// themselves (src/unsent-runs.ts, src/leaderboard.ts), until there is a button for it (src/gauntlet-ui.tsx).
import { clearReports, counted, errors } from './fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { parseUnsent } from '../src/unsent-runs.ts';
import type { SentRun } from '../src/sent-run.ts';

const KEY = 'kirbyMelee.unsentRuns';
const run = (seed: number, release = 'a'.repeat(40)): SentRun => ({ release, ship: 'talon_interceptor', seed, picks: [0], keys: 'AAAA', points: 9 });
const saved = (...runs: object[]) => ({ [KEY]: JSON.stringify(runs) });
const inBrowser = (p: BareGame): any[] => JSON.parse(p.page.localStorage.getItem(KEY) ?? '[]');

/** The seed and name of each run sent, and what the service says to the next ones. */
let asked: [seed: number, name: string][] = [];
let answer: (seed: number, name: string) => object | Error | Promise<object>;
const down = () => new Error('offline'), taken = () => ({ taken: true });
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  clearReports();
  answer = down;
  mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (_url, init) => {
    const { seed, name } = JSON.parse(String(init!.body));
    asked.push([seed, name]);
    const said = await answer(seed, name);
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said));
  };
});
afterEach(() => { globalThis.fetch = fetch; mock.timers.reset(); });

/** Let the answers arrive. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
const pass = async (seconds: number) => { mock.timers.tick(seconds * 1000); await settle(); };
/** The gauntlet's side of the menu. */
async function menu(browser: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved: browser });
  p.game.setMyName('Ann');
  p.game.setMode('gauntlet');
  return p;
}

test('a run is kept before it is sent, so a page closed too early loses nothing', async () => {
  const first = await menu();
  answer = () => new Promise(() => {}); // the page closes before there is one
  void first.game.leaderboard.send(run(1), 'Ann');
  assert.deepEqual(inBrowser(first), [{ run: run(1), name: 'Ann', at: inBrowser(first)[0].at, tries: 0 }]);
  assert.ok(Date.now() - inBrowser(first)[0].at < 60_000);
  const next = await menu(first.page.localStorage.all());
  next.game.setMyName('Bob');
  answer = taken;
  await pass(3);
  assert.deepEqual(asked, [[1, 'Ann'], [1, 'Ann']], 'by itself, under the name it was sent with');
  assert.deepEqual(inBrowser(next), []);
  assert.deepEqual(counted.filter((c) => /leaderboard/.test(c)), ['leaderboard/sent']);
  assert.ok(!next.shows('btn-resend'));
  await pass(1000);
  assert.equal(asked.length, 2);
});

test('a run whose answer got lost is done with once the service says that it has it', async () => {
  const p = await menu();
  await p.game.leaderboard.send(run(1), 'Ann');
  answer = () => ({ error: 'sent-before' });
  await pass(10);
  assert.deepEqual([asked.length, inBrowser(p), p.game.leaderboard.sending], [2, [], 'sent-before']);
});

test('after three failed tries alone, one button sends every run', async () => {
  const p = await menu(), { game } = p;
  await game.leaderboard.send(run(1), 'Ann');
  for (const seconds of [10, 60]) {
    await pass(seconds);
    assert.ok(!p.shows('btn-resend'));
  }
  assert.equal(asked.length, 3);
  await pass(60);
  assert.equal(asked.length, 4);
  await pass(300);
  assert.deepEqual(errors.map(({ err, tags }) => [err.message, tags]), [['A run can\'t be sent to the leaderboard', { why: 'down' }]], 'once');
  assert.match(p.text('gauntlet'), /A run you sent hasn't reached the leaderboard yet\./);
  assert.match(p.text('announcer'), /hasn't reached/);
  game.leaderboard.nextRun();
  await game.leaderboard.send(run(2), 'Ann');
  assert.match(p.text('gauntlet'), /2 runs you sent haven't reached/);
  assert.equal(p.all('id="btn-resend"').length, 1);
  // Pressed in vain, it stays.
  asked = [];
  game.resendRuns();
  assert.match(p.html('id="btn-resend"'), /aria-disabled="true".*Sending…/);
  game.resendRuns();
  await settle();
  assert.deepEqual(asked, [[1, 'Ann'], [2, 'Ann']]);
  assert.match(p.html('id="btn-resend"'), /aria-disabled="false".*Send again/);
  answer = taken;
  game.resendRuns();
  await settle();
  assert.deepEqual(inBrowser(p), []);
  assert.ok(!p.shows('btn-resend'));
  assert.match(p.text('gauntlet'), /Sent!/);
  game.leaderboard.nextRun();
  game.render();
  assert.doesNotMatch(p.text('gauntlet'), /Sent!/);
});

test('failed tries count from one visit to the next, and it goes on trying', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 2 }));
  assert.ok(!p.shows('btn-resend'));
  await pass(3);
  assert.ok(p.shows('btn-resend'));
  await pass(299);
  assert.equal(asked.length, 1);
  answer = taken;
  await pass(1);
  assert.equal(asked.length, 2);
  assert.ok(!p.shows('btn-resend'));
});

test('a connection that is back is used at once', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 3 }));
  await pass(3);
  answer = taken;
  p.page.window.send('online');
  await pass(3);
  assert.deepEqual([asked.length, inBrowser(p)], [2, []]);
});

test('one press while a try is under way waits for it, and then sends the rest', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 3 }, { run: run(2), name: 'Ann', at: 1, tries: 3, badName: true }));
  let reply = (_: object): void => {};
  answer = () => new Promise((r) => { reply = r; });
  await pass(3);
  p.game.resendRuns();
  await settle();
  assert.deepEqual(asked, [[1, 'Ann']]);
  answer = taken;
  reply({ taken: true });
  await settle();
  assert.deepEqual(asked, [[1, 'Ann'], [2, 'Ann']]);
  assert.deepEqual([inBrowser(p), p.game.leaderboard.resending], [[], false]);
});

test('a refusal that goes for every run ends the round, any other does not', async () => {
  const p = await menu(saved(...[1, 2, 3].map((seed) => ({ run: run(seed), name: 'Ann', at: 1, tries: 0 }))));
  answer = (seed) => (seed === 1 ? new Error('offline') : seed === 2 ? { error: 'too-often' } : { taken: true });
  await pass(3);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2]);
  assert.deepEqual(inBrowser(p).map((u) => u.tries), [1, 1, 0]);
  answer = (seed) => (seed === 1 ? { error: 'not-a-run' } : { taken: true });
  await pass(10);
  assert.deepEqual(inBrowser(p), [], 'what the leaderboard can never take is not kept');
  assert.deepEqual(errors.map(({ err }) => err.message), ['The leaderboard refused a run of this game']);
});

test('a refused name waits for another, and is not tried alone', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 0 }));
  answer = (_, name) => (name === 'Ann' ? { error: 'name' } : { taken: true });
  await pass(3);
  assert.match(p.text('gauntlet'), /it refuses the name\. Try another/);
  assert.ok(p.shows('unsent-name') && p.shows('btn-resend'));
  await pass(1000);
  assert.equal(asked.length, 1);
  p.game.setMyName('');
  p.game.resendRuns();
  await settle();
  assert.equal(asked.length, 1);
  p.game.setMyName('Bob');
  p.game.resendRuns();
  await settle();
  assert.deepEqual([asked.at(-1), inBrowser(p)], [[1, 'Bob'], []]);
});

test('a run that the leaderboard no longer takes is given up, and the player told', async () => {
  const day = 24 * 60 * 60_000, now = 'b'.repeat(40);
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 0 }, { run: run(2, now), name: 'Ann', at: 1, tries: 0 }, { run: run(3), name: 'Ann', at: Date.now(), tries: 0 }));
  p.game.leaderboard.release = { id: now, at: Date.now() - 6 * day };
  await pass(3);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2, 3], 'it may have been replaced as late as six days ago');
  p.game.leaderboard.release = { id: now, at: Date.now() - 8 * day };
  await pass(60);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2, 3, 2, 3], 'the third was sent after this page was released: perhaps from a newer one');
  assert.match(p.text('gauntlet'), /A run couldn't be sent in time/);
});

test('two tabs share the runs, and one that can save nothing still tries', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 0 }));
  p.page.localStorage.setItem(KEY, '[]'); // another tab sent it
  await pass(3);
  assert.equal(asked.length, 0);
  p.page.localStorage.setItem = () => { throw new Error('full'); };
  await p.game.leaderboard.send(run(2), 'Ann');
  answer = taken;
  await pass(10);
  assert.equal(asked.length, 2);
  await pass(1000);
  assert.equal(asked.length, 2);
});

test('what makes no sense in the browser\'s storage is left out', () => {
  const good = { run: run(1), name: 'Ann', at: 1, tries: 1 };
  for (const junk of [null, 'x', '{}', '[null, 4, {}]', 'null']) assert.deepEqual(parseUnsent(junk), []);
  assert.deepEqual(parseUnsent(JSON.stringify([good, { ...good, name: 5 }, { ...good, at: 'x' }, { ...good, run: { ...run(2), ship: 7 } }, { ...good, tries: 'x' }, { ...good, badName: true }])), [good, { ...good, tries: 0 }, { ...good, badName: true }]);
});
