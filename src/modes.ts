// The ways to play, as the menu lists them.
import type { MatchMode } from './protocol.ts';

/** A gauntlet (src/gauntlet.ts) is for one player at this keyboard: never online. A melee is only online. */
export type Mode = MatchMode | 'gauntlet';

export const MODES: readonly Mode[] = ['duel', 'team', 'melee', 'gauntlet'];

export const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v);
