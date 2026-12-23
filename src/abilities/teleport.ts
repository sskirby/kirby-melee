// Jump drives that spool up, then jump.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface TeleportAbility extends AbilityBase {
  type: 'teleport';
  spoolTime: NonNegative;
  minDistanceFromEnemy: NonNegative;
  destination: 'random' | 'behindEnemy';
  behindDistance: NonNegative;
}

export const teleport = defineAbility<TeleportAbility>({
  type: 'teleport',
  doc: 'Spools up a jump drive, then jumps.',
  defaults: { energyCost: 10, spoolTime: 0.5, minDistanceFromEnemy: 500, destination: 'random', behindDistance: 220, color: '#ffffff' },
  fields: {
    spoolTime: { doc: 'Seconds between the key press and the jump. The ship can\'t use abilities meanwhile.', label: 'Spool-up', unit: 's' },
    destination: { doc: '"random" (somewhere at least minDistanceFromEnemy from the enemy) or "behindEnemy" (facing the enemy). Either way the ship keeps its own velocity. "behindEnemy" lands as "random" does if the spot is too near the central body. While the enemy is cloaked, both land anywhere.', label: 'Lands' },
    minDistanceFromEnemy: { doc: 'With destination "random": the least distance from the enemy it lands, unless the enemy is cloaked.' },
    behindDistance: { doc: 'With destination "behindEnemy": how far behind the enemy it lands.' },
  },
});
