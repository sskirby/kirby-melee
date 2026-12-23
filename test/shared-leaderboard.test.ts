// The shared leaderboard on the gauntlet's screens (src/leaderboard.ts, src/gauntlet-ui.tsx), in the real game. (Its service: test/leaderboard.test.ts.)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { goodRun } from './gauntlet-player.ts';
import { Leaderboard, LEADERBOARD_URL, shownRuns } from '../src/leaderboard.ts';
import { asSentRun, type ShownRun } from '../src/sent-run.ts';

const RUN: ShownRun = { id: 3, name: 'Ann', ship: 'talon_interceptor', points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, at: 5 };

/** What the service was asked, and the answer it gives next (an Error: it can't be reached). */
let asked: { url: string; method: string; body: any }[] = [];
let answer: { status?: number; body: unknown } | Error;
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  answer = { body: { runs: [RUN] } };
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body && JSON.parse(String(init.body)) });
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
});
afterEach(() => { globalThis.fetch = fetch; });

/** Wait until the answer has been read, which takes a few turns of Node's loop. */
const answered = async (waiting: () => boolean) => { while (waiting()) await sleep(1); };

test('a finished run is sent once, under the name typed on the result screen', async () => {
  const p = await goodRun(), { game } = p, button = () => p.html('id="btn-send-run"');
  assert.match(button(), / disabled=/, 'not without a name');
  game.sendRun();
  assert.equal(asked.length, 0);
  game.setMyName('Sean');
  assert.doesNotMatch(button(), / disabled=/);
  answer = { status: 202, body: { taken: true } };
  game.sendRun();
  assert.match(button(), / disabled=/, 'on its way');
  game.sendRun();
  await answered(() => game.leaderboard.sending === 'sending');
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].url, asked[0].method, asked[0].body.name], [LEADERBOARD_URL, 'POST', 'Sean']);
  assert.deepEqual(asSentRun(asked[0].body), game.runToSend);
  assert.match(p.text('send-run'), /^Sent! .* half an hour/);
  assert.match(p.text('announcer'), /Sent! /);
  assert.ok(!p.shows('btn-send-run') && !p.shows('run-name'));
  // The next run has not been sent.
  game.startMatch({ seed: 3 });
  assert.equal(game.leaderboard.sending, null);
  p.destroy(0);
  assert.ok(!p.shows('send-run'), 'nothing won, nothing to send');
});

test('a run that was not taken says why, and can be sent again if that may help', async () => {
  const p = await goodRun(), { game } = p;
  game.setMyName('Sean');
  const send = async (next: typeof answer) => { answer = next; game.sendRun(); await answered(() => game.leaderboard.sending === 'sending'); return p.text('send-run'); };
  assert.match(await send(new Error('offline')), /can't be reached/);
  assert.match(await send({ status: 502, body: '<html>Bad gateway' }), /can't be reached/);
  assert.match(await send({ status: 500, body: { error: 'something new' } }), /can't be reached/);
  assert.match(await send({ status: 429, body: { error: 'too-often' } }), /Try again in a minute/);
  assert.match(await send({ status: 503, body: { error: 'full' } }), /Try again later/);
  assert.match(await send({ status: 400, body: { error: 'name' } }), /Try another/);
  assert.equal(asked.length, 6);
  assert.ok(p.shows('btn-send-run'));
  assert.match(await send({ status: 409, body: { error: 'sent-before' } }), /sent already/); // (the first answer may have got lost)
  assert.ok(!p.shows('btn-send-run'));
});

test('an answer about the last run says nothing about the next', async () => {
  const p = await goodRun(), { game } = p;
  game.setMyName('Sean');
  answer = { body: { taken: true } };
  const sending = game.leaderboard.send(game.runToSend!, 'Sean');
  assert.equal(game.leaderboard.sending, 'sending');
  game.startMatch({ seed: 3 });
  await sending;
  assert.equal(game.leaderboard.sending, null);
});

test('the list is loaded when it is looked at, and stays if it can\'t be loaded again', async () => {
  let drawn = 0;
  const board = new Leaderboard(() => { drawn++; });
  const loading = board.load();
  void board.load(); // while that one is under way
  await loading;
  assert.deepEqual(asked.map((a) => a.url), [`${LEADERBOARD_URL}?season=1`]);
  assert.deepEqual([board.runs, board.down, drawn], [[RUN], false, 2]);
  answer = new Error('offline');
  await board.load();
  assert.deepEqual([board.runs, board.down, board.loading], [[RUN], true, false]);
  answer = { body: { error: 'season' }, status: 400 };
  const other = new Leaderboard(() => {});
  await other.load();
  assert.deepEqual([other.runs, other.down], [null, true]);
});

test('entries that make no sense are left out of the list', () => {
  assert.deepEqual(shownRuns({ runs: [null, 4, { ...RUN, name: 5 }, { ...RUN, points: -1 }, { ...RUN, upgrades: [{}] }, { ...RUN, id: '3' }, RUN] }), [RUN]);
  for (const junk of [null, 'x', {}, { runs: 5 }]) assert.throws(() => shownRuns(junk));
});
