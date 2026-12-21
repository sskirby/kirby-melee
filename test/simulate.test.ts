// The balance tool's command line (tools/simulate.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const simulate = (...args: string[]) => spawnSync(process.execPath, [fileURLToPath(new URL('../tools/simulate.ts', import.meta.url)), ...args], { encoding: 'utf8' });

test('simulate names a ship it does not know and lists the ones there are', () => {
  const r = simulate('1', 'talon_interceptor', 'lancer');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
  assert.match(r.stderr, /talon_interceptor, /);
  assert.equal(r.stdout, '');
});

test('simulate notices an unknown ship when the number of matches is left out', () => {
  const r = simulate('lancer', 'talon_interceptor');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No such ship: lancer\n/);
});

for (const [name, count, played] of [['with', ['1'], 1], ['without', [], 20]] as const) test(`simulate plays the ships it is given, ${name} a number of matches`, () => {
  const r = simulate(...count, 'talon_interceptor', 'iron_swarm');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${played} matches per pairing`));
  assert.match(r.stdout, /iron_swarm\s+vs talon_interceptor|talon_interceptor\s+vs iron_swarm/);
});
