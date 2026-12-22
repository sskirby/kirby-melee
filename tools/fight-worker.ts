// Flies the balance tool's fights on a thread of its own (started by tools/simulate.ts). It is
// sent one pairing at a time, and answers with that pairing's fights.
import { parentPort, workerData } from 'node:worker_threads';
import { fightSeed, fly, loadRoster, type Fight } from './fights.ts';

export interface Orders { fights: number; seed: number }
/** Places in the roster of the two ships. */
export type Pairing = [number, number];

const { fights, seed } = workerData as Orders;
const { game, ships } = await loadRoster();

parentPort!.on('message', ([i, j]: Pairing) => {
  const flown: Fight[] = [];
  for (let k = 0; k < fights; k++) {
    // Take turns at each side, so that where a ship starts doesn't favour it.
    const [a, b] = k % 2 ? [ships[j], ships[i]] : [ships[i], ships[j]];
    flown.push(fly(game, a, b, fightSeed(seed, i, j, ships.length, k)));
  }
  parentPort!.postMessage(flown);
});
