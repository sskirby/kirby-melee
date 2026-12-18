// Cloaking devices.

import { defineAbility } from './kind.ts';
import type { AbilityBase } from '../types.ts';

export interface CloakAbility extends AbilityBase { type: 'cloak'; duration: number; firstShotMultiplier: number }

export const cloak = defineAbility<CloakAbility>({
  type: 'cloak',
  doc: 'Invisible until it attacks, gets hit, presses the key again, or runs out.',
  defaults: { energyCost: 6, duration: 6, firstShotMultiplier: 1, color: '#88ffcc' },
  fields: {
    duration: { doc: 'Seconds it lasts at most.', label: 'Duration', unit: 's' },
    firstShotMultiplier: { doc: 'Damage multiplier for the attack that ends the cloak.', label: 'First shot ×' },
  },
});
