// Whether the game can be played with a loaded config. checkConfig (schema.ts) makes sure every
// value there is has the right type; this catches what is missing altogether, before saving
// or starting with tweaks that would leave the player with a game that won't start.
//
// Pure data and simulation: no DOM or three.js, so it also runs under Node for the tests.

import { World } from './sim.ts';
import { AIPilot } from './ai.ts';
import { ConfigError } from './schema.ts';
import type { CentralBodyKind, CentralBodyType, Config, GameConfig } from './types.ts';

/**
 * The parts of config/game.json the game can't do without. (The rest have fallbacks.) The trial fight below
 * would trip over most of them, but not by name, and nothing outside the drawing code reads `render`.
 */
const NEEDED = [
  'physics', 'arena', 'centralBody', 'asteroids', 'collisions', 'combat', 'match', 'ai',
  'render', 'render.quality', 'render.quality.high', 'render.quality.low',
];

/** How long the trial fights run: long enough for every step of the simulation and the computer pilot to run. */
const TRIAL_TICKS = 60;

/** Throws a readable error if the game could not start, or fight a match, with this config. */
export function checkPlayable({ game, ships }: Pick<Config, 'game' | 'ships'>): void {
  for (const path of NEEDED) {
    const value = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], game);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ConfigError(`config/game.json: the game needs a "${path}" section`);
  }
  try {
    for (const trial of oneOfEachKind(game)) {
      const world = new World(trial, [ships[0], ships[1] ?? ships[0]], { seed: 1 });
      const pilots = world.ships.map((s) => new AIPilot(world, s));
      for (let i = 0; i < TRIAL_TICKS; i++) world.step(pilots.map((p) => p.update()));
    }
  } catch (e) {
    throw new ConfigError(`a trial fight with it failed: ${(e as Error).message}`);
  }
}

/** This config once for each kind of central body a match can roll, with only that one to roll: each kind has rules of its own. */
function oneOfEachKind(game: GameConfig): GameConfig[] {
  const types = new Map<CentralBodyKind, CentralBodyType>();
  for (const type of game.variety?.centralBodyTypes ?? []) {
    const kind = type.kind ?? 'planet';
    if (!types.has(kind)) types.set(kind, type);
  }
  if (!types.size) return [game];
  return [...types.values()].map((type) => ({ ...game, variety: { ...game.variety, centralBodyTypes: [type] } }));
}
