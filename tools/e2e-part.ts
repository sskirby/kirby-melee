#!/usr/bin/env node
// Run one part of the browser tests, for CI, which spreads them over several machines.
//
//   node tools/e2e-part.ts 3 8   # the third of eight parts
//
// The tests are dealt out one by one, like cards. Playwright's own --shard cuts the list into
// stretches, and slow tests come in runs, so one machine would get most of them.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** How many tests a `playwright test --list` says it found. */
export const total = (listing: string): number => Number(/^Total: (\d+) tests? in /m.exec(listing)?.[1] ?? 0);

/** The lines of a `playwright test --list` that part `part` (from 1) of `parts` runs. */
export function deal(listing: string, part: number, parts: number): string[] {
  const tests = listing.split('\n').filter((line) => line.includes(' › ')).map((line) => line.trim());
  if (!tests.length || tests.length !== total(listing)) throw new Error(`Read ${tests.length} tests from a list of ${total(listing)}: has the format of playwright's --list changed?`);
  return tests.filter((_, i) => i % parts === part - 1);
}

/** Fail if playwright found another number of tests than the ones it was told to run. */
export function checkFound(asked: string[], listing: string): void {
  if (total(listing) !== asked.length) throw new Error(`Playwright found ${total(listing)} of these ${asked.length} tests. (A title can't hold " › " or extra spaces.)\n${asked.join('\n')}`);
}

if (import.meta.main) {
  const [part, parts] = process.argv.slice(2).map(Number);
  if (!(part >= 1 && part <= parts)) throw new Error('Usage: node tools/e2e-part.ts <part> <parts>');
  const list = (...args: string[]) => {
    const run = spawnSync('npx', ['playwright', 'test', '--list', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (run.status !== 0) { console.error(run.stdout); process.exit(1); }
    return run.stdout;
  };
  const mine = deal(list(), part, parts);
  const file = join(mkdtempSync(join(tmpdir(), 'e2e-part-')), 'tests.txt');
  writeFileSync(file, mine.join('\n') + '\n');
  checkFound(mine, list('--test-list', file));
  process.exit(spawnSync('npx', ['playwright', 'test', '--test-list', file, '--workers', '1'], { stdio: 'inherit' }).status ?? 1);
}
