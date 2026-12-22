// What the game fills in for settings a config file leaves out (see loadConfig in src/config.ts).
// A setting with a default here is one the file may leave out: the JSON schemas are made from
// this too (`mise run docs`). game.json has no defaults: what it may leave out, its type
// marks with `?`, and the code that uses it has a fallback.

import { ABILITIES, ABILITY_TYPES } from './abilities/index.ts';
import type { Ability, AbilityType, NetConfig, TeamsConfig } from './types.ts';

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

export const NET_DEFAULTS: NetConfig = {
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
  pingSeconds: 1, awaySeconds: 60, rejoinSeconds: 30,
  maxSpectators: 8,           // people who join after the other player watch; turn away any more than this
};

// Team battles (config/teams.json). Budgets are in balance-score points.
export const TEAM_DEFAULTS: TeamsConfig = {
  defaultBudget: 100,
  minBudget: 20,
  maxBudget: 300,
  budgetStep: 5,
  allowDuplicates: true,    // may a team hold two of the same ship?
  duplicateGap: 3,          // ...only with at least this many other ships between the copies
  drawAttempts: 40,         // random teams tried per draw; one of those closest to the budget is kept
  drawSlack: 2,             // points a drawn team may fall short of the fullest one tried
  survivorKeepsCrew: true,  // the winner of a duel carries its damage into the next one
  survivorKeepsEnergy: false,
  intermissionSeconds: 4,   // pause between duels before the next one starts on its own
};

/** A bursting shot's shards. */
export const BURST_DEFAULTS = { count: 8, damage: 1, speed: 300, lifetime: 0.5 };
