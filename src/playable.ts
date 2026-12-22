// Whether the game can be played with a loaded config. checkConfig (schema.ts) makes sure every
// value there is has the right type; this catches what is missing altogether, before saving
// or starting with tweaks that would leave the player with a game that won't start.
//
// Pure data and simulation: no DOM or three.js, so it also runs under Node for the tests.

import { World } from './sim.ts';
import { ConfigError } from './schema.ts';
import type { AsteroidLayout, CentralBodyKind, CentralBodyType, Config, GameConfig } from './types.ts';

/**
 * The parts of config/game.json the game can't do without. (The rest have fallbacks.) The trial fights below
 * would trip over most of them, but not by name, and nothing outside the drawing code reads `render`.
 */
const NEEDED = ['physics', 'arena', 'centralBody', 'asteroids', 'collisions', 'combat', 'match', 'ai', 'render', 'render.quality'];

/** How long each trial fight runs. What is missing shows in the first few ticks, if building the fight doesn't trip over it. */
const TRIAL_TICKS = 5;

const KINDS: readonly CentralBodyKind[] = ['planet', 'star', 'blackHole'];
const LAYOUTS: readonly AsteroidLayout[] = ['belt', 'shower'];

const isSection = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Throws a readable error if the game could not start, or fight a match, with this config, or if a
 * match could start with more than `maxBodies` things in it.
 */
export function checkPlayable({ game, ships }: Pick<Config, 'game' | 'ships'>, maxBodies?: number): void {
  for (const path of NEEDED) {
    const value = path.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], game);
    if (!isSection(value)) throw new ConfigError(`config/game.json: the game needs a "${path}" section`);
  }
  const { high, low } = game.render.quality;
  if (!isSection(high ?? low)) throw new ConfigError('config/game.json: the game needs a "render.quality.high" or "render.quality.low" section');
  try {
    for (const trial of trials(game)) {
      const world = new World(trial, [ships[0], ships[1] ?? ships[0]], { seed: 1, maxBodies });
      for (let i = 0; i < TRIAL_TICKS; i++) world.step([]);
      const numbers = [world.time, ...[...world.ships, ...world.asteroids].flatMap((o) => [o.x, o.y, o.vx, o.vy])];
      if (!numbers.every(Number.isFinite)) throw new Error('a number it needs is missing or impossible, so nothing in it has a place');
    }
    if (maxBodies) {
      const { count } = game.asteroids;
      new World({ ...game, asteroids: { ...game.asteroids, count: [count[1], count[1]] } }, [ships[0], ships[1] ?? ships[0]], { seed: 1, maxBodies, hazardLevel: 'high' });
    }
  } catch (e) {
    throw new ConfigError(`a trial fight with it failed: ${(e as Error).message}`, { cause: e });
  }
}

/** This config with only one thing left to roll, for each kind of central body and each asteroid layout a match can get: each has rules of its own. */
function trials(game: GameConfig): GameConfig[] {
  const types = new Map<CentralBodyKind, CentralBodyType>();
  for (const type of game.variety?.centralBodyTypes ?? []) {
    const kind = type.kind ?? 'planet';
    if (KINDS.includes(kind) && !types.has(kind)) types.set(kind, type);
  }
  const { layout, layouts } = game.asteroids;
  const rolled = layout && layout !== 'random' ? [] : LAYOUTS.filter((l) => layouts?.[l]);
  return [
    game,
    ...[...types.values()].map((type) => ({ ...game, variety: { ...game.variety, centralBodyTypes: [type] } })),
    ...rolled.map((layout) => ({ ...game, asteroids: { ...game.asteroids, layout } })),
  ];
}
