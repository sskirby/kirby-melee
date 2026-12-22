// Loads every JSON file under config/ and fills in defaults, so a mod only has
// to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { deepMerge } from './util.ts';
import { ABILITY_DEFAULTS, BURST_DEFAULTS, NET_DEFAULTS, SHIP_DEFAULTS, TEAM_DEFAULTS } from './config-defaults.ts';
import { checkFile, ConfigError, describeProblems, type ConfigFileKind, type Problem } from './schema.ts';
import { ABILITY_TYPES } from './abilities/index.ts';
import type { Ability, Config, Json, NetConfig, ReadJson, ShipConfig, ShipList, TeamsConfig } from './types.ts';

/** For optional files: a missing one gets `fallback`, but a broken or refused one is still an error. */
const optional = <T>(fallback: T) => (e: Error): Promise<T> | T => (e instanceof ConfigError || /not valid JSON/.test(e.message) ? Promise.reject(e) : fallback);

/** A ship's JSON with every missing field filled in from the defaults. */
export function normalizeShip(raw: unknown): ShipConfig {
  const ship = deepMerge(SHIP_DEFAULTS, raw) as ShipConfig;
  for (const slot of ['primary', 'secondary'] as const) {
    const ab = ship[slot];
    if (!ab) continue;
    if (!Object.hasOwn(ABILITY_DEFAULTS, ab.type)) {
      throw new Error(`Ship "${ship.id}" ${slot}: unknown ability type "${ab.type}". Use one of ${ABILITY_TYPES.join(', ')}.`);
    }
    const full = deepMerge(ABILITY_DEFAULTS[ab.type], ab) as Ability;
    if (full.type === 'projectile' && full.burst) full.burst = { ...BURST_DEFAULTS, ...(full.burst as object) };
    ship[slot] = full;
  }
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

/**
 * Load, check and fill in every config file. `readJson` reads a path relative to the project root.
 * Throws a ConfigError if a file holds something the game can't be played with. `onHarmless` gets
 * what else is wrong, if anything: settings the game doesn't know, and pairs that contradict each other.
 */
export async function loadConfig(readJson: ReadJson, onHarmless?: (problems: Problem[]) => void): Promise<Config> {
  const problems: Problem[] = [];
  const read = async <T>(kind: ConfigFileKind, path: string): Promise<T> => {
    const value = await readJson(path);
    problems.push(...checkFile(kind, value, path));
    return value as T;
  };
  const refuse = () => {
    const serious = problems.filter((p) => !p.harmless);
    if (serious.length) throw new ConfigError(describeProblems(serious));
  };
  const [game, controls, index, sound, net, teams] = await Promise.all([
    read<Config['game']>('game', 'config/game.json'),
    read<Config['controls']>('controls', 'config/controls.json'),
    read<ShipList>('shipList', 'config/ships/index.json'),
    // Optional: a mod without sound.json simply plays silently.
    read<Config['sound']>('sound', 'config/sound.json').catch(optional({ enabled: false })),
    // Optional: without net.json, online play uses NET_DEFAULTS.
    read<Partial<NetConfig>>('net', 'config/net.json').catch(optional({})),
    // Optional: without teams.json, team battles use TEAM_DEFAULTS.
    read<Partial<TeamsConfig>>('teams', 'config/teams.json').catch(optional({})),
  ]);
  refuse(); // before the ship ids go into file paths
  const raw = await Promise.all(index.ships.map((id) => read<unknown>('ship', `config/ships/${id}.json`)));
  refuse();
  const config: Config = { game, controls, ships: raw.map(normalizeShip), sound, net: deepMerge(NET_DEFAULTS, net), teams: deepMerge(TEAM_DEFAULTS, teams) };
  problems.push(...contradictions(config));
  if (problems.length) onHarmless?.(problems);
  return config;
}

/** Settings that are fine on their own but not together, which a schema can't say. None stops the game. */
function contradictions({ game, net, teams }: Config): Problem[] {
  const { asteroids, centralBody, variety } = game;
  const pairs: [file: string, low: string, high: string, range: readonly (number | undefined)[] | undefined][] = [
    ['config/game.json', 'asteroids.minRadius', 'asteroids.maxRadius', [asteroids.minRadius, asteroids.maxRadius]],
    ['config/teams.json', 'minBudget', 'maxBudget', [teams.minBudget, teams.maxBudget]],
    ['config/teams.json', 'minBudget', 'defaultBudget', [teams.minBudget, teams.defaultBudget]],
    ['config/teams.json', 'defaultBudget', 'maxBudget', [teams.defaultBudget, teams.maxBudget]],
    ['config/net.json', 'minInputDelayMs', 'maxInputDelayMs', [net.minInputDelayMs, net.maxInputDelayMs]],
    ...([
      ['asteroids.count', asteroids.count],
      ['asteroids.layouts.belt.radius', asteroids.layouts?.belt?.radius],
      ['asteroids.layouts.belt.orbitalFraction', asteroids.layouts?.belt?.orbitalFraction],
      ['asteroids.layouts.shower.speed', asteroids.layouts?.shower?.speed],
      ['centralBody.solarFlares.interval', centralBody.solarFlares?.interval],
      ['centralBody.ionJets.interval', centralBody.ionJets?.interval],
      ['variety.centralBodyRadiusMultiplier', variety?.centralBodyRadiusMultiplier],
    ] as const).map(([field, range]): [string, string, string, typeof range] => ['config/game.json', `${field}[0]`, `${field}[1]`, range]),
  ];
  return pairs.flatMap(([file, low, high, range]) => (range && range[0]! > range[1]!
    ? [{ where: `${file}: ${low}`, message: `(${range[0]}) must not be more than ${high} (${range[1]})`, harmless: true }] : []));
}

async function fetchJson(path: string, signal?: AbortSignal): Promise<Json> {
  const res = await fetch(path, { cache: 'no-cache', signal });
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  try {
    return await res.json();
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
}

export const browserReadJson: ReadJson = (path) => fetchJson(path);

/** Like browserReadJson, but gives up on a file that has not come after `seconds`, for loads that others wait for. */
export const readJsonWithin = (seconds: number): ReadJson => async (path) => {
  const signal = AbortSignal.timeout(seconds * 1000);
  try {
    return await fetchJson(path, signal);
  } catch (e) {
    throw signal.aborted ? new Error(`Could not load ${path}: no answer for ${seconds} seconds`) : e;
  }
};
