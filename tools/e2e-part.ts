#!/usr/bin/env node
// Run one part of the browser tests, for CI, which spreads them over several machines.
//
//   node tools/e2e-part.ts 3 8               # the third of eight parts
//   node tools/e2e-part.ts times <run id>    # note the slow tests again, from the logs of a run of the Tests workflow
//
// The machines should finish together, as CI waits for the last. So the slow tests are dealt out first, the
// slowest one before the others, each to the machine with the least to do. How long they take is in
// e2e/slow-tests.json, and any test that isn't there counts as an ordinary one. A list that is out of date only makes the
// parts less even: every test still runs.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/** How many tests a `playwright test --list` says it found. */
export const total = (listing: string): number => Number(/^Total: (\d+) tests? in /m.exec(listing)?.[1] ?? 0);

const SLOW_TESTS = new URL('../e2e/slow-tests.json', import.meta.url);
/** A test that takes at least this long is noted as slow. */
const SLOW_SECONDS = 3;
/** What an ordinary test takes. */
const ORDINARY_SECONDS = 0.85;

/** A test's name without its line number, which changes with every edit above it, or the folder, which CI's logs name and --list doesn't. */
const named = (line: string): string => line.replace(/^\[\w+\] › (?:e2e\/)?([^ ]+\.spec\.ts):\d+:\d+/, '$1');

/** The lines of a `playwright test --list` that part `part` (from 1) of `parts` runs, given how many seconds the slow tests take. */
export function deal(listing: string, part: number, parts: number, slow: Record<string, number> = {}): string[] {
  const tests = listing.split('\n').filter((line) => line.includes(' › ')).map((line) => line.trim());
  if (!tests.length || tests.length !== total(listing)) throw new Error(`Read ${tests.length} tests from a list of ${total(listing)}: has the format of playwright's --list changed?`);
  const seconds = new Map(tests.map((test) => [test, slow[named(test)] ?? ORDINARY_SECONDS]));
  const work = Array<number>(parts).fill(0), mine = new Set<string>();
  for (const test of tests.toSorted((a, b) => seconds.get(b)! - seconds.get(a)!)) { // (equals keep their order, so every machine deals alike)
    const to = work.indexOf(Math.min(...work));
    work[to] += seconds.get(test)!;
    if (to === part - 1) mine.add(test);
  }
  return tests.filter((test) => mine.has(test));
}

/** The slow tests in the logs of CI's browser tests, slowest first, with their seconds. */
export function slowIn(log: string): Record<string, number> {
  const times = [...stripVTControlCharacters(log).matchAll(/ ✓ +\d+ (\[\w+\] › .*) \(([\d.]+)(ms|s|m)\)\r?$/gm)].map(([, test, time, unit]) => [named(test), Number(time) * { ms: 0.001, s: 1, m: 60 }[unit]!] as const);
  if (!times.length) throw new Error('No tests in these logs: has the format of playwright\'s list reporter changed?');
  return Object.fromEntries(times.filter(([, s]) => s >= SLOW_SECONDS).sort(([, a], [, b]) => b - a).map(([test, s]) => [test, Math.round(s)]));
}

/** Fail if playwright found another number of tests than the ones it was told to run. */
export function checkFound(asked: string[], listing: string): void {
  if (total(listing) !== asked.length) throw new Error(`Playwright found ${total(listing)} of these ${asked.length} tests. (A title can't hold " › " or extra spaces.)\n${asked.join('\n')}`);
}

if (import.meta.main && process.argv[2] === 'times') {
  const get = (path: string) => execFileSync('gh', ['api', `repos/sskirby/kirby-melee/actions/${path}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const { jobs } = JSON.parse(get(`runs/${process.argv[3]}/jobs?per_page=100`)) as { jobs: { id: number; name: string; conclusion: string }[] };
  const ui = jobs.filter((j) => j.name.startsWith('ui '));
  if (!ui.length || ui.some((j) => j.conclusion !== 'success')) throw new Error('Name a run whose browser tests all passed.'); // or some would be missing
  const slow = slowIn(ui.map((j) => get(`jobs/${j.id}/logs`)).join('\n'));
  writeFileSync(SLOW_TESTS, JSON.stringify(slow, null, 1) + '\n');
  console.log(`Noted ${Object.keys(slow).length} slow tests in e2e/slow-tests.json.`);
} else if (import.meta.main) {
  const [part, parts] = process.argv.slice(2).map(Number);
  if (!(part >= 1 && part <= parts)) throw new Error('Usage: node tools/e2e-part.ts <part> <parts>, or times <run id>');
  const list = (...args: string[]) => {
    const run = spawnSync('npx', ['playwright', 'test', '--list', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    if (run.status !== 0) { console.error(run.stdout); process.exit(1); }
    return run.stdout;
  };
  const mine = deal(list(), part, parts, JSON.parse(readFileSync(SLOW_TESTS, 'utf8')) as Record<string, number>);
  const file = join(mkdtempSync(join(tmpdir(), 'e2e-part-')), 'tests.txt');
  writeFileSync(file, mine.join('\n') + '\n');
  checkFound(mine, list('--test-list', file));
  process.exit(spawnSync('npx', ['playwright', 'test', '--test-list', file, '--workers', '1'], { stdio: 'inherit' }).status ?? 1);
}
