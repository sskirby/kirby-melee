// Helpers for reading a ship's abilities.

import type { Ability, AbilityType, ShipConfig, Slot } from '../types.ts';

export const SLOTS: readonly Slot[] = ['primary', 'secondary'];

/** The ship's first ability of `type` (primary before secondary), typed as that ability. */
export function abilityOfType<T extends AbilityType>(cfg: Pick<ShipConfig, Slot>, type: T): Extract<Ability, { type: T }> | undefined {
  for (const slot of SLOTS) {
    const ab = cfg[slot];
    if (ab?.type === type) return ab as Extract<Ability, { type: T }>;
  }
  return undefined;
}
