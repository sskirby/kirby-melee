// Instant turns, such as a 180° flip.

import { degrees, type Degrees } from '../angles.ts';
import { defineAbility } from './kind.ts';
import type { AbilityBase } from '../types.ts';

export interface ManeuverAbility extends AbilityBase { type: 'maneuver'; rotate: Degrees; velocity: 'keep' | 'rotate' | 'stop' }

export const maneuver = defineAbility<ManeuverAbility>({
  type: 'maneuver',
  doc: 'An instant turn, such as a 180° flip.',
  defaults: { energyCost: 2, rotate: degrees(180), velocity: 'keep', color: '#ffffff' },
  fields: {
    rotate: { doc: 'Degrees it turns the ship (counterclockwise).', label: 'Turns', unit: '°' },
    velocity: { doc: '"keep" drifts on as before, "rotate" turns the velocity with the ship (a 180 reverses course), "stop" stops dead.', label: 'Velocity' },
  },
});
