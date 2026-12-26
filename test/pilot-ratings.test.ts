// Fights between guest pilots, and the ratings that come of them (pilots/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { ships } from './arena.ts';
import { COMPUTERS, flyBout, PRACTICE_SHIPS, RATED_SHIPS, schedule, type Entrant, type Result } from '../pilots/bouts.ts';
import { flyAll } from '../pilots/pool.ts';
import { rate } from '../pilots/ratings.ts';
import { loadRoster } from '../tools/fights.ts';
import { SLOTS } from '../src/abilities/index.ts';

const at = (file: string) => new URL(`../pilots/${file}`, import.meta.url);
const hunter: Entrant = { name: 'hunter', code: await readFile(at('examples/hunter.js'), 'utf8') };
const idle: Entrant = { name: 'idle', code: 'function think() {}' };
const [easy] = COMPUTERS;

/** Made-up results: `wins` of every ten fights between two entrants go to the first. */
const results = (pairs: [number, number, number][], tens = 10): Result[] => pairs.flatMap(([a, b, wins]) => Array.from({ length: tens * 10 }, (_, n): Result => ({
  seats: [a, b], ship: 'iron_swarm', seed: n, arena: n, points: n % 10 < wins ? 1 : 0, seconds: 30, faults: [{ count: 0, first: null }, { count: 0, first: null }], logs: [[], []],
})));

test('pilots are rated in other ships than they practise with, whose kinds of abilities they have met', () => {
  const kinds = (ids: readonly string[]) => new Set(ids.flatMap((id) => { const s = ships.find((one) => one.id === id)!; return SLOTS.map((slot) => s[slot]!.type); }));
  assert.deepEqual(RATED_SHIPS.filter((s) => (PRACTICE_SHIPS as readonly string[]).includes(s)), []);
  assert.deepEqual([...kinds(RATED_SHIPS)].filter((k) => !kinds(PRACTICE_SHIPS).has(k)), []);
});

test('everybody meets everybody in the same arenas, from both places', () => {
  const bouts = schedule(3, ['a', 'b'], 4, 100);
  assert.equal(bouts.length, 3 * 4 * 2);
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) for (const seats of [[a, b], [b, a]]) {
    const mine = bouts.filter((x) => x.seats.join() === seats.join());
    assert.deepEqual(mine.map((x) => [x.ship, x.seed]), [['a', 100], ['b', 101], ['a', 102], ['b', 103]]);
  }
});

test('a rating 100 points higher means winning 64% of the fights', () => {
  const [first, second] = rate(2, results([[0, 1, 6.4]], 1000).map((r, n) => ({ ...r, points: n % 100 < 64 ? 1 : 0 })), 1);
  assert.deepEqual([first.entrant, second.entrant, second.rating], [0, 1, 1000]);
  assert.ok(Math.abs(first.rating - 1100) < 1, String(first.rating));
});

test('ratings add up over opponents, and a pilot that never lost has one too', () => {
  const [a, b, c] = rate(3, results([[0, 1, 10], [1, 2, 8], [0, 2, 10]]));
  assert.deepEqual([a.entrant, b.entrant, c.entrant], [0, 1, 2]);
  assert.ok(Number.isFinite(a.rating) && a.rating > b.rating + 300);
  assert.ok(Math.abs((a.rating + b.rating + c.rating) / 3 - 1000) < 1e-6);
});

test('more fights make a rating surer', () => {
  const width = (tens: number) => { const [r] = rate(2, results([[0, 1, 6]], tens), 1); assert.ok(r.low < r.rating && r.rating < r.high); return r.high - r.low; };
  assert.ok(width(40) < width(5) * 0.6);
});

test('the same fight between guests goes the same way each time', async () => {
  const roster = await loadRoster(), random: Entrant = { name: 'random', code: 'function think() { log(Math.random()); return { turn: Math.random() - 0.5, thrust: Math.random() < 0.3, primary: true }; }' };
  const [bout] = schedule(2, ['iron_swarm'], 1, 3);
  const [one, two] = [await flyBout(roster, [hunter, random], bout), await flyBout(roster, [hunter, random], bout)];
  assert.deepEqual(one, two);
  assert.deepEqual([one.faults[0].count, one.faults[1].count, one.logs[1].length], [0, 0, 60]);
});

test('the example pilot beats one that does nothing, and holds its own against the easy computer', async () => {
  const { results: flown, disqualified } = await flyAll([hunter, idle, easy], schedule(3, PRACTICE_SHIPS, 6, 1000));
  assert.deepEqual(disqualified, []);
  assert.equal(flown.length, 36);
  assert.deepEqual(flown.flatMap((r) => r.faults.map((f) => f.first)).filter(Boolean), []);
  const share = Object.fromEntries(rate(3, flown).map((r) => [r.entrant, r.share]));
  assert.ok(share[0] > 0.6 && share[1] < 0.3, JSON.stringify(share));
});

test('a pilot that never comes back is disqualified, and the others fight on', async () => {
  // The engine doesn't count what this does.
  const hangs: Entrant = { name: 'hangs', code: 'function think() { [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }' };
  const { results: flown, disqualified } = await flyAll([idle, hangs, easy], schedule(3, ['iron_swarm'], 1, 1), { threads: 2, patience: 1000 });
  assert.deepEqual(disqualified, ['hangs']);
  assert.deepEqual(flown.map((r) => r.seats), [[0, 2], [2, 0]]);
});

test('the command rates pilots, and says what is wrong with one or with how it was called', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(at('run.ts')), ...args], { encoding: 'utf8' });
  const good = run(fileURLToPath(at('examples/hunter.js')), '--arenas', '1');
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /^12 fights/);
  assert.match(good.stdout, /^computer: normal +1000 /m);
  assert.match(good.stdout, /^hunter .* 0$/m);
  for (const [args, complaint] of [[[], /Which pilots/], [['nowhere.js'], /Can't read nowhere.js/], [['x.js', '--arenas', '0'], /--arenas must be/], [['x.js', '--arena', '2'], /--arena/]] as const) {
    const bad = run(...args);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, complaint);
  }
});
