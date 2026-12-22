// Runs a fast-check property: one rule, tried on many random cases (not a test file itself).
//
// CI must not go red by luck, so every run tries the same cases: a fixed seed, a fixed number of
// them. To look for new ones, `mise run explore` picks a random seed and tries 50 times as many
// (PROPS_SEED and PROPS_TIMES choose both). A failure is cut down to a small case and printed with
// its seed and path. To run just that case again:
//   PROPS_SEED=<seed> PROPS_PATH=<path> node --test --test-name-pattern '<test>' test/<file>.test.ts
// Once it is fixed, keep it in that property's `examples`, or as an ordinary test.
import * as fc from 'fast-check';

const { PROPS_SEED = '20260101', PROPS_TIMES = '1', PROPS_PATH } = process.env;
const seed = PROPS_SEED === 'random' ? Date.now() | 0 : Number(PROPS_SEED);
const times = Number(PROPS_TIMES);
// (A misspelt one would quietly try no cases, or some other seed's.)
if (!Number.isInteger(seed) || !(times > 0)) throw new Error(`PROPS_SEED=${PROPS_SEED} PROPS_TIMES=${PROPS_TIMES}: want a whole number (or random), and a number above 0`);

interface Options<T> {
  /** How many random cases to try. */
  runs?: number;
  /** Time limit. Cutting a failing case down can take minutes: this stops there with the smallest so far. */
  seconds?: number;
  /** Cases always tried, before the random ones. */
  examples?: T[];
}

/**
 * Check that `rule` holds (throws nothing) for every case `cases` makes. Return this from the test:
 * fast-check checks asynchronously, and a test that doesn't wait for it passes whatever it finds.
 */
export function check<T>(cases: fc.Arbitrary<T>, rule: (x: T) => void, { runs = 100, seconds = 20, examples = [] }: Options<T> = {}): Promise<void> {
  return fc.assert(fc.property(cases, rule), {
    seed, path: PROPS_PATH, examples: examples.map((e): [T] => [e]),
    numRuns: Math.ceil(runs * times),
    plugins: [fc.interruptAfterTimeLimit(seconds * Math.max(1, times) * 1000)],
  });
}
