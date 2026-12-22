// Loads every JSON file under config/ and fills in defaults, so a mod only has
// to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { deepMerge } from './util.ts';
import { ABILITY_DEFAULTS, BURST_DEFAULTS, NET_DEFAULTS, SHIP_DEFAULTS, TEAM_DEFAULTS } from './config-defaults.ts';
import { checkFile, ConfigError, describeProblems, problemText, suggest, withoutTyped, type ConfigFileKind, type Problem } from './schema.ts';
import { FALLBACK_HULL, HULL_TYPES, isHullType } from './hulls/names.ts';
import { boundKeys, isKeyName, suggestKey } from './key-names.ts';
import { ABILITY_TYPES } from './abilities/index.ts';
import type { Ability, Config, Json, NetConfig, ReadJson, ShipConfig, ShipList, TeamsConfig } from './types.ts';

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
  // Someone who gives a ship more crew means it to hold them.
  if (ship.crewMax !== undefined && ship.crewMax < ship.crew) ship.crewMax = ship.crew;
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

/**
 * Load, check and fill in every config file. `readJson` reads a path relative to the project root.
 * Throws a ConfigError if a file holds something the game can't be played with. `onHarmless` gets
 * what else is wrong, if anything: settings, keys and hulls the game doesn't know, and settings that contradict each other.
 */
export async function loadConfig(readJson: ReadJson, onHarmless?: (problems: Problem[]) => void): Promise<Config> {
  const problems: Problem[] = [];
  /** `fallback`: for a file that may be missing. (A broken or refused one is still an error.) */
  const read = async <T>(kind: ConfigFileKind, path: string, fallback?: T): Promise<T> => {
    let value: Json;
    try {
      value = await readJson(path);
    } catch (e) {
      if (fallback === undefined || /not valid JSON/.test((e as Error).message)) throw e;
      return fallback;
    }
    problems.push(...checkFile(kind, value, path));
    return value as T;
  };
  const refuse = () => {
    const serious = problems.filter((p) => !p.harmless);
    if (serious.length) throw new ConfigError(describeProblems(serious), describeProblems(serious.map(withoutTyped)));
  };
  const [game, controls, index, sound, net, teams] = await Promise.all([
    read<Config['game']>('game', 'config/game.json'),
    read<Config['controls']>('controls', 'config/controls.json'),
    read<ShipList>('shipList', 'config/ships/index.json'),
    // Optional: a mod without sound.json simply plays silently.
    read<Config['sound']>('sound', 'config/sound.json', { enabled: false }),
    // Optional: without net.json, online play uses NET_DEFAULTS.
    read<Partial<NetConfig>>('net', 'config/net.json', {}),
    // Optional: without teams.json, team battles use TEAM_DEFAULTS.
    read<Partial<TeamsConfig>>('teams', 'config/teams.json', {}),
  ]);
  refuse(); // before the ship ids go into file paths
  const raw = await Promise.all(index.ships.map((id) => read<unknown>('ship', `config/ships/${id}.json`)));
  refuse();
  problems.push(...sharedIds(index.ships, raw));
  refuse();
  const config: Config = { game, controls, ships: raw.map(normalizeShip), sound: withoutNotes(sound), net: deepMerge(NET_DEFAULTS, net), teams: deepMerge(TEAM_DEFAULTS, teams) };
  problems.push(...uselessKeys(controls), ...unknownHulls(index.ships, config.ships), ...contradictions(config));
  if (problems.length) onHarmless?.(problems);
  return config;
}

/** Notes (names that start with _) are never checked, so no event may play one as a sound. */
function withoutNotes(sound: Config['sound']): Config['sound'] {
  const strip = <T>(named: Record<string, T>) => Object.fromEntries(Object.entries(named).filter(([name]) => !name.startsWith('_')));
  return { ...sound, ...(sound.sounds && { sounds: strip(sound.sounds) }), ...(sound.events && { events: strip(sound.events) }) };
}

/** Every ship is looked up by the id in its file, so no two can have the same one. */
function sharedIds(files: string[], ships: unknown[]): Problem[] {
  const owner = new Map<string, string>();
  return ships.flatMap((ship, i) => {
    const { id } = ship as ShipConfig, first = owner.get(id);
    if (first === undefined) { owner.set(id, files[i]); return []; }
    return [{ where: `config/ships/${files[i]}.json: id`, message: `must be this ship's own: config/ships/${first}.json has "${id}" too`, typed: `"${id}"` }];
  });
}

/**
 * The problems that come from the tweaks, leaving out those the files have without them (`readJson`):
 * a mod's, which the player can do nothing about.
 */
export async function fromTweaks(problems: Problem[], readJson: ReadJson): Promise<Problem[]> {
  if (!problems.length) return problems;
  let without: Problem[] = [];
  await loadConfig(readJson, (found) => { without = found; }).catch(() => {}); // (tweaks may even mend a broken file)
  const known = new Set(without.map(problemText));
  return problems.filter((p) => !known.has(problemText(p)));
}

/** Keys that do nothing, as no key has that name, or that are given two things to do. */
function uselessKeys({ players, pause, mute, mode }: Config['controls']): Problem[] {
  const keys = [
    ...players.flatMap((keys, i) => boundKeys(keys).map(([use, key]) => [`players[${i}].${use}`, key] as const)),
    ...Object.entries({ pause, mute, mode }),
  ];
  const usedBy = new Map<string, string>();
  return keys.flatMap(([use, key]) => {
    if (key === undefined) return [];
    const problem = (message: string) => [{ where: `config/controls.json: ${use}`, message, harmless: true }];
    if (!isKeyName(key)) return problem(`is "${key}", which is not the name of a key${suggestKey(key)}`);
    const other = usedBy.get(key);
    if (other !== undefined) return problem(`is "${key}", the same key as ${other}`);
    if (key === 'Escape' && use !== 'pause') return problem('is "Escape", which always pauses too'); // (Game.pausePressed)
    usedBy.set(key, use);
    return [];
  });
}

function unknownHulls(files: string[], ships: ShipConfig[]): Problem[] {
  return ships.flatMap(({ model: { type } }, i) => (isHullType(type) ? [] : [{
    where: `config/ships/${files[i]}.json: model.type`, harmless: true,
    message: `is ${JSON.stringify(type.slice(0, 40))}, which is not a hull the game has, so the ship looks like a ${FALLBACK_HULL}${suggest(type, [...HULL_TYPES])}`,
  }]));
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
  const unused = Object.entries(game.hazardMultipliers ?? {}).filter(([level, m]) => m === 0 && !level.startsWith('_'))
    .map(([level]) => ({ where: `config/game.json: hazardMultipliers.${level}`, message: 'is 0, which the game takes as the default. For next to no hazards, use a small number such as 0.01', harmless: true }));
  return [...unused, ...pairs.flatMap(([file, low, high, range]) => (range && range[0]! > range[1]!
    ? [{ where: `${file}: ${low}`, message: `(${range[0]}) must not be more than ${high} (${range[1]})`, harmless: true }] : []))];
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
