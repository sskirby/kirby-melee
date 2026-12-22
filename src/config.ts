// Loads every JSON file under config/ and fills in defaults, so a mod only has
// to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { deepMerge } from './util.ts';
import { checkConfig, checkShipIndex, ConfigError } from './schema.ts';
import { ABILITIES, ABILITY_TYPES } from './abilities/index.ts';
import type { Ability, AbilityType, Config, Json, NetConfig, ReadJson, ShipConfig, TeamsConfig } from './types.ts';

/** For optional files: a missing one gets `fallback`, but a broken or refused one is still an error. */
const optional = <T>(fallback: T) => (e: Error): Promise<T> | T => (e instanceof ConfigError || /not valid JSON/.test(e.message) ? Promise.reject(e) : fallback);

/** The most ships the picker has room for. */
const MAX_SHIPS = 300;

export const SHIP_DEFAULTS = {
  score: 10,
  crew: 12,
  energy: { max: 16, regenPerSecond: 2 },
  mass: 6,
  radius: 15,
  thrust: 250,
  maxSpeed: 300,
  turnRate: 200,
  model: { type: 'fighter', color: '#cccccc', accent: '#ff5533', engine: '#ff9944', scale: 1 },
  ai: { preferredRange: 250 },
};

/** Each ability type's defaults (from its file in src/abilities/). */
export const ABILITY_DEFAULTS = Object.fromEntries(ABILITY_TYPES.map((t) => [t, ABILITIES[t].defaults])) as {
  [T in AbilityType]: Omit<Extract<Ability, { type: T }>, 'type'>
};

const NET_DEFAULTS: NetConfig = {
  peerjs: {},                 // options for new Peer(): leave empty for the free PeerJS cloud broker
  roomPrefix: 'kirby-melee-', // broker ids are prefix + room code
  roomCodeLength: 5,
  roomCodeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  inputDelayMs: 100,          // your keys take effect this much later, on both screens at once (to start with, if adaptiveDelay)
  adaptiveDelay: true,        // each player's delay follows the lag: half the slowest recent round trip (but one), plus delayMarginMs; online, the host's settings apply
  minInputDelayMs: 50,
  maxInputDelayMs: 300,
  delayMarginMs: 30,          // for the frame a message waits to be sent and read, and for jitter
  delayWindowSeconds: 10,     // the slowest round trip this long sets the delay
  hashCheckSeconds: 1,        // how often the two sides compare worlds
  waitingNoticeSeconds: 0.5,  // show "Waiting for opponent", and silence the ships, after stalling this long
  connectTimeoutSeconds: 20,
  pingSeconds: 1,
  maxSpectators: 8,           // people who join after the other player watch; turn away any more than this
};

// Team battles (config/teams.json). Budgets are in balance-score points.
const TEAM_DEFAULTS: TeamsConfig = {
  defaultBudget: 100,
  minBudget: 20,
  maxBudget: 300,
  budgetStep: 5,
  allowDuplicates: true,    // may a team hold two of the same ship?
  duplicateGap: 3,          // ...only with at least this many other ships between the copies
  drawAttempts: 40,         // random teams tried per draw; the one closest to the budget is kept
  survivorKeepsCrew: true,  // the winner of a duel carries its damage into the next one
  survivorKeepsEnergy: false,
  intermissionSeconds: 4,   // pause between duels before the next one starts on its own
};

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
    if (full.type === 'projectile' && full.burst) full.burst = { count: 8, damage: 1, speed: 300, lifetime: 0.5, ...(full.burst as object) };
    ship[slot] = full;
  }
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

/** Load, fill in and check every config file. `readJson` reads a path relative to the project root. */
export async function loadConfig(readJson: ReadJson): Promise<Config> {
  const [game, controls, index, sound, net, teams] = await Promise.all([
    readJson('config/game.json'),
    readJson('config/controls.json'),
    readJson('config/ships/index.json'),
    // Optional: a mod without sound.json simply plays silently.
    readJson('config/sound.json').catch(optional({ enabled: false })),
    // Optional: without net.json, online play uses NET_DEFAULTS.
    readJson('config/net.json').catch(optional({})),
    // Optional: without teams.json, team battles use TEAM_DEFAULTS.
    readJson('config/teams.json').catch(optional({})),
  ]);
  const ids = checkShipIndex(index);
  if (ids.length > MAX_SHIPS) throw new ConfigError(`config/ships/index.json: lists ${ids.length} ships, more than the ${MAX_SHIPS} the game takes`);
  const ships = await Promise.all(ids.map(async (id) => normalizeShip(await readJson(`config/ships/${id}.json`))));
  const config: Config = { game, controls, ships, sound, net: deepMerge(NET_DEFAULTS, net), teams: deepMerge(TEAM_DEFAULTS, teams) };
  checkConfig(config, { ship: SHIP_DEFAULTS, abilities: ABILITY_DEFAULTS, net: NET_DEFAULTS, teams: TEAM_DEFAULTS });
  return config;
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
