// The shapes of the JSON in config/, after src/config.ts has filled in defaults.
// The files are fetched at run time (so mods work on a built copy), which means
// these types describe what the game expects, not what it is guaranteed to get:
// src/schema.ts checks loaded values against the defaults before the game uses them.

import type { ExplosionConfig } from './explosions.ts';

export type Color = string;
/** [min, max] */
export type Range = [number, number];

// ---------------------------------------------------------------- abilities

export type StatusKind = 'invert' | 'freeze' | 'shutdown';
export interface StatusConfig { kind: StatusKind; duration: number }

/** Fields every ability has. */
export interface AbilityBase {
  name?: string;
  energyCost: number;
  cooldown: number;
  color: Color;
  /** Sound to play (a name from config/sound.json), or false for silence. */
  sound?: string | false;
}

export interface BurstConfig { count: number; damage: number; speed: number; lifetime: number }

export interface ProjectileAbility extends AbilityBase {
  type: 'projectile';
  speed: number;
  inheritVelocity: boolean;
  damage: number;
  lifetime: number;
  radius: number;
  mass: number;
  gravity: boolean;
  look: string;
  count?: number;
  spread?: number;
  spacing?: number;
  sides?: number[];
  jitter?: number;
  recoil?: number;
  /** Where shots leave the ship, in ship units (x forward, y left); default the nose. */
  muzzles?: { x: number; y: number }[];
  /** Fire from one muzzle at a time, in turn. */
  alternateMuzzles?: boolean;
  /** spawnAt "enemy": how far outside the enemy's hull the shot appears. */
  spawnOffset?: number;
  range?: number;
  homing?: { turnRate: number; acceleration: number; maxSpeed: number };
  shootable?: boolean;
  destroysProjectiles?: boolean;
  triggerRadius?: number;
  maxActive?: number;
  burstOnRelease?: boolean;
  burst?: BurstConfig;
  tether?: TetherConfig;
  well?: { strength: number; radius: number; duration: number; softening?: number };
  explode?: { radius: number; damage: number; push?: number; hurtsOwner?: boolean; chain?: { radiusPerSize: number } };
  fuse?: boolean;
  spawnAt?: 'enemy';
  zone?: { radius: number; damagePerSecond: number; duration: number };
  corrode?: { damage: number; ticks: number; interval: number };
  status?: StatusConfig;
  pierces?: boolean;
  orbit?: { radius: number; degPerSecond: number; strikeRange: number; strikeTime?: number };
  returns?: { after: number; refund: number; turnRate: number };
  bounces?: number;
  holdCharge?: { maxTime: number; drainPerSecond: number; maxMultiplier: number };
}

export interface TetherConfig { duration: number; reelSpeed: number; minLength: number }

export interface BeamAbility extends AbilityBase {
  type: 'beam';
  range: number;
  damage: number;
  duration: number;
  width: number;
  chargeTime: number;
  sweepArc: number;
  sweepTime: number;
  pierces: boolean;
  crewStolen: number;
  energyDrain: number;
  scalesWithEnergy: boolean;
  status?: StatusConfig;
  chain?: { jumps: number; range: number };
  autoAim?: boolean;
  /** How the beam is drawn (src/fx/beams.ts LOOKS, e.g. 'phaser', 'lightning', 'tendril'); 'laser' if unset. */
  look?: string;
}

export interface ChannelAbility extends AbilityBase {
  type: 'channel';
  drainPerSecond: number;
  range: number;
  pullForce: number;
  drag: number;
  damagePerSecond: number;
  width: number;
  trail?: { duration: number; damage: number; spacing: number };
  /** How the held beam is drawn (src/fx/beams.ts HELD_LOOKS: 'tractor', 'web' or 'projector'). */
  look?: string;
}

export interface ShieldAbility extends AbilityBase { type: 'shield'; duration: number }

export interface BlinkAbility extends AbilityBase {
  type: 'blink';
  distance: number;
  invulnerableTime: number;
  pathDamage: number;
}

export interface TeleportAbility extends AbilityBase {
  type: 'teleport';
  spoolTime: number;
  minDistanceFromEnemy: number;
  destination: 'random' | 'behindEnemy';
  behindDistance: number;
}

export interface RewindAbility extends AbilityBase { type: 'rewind'; seconds: number; invulnerableTime: number }

export type DroneType = 'fighter' | 'leech' | 'swarmer' | 'boarder' | 'decoy';

export interface SummonAbility extends AbilityBase {
  type: 'summon';
  drone: DroneType;
  count: number;
  maxActive: number;
  droneCrew: number;
  droneLifetime: number;
  droneRadius: number;
  speed: number;
  turnRate: number;
  damage: number;
  fireCooldown: number;
  drainPerSecond: number;
  drainTime: number;
  crewPerSecond: number;
  boardTime: number;
  crewFromShip: boolean;
}

/** Multipliers a buff or a transformed mode applies to the ship. */
export interface StatMultipliers {
  thrustMultiplier: number;
  maxSpeedMultiplier: number;
  turnMultiplier: number;
  damageMultiplier?: number;
}

export interface BuffAbility extends AbilityBase, StatMultipliers {
  type: 'buff';
  duration: number;
  zeroVelocity: boolean;
  ignoreGravity: boolean;
  ramDamage: number;
  evadeChance: number;
}

/** How an area pulse is drawn; by default it follows what the pulse does. */
export type PulseLook = 'deflector' | 'emp' | 'glyphs' | 'plain';

export interface AreaAbility extends AbilityBase {
  type: 'area';
  look?: PulseLook;
  radius: number;
  push: number;
  destroysEnergyProjectiles: boolean;
  subvert: boolean;
  status?: StatusConfig;
}

export interface CloakAbility extends AbilityBase { type: 'cloak'; duration: number; firstShotMultiplier: number }

export interface ManeuverAbility extends AbilityBase { type: 'maneuver'; rotate: number; velocity: 'keep' | 'rotate' | 'stop' }

export interface TransformAbility extends AbilityBase, StatMultipliers {
  type: 'transform';
  modes: [string, string];
  damageMultiplier: number;
}

export type ImprobableEffect = 'swap' | 'petunias' | 'whale' | 'tea' | 'spin' | 'jump';

export interface ImprobabilityAbility extends AbilityBase {
  type: 'improbability';
  effects: { kind: ImprobableEffect; weight: number }[];
  whaleRadius: number;
  whaleDistance: number;
  jumpDistance: number;
}

export type Ability =
  | ProjectileAbility | BeamAbility | ChannelAbility | ShieldAbility | BlinkAbility | TeleportAbility
  | RewindAbility | SummonAbility | BuffAbility | AreaAbility | CloakAbility | ManeuverAbility
  | TransformAbility | ImprobabilityAbility;
export type AbilityType = Ability['type'];
export type Slot = 'primary' | 'secondary';

// ---------------------------------------------------------------- ships

export interface ModelConfig {
  type: string;
  color: Color;
  accent: Color;
  engine: Color;
  windows?: Color;
  scale: number;
}

export interface ShipConfig {
  id: string;
  name: string;
  inspiration?: string;
  role?: string;
  description?: string;
  score: number;
  crew: number;
  crewMax?: number;
  energy: { max: number; regenPerSecond: number };
  mass: number;
  radius: number;
  thrust: number;
  maxSpeed: number;
  turnRate: number;
  model: ModelConfig;
  ai: { preferredRange: number };
  primary?: Ability;
  secondary?: Ability;
}

// ---------------------------------------------------------------- game.json

export interface PlanetType {
  type: string;
  look?: string;
  weight?: number;
  names?: string[];
  palettes?: Color[][];
  atmosphereColors?: Color[];
  cloudColor?: Color;
  clouds?: number;
  land?: number;
  iceCaps?: number;
  glow?: number;
  rotationSpeed?: number;
  asteroidColors?: Color[];
}

export interface CameraConfig { minViewHeight: number; margin: number; followSpeed: number }

export interface StartPosition { x: number; y: number; angle: number }

export interface GameConfig {
  physics: { timestep: number; gravitationalConstant: number; gravitySoftening: number; absoluteMaxSpeed: number };
  arena: { width: number; height: number };
  planet: {
    name: string;
    radius: number;
    mass: number;
    x: number;
    y: number;
    restitution: number;
    damagePerSpeed: number;
    minDamage: number;
    /** Inside `radius` planet radii, thrust may pass a ship's top speed: up to `maxSpeedMultiplier` x at the surface, falling linearly to 1x at the edge. */
    slingshot?: { radius: number; maxSpeedMultiplier: number };
    colors: Color[];
    atmosphereColor: Color;
    clouds?: number;
    rotationSpeed?: number;
    seed?: number;
    look?: string;
  };
  asteroids: {
    count: number;
    minRadius: number;
    maxRadius: number;
    density: number;
    hpPerRadius: number;
    splitMinRadius: number;
    fragments: number;
    respawnDelay: number;
    orbitalFraction: Range;
    spawnMinDistanceFromPlanet: number;
    color?: Color;
    respawn?: boolean;
  };
  variety?: {
    enabled?: boolean;
    planetSize?: Range;
    massExponent?: number;
    asteroidCount?: Range;
    nebulaPalettes?: number;
    planetTypes?: PlanetType[];
  };
  collisions: { restitution: number; damagePerSpeed: number; minDamageSpeed: number };
  roasts?: RoastsConfig;
  combat: { friendlyFire?: boolean; projectileArmTime: number; respawnInvulnerability?: number; repeatsPerSecond?: number };
  match: { startPositions: StartPosition[]; startOrbiting?: boolean; endDelay: number };
  ai: {
    aimErrorDegrees: number;
    reactionTime: number;
    planetSafetyMargin: number;
    lookAheadTime: number;
    /** How full the battery must be before a battery-draining beam fires (default 0.8). */
    superweaponCharge?: number;
  };
  render: {
    cameraFov: number;
    starCount: number;
    showGravityRings?: boolean;
    playerColors: Color[];
    showPlayerRings?: boolean;
    camera?: Partial<CameraConfig>;
    bloom?: Partial<{ strength: number; radius: number; threshold: number }>;
    galaxyCount?: number;
    distantGalaxyCount?: number;
    nebulaPalettes?: Color[][];
    explosion?: Partial<ExplosionConfig>;
  };
}

/** game.json "roasts": end-of-round jokes about a ship that crashed itself to death (src/roast.ts). */
export interface RoastsConfig {
  enabled?: boolean;
  /** Only a crash at least this share of the ship's own top speed (maxSpeed) gets a roast: 0.5 = half. */
  topSpeedFraction?: number;
  /** Lines for crashing into the planet / an asteroid. {ship}, {planet} and {speed} are filled in. */
  planet?: string[];
  asteroid?: string[];
}

// ---------------------------------------------------------------- the other files

/** One player's keys (KeyboardEvent.code values). Without `down`, the menu uses `right` to move down. */
export type PlayerKeys = Record<'thrust' | 'left' | 'right' | 'primary' | 'secondary', string> & { down?: string };

export interface ControlsConfig {
  players: PlayerKeys[];
  pause?: string;
  mute?: string;
  mode?: string;
  [key: string]: unknown;
}

export interface NetConfig {
  peerjs: Record<string, unknown>;
  roomPrefix: string;
  roomCodeLength: number;
  roomCodeAlphabet: string;
  inputDelayMs: number;
  hashCheckSeconds: number;
  waitingNoticeSeconds: number;
  connectTimeoutSeconds: number;
  pingSeconds: number;
}

export interface TeamsConfig {
  defaultBudget: number;
  minBudget: number;
  maxBudget: number;
  budgetStep: number;
  allowDuplicates: boolean;
  duplicateGap: number;
  drawAttempts: number;
  survivorKeepsCrew: boolean;
  survivorKeepsEnergy: boolean;
  intermissionSeconds: number;
}

/** config/sound.json: recipes are free-form (see src/audio.ts). */
export interface SoundConfig {
  enabled?: boolean;
  [key: string]: unknown;
}

/** Everything loadConfig() returns. */
export interface Config {
  game: GameConfig;
  controls: ControlsConfig;
  ships: ShipConfig[];
  sound: SoundConfig;
  net: NetConfig;
  teams: TeamsConfig;
}

/** Reads a JSON file by its path from the project root (fetch in the browser, fs in Node). */
export type ReadJson = (path: string) => Promise<any>;

/** One player's controls for one step, from a keyboard, the AI or the network. */
export interface Input { thrust: boolean; left: boolean; right: boolean; primary: boolean; secondary: boolean }

/** Any parsed JSON value. Code that edits config generically (tweaks, migrations) works on these. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
/** Saved config tweaks: file path -> JSON merge patch. */
export type TweakFiles = Record<string, Json>;
