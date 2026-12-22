// Short trial fights with a config that is about to be saved. The schemas (schema.ts) check each value
// on its own, but a number can be so big that the sums done with it overflow, and then ships and
// shots have no position any more: nothing is drawn, and nothing can be hit.
//
// Pure simulation: no DOM or three.js, so it also runs under Node for the tests.

import { World } from './sim.ts';
import { AIPilot } from './ai.ts';
import { ConfigError } from './schema.ts';
import { HAZARD_LEVELS, type HazardLevel } from './hazard-level.ts';
import type { AsteroidLayout, Config, GameConfig, ShipConfig } from './types.ts';

/** How long each trial fight runs: enough for both ships to use both abilities, and for shots to land. */
const TRIAL_TICKS = 120;
/** How far apart the ships start in a trial of a ship, in arena units, so that shots land soon. */
const APART = 200;

/** Throws a readable error if things in a fight with this config end up nowhere. */
export function tryOut({ game, ships }: Pick<Config, 'game' | 'ships'>): void {
  const [start] = game.match.startPositions;
  const close = { ...game, match: { ...game.match, startPositions: [start, { ...start, x: start.x + APART }] } };
  for (const ship of ships) fight(close, ship);
  for (const rolled of rolls(game)) for (const level of HAZARD_LEVELS) fight(rolled, ships[0], level);
}

function fight(game: GameConfig, ship: ShipConfig, hazardLevel: HazardLevel = 'normal'): void {
  const world = new World(game, [ship, ship], { seed: 1, hazardLevel });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  for (let tick = 0; tick < TRIAL_TICKS; tick++) {
    // Both keep firing, whatever the pilots think of it.
    world.step(pilots.map((p) => ({ ...p.update(), primary: true, secondary: true })));
    const things = [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones];
    if (things.every((o) => [o.x, o.y, o.vx, o.vy].every(Number.isFinite))) continue;
    throw new ConfigError(`In a trial fight with ${ship.name}, things ended up nowhere. A number in its file or in config/game.json is far too big.`);
  }
}

/** This config with each kind of central body, and each asteroid layout, that a match can roll. */
function rolls(game: GameConfig): GameConfig[] {
  const { layout, layouts } = game.asteroids;
  const open = layout && layout !== 'random' ? [] : Object.keys(layouts ?? {}).filter((name) => !name.startsWith('_')) as AsteroidLayout[];
  return [
    ...(game.variety?.centralBodyTypes ?? []).map((type) => ({ ...game, variety: { ...game.variety, centralBodyTypes: [type] } })),
    ...open.map((layout) => ({ ...game, asteroids: { ...game.asteroids, layout } })),
  ];
}
