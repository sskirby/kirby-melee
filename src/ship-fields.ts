// What each field of a ship file (config/ships/<id>.json) is for, outside its
// abilities (those are in src/abilities/). Shown in the config editor, and in
// docs/config-reference.md.

import type { ShipConfig } from './types.ts';

/** What a ship file is. */
export const SHIP_ABOUT = 'One ship: how it flies, fights and looks. Any field it leaves out takes its default, but for id and name.';

/** Every top-level ship field must be described: the type checker enforces it. */
export const SHIP_FIELDS: Record<keyof ShipConfig, string> = {
  id: 'The ship\'s id: lowercase letters, digits, _ and -. Must match the file name and its entry in config/ships/index.json.',
  name: 'The name shown in the picker and on the HUD.',
  inspiration: 'The universe and ship that inspired it (shown on the stat card).',
  role: 'A few words on how it fights (shown on the stat card).',
  description: 'A sentence or two for the stat card.',
  score: 'Balance score: team battles fill a budget with these, so a stronger ship should cost more.',
  crew: 'Crew the ship starts with: its hit points. At 0 it explodes.',
  crewMax: 'Most crew it can hold (crew stealing and docking drones refill up to this). Defaults to crew.',
  energy: 'The battery: { max, regenPerSecond }. Abilities spend energy; it is the only thing limiting them.',
  mass: 'Mass, for collisions and for how hard kinetic shots and pulses shove it.',
  radius: 'Collision size. The model is scaled to it.',
  thrust: 'Acceleration under thrust, in units per second². It is more in the central body\'s slingshot zone.',
  maxSpeed: 'Top speed under thrust. Gravity (and thrust in the central body\'s slingshot zone) can take it faster.',
  turnRate: 'Turn rate, in degrees per second.',
  model: 'How it looks: { type (the hull, previewed at /tools/ship-gallery.html), color (hull), accent (trim and glowing details), engine (flames), windows (optional), scale }.',
  ai: 'Settings for the computer pilot: { preferredRange (the distance it tries to fight at) }.',
  primary: 'The first ability: { type, ... }. Its fields depend on its type.',
  secondary: 'The second (special) ability: { type, ... }. Its fields depend on its type.',
};

/** Fields inside the ship's objects, by dotted path. */
export const SHIP_SUBFIELDS: Record<string, string> = {
  'energy.max': 'Battery size.',
  'energy.regenPerSecond': 'Energy regained per second.',
  'model.type': 'Which hull to build (see /tools/ship-gallery.html for every hull).',
  'model.color': 'Hull colour (#hex).',
  'model.accent': 'Trim and glowing details (#hex).',
  'model.engine': 'Engine flames and glow (#hex).',
  'model.windows': 'Lit window colour (#hex), optional.',
  'model.scale': 'Extra size multiplier for the model only (not the collision size).',
  'ai.preferredRange': 'The distance the computer pilot tries to fight at.',
};
