// Loads every JSON file under config/ and fills in defaults, so a mod only has
// to specify what it changes. Works in the browser (fetch) and in Node (fs).

import { deepMerge } from './util.js';

const SHIP_DEFAULTS = {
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

const ABILITY_DEFAULTS = {
  // Fire-and-forget shots. Optional: count/spread, homing, burst, triggerRadius (mine), shootable, destroysProjectiles.
  // burstOnRelease (with burst): one shot per key press, held until release, then it bursts.
  projectile: { energyCost: 1, cooldown: 0, speed: 500, inheritVelocity: true, damage: 1, lifetime: 1, radius: 3, mass: 0, gravity: false, color: '#ffffff', look: 'bolt' },
  // Instant hit-scan. Optional: chargeTime, pierces, sweepArc + sweepTime, crewStolen.
  beam: { energyCost: 2, cooldown: 0, range: 250, damage: 1, duration: 0.1, width: 3, color: '#ffffff', chargeTime: 0, sweepArc: 0, sweepTime: 0.5, pierces: false, crewStolen: 0 },
  // Held: drains energy every second and pulls the enemy toward you.
  channel: { energyCost: 0, cooldown: 0, drainPerSecond: 5, range: 350, pullForce: 8000, color: '#9fe0ff' },
  shield: { energyCost: 6, cooldown: 0, duration: 1.5, color: '#88bbff' },
  blink: { energyCost: 6, cooldown: 0, distance: 300, invulnerableTime: 0, color: '#ffffff' },
  // Random-destination jump after a spool-up delay.
  teleport: { energyCost: 10, cooldown: 0, spoolTime: 0.5, minDistanceFromEnemy: 500, color: '#ffffff' },
  // Launch drones: "fighter" circles and shoots, "leech" latches on and drains energy.
  summon: { energyCost: 10, cooldown: 0, drone: 'fighter', count: 1, maxActive: 4, droneCrew: 2, droneLifetime: 15, droneRadius: 7, speed: 260, turnRate: 180, damage: 1, fireCooldown: 0.7, drainPerSecond: 4, drainTime: 6, color: '#ffd27a' },
  // Temporary modifiers: thrustMultiplier, maxSpeedMultiplier, zeroVelocity, ignoreGravity.
  buff: { energyCost: 5, cooldown: 0, duration: 1.5, thrustMultiplier: 1, maxSpeedMultiplier: 1, zeroVelocity: false, ignoreGravity: false, color: '#ffffff' },
  // Radial push around the ship; can wipe out enemy energy shots.
  area: { energyCost: 8, cooldown: 0, radius: 160, push: 300, destroysEnergyProjectiles: false, color: '#9fd0ff' },
  // Invisible until it attacks, gets hit, presses again, or runs out.
  cloak: { energyCost: 6, cooldown: 0, duration: 6, firstShotMultiplier: 1, color: '#88ffcc' },
  // Instant rotation (e.g. flip 180 degrees keeping momentum).
  maneuver: { energyCost: 2, cooldown: 0, rotate: 180, velocity: 'keep', color: '#ffffff' },
};

const NET_DEFAULTS = {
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

export const ABILITY_TYPES = Object.keys(ABILITY_DEFAULTS);

export function normalizeShip(raw) {
  const ship = deepMerge(SHIP_DEFAULTS, raw);
  for (const slot of ['primary', 'secondary']) {
    const ab = ship[slot];
    if (!ab) continue;
    if (!ABILITY_DEFAULTS[ab.type]) {
      throw new Error(`Ship "${ship.id}" ${slot}: unknown ability type "${ab.type}". Use one of ${ABILITY_TYPES.join(', ')}.`);
    }
    ship[slot] = deepMerge(ABILITY_DEFAULTS[ab.type], ab);
    const b = ship[slot].burst;
    if (b) ship[slot].burst = { count: 8, damage: 1, speed: 300, lifetime: 0.5, ...b };
  }
  if (!ship.id) throw new Error('Every ship needs an "id".');
  return ship;
}

/**
 * @param {(path: string) => Promise<any>} readJson  reads a path relative to the project root
 */
export async function loadConfig(readJson) {
  const [game, controls, index, sound, net] = await Promise.all([
    readJson('config/game.json'),
    readJson('config/controls.json'),
    readJson('config/ships/index.json'),
    // Optional: a mod without sound.json simply plays silently.
    readJson('config/sound.json').catch((e) => (/not valid JSON/.test(e.message) ? Promise.reject(e) : { enabled: false })),
    // Optional: without net.json, online play uses NET_DEFAULTS.
    readJson('config/net.json').catch((e) => (/not valid JSON/.test(e.message) ? Promise.reject(e) : {})),
  ]);
  const ships = await Promise.all(index.ships.map(async (id) => normalizeShip(await readJson(`config/ships/${id}.json`))));
  return { game, controls, ships, sound, net: deepMerge(NET_DEFAULTS, net) };
}

export const browserReadJson = async (path) => {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  try {
    return await res.json();
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${e.message}`);
  }
};
