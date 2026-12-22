import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const workflow = readFileSync(new URL('.github/workflows/tla.yml', root), 'utf8');

test('CI checks every TLA+ model, each on one machine', () => {
  const models = readdirSync(new URL('tla/', root)).filter((f) => f.endsWith('.cfg')).map((f) => f.slice(0, -4)).sort();
  const machines = /models: \[(.*?)\]/.exec(workflow)![1].split(', ').map((names) => names.split(' '));
  // A name is one model or all of a module's, as in tools/tla.ts.
  const checked = machines.flatMap((names) => models.filter((m) => names.some((n) => m === n || m.startsWith(`${n}.`))));
  assert.deepEqual(checked.sort(), models);
});

test('CI checks the TLA+ models again whenever something they are checked with changes', () => {
  const paths = /paths: &reads.*\n((?: +- .*\n)+)/.exec(workflow)![1].trim().split('\n').map((l) => l.replace(/ #.*/, '').trim().slice(2));
  assert.deepEqual(paths, ['tla/**', 'tools/tla.ts', 'mise.toml', '.github/workflows/tla.yml']);
  // The tool stands alone: a file of ours it imported would have to be on the list too.
  assert.doesNotMatch(readFileSync(new URL('tools/tla.ts', root), 'utf8'), /from '\.|import\('\./);
});
