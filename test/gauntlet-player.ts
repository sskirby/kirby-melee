// Whole gauntlet runs flown in the real game, for the tests of the shared leaderboard (not a test file itself).
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { AIPilot } from '../src/ai.ts';
import { rulesHash } from '../src/gauntlet.ts';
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

/** Open the game as released, with somebody at the keys. */
export async function openReleased(): Promise<BareGame> {
  const p = await openGame(), { game } = p;
  game.release = { id: RELEASE, at: 1, rules: rulesHash(game.config) };
  game.setMode('gauntlet');
  game.choose(0, 'nova_ascendant');
  player(p);
  return p;
}

/** Fly a run to its end, on a screen that shows `rate` frames a second. */
export function flyRun({ game }: BareGame, seed: number, rate = 60): void {
  game.startMatch({ seed });
  for (let frames = 0; game.state !== 'over'; frames++) {
    assert.ok(frames < 200_000, 'the run ends');
    if (game.state === 'between') game.chooseOffer(game.gauntlet!.won % game.gauntlet!.offers.length);
    game.tick(1 / rate);
  }
}

/** The first of a few runs with at least two wins. */
export async function goodRun(rate?: number): Promise<BareGame> {
  const p = await openReleased();
  for (let seed = 1; seed < 12; seed++) {
    flyRun(p, seed, rate);
    if (p.game.gauntlet!.won >= 2) return p;
  }
  throw new Error('no run with two wins');
}
