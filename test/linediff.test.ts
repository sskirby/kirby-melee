import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines } from '../src/linediff.ts';

const lines = (...l: string[]) => l.join('\n');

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

test('hunks group neighbouring changes, and reverting one leaves the others', async () => {
  const { diffHunks, revertHunk } = await import('../src/linediff.ts');
  const before = lines('{', '  "a": 1,', '  "b": 2,', '  "c": 3,', '  "d": 4,', '  "e": 5', '}');
  const after = lines('{', '  "a": 10,', '  "b": 20,', '  "c": 3,', '  "e": 5,', '  "f": 6', '}');
  const hunks = diffHunks(diffLines(before, after));
  assert.deepEqual(hunks.map((h) => [h.start, h.end, h.old.length]), [[1, 3, 2], [4, 6, 2]]);
  // Put a and b back, keep the rest.
  const once = revertHunk(after, hunks[0]);
  assert.equal(once, lines('{', '  "a": 1,', '  "b": 2,', '  "c": 3,', '  "e": 5,', '  "f": 6', '}'));
  // Then the other change: back to the default exactly.
  assert.equal(revertHunk(once, diffHunks(diffLines(before, once))[0]), before);
});

test('a pure removal is a hunk of its own', async () => {
  const { diffHunks, revertHunk } = await import('../src/linediff.ts');
  const before = lines('a', 'b', 'c');
  const after = lines('a', 'c');
  const [h] = diffHunks(diffLines(before, after));
  assert.deepEqual(h, { start: 1, end: 1, old: ['b'] });
  assert.equal(revertHunk(after, h), before);
});

test('a deleted block of lines is one hunk, even where lines around it look like lines in it', async () => {
  const { diffHunks } = await import('../src/linediff.ts');
  const before = lines('{', '  "physics": {', '    "timestep": 1,', '    "gravity": 2', '  },', '  "arena": {', '    "width": 3,', '    "height": 4', '  },', '  "camera": 5', '}');
  const after = lines('{', '  "physics": {', '  },', '  "camera": 5', '}');
  assert.equal(diffHunks(diffLines(before, after)).length, 1);
});
