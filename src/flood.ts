// How many messages the other browser may send. Answering one can be real work (a
// start builds a world, a resync sends one back), so a page that sent them without
// end would freeze this one. No game comes near the allowance.

import type { NetMessage } from './protocol.ts';

type MessageType = NetMessage['type'];

/** Saved up at most, and earned back each second. */
const ALLOWANCE = 200;
const PER_SECOND = 40;

/** What a message costs, if not 1. Those sent every frame, or that take next to nothing to read, are free. */
const COST: Partial<Record<MessageType, number>> = {
  in: 0, feed: 0, hash: 0, ping: 0.1, pong: 0.1,
  snap: 0, // Lockstep limits the time they take
  view: 0.2, pick: 0.5, // many a second while keys are held in the picker
  resync: 2,
  start: 10, match: 10, tweaks: 10,
};

/** The allowance of one connection. */
export class FloodGuard {
  #left = ALLOWANCE;
  #at = -Infinity;

  /** A message of this type came at `now` (milliseconds). False if that is more than any game would send. */
  allows(type: MessageType, now: number): boolean {
    this.#left = Math.min(ALLOWANCE, this.#left + ((now - this.#at) / 1000) * PER_SECOND);
    this.#at = now;
    this.#left -= COST[type] ?? 1;
    return this.#left >= 0;
  }
}
