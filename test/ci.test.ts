import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('CI model-checks every TLA+ module', () => {
  const root = new URL('../', import.meta.url);
  const modules = readdirSync(new URL('tla/', root)).filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4)).sort();
  const listed = /module: \[(.*?)\]/.exec(readFileSync(new URL('.github/workflows/test.yml', root), 'utf8'));
  assert.deepEqual(listed?.[1].split(', ').sort(), modules);
});
