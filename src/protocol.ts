// The messages two browsers send each other in online play (see net.ts for the
// connection and lockstep, online.ts for the session around a match).
//
// What we send is typed exactly. What we receive is a Received: the other
// browser could send anything, so its fields are `unknown` until checked, and
// the type checker won't let unchecked values through.

import type { WorldState } from './netstate.ts';
import type { TweakFiles } from './types.ts';

/** Bumped whenever the messages below change, so old and new builds refuse to play each other. */
export const PROTOCOL_VERSION = 6; // 2: team battles; 3: random ship; 4: the host sends its config tweaks to the guest; 5: third-wave zones and walls in snapshots; 6: shared pause

export type MatchMode = 'duel' | 'team';

/** Lockstep, during a match (net.ts). */
export type LockstepMessage =
  /** Packed inputs `b` for ticks t, t+1...; `at` is the sender's current tick. */
  | { type: 'in'; t: number; b: number[]; at: number }
  /** Host: the world's fingerprint at tick t. */
  | { type: 'hash'; t: number; h: number }
  /** Guest: our worlds differ, send me yours. */
  | { type: 'resync' }
  /** Host: the world at tick n, and whether the match is paused. */
  | { type: 'snap'; n: number; s: WorldState; p: boolean };

/** The session around matches (online.ts). */
export type SessionMessage =
  /** First thing each side says: protocol version and a hash of its game and ship config. */
  | { type: 'hello'; v: number; config: string }
  /** Host: its config tweaks, when the hashes differ, for the guest to play with. */
  | { type: 'tweaks'; files: TweakFiles; configVersion: number; config: string }
  | { type: 'ping'; ts: number }
  | { type: 'pong'; ts: number }
  /** A player's choice in the picker. */
  | { type: 'pick'; ship: string; ready: boolean; budget: number; team: string[] }
  /** Host: both are ready, start this match. */
  | { type: 'start'; seed: number; mode: MatchMode; ships: string[]; teams: string[][] | null; delayTicks: number }
  /** Host: the menu switched between duel and team battle. */
  | { type: 'mode'; mode: MatchMode }
  /** Host, team battles: how duel k ended. */
  | { type: 'duel'; k: number; crew: number[]; energy: (number | null)[] }
  /** Team battles: ready for the duel after duel k. */
  | { type: 'next'; k: number }
  | { type: 'bye' }
  /** A host turning away a third player. */
  | { type: 'full' };

export type NetMessage = LockstepMessage | SessionMessage;

/** A message as it arrives: a known type, every other field unchecked. */
export type Received = NetMessage extends infer M ? M extends NetMessage
  ? { type: M['type'] } & { [K in Exclude<keyof M, 'type'>]?: unknown }
  : never : never;

const TYPES = new Set<string>(['in', 'hash', 'resync', 'snap', 'hello', 'tweaks', 'ping', 'pong', 'pick', 'start', 'mode', 'duel', 'next', 'bye', 'full'] satisfies NetMessage['type'][]);

/** Is this data from the other browser a message we know? */
export function isReceived(data: unknown): data is Received {
  return typeof data === 'object' && data !== null && !Array.isArray(data) && TYPES.has((data as { type?: unknown }).type as string);
}

/** A whole number. */
export const isInt = (v: unknown): v is number => Number.isInteger(v);
/** A finite number. */
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
