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
  /** A ring round the central body, all orbiting the same way. */
  belt?: {
    weight?: number;
    /** The ring's middle, in arena units from the central body's centre: rolled per match in this range. */
    radius: Range;
    /** How wide the ring is. */
    width: number;
    /** Speed as a share of the speed for a circular orbit there. */
    orbitalFraction: Range;
  };
  /** Rocks streaking across the arena, all roughly the same way. Rocks wrap round the edges like everything else; once one has, it shrinks away where no player can see it and a new one grows in at the upwind edge, out of sight where it can; destroyed ones follow asteroids.respawn. */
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

/** What sits in the middle of the arena. */
export type CentralBodyKind = 'planet' | 'star' | 'blackHole';

/** game.json centralBody.solarFlares: what a star throws at ships (src/sim/hazards.ts). */
export interface SolarFlareConfig {
  /** Seconds of calm between one flare and the next warning: [min, max]. */
  interval: Range;
  /** Seconds the flare builds up on the star's surface, where everyone can see it, before it erupts. */
  warning: number;
  /** How wide the flare's wedge is, edge to edge. */
  spreadDegrees: Degrees;
  /** How far from the star's centre the flare's front travels before it fades. */
  reach: number;
  /** How fast the front travels outward, units per second. */
  speed: number;
  /** How deep the front is: a ship inside this band behind the front is caught. */
  thickness: number;
  /** Seconds a caught ship is disabled (every system off: no steering, thrust or weapons). A shield or invulnerability keeps it out. */
  disableSeconds: number;
  color: Color;
}

/** game.json centralBody.ionJets: what a black hole throws at ships (src/sim/hazards.ts). */
export interface IonJetConfig {
  /** Seconds of calm between one burst and the next warning: [min, max]. */
  interval: Range;
  /** Seconds the jets glow faintly along their axis before they fire. */
  warning: number;
  /** Seconds the jets fire. */
  duration: number;
  /** How wide each jet is. */
  width: number;
  /** How far from the black hole's centre each jet reaches. */
  reach: number;
  /** Push at the base of a jet, units per second per second; it falls in a straight line to 0 at the far end. */
  push: number;
  /** How fast the jets' axis turns, degrees per second (they point both ways along it). */
  precessionDegreesPerSecond: Degrees;
  color: Color;
}

export interface CentralBodyType {
  type: string;
  /** planet (default), star or blackHole. Stars fire solar flares, black holes ion jets. */
  kind?: CentralBodyKind;
  /** Mass multiplier on top of the size rule: denser bodies pull harder without being bigger (default 1). */
  densityMultiplier?: number;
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
  rotationSpeed?: Degrees;
  asteroidColors?: Color[];
}

export interface CameraConfig { minViewHeight: number; margin: number; followSpeed: number }

export interface StartPosition { x: number; y: number; angle: Degrees }

export interface GameConfig {
  physics: { timestep: number; gravitationalConstant: number; gravitySoftening: number; absoluteMaxSpeed: number };
  arena: { width: number; height: number };
  /** Where the central body is, how it pulls and hits, and its hazards. How it looks (and its kind) comes from variety.centralBodyTypes. */
  centralBody: {
    radius: number;
    mass: number;
    x: number;
    y: number;
    restitution: number;
    damagePerSpeed: number;
    minDamage: number;
    /** Inside `radiusMultiplier` central-body radii, thrust may pass a ship's top speed: up to `maxSpeedMultiplier` x at the surface, falling linearly to 1x at the edge. */
    slingshot?: { radiusMultiplier: number; maxSpeedMultiplier: number };
    /** Stars' flares. */
    solarFlares?: SolarFlareConfig;
    /** Black holes' jets. */
    ionJets?: IonJetConfig;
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
    /** A shower's rocks start the match at least this far from the central body. */
    spawnMinDistanceFromCentralBody: number;
    respawn?: boolean;
    /** How the asteroids are laid out: one of `layouts`, or "random" to roll one per match by weight. */
    layout?: AsteroidLayout | 'random';
    layouts?: AsteroidLayouts;
  };
  variety?: {
    centralBodyRadiusMultiplier?: Range;
    massExponent?: number;
    nebulaPalettes?: number;
    centralBodyTypes?: CentralBodyType[];
  };
  /** The hazard levels picked on the menu (low, normal, high): each one's multiplier on the arena's hazards (see src/hazard-level.ts). */
  hazardMultipliers?: Partial<Record<'low' | 'normal' | 'high', number>>;
  collisions: { restitution: number; damagePerSpeed: number; minDamageSpeed: number; asteroidDamagePerImpulse?: number };
  roasts?: RoastsConfig;
  combat: { friendlyFire?: boolean; projectileArmTime: number; repeatsPerSecond?: number; secondaryRepeatsPerSecond?: number; heldRestartSeconds?: number };
  match: { startPositions: StartPosition[]; startOrbiting?: boolean; endDelay: number };
  ai: {
    aimErrorDegrees: Degrees;
    reactionTime: number;
    centralBodySafetyMargin: number;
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
    showShipGauges?: boolean;
    /** Seconds the player ring takes to close in onto each ship at the start of a duel; 0 turns it off. */
    startHighlightSeconds?: number;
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
  /** Lines for crashing into the central body / an asteroid. {ship}, {body} and {speed} are filled in. */
  centralBody?: string[];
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
