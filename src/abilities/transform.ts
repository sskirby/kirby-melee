// Ships that switch between two modes.

import { defineAbility, MULTIPLIER_FIELDS } from './kind.ts';
import type { AbilityBase, NonNegative, Positive } from '../types.ts';
import type { StatMultipliers } from './buff.ts';

export interface TransformAbility extends AbilityBase, StatMultipliers {
  type: 'transform';
  modes: [string, string];
  damageMultiplier: NonNegative;
  lifetimeMultiplier: Positive;
}

export const transform = defineAbility<TransformAbility>({
  type: 'transform',
  doc: 'Flips between two modes on each press. The second mode multiplies thrust, top speed, turning, and the other ability\'s damage and how long its shots last.',
  defaults: { energyCost: 4, modes: ['Fighter', 'Guardian'], thrustMultiplier: 1, maxSpeedMultiplier: 1, turnMultiplier: 1, damageMultiplier: 1, lifetimeMultiplier: 1, color: '#ffffff' },
  fields: {
    turnMultiplier: MULTIPLIER_FIELDS.turnMultiplier,
    thrustMultiplier: MULTIPLIER_FIELDS.thrustMultiplier,
    maxSpeedMultiplier: MULTIPLIER_FIELDS.maxSpeedMultiplier,
    damageMultiplier: MULTIPLIER_FIELDS.damageMultiplier,
    lifetimeMultiplier: { doc: 'Multiplies the `lifetime` of the shots the ship fires in the second mode, and so how far they fly.', label: 'Shot range ×' },
    modes: { doc: 'The names of the two modes: [first, second].', card: (m) => [['Modes', m.join(' / ')]] },
  },
});
