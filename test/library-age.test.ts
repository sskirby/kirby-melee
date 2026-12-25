import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { added, FOLDERS, problem, rules } from '../tools/library-age.ts';

const root = new URL('../', import.meta.url);
const NOW = Date.parse('2026-12-25T12:00:00Z');
const week = { days: 7, exempt: [] };
const lib = (name: string, version: string) => ({ name, version, resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz` });
const lock = (packages: Record<string, object>) => JSON.stringify({ packages: { '': { name: 'game' }, ...packages } });

test('every folder with a lockfile makes npm wait a week for new versions', () => {
  assert.deepEqual(globSync('{,leaderboard/,live/,tools/}package-lock.json', { cwd: root }).sort(), FOLDERS.map((f) => `${f}package-lock.json`).sort());
  for (const folder of FOLDERS) assert.equal(rules(readFileSync(new URL(`${folder}.npmrc`, root), 'utf8')).days, 7);
});

test('an .npmrc says how long versions wait and which packages needn\'t', () => {
  assert.deepEqual(rules('# why\nmin-release-age=5\nmin-release-age-exclude[]=vite\nmin-release-age-exclude[]=@sentry/browser\n'), { days: 5, exempt: ['vite', '@sentry/browser'] });
  assert.throws(() => rules('#min-release-age=5\n'));
  assert.throws(() => rules('min-release-age=0\n'), 'no wait at all');
});

test('a changed lockfile is checked for what is new in it, the libraries of libraries too', () => {
  const { resolved } = lib('vite', '1.0.0');
  const before = lock({ 'node_modules/vite': { version: '1.0.0', resolved } });
  const after = lock({
    'node_modules/vite': { version: '1.0.0', resolved },
    'node_modules/vite/node_modules/@a/deep': lib('@a/deep', '2.0.0'),
    'node_modules/other/node_modules/@a/deep': lib('@a/deep', '2.0.0'), // (the same one twice)
    'node_modules/alias': { ...lib('real', '3.0.0') },
  });
  assert.deepEqual(added(before, after), [lib('@a/deep', '2.0.0'), lib('real', '3.0.0')]);
  assert.equal(added(undefined, after).length, 3, 'a new lockfile');
  assert.equal(added(before, lock({ 'node_modules/vite': { version: '1.0.0', resolved: 'https://example.com/vite.tgz' } })).length, 1, 'the same version from elsewhere');
});

test('a version waits until it is a week old, unless its package is exempt', () => {
  const published = { '1.0.0': '2026-12-18T11:00:00Z', '1.0.1': '2026-12-18T13:00:00Z' };
  assert.equal(problem(lib('vite', '1.0.0'), published, week, NOW), undefined);
  assert.match(problem(lib('vite', '1.0.1'), published, week, NOW)!, /vite 1\.0\.1 is less than 7 days old: it can be used from 2026-12-25T13:00/);
  assert.equal(problem(lib('vite', '1.0.1'), published, { days: 7, exempt: ['vite'] }, NOW), undefined);
  assert.ok(problem(lib('vite', '1.0.1'), published, { days: 7, exempt: ['three'] }, NOW));
});

test('a library from anywhere but its own place on npm, or gone from it, is refused, exempt or not', () => {
  const published = { '1.0.0': '2020-01-01T00:00:00Z' }, exempt = { days: 7, exempt: ['vite'] };
  assert.match(problem({ ...lib('vite', '1.0.0'), resolved: 'https://example.com/vite-1.0.0.tgz' }, published, exempt, NOW)!, /example\.com/);
  assert.match(problem({ ...lib('vite', '1.0.0'), resolved: lib('evil', '1.0.0').resolved }, published, exempt, NOW)!, /evil/);
  assert.ok(problem({ ...lib('vite', '1.0.0'), resolved: '' }, published, exempt, NOW));
  assert.match(problem(lib('vite', '9.9.9'), published, exempt, NOW)!, /isn't on npm/);
});
