// The ways to play, as the menu lists them.
import type { MatchMode } from './protocol.ts';

/** A gauntlet (src/gauntlet.ts) and a campaign (src/campaign.ts) are played against the computer at this keyboard, a gauntlet by one player or two: never online. */
export type Mode = MatchMode | 'gauntlet' | 'campaign';

export const MODES: readonly Mode[] = ['duel', 'team', 'melee', 'gauntlet', 'campaign'];

export const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v);

/** For one player, who meets only computers. */
export const isSolo = (mode: Mode): mode is Exclude<Mode, MatchMode> => mode === 'gauntlet' || mode === 'campaign';
