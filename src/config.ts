// Loads every JSON file under config/ and fills in defaults, so a mod only has
// to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { deepMerge } from './util.ts';
import { checkConfig, checkShipIndex, ConfigError } from './schema.ts';
import type { Ability, AbilityType, Config, NetConfig, ReadJson, ShipConfig, TeamsConfig } from './types.ts';

/** For optional files: a missing one gets `fallback`, but a broken or refused one is still an error. */
const optional = <T>(fallback: T) => (e: Error): Promise<T> | T => (e instanceof ConfigError || /not valid JSON/.test(e.message) ? Promise.reject(e) : fallback);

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

export const ABILITY_DEFAULTS = {
  // Fire-and-forget shots. Optional: count/spread, homing, burst, triggerRadius (mine), shootable, destroysProjectiles.
  // burstOnRelease (with burst): one shot per key press, held until release, then it bursts.
  // sides: fire the volley in each of these directions (degrees off the nose, e.g. [90, -90] for broadsides).
  // jitter: random aim error in degrees. recoil: 1 = the shots' momentum pushes the ship back (needs mass).
  // tether: { duration, reelSpeed, minLength } grapples the ship it hits.
  // well: { strength, radius, duration, softening } opens a gravity well where it stops.
  // explode: { radius, damage, push, hurtsOwner, chain: { radiusPerSize } } blows up on contact (or at the end of
  //   its life; fuse: true = only then); chain makes every asteroid in the blast blow up too.
  // spawnAt: "enemy" beams the shot in right beside the enemy (within `range`), drifting with it.
  // zone: { radius, damagePerSecond, duration } leaves a damaging field where it stops.
  // corrode: { damage, ticks, interval } keeps eating the hull after a hit. status: { kind, duration } (see beam).
  // pierces: passes through everything it hits (each thing once). orbit: { radius, degPerSecond, strikeRange }
  //   circles the ship until an enemy comes close, then homes in. returns: { after, refund, turnRate } flies back
  //   after `after` seconds (or a hit) and refunds energy when caught; bounces: ricochets off the planet and rocks.
  // holdCharge: { maxTime, drainPerSecond, maxMultiplier } charges while held, fires on release.
  projectile: { energyCost: 1, cooldown: 0, speed: 500, inheritVelocity: true, damage: 1, lifetime: 1, radius: 3, mass: 0, gravity: false, color: '#ffffff', look: 'bolt' },
  // Instant hit-scan. Optional: chargeTime, pierces, sweepArc + sweepTime, crewStolen, energyDrain (from the target),
  // scalesWithEnergy (spends the whole battery; damage x (energy spent / energyCost)),
  // status: { kind: "invert" | "freeze" | "shutdown", duration } on the ship it hits (swapped left/right,
  // no turning, or no controls at all), chain: { jumps, range } arcs on to more targets,
  // autoAim: fires at the nearest enemy shot, drone or ship in range, whichever way the ship faces.
  beam: { energyCost: 2, cooldown: 0, range: 250, damage: 1, duration: 0.1, width: 3, color: '#ffffff', chargeTime: 0, sweepArc: 0, sweepTime: 0.5, pierces: false, crewStolen: 0, energyDrain: 0, scalesWithEnergy: false },
  // Held: drains energy every second. Locks on to the enemy in range to pull it in (pullForce) and/or slow it (drag),
  // or, with damagePerSecond, is a beam that burns whatever is in front of the ship,
  // or, with trail: { duration, damage, spacing }, lays a light wall behind the ship.
  channel: { energyCost: 0, cooldown: 0, drainPerSecond: 5, range: 350, pullForce: 8000, drag: 0, damagePerSecond: 0, width: 4, color: '#9fe0ff' },
  shield: { energyCost: 6, cooldown: 0, duration: 1.5, color: '#88bbff' },
  // pathDamage: everything the ship passes through on the way takes this much.
  blink: { energyCost: 6, cooldown: 0, distance: 300, invulnerableTime: 0, pathDamage: 0, color: '#ffffff' },
  // Jump after a spool-up delay: destination "random" (away from the enemy) or "behindEnemy".
  teleport: { energyCost: 10, cooldown: 0, spoolTime: 0.5, minDistanceFromEnemy: 500, destination: 'random', behindDistance: 220, color: '#ffffff' },
  // Jump back to where the ship was `seconds` ago (place, speed, heading).
  rewind: { energyCost: 10, cooldown: 0, seconds: 3, invulnerableTime: 0, color: '#ffffff' },
  // Launch drones: "fighter" circles and shoots, "leech" latches on and drains energy, "swarmer" rams and bursts for `damage`,
  // "boarder" latches on and kills crewPerSecond for boardTime, "decoy" looks like the ship and lures enemy seekers.
  summon: { energyCost: 10, cooldown: 0, drone: 'fighter', count: 1, maxActive: 4, droneCrew: 2, droneLifetime: 15, droneRadius: 7, speed: 260, turnRate: 180, damage: 1, fireCooldown: 0.7, drainPerSecond: 4, drainTime: 6, crewPerSecond: 1, boardTime: 4, crewFromShip: false, color: '#ffd27a' },
  // Temporary modifiers: thrustMultiplier, maxSpeedMultiplier, zeroVelocity, ignoreGravity,
  // ramDamage (next hard collision with a ship deals this, the rammer takes none, buff ends),
  // evadeChance (each enemy shot or beam hit has this chance to pass through harmlessly).
  buff: { energyCost: 5, cooldown: 0, duration: 1.5, thrustMultiplier: 1, maxSpeedMultiplier: 1, turnMultiplier: 1, zeroVelocity: false, ignoreGravity: false, ramDamage: 0, evadeChance: 0, color: '#ffffff' },
  // Radial push around the ship; can wipe out enemy energy shots, put a status on enemy ships in it
  // (status: { kind, duration }), or turn enemy shots and drones to its side (subvert).
  area: { energyCost: 8, cooldown: 0, radius: 160, push: 300, destroysEnergyProjectiles: false, subvert: false, color: '#9fd0ff' },
  // Invisible until it attacks, gets hit, presses again, or runs out.
  cloak: { energyCost: 6, cooldown: 0, duration: 6, firstShotMultiplier: 1, color: '#88ffcc' },
  // Instant rotation (e.g. flip 180 degrees keeping momentum).
  maneuver: { energyCost: 2, cooldown: 0, rotate: 180, velocity: 'keep', color: '#ffffff' },
  // Flip between two modes on each press. The second mode multiplies thrust, top speed,
  // turning and the other ability's damage; `modes` names them.
  transform: { energyCost: 4, cooldown: 0, modes: ['Fighter', 'Guardian'], thrustMultiplier: 1, maxSpeedMultiplier: 1, turnMultiplier: 1, damageMultiplier: 1, color: '#ffffff' },
  // One random effect per use, by weight: swap, petunias, whale, tea, spin, jump (see improbable() in sim.js).
  improbability: { energyCost: 10, cooldown: 0, effects: [{ kind: 'swap', weight: 1 }, { kind: 'tea', weight: 1 }], whaleRadius: 40, whaleDistance: 260, jumpDistance: 600, color: '#ffffff' },
} satisfies { [T in AbilityType]: Omit<Extract<Ability, { type: T }>, 'type'> };

const NET_DEFAULTS: NetConfig = {
  peerjs: {},                 // options for new Peer(): leave empty for the free PeerJS cloud broker
  roomPrefix: 'kirby-melee-', // broker ids are prefix + room code
  roomCodeLength: 5,
  roomCodeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  inputDelayMs: 100,          // your keys take effect this much later, on both screens at once
  hashCheckSeconds: 1,        // how often the two sides compare worlds
  waitingNoticeSeconds: 0.5,  // show "Waiting for opponent" after stalling this long
  connectTimeoutSeconds: 20,
  pingSeconds: 1,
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

export const ABILITY_TYPES = Object.keys(ABILITY_DEFAULTS) as AbilityType[];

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
  const ships = await Promise.all(ids.map(async (id) => normalizeShip(await readJson(`config/ships/${id}.json`))));
  const config: Config = { game, controls, ships, sound, net: deepMerge(NET_DEFAULTS, net), teams: deepMerge(TEAM_DEFAULTS, teams) };
  checkConfig(config, { ship: SHIP_DEFAULTS, abilities: ABILITY_DEFAULTS, net: NET_DEFAULTS, teams: TEAM_DEFAULTS });
  return config;
}

export const browserReadJson: ReadJson = async (path) => {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  try {
    return await res.json();
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
};
