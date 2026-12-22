// The balance tool: its command line (tools/simulate.ts) and its sums (tools/fights.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fightSeed, fitScores, recordOf, scoreAt, standardError, type Killer, type Side } from '../tools/fights.ts';

const simulate = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/simulate.ts', import.meta.url)), ...args], { encoding: 'utf8' });

test('simulate names a ship it does not know and lists the ones there are', () => {
  const r = simulate('1', 'talon_interceptor', 'lancer');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
  assert.match(r.stderr, /talon_interceptor, /);
  assert.equal(r.stdout, '');
});

test('simulate notices an unknown ship when the number of fights is left out', () => {
  const r = simulate('lancer', 'talon_interceptor');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
});

for (const [name, count, played] of [['with', ['1'], 1], ['without', [], 20]] as const) test(`simulate plays the ships it is given, ${name} a number of fights`, () => {
  const r = simulate(...count, 'talon_interceptor', 'iron_swarm');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${played} fights per pairing`));
  assert.match(r.stdout, /iron_swarm\s+vs talon_interceptor|talon_interceptor\s+vs iron_swarm/);
});

test('simulate given one ship flies it against every other, the same fights on any number of threads', () => {
  const [one, three] = ['1', '3'].map((threads) => simulate('1', 'fold_navigator', '--threads', threads));
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, three.stdout);
  assert.equal(one.stdout.match(/^fold_navigator vs /gm)?.length, 35);
  assert.equal(one.stdout.match(/^fold_navigator  /gm)?.length, 1, 'one row in the table');
});

test('simulate flies other fights with another seed', () => {
  const [a, b] = ['1', '2'].map((seed) => simulate('4', 'talon_interceptor', 'iron_swarm', '--seed', seed).stdout.split('\n').slice(1).join('\n'));
  assert.notEqual(a, b);
});

for (const [args, complaint] of [
  [['0', 'iron_swarm'], /number of fights must be a whole number, 1 or more/],
  [['1', 'iron_swarm', '--threads', '0'], /--threads must be a whole number, 1 or more/],
  [['1', 'iron_swarm', '--seed', 'x'], /--seed must be a whole number, 0 or more/],
  [['1', 'iron_swarm', '--sead', '2'], /--sead/],
] as const) test(`simulate turns down "${args.join(' ')}"`, () => {
  const r = simulate(...args);
  assert.equal(r.status, 1);
  assert.match(r.stderr, complaint);
});

// ---------------------------------------------------------------- the sums

const side = (ship: string, killer: Killer | null, usedSpecial = true): Side => ({ ship, won: false, killer, usedSpecial });
const won = (ship: string): Side => ({ ...side(ship, null), won: true });

test('a ship record counts wins, draws, what killed it, and where', () => {
  const r = recordOf('a', [
    { sides: [won('a'), side('b', 'enemy')], body: 'planet', seconds: 10 },
    { sides: [won('b'), side('a', 'centralBody', false)], body: 'planet', seconds: 20 },
    { sides: [side('a', 'asteroid'), won('c')], body: 'star', seconds: 30 },
    { sides: [side('a', null), side('c', null)], body: 'star', seconds: 180 },
    { sides: [won('b'), side('c', 'enemy')], body: 'blackHole', seconds: 1000 },
  ]);
  assert.deepEqual(r, {
    ship: 'a', fights: 4, winRate: 0.25, error: r.error, draws: 0.25,
    killedBy: { centralBody: 0.25, asteroid: 0.25, enemy: 0 },
    winRateAt: { planet: 0.5, star: 0, blackHole: null },
    specialUnused: 0.25, seconds: 60,
  });
});

test('the error of a win rate counts luck within a pairing, not that some opponents are easier', () => {
  assert.equal(standardError([{ wins: 10, fights: 10 }, { wins: 0, fights: 10 }]), 0);
  // 5 of 10 twice: each fight's variance is 0.25 * 10/9, over 20 fights.
  assert.ok(Math.abs(standardError([{ wins: 5, fights: 10 }, { wins: 5, fights: 10 }]) - Math.sqrt(0.25 * (10 / 9) / 20)) < 1e-12);
  // One fight a pairing can't tell luck from an easy opponent, so it counts as luck.
  assert.equal(standardError([{ wins: 1, fights: 1 }, { wins: 0, fights: 1 }]), Math.sqrt(0.25 / 2));
});

test('the score line goes through ships whose scores follow their win rates', () => {
  const line = fitScores([0.2, 0.5, 0.9].map((winRate) => ({ winRate, score: 12 + 20 * winRate })))!;
  assert.ok(Math.abs(line.base - 12) < 1e-9 && Math.abs(line.perWin - 20) < 1e-9);
  assert.ok(Math.abs(scoreAt(line, 0.4) - 20) < 1e-9);
  assert.equal(fitScores([{ winRate: 0.5, score: 20 }, { winRate: 0.5, score: 30 }]), null);
});

test('no two pairings share a fight seed', () => {
  const seeds = [[0, 1], [0, 2], [1, 2], [2, 3]].flatMap(([i, j]) => [0, 1, 99_999].map((k) => fightSeed(1000, i, j, 36, k)));
  assert.equal(new Set(seeds).size, seeds.length);
});
