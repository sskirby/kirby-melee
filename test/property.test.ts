// The helpers property tests run on (test/property.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fc from 'fast-check';
import { check, seldom } from './property.ts';

test('a property that breaks fails, and so does one cut off before every case is tried', async () => {
  await check(fc.nat(9), () => {});
  await assert.rejects(check(fc.nat(9), (n) => assert.ok(n < 9)), /Property failed/);
  const slow = () => { const until = performance.now() + 20; while (performance.now() < until); };
  await assert.rejects(check(fc.nat(9), slow, { runs: 50, seconds: 0.1 }), /interrupted/i);
});

test('seldom gives a value one time in n', async () => {
  let given = 0, tried = 0;
  await check(seldom(fc.constant(1), 10), (x) => { given += x ?? 0; tried++; }, { runs: 2000 });
  assert.ok(given > 0.06 * tried && given < 0.14 * tried, `${given} of ${tried}`);
});

test('a smallest case is rid of the seldom things that had nothing to do with it', async () => {
  let smallest: unknown;
  const eight = fc.array(seldom(fc.constant(1), 2), { minLength: 8, maxLength: 8 });
  await assert.rejects(check(fc.tuple(fc.nat(99), eight), (x) => {
    if (x[0] > 50) { smallest = x; throw new Error('over 50'); }
  }));
  assert.deepEqual(smallest, [51, Array(8).fill(undefined)]);
});

/** Runs a property that fails above 500 (or, once "fixed", never) in a Node of its own, with these PROPS_ settings. */
function runWith(env: Record<string, string>, limit = 500) {
  const outer = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PROPS_')));
  const code = `import * as fc from 'fast-check'; import { check } from './test/property.ts';
    const tried = []; const done = () => console.log(JSON.stringify(tried));
    await check(fc.nat(1000), (n) => { tried.push(n); if (n > ${limit}) throw new Error('too big'); }).finally(done);`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: new URL('..', import.meta.url), env: { ...outer, ...env }, encoding: 'utf8', timeout: 20_000 });
  return { ok: status === 0, tried: JSON.parse(stdout || '[]') as number[], stderr };
}

test('PROPS_SEED and PROPS_PATH from a failure run its smallest case again, and only that', () => {
  const failed = runWith({ PROPS_SEED: '-123' });
  assert.ok(!failed.ok);
  const [, seed, path] = /seed: (-?\d+), path: "([\d:]+)"/.exec(failed.stderr)!;
  assert.equal(seed, '-123');
  assert.deepEqual(runWith({ PROPS_SEED: seed, PROPS_PATH: path }).tried, [501]);
  const fixed = runWith({ PROPS_SEED: seed, PROPS_PATH: path }, 1000);
  assert.ok(fixed.ok, fixed.stderr);
  assert.deepEqual(fixed.tried, [501]);
});

test('PROPS_ settings that would quietly try nothing, or something else, are refused', () => {
  const said = (env: Record<string, string>) => runWith(env, 1000).stderr; // (a property that holds, so only the setting can fail it)
  assert.equal(said({ PROPS_SEED: '7', PROPS_TIMES: '0.5' }), '');
  for (const seed of ['', 'abc', '1.5']) assert.match(said({ PROPS_SEED: seed }), /want a whole number/, `seed "${seed}"`);
  for (const times of ['0', 'abc', 'Infinity']) assert.match(said({ PROPS_TIMES: times }), /and a number above 0/, `times "${times}"`);
  assert.match(said({ PROPS_PATH: '0:9999' }), /leads to no case/);
});
