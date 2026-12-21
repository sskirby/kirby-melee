// Small pieces shared by the simulation's systems (src/sim/*.ts).

import type { Radians } from '../angles.ts';
import type { BeamAbility, DroneType, Input, ProjectileAbility, TeleportAbility } from '../types.ts';
import type { Asteroid, Drone, CentralBody, Projectile, Ship, ShotSpec } from '../entities.ts';

export const EMPTY_INPUT: Readonly<Input> = Object.freeze({ thrust: false, left: false, right: false, primary: false, secondary: false });
export const TRAIL_STEP = 0.05; // seconds between the position samples a rewind jumps back to
export const LATCHING = new Set<DroneType>(['leech', 'swarmer', 'boarder']); // drones that go for the hull itself


/** How a shot is launched (see spawnProjectile). */
export interface ShotLaunch {
  x: number;
  y: number;
  angle: Radians;
  ab: ShotSpec;
  ability?: ProjectileAbility;
  speed?: number;
  vx?: number;
  vy?: number;
  size?: number;
  damage?: number;
  mult?: number;
  theta?: Radians;
  noFriendly?: boolean;
}

/** What fireBeam needs: a beam ability, or a held channel beam. */
export type BeamSpec = Pick<BeamAbility, 'range' | 'damage' | 'color'> & Partial<Omit<BeamAbility, 'type'>>;

/** Where a jump goes (a jump drive, or an improbable jump). */
export type JumpSpec = Pick<TeleportAbility, 'destination' | 'color'> & Partial<Omit<TeleportAbility, 'type'>>;

/**
 * Anything a beam can stop on or hurt: enemy ships and drones (both hurt by
 * `damage`), asteroids, shots it can shoot down, and the central body, which only blocks it.
 */
export type BeamTarget = CentralBody | Ship | Drone | Asteroid | Projectile;

export const isCloaked = (t: { kind: string } & Partial<Pick<Ship, 'cloak'>>) => t.kind === 'ship' && (t.cloak ?? 0) > 0;
