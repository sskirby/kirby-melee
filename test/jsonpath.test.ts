import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonPathAt } from '../src/jsonpath.ts';

/** The path at the first `|` in `marked`, with the `|` taken out. */
const at = (marked: string) => jsonPathAt(marked.replace('|', ''), marked.indexOf('|'));

test('jsonPathAt finds the key or value under the cursor', () => {
  const doc = '{\n  "crew": 12,\n  "primary": {\n    "type": "projectile",\n    "homing": { "turnRate": 90 },\n    "sides": [90, -90]\n  }\n}';
  const mark = (needle: string, after = 0) => { const i = doc.indexOf(needle) + after; return doc.slice(0, i) + '|' + doc.slice(i); };
  assert.deepEqual(at(mark('"crew"', 2)), ['crew']);           // inside the key
  assert.deepEqual(at(mark('12', 1)), ['crew']);               // inside the value
  assert.deepEqual(at(mark('projectile')), ['primary', 'type']);
  assert.deepEqual(at(mark('turnRate')), ['primary', 'homing', 'turnRate']);
  assert.deepEqual(at(mark('-90')), ['primary', 'sides', 1]);
  assert.deepEqual(at('{ "a": 1, | }'), []);                   // between fields
  assert.deepEqual(at('{ "a": { "b": "x\\"y|" } }'), ['a', 'b']); // escaped quotes
  assert.deepEqual(at('{ "a": [ { "k": |'), ['a', 0, 'k']);     // half-typed
});
