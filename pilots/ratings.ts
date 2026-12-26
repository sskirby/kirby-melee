// Ratings from fights, on the scale chess uses: 100 points more means winning 64% of the fights, 200 means 76%.
//
// The ratings are those that make the results we saw the likeliest (the Bradley-Terry model), found all at once, so the
// order of the fights doesn't matter. The error comes from drawing the arenas again, with some left out and some drawn
// twice, many times over, and seeing how far the ratings move.

import { makeRng } from '../src/util.ts';
import type { Result } from './bouts.ts';

/** Each pair is counted as having drawn this many fights besides, or a pilot that never lost would have no highest rating. */
const DRAWS_BEFORE = 1;
const ROUNDS = 200, REDRAWS = 200;
const POINTS = 400 / Math.LN10;

export interface Rating {
  entrant: number;
  rating: number;
  /** The rating is between these with a chance of 95%, as far as the luck of the arenas goes. */
  low: number;
  high: number;
  /** Its share of the points, and how many fights that is. */
  share: number;
  fights: number;
}

/** What each took from each: points[a][b] is what a got against b. */
const table = (n: number) => Array.from({ length: n }, () => new Array<number>(n).fill(0));

function add(points: number[][], r: Result, weight = 1): void {
  const [a, b] = r.seats;
  points[a][b] += r.points * weight;
  points[b][a] += (1 - r.points) * weight;
}

/** The ratings that fit these points best, with a mean of 0. */
function fit(points: number[][]): number[] {
  const n = points.length;
  const met = (a: number, b: number) => points[a][b] + points[b][a] + DRAWS_BEFORE;
  let strength = new Array<number>(n).fill(1);
  if (n < 2) return strength.map(() => 0);
  for (let round = 0; round < ROUNDS; round++) {
    strength = strength.map((own, a) => {
      let got = 0, expected = 0;
      for (let b = 0; b < n; b++) if (b !== a) { got += points[a][b] + DRAWS_BEFORE / 2; expected += met(a, b) / (own + strength[b]); }
      return got / expected;
    });
    const mean = Math.exp(strength.reduce((t, s) => t + Math.log(s), 0) / n);
    strength = strength.map((s) => s / mean);
  }
  return strength.map((s) => POINTS * Math.log(s));
}

/** Rate `n` entrants by their fights, the best first. `anchor` gets a rating of 1000, or else the average one does. */
export function rate(n: number, results: readonly Result[], anchor?: number): Rating[] {
  const placed = (ratings: number[]) => { const zero = anchor === undefined ? 0 : ratings[anchor]; return ratings.map((r) => 1000 + r - zero); };
  const points = table(n);
  for (const r of results) add(points, r);
  const ratings = placed(fit(points));

  // An arena is drawn again for everybody at once: all flew in the same ones, and an odd one is odd for them all.
  const arenas = [...Map.groupBy(results, (r) => r.arena).values()];
  const rng = makeRng(1), redrawn: number[][] = ratings.map(() => []);
  for (let k = 0; k < REDRAWS; k++) {
    const again = table(n);
    for (let i = 0; i < arenas.length; i++) for (const r of arenas[Math.floor(rng() * arenas.length)]) add(again, r);
    placed(fit(again)).forEach((r, a) => redrawn[a].push(r));
  }
  return ratings.map((rating, entrant) => {
    const sorted = redrawn[entrant].sort((a, b) => a - b), at = (share: number) => sorted[Math.round(share * (REDRAWS - 1))];
    const fights = results.filter((r) => r.seats.includes(entrant)).length, got = points[entrant].reduce((a, b) => a + b, 0);
    return { entrant, rating, low: Math.min(rating, at(0.025)), high: Math.max(rating, at(0.975)), share: fights ? got / fights : 0, fights };
  }).sort((a, b) => b.rating - a.rating);
}
