// A gauntlet run played in the real game and played again from what is sent of it (src/gauntlet-replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goodRun, RELEASE } from './gauntlet-player.ts';
import { playRun } from '../src/gauntlet-replay.ts';
import { KeyLog, readKeys } from '../src/run-keys.ts';
import type { SentRun } from '../src/sent-run.ts';

test('a run comes to the same when it is played again from what is sent', async () => {
  for (const rate of [60, 7]) { // (seven frames a second: many steps to a frame, so some fights end in the middle of one)
    const { game } = await goodRun(rate), run = game.gauntlet!, sent = game.runToSend!;
    assert.equal(sent.points, run.points);
    const played = playRun(game.config, JSON.parse(JSON.stringify(sent)) as SentRun);
    assert.deepEqual(played, { season: 1, points: run.points, won: run.won, of: 8, upgrades: run.upgrades.map((u) => u.id), repairs: run.repairs });
    assert.ok(sent.keys.length < 8000, 'and is small to send');
  }
});

test('a run that was not played like that does not count', async () => {
  const { game } = await goodRun(), sent = game.runToSend!, keys = [...readKeys(sent.keys, 1e6)];
  const text = (list: number[]) => { const log = new KeyLog(); for (const k of list) log.add(k); return log.text(); };
  const play = (change: Partial<SentRun>) => playRun(game.config, { ...sent, ...change });
  assert.throws(() => play({ keys: text(keys.slice(0, -1)) }), /the keys end before/);
  assert.throws(() => play({ keys: text([...keys, 0]) }), /the run ends before/);
  assert.throws(() => play({ picks: [...sent.picks, 0] }), /the run ends before/);
  assert.throws(() => play({ picks: [] }), /not offered/);
  assert.throws(() => play({ picks: [9, ...sent.picks.slice(1)] }), /not offered/);
  assert.throws(() => play({ ship: 'death_star' }), /no such ship/);
  assert.throws(() => play({ keys: 'AAAA' }), /the keys end before/);
  // Points are what the keys win, whatever is claimed.
  assert.equal(play({ points: 999_999 }).points, sent.points);
});

test('only a finished run of the game as released, with a win in it, can be sent', async () => {
  const p = await goodRun(), { game } = p;
  assert.ok(game.runToSend);
  game.release = { id: 'dev', at: 0 };
  assert.equal(game.runToSend, null, 'nobody could tell what it was played on');
  game.release = { id: RELEASE, at: 1 };
  game.tweaksInUse = 1;
  assert.equal(game.runToSend, null, 'tweaked');
  game.tweaksInUse = 0;
  game.startMatch({ seed: 3 });
  assert.equal(game.runToSend, null, 'still being flown');
  p.destroy(0);
  assert.equal(game.state, 'over');
  assert.equal(game.runToSend, null, 'nothing won');
});
