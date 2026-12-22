// The running score two players keep over the matches they play in a row, shown on the result screen (a
// "tally", as a ship's score is something else). Pure TypeScript, so the tests run it in Node.
import { isInt } from './protocol.ts';

/** Matches won by each seat and drawn, and who sat there. Never changed: each result makes a new one. */
export interface Tally {
  readonly wins: readonly [number, number];
  readonly draws: number;
  /** Whether each seat was a human's. */
  readonly humans: readonly [boolean, boolean];
}

export const NO_TALLY: Tally = { wins: [0, 0], draws: 0, humans: [true, true] };

/** How many matches it counts. */
export const matchesIn = ({ wins, draws }: Tally): number => wins[0] + wins[1] + draws;

/** The tally to go on with as a match begins between these seats: from nothing if one went from a human to the computer, or back. */
export const forSeats = (tally: Tally, humans: readonly [boolean, boolean]): Tally =>
  (humans.every((h, i) => h === tally.humans[i]) ? tally : { ...NO_TALLY, humans });

/** The tally after another match. `winner`: -1 for a draw. */
export function withResult({ wins: [a, b], draws, humans }: Tally, winner: number): Tally {
  return { wins: [a + (winner === 0 ? 1 : 0), b + (winner === 1 ? 1 : 0)], draws: draws + (winner < 0 ? 1 : 0), humans };
}

/** The numbers of a tally, as they travel online: each player's wins, then the draws. */
export const packTally = ({ wins, draws }: Tally): number[] => [...wins, draws];

/** The tally another browser sent, between two humans; null if it is none. */
export function unpackTally(sent: unknown): Tally | null {
  if (!Array.isArray(sent) || sent.length !== 3 || !sent.every((n) => isInt(n) && n >= 0)) return null;
  const [a, b, draws] = sent as number[];
  return { ...NO_TALLY, wins: [a, b], draws };
}
