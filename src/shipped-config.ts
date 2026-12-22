// The config files as this build of the game shipped with them, for a mod whose copy of config/ leaves
// out a file or a setting the game needs. The game plays with the files it fetches (loadConfig in
// src/config.ts): these are only read, each as a script of its own, when something is missing there.

import type { ConfigFileKind } from './schema.ts';
import type { Json } from './types.ts';

const FILES: Partial<Record<ConfigFileKind, () => Promise<{ default: Json }>>> = {
  game: () => import('../config/game.json', { with: { type: 'json' } }),
  controls: () => import('../config/controls.json', { with: { type: 'json' } }),
  net: () => import('../config/net.json', { with: { type: 'json' } }),
  sound: () => import('../config/sound.json', { with: { type: 'json' } }),
  teams: () => import('../config/teams.json', { with: { type: 'json' } }),
};

/** The file of this kind that the game shipped with, or undefined for a kind that has none of its own (a ship, or the list of them). */
export async function shippedFile(kind: ConfigFileKind): Promise<Json> {
  return structuredClone((await FILES[kind]?.())?.default);
}
