// The shapes of the JSON in config/, after src/config.ts has filled in defaults.
// The files are fetched at run time (so mods work on a built copy), which means
// these types describe what the game expects, not what it is guaranteed to get:
// src/schema.ts checks loaded values against the defaults before the game uses them.

import type { Degrees } from './angles.ts';
import type { ExplosionConfig } from './explosions.ts';

export type Color = string;
/** [min, max] */
export type Range = [number, number];

/** The ways a match's asteroids can be laid out (config `asteroids.layouts`). */
export type AsteroidLayout = 'belt' | 'shower';

export interface AsteroidLayouts {
  /** A ring round the planet, all orbiting the same way. */
  belt?: {
    weight?: number;
    /** The ring's middle, in arena units from the planet's centre: rolled per match in this range. */
    radius: Range;
    /** How wide the ring is. */
    width: number;
    /** Speed as a share of the speed for a circular orbit there. */
    orbitalFraction: Range;
  };
  /** Rocks streaking across the arena, all roughly the same way. One that reaches the far edge shrinks away as a new one grows in at the upwind edge; destroyed ones follow asteroids.respawn. */
  shower?: {
    weight?: number;
    /** How fast they fly, at random in this range. */
    speed: Range;
    /** How far each one's course may stray from the shower's heading, either way. */
    spread: Degrees;
  };
}

// ---------------------------------------------------------------- abilities

export type StatusKind = 'invert' | 'freeze' | 'shutdown';
export interface StatusConfig { kind: StatusKind; duration: number }

/** Fields every ability has. */
export interface AbilityBase {
  name?: string;
  energyCost: number;
  color: Color;
  /** Sound to play (a name from config/sound.json), or false for silence. */
  sound?: string | false;
}

// Each ability type's config shape lives with the rest of what defines it, in src/abilities/.
export type { ProjectileAbility, BurstConfig, TetherConfig } from './abilities/projectile.ts';
export type { BeamAbility } from './abilities/beam.ts';
export type { ChannelAbility } from './abilities/channel.ts';
export type { ShieldAbility } from './abilities/shield.ts';
export type { BlinkAbility } from './abilities/blink.ts';
export type { TeleportAbility } from './abilities/teleport.ts';
export type { RewindAbility } from './abilities/rewind.ts';
export type { SummonAbility, DroneType } from './abilities/summon.ts';
export type { BuffAbility, StatMultipliers } from './abilities/buff.ts';
export type { AreaAbility, PulseLook } from './abilities/area.ts';
export type { CloakAbility } from './abilities/cloak.ts';
export type { ManeuverAbility } from './abilities/maneuver.ts';
export type { TransformAbility } from './abilities/transform.ts';
export type { ImprobabilityAbility, ImprobableEffect } from './abilities/improbability.ts';
import type { ProjectileAbility } from './abilities/projectile.ts';
import type { BeamAbility } from './abilities/beam.ts';
import type { ChannelAbility } from './abilities/channel.ts';
import type { ShieldAbility } from './abilities/shield.ts';
import type { BlinkAbility } from './abilities/blink.ts';
import type { TeleportAbility } from './abilities/teleport.ts';
import type { RewindAbility } from './abilities/rewind.ts';
import type { SummonAbility } from './abilities/summon.ts';
import type { BuffAbility } from './abilities/buff.ts';
import type { AreaAbility } from './abilities/area.ts';
import type { CloakAbility } from './abilities/cloak.ts';
import type { ManeuverAbility } from './abilities/maneuver.ts';
import type { TransformAbility } from './abilities/transform.ts';
import type { ImprobabilityAbility } from './abilities/improbability.ts';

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
  turnRate: Degrees;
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

export interface StartPosition { x: number; y: number; angle: Degrees }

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
    /** How many asteroids a match starts with: a [min, max] range rolled per match ([n, n] for exactly n). */
    count: Range;
    minRadius: number;
    maxRadius: number;
    density: number;
    hpPerRadius: number;
    splitMinRadius: number;
    fragments: number;
    respawnDelay: number;
    /** A shower's rocks start the match at least this far from the planet. */
    spawnMinDistanceFromPlanet: number;
    color?: Color;
    respawn?: boolean;
    /** How the asteroids are laid out: one of `layouts`, or "random" to roll one per match by weight. */
    layout?: AsteroidLayout | 'random';
    layouts?: AsteroidLayouts;
  };
  variety?: {
    enabled?: boolean;
    planetSize?: Range;
    massExponent?: number;
    nebulaPalettes?: number;
    planetTypes?: PlanetType[];
  };
  collisions: { restitution: number; damagePerSpeed: number; minDamageSpeed: number; asteroidDamagePerImpulse?: number };
  roasts?: RoastsConfig;
  combat: { friendlyFire?: boolean; projectileArmTime: number; respawnInvulnerability?: number; repeatsPerSecond?: number };
  match: { startPositions: StartPosition[]; startOrbiting?: boolean; endDelay: number };
  ai: {
    aimErrorDegrees: Degrees;
    reactionTime: number;
    planetSafetyMargin: number;
    lookAheadTime: number;
    /** How full the battery must be before a battery-draining beam fires (default 0.8). */
    superweaponCharge?: number;
    /**
     * How far off the pilot's aim is always allowed to be when it fires, per
     * kind of weapon. A big or close target allows more; this is the floor
     * for a small or distant one. Defaults: `DEFAULT_MINIMUM_AIM_TOLERANCE` in src/ai.ts.
     */
    minimumAimToleranceDegrees?: { shot?: Degrees; chargedShot?: Degrees; beam?: Degrees; burn?: Degrees; dive?: Degrees };
  };
  render: {
    cameraFov: number;
    starCount: number;
    showGravityRings?: boolean;
    playerColors: Color[];
    showPlayerRings?: boolean;
    camera?: Partial<CameraConfig>;
    bloom?: Partial<{ strength: number; radius: number; threshold: number }>;
    /** How to draw on desktops (high) and on phones and tablets (low); see Renderer drawSettings. */
    quality: { high: QualityConfig; low: QualityConfig };
    galaxyCount?: number;
    distantGalaxyCount?: number;
    nebulaPalettes?: Color[][];
    explosion?: Partial<ExplosionConfig>;
  };
}

/** game.json render.quality.high / .low: how the arena is drawn. */
export interface QualityConfig {
  /** Most screen pixels drawn per page (CSS) pixel. */
  maxPixelRatio: number;
  /** The bloom glow (a few full-screen blurs every frame). */
  bloom: boolean;
  /** Draw into a 4x multisampled HDR buffer, for smooth edges. */
  multisample: boolean;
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

/** The net.json settings that decide the input delay: the host's apply to both players (StartInfo.tune). */
export type DelayTuning = Pick<NetConfig, 'adaptiveDelay' | 'minInputDelayMs' | 'maxInputDelayMs' | 'delayMarginMs' | 'delayWindowSeconds'>;

export interface NetConfig {
  peerjs: Record<string, unknown>;
  roomPrefix: string;
  roomCodeLength: number;
  roomCodeAlphabet: string;
  inputDelayMs: number;
  adaptiveDelay: boolean;
  minInputDelayMs: number;
  maxInputDelayMs: number;
  delayMarginMs: number;
  delayWindowSeconds: number;
  hashCheckSeconds: number;
  waitingNoticeSeconds: number;
  connectTimeoutSeconds: number;
  pingSeconds: number;
  maxSpectators: number;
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
