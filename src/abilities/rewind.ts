// Going back in time a few seconds.

import { defineAbility } from './kind.ts';
import type { AbilityBase } from '../types.ts';

export interface RewindAbility extends AbilityBase { type: 'rewind'; seconds: number; invulnerableTime: number }

export const rewind = defineAbility<RewindAbility>({
  type: 'rewind',
  doc: 'Puts the ship back where it was a few seconds ago: place, speed and heading.',
  defaults: { energyCost: 10, seconds: 3, invulnerableTime: 0, color: '#ffffff' },
  fields: {
    seconds: { doc: 'How far back in time it goes.', label: 'Rewinds', unit: 's' },
    invulnerableTime: { doc: 'Seconds the ship can\'t be hurt afterwards.', label: 'Invulnerable', unit: 's' },
  },
});
