// Ships that switch between two modes.

import type { Degrees } from '../angles.ts';
import { defineAbility, MULTIPLIER_FIELDS } from './kind.ts';
import type { AbilityBase, Count, NonNegative, Positive } from '../types.ts';
import type { StatMultipliers } from './buff.ts';

/** A shield on one side of the hull in the second mode: `middle` is where its middle is, counterclockwise from the nose, and `arc` how far it goes round. */
export interface SideShieldConfig {
  /** @minimum 1 */
  soaks: Count;
  middle: Degrees;
  arc: Degrees;
}

export interface TransformAbility extends AbilityBase, StatMultipliers {
  type: 'transform';
  modes: [string, string];
  damageMultiplier: NonNegative;
  lifetimeMultiplier: Positive;
  sideShield?: SideShieldConfig;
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
    sideShield: {
      doc: 'A shield on one side of the ship in the second mode: { soaks, middle, arc }. It soaks up that much damage from what hits it there, with whatever else a hit it soaks up whole would do, and is whole again each time the ship changes to that mode. `middle` and `arc` are in degrees: where its middle is, counterclockwise from the nose, and how far round the ship it goes. Blasts, lightning that leaps on to the ship, fire and crashes get round it. Leave out for none.',
      card: (p) => (p ? [['Side shield soaks', p.soaks]] : []),
    },
  },
});
