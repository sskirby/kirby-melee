import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { checkFound, deal } from '../tools/e2e-part.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const workflow = read('.github/workflows/test.yml');

test('CI checks every TLA+ model, each on one machine', () => {
  const files = readdirSync(new URL('tla/', root));
  const models = files.filter((f) => f.endsWith('.cfg')).map((f) => f.slice(0, -4)).sort();
  const machines = /models: \[(.*?)\]/.exec(workflow)![1].split(', ').map((names) => names.split(' '));
  // A name is one model or all of a module's, as in tools/tla.ts.
  const checked = machines.flatMap((names) => models.filter((m) => names.some((n) => m === n || m.startsWith(`${n}.`))));
  assert.deepEqual(checked.sort(), models);
  const modules = files.filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4));
  assert.deepEqual(modules.filter((m) => !models.some((model) => model.startsWith(`${m}.`))), [], 'modules with no model to check');
});

test('CI checks the TLA+ models again whenever something they are checked with changes', () => {
  assert.deepEqual(/git diff --quiet "\$BEFORE" -- (.*?) \|\|/.exec(workflow)![1].split(' '), ['tla', 'tools/tla.ts', 'mise.toml', '.github/workflows/test.yml']);
  // The tool stands alone: a file of ours it imported would have to be on the list too.
  const imports = [...read('tools/tla.ts').matchAll(/\bfrom\s+['"](.+?)['"]|\bimport\s*\(?\s*['"](.+?)['"]/g)].map((m) => m[1] ?? m[2]);
  assert.ok(imports.length > 3);
  assert.deepEqual(imports.filter((i) => !i.startsWith('node:')), []);
});

const LISTING = `Listing tests:
  [chromium] › a.spec.ts:1:1 › one
  [chromium] › a.spec.ts:2:1 › two
  [chromium] › b.spec.ts:1:1 › group › three
Total: 3 tests in 2 files
`;

test('the browser tests are dealt out to the machines, each test to one', () => {
  assert.deepEqual(deal(LISTING, 1, 2), ['[chromium] › a.spec.ts:1:1 › one', '[chromium] › b.spec.ts:1:1 › group › three']);
  assert.deepEqual(deal(LISTING, 2, 2), ['[chromium] › a.spec.ts:2:1 › two']);
});

test('a list of browser tests that cannot be read, or tests playwright does not find again, stop CI', () => {
  assert.throws(() => deal(LISTING.replaceAll('›', '>'), 1, 2), /Read 0 tests from a list of 3/);
  assert.throws(() => deal(LISTING.replace('chromium] › ', 'chromium] ').replace('ts:1:1 › one', 'ts:1:1 one'), 1, 2), /Read 2 tests from a list of 3/);
  assert.throws(() => deal('Listing tests:\nTotal: 0 tests in 0 files\n', 1, 2), /Read 0 tests/);
  assert.doesNotThrow(() => checkFound(deal(LISTING, 2, 2), 'Total: 1 test in 1 file\n'));
  assert.throws(() => checkFound(deal(LISTING, 1, 2), 'Total: 1 test in 1 file\n'), /found 1 of these 2 tests/);
});
