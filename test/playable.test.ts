// What a config must have for the game to start (src/playable.ts), beyond every value having the right type.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPlayable } from '../src/playable.ts';
import { loadConfig } from '../src/config.ts';
import { MAX_BODIES } from '../src/sim.ts';
import { readJson } from './helpers.ts';
import type { GameConfig } from '../src/types.ts';

const config = await loadConfig(readJson);
/** The shipped config, with its game.json changed. */
const withGame = (change: (game: GameConfig) => void) => {
  const game = structuredClone(config.game);
  change(game);
  return { ...config, game };
};
const without = (key: string) => withGame((game) => { delete (game as unknown as Record<string, unknown>)[key]; });

test('the shipped config can be played, and so can one ship on its own', () => {
  checkPlayable(config);
  checkPlayable({ ...config, ships: config.ships.slice(0, 1) });
});

test('a game.json without a section the game needs is refused, naming the section', () => {
  for (const key of ['physics', 'arena', 'centralBody', 'asteroids', 'collisions', 'combat', 'match', 'ai', 'render']) {
    assert.throws(() => checkPlayable(without(key)), new RegExp(`needs a "${key}" section`), key);
  }
  assert.throws(() => checkPlayable(withGame((game) => { game.render.quality = {} as typeof game.render.quality; })), /needs a "render\.quality\.high" or "render\.quality\.low" section/);
});

test('sections the game has fallbacks for may be left out', () => {
  for (const key of ['variety', 'hazardMultipliers', 'roasts']) checkPlayable(without(key));
  for (const quality of ['high', 'low'] as const) checkPlayable(withGame((game) => { delete (game.render.quality as Partial<typeof game.render.quality>)[quality]; }));
  checkPlayable(withGame((game) => { delete game.centralBody.solarFlares; delete game.centralBody.ionJets; }));
});

test('a config that breaks a fight is refused, whichever kind of central body it takes', () => {
  assert.throws(() => checkPlayable(withGame((game) => { game.match.startPositions = []; })), /trial fight/);
  for (const hazard of ['solarFlares', 'ionJets'] as const) {
    const broken = withGame((game) => { delete (game.centralBody[hazard] as Partial<{ interval: unknown }>).interval; });
    assert.throws(() => checkPlayable(broken), /trial fight/, hazard);
  }
});

test('a config that breaks only one asteroid layout is refused', () => {
  for (const field of ['radius', 'width'] as const) {
    assert.throws(() => checkPlayable(withGame((game) => { delete (game.asteroids.layouts!.belt as Partial<{ radius: unknown; width: unknown }>)[field]; })), /trial fight/, field);
  }
  // Also when nothing is left to roll.
  assert.throws(() => checkPlayable(withGame((game) => { delete game.variety; game.asteroids.layout = 'belt'; delete (game.asteroids.layouts!.belt as Partial<{ width: unknown }>).width; })), /trial fight/);
});

test('a missing number that leaves the fight without positions or time is refused', () => {
  const missing: [section: 'physics' | 'arena' | 'centralBody', field: string][] = [['physics', 'timestep'], ['physics', 'gravitationalConstant'], ['arena', 'width'], ['centralBody', 'radius']];
  for (const [section, field] of missing) {
    assert.throws(() => checkPlayable(withGame((game) => { delete (game[section] as Record<string, unknown>)[field]; })), /trial fight.*missing/, `${section}.${field}`);
  }
});

test('only the asteroid layouts the game has get a trial fight, however many the config makes up', () => {
  const layouts = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`made-up-${i}`, {}]));
  const began = performance.now();
  checkPlayable(withGame((game) => { Object.assign(game.asteroids.layouts!, layouts); }));
  assert.ok(performance.now() - began < 3000);
});

test('rules from another player that ask for too much are refused; the same rules at home are not', () => {
  const crowded = withGame((game) => { game.asteroids.count = [1200, 1200]; });
  assert.throws(() => checkPlayable(crowded, MAX_BODIES), /things in it/);
  // Also when only the highest hazard level, and the top of the range, go over.
  assert.throws(() => checkPlayable(withGame((game) => { game.asteroids.count = [1, 600]; }), MAX_BODIES), /things in it/);
  checkPlayable(crowded);
  checkPlayable(config, MAX_BODIES);
});
