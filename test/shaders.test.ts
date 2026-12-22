// Rules for the GLSL written in src/ that no compiler or screenshot would catch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const SRC = new URL('../src/', import.meta.url);

/** Where `source` squares with `pow(x, 2.0)`: the line numbers. */
function powSquares(source: string): number[] {
  const lines: number[] = [];
  for (const m of source.matchAll(/(?<![.\w])pow\(/g)) { // (not Math.pow)
    let depth = 1, comma = 0, i = m.index + m[0].length;
    for (; depth && i < source.length; i++) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
      else if (source[i] === ',' && depth === 1) comma = i;
    }
    if (/^\s*2(\.0*)?\s*$/.test(source.slice(comma + 1, i - 1))) lines.push(source.slice(0, m.index).split('\n').length);
  }
  return lines;
}

test('no shader squares with pow, which GLSL leaves undefined below 0', () => {
  assert.deepEqual(powSquares('a = exp(-pow((r - f(x, y)) / w, 2.0));\nb = Math.pow(c, 2);\nd = pow(e, 2.5);'), [1]);
  const found = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => powSquares(readFileSync(new URL(f, SRC), 'utf8')).map((line) => `src/${f}:${line}`));
  assert.deepEqual(found, [], 'use sq (src/fx/glsl.ts)');
});
