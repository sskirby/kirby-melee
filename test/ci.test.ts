import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

test('CI model-checks every TLA+ module', () => {
  const root = new URL('../', import.meta.url);
  const modules = readdirSync(new URL('tla/', root)).filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4)).sort();
  const listed = /module: \[(.*?)\]/.exec(readFileSync(new URL('.github/workflows/test.yml', root), 'utf8'));
  assert.deepEqual(listed?.[1].split(', ').sort(), modules);
});

const jobs = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8').split(/^jobs:\n/m)[1];
const passed = jobs.slice(jobs.search(/^  passed:/m));

test('the "CI passed" job waits for every other job of the tests', () => {
  const names = [...jobs.matchAll(/^  ([\w-]+):\s*(#.*)?$/gm)].map((m) => m[1]).filter((n) => n !== 'passed');
  assert.deepEqual(/^    needs: \[(.*?)\]/m.exec(passed)?.[1].split(', ').sort(), names.sort());
});

test('the "CI passed" job always runs, and passes only if all the others did', () => {
  assert.match(passed, /^    if: always\(\)/m); // GitHub counts a skipped check as passed
  const script = /^        run: \|\n((?:          .*\n)+)/m.exec(passed)![1];
  const exit = (RESULTS: string) => spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, RESULTS } }).status;
  assert.equal(exit('success success success'), 0);
  for (const bad of ['failure', 'cancelled', 'skipped']) assert.notEqual(exit(`success ${bad} success`), 0, bad);
});
