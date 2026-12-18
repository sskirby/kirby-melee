// Worker for net.test.ts: replays some matchups, saving each world mid-fight and checking
// that the copy loaded from the save carries on exactly like the original. The test spreads
// every matchup over one worker per core. Not a test file itself (`node --test` runs *.test.ts).
import { parentPort, workerData } from 'node:worker_threads';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { saveWorld, loadWorld, hashWorld } from '../src/netstate.ts';
import { readJson, randomInputs } from './helpers.ts';
import type { Input } from '../src/types.ts';

/** Ticks before the save (most random-input fights are still on), and after it. */
const SAVE_AT = 600, RUN_ON = 600;

const { game, ships } = await loadConfig(readJson);
const failures: string[] = [];
for (const [i, j] of workerData.pairs as [number, number][]) {
  const a = new World(game, [ships[i], ships[j]], { seed: i * 31 + j });
  const b = new World(game, [ships[i], ships[j]], { seed: 999 });
  const p1 = randomInputs(i * 7 + j), p2 = randomInputs(i * 7 + j + 1000);
  const inputs: Input[][] = Array.from({ length: SAVE_AT + RUN_ON }, () => [p1(), p2()]);
  for (let t = 0; t < SAVE_AT; t++) a.step(inputs[t]);
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  for (let t = SAVE_AT; t < SAVE_AT + RUN_ON; t++) { a.step(inputs[t]); b.step(inputs[t]); }
  const name = `${ships[i].id} vs ${ships[j].id}`;
  if (hashWorld(b) !== hashWorld(a)) failures.push(`${name}: hashes differ`);
  else if (!isDeepStrictEqual(saveWorld(b), saveWorld(a))) failures.push(`${name}: saved states differ`);
}
parentPort!.postMessage(failures);
