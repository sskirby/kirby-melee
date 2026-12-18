import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../src/linediff.js';

const lines = (...l) => l.join('\n');

test('no changes, no marks', () => {
  const d = diffLines(lines('a', 'b'), lines('a', 'b'));
  assert.equal(d.changed.size + d.removed.size, 0);
});

test('a changed line remembers what it replaced', () => {
  const d = diffLines(lines('{', '  "crew": 10,', '  "mass": 6', '}'), lines('{', '  "crew": 30,', '  "mass": 6', '}'));
  assert.deepEqual([...d.changed], [[1, ['  "crew": 10,']]]);
  assert.equal(d.removed.size, 0);
});

test('added and removed lines', () => {
  const d = diffLines(lines('a', 'b', 'c', 'd'), lines('a', 'c', 'd', 'e'));
  assert.deepEqual([...d.removed], [[1, ['b']]]);
  assert.deepEqual([...d.changed], [[3, []]]);
});

test('removing the last lines marks the end', () => {
  const d = diffLines(lines('a', 'b', 'c'), lines('a'));
  assert.deepEqual([...d.removed], [[1, ['b', 'c']]]);
});

test('everything is new when there was no default', () => {
  const d = diffLines('', lines('{', '}'));
  assert.equal(d.changed.size, 2);
});
