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

test('jsonPathAt reads the escapes in a key', () => {
  assert.deepEqual(at(String.raw`{ "a\nb": |1 }`), ['a\nb']);
  assert.deepEqual(at(String.raw`{ "\u0063rew": |1 }`), ['crew']);
  assert.deepEqual(at(String.raw`{ "a\"\\\/": { "\t": |1 } }`), ['a"\\/', '\t']);
  assert.deepEqual(at(String.raw`{ "\u00": { "crew": |1 } }`), [String.raw`\u00`, 'crew']); // half-typed: as it stands
});

test('jsonPathAt: a missing closing quote does not upset the lines below', () => {
  const below = (first: string) => ['"crew": |12', '"cr|ew": 12', '"crew": 12,\n  "mass": |5'].map((rest) => at(`{\n  ${first}\n  ${rest}\n}`));
  const right = [['crew'], ['crew'], ['mass']];
  assert.deepEqual(below('"name": "Marlin,'), right);
  assert.deepEqual(below('"name": "Marlin\\'), right); // a backslash last on its line
  assert.deepEqual(below('"name": Marlin",'), right);
  assert.deepEqual(at('{ "name": "Mar|lin,\n  "crew": 12 }'), ['name']);
});
