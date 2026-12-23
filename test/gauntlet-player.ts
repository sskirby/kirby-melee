// Whole gauntlet runs flown in the real game, for the tests of the shared leaderboard (not a test file itself).
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { AIPilot } from '../src/ai.ts';
import { makeRng } from '../src/util.ts';
import type { World } from '../src/sim.ts';
import type { Input } from '../src/types.ts';

/** The release the runs are played on, unless told otherwise. */
export const RELEASE = 'c'.repeat(40);

/** Somebody at the keys who flies like the hard pilot, but draws no random numbers from the world, as no person does. */
function player(p: BareGame): void {
  let flying: World | null = null, pilot: AIPilot;
  p.game.humanInput = (): Input => {
    const world = p.game.world!;
    if (world !== flying) {
      flying = world;
      pilot = new AIPilot(Object.create(world, { rng: { value: makeRng(1) } }) as World, world.ships[0], 'hard');
    }
    return pilot.update();
  };
}

/** Fly a run to its end, on a screen that shows `rate` frames a second. */
async function flyRun(seed: number, rate = 60): Promise<BareGame> {
  const p = await openGame(), { game } = p;
  game.release = { id: RELEASE, at: 1 };
  game.setMode('gauntlet');
  game.choose(0, 'nova_ascendant');
  player(p);
  game.startMatch({ seed });
  for (let frames = 0; game.state !== 'over'; frames++) {
    assert.ok(frames < 200_000, 'the run ends');
    if (game.state === 'between') game.chooseOffer(game.gauntlet!.won % game.gauntlet!.offers.length);
    game.tick(1 / rate);
  }
  return p;
}

/** The first of a few runs with at least two wins. */
export async function goodRun(rate?: number): Promise<BareGame> {
  for (let seed = 1; seed < 12; seed++) {
    const p = await flyRun(seed, rate);
    if (p.game.gauntlet!.won >= 2) return p;
  }
  throw new Error('no run with two wins');
}
