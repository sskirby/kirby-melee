// A light-hearted line for the end-of-round caption when a ship's own piloting
// killed it: the fatal blow was flying into the central body or an asteroid, fast.
// The lines live in config/game.json under "roasts", so mods can add their own.

import type { World } from './sim.ts';
import type { RoastsConfig } from './types.ts';
import { makeRng } from './util.ts';

/** Used for any part of game.json's "roasts" that is missing. */
export const ROAST_DEFAULTS: Required<RoastsConfig> = {
  enabled: true,
  topSpeedFraction: 0.5,
  centralBody: ['{ship} tried to land on {body} at {speed} km/s. {body} said no.'],
  asteroid: ['{ship} lost a fight with a rock. The rock didn\'t even try.'],
};

/**
 * One roast per ship of this world that died crashing at `topSpeedFraction`
 * of its own top speed or more,
 * in player order. The line is picked from the world's seed, so both players
 * of an online match read the same one.
 */
export function roasts(world: World, cfg: RoastsConfig | undefined): string[] {
  const c = { ...ROAST_DEFAULTS, ...cfg };
  if (!c.enabled) return [];
  const out: string[] = [];
  world.ships.forEach((s, i) => {
    const crash = s.crashedInto;
    if (s.alive || !crash || crash.speed < c.topSpeedFraction * s.cfg.maxSpeed) return;
    const lines = c[crash.what];
    if (!lines?.length) return;
    const rng = makeRng((world.seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0);
    const line = lines[Math.floor(rng() * lines.length)];
    out.push(line
      .replaceAll('{ship}', s.cfg.name)
      .replaceAll('{body}', world.theme.centralBody.name)
      .replaceAll('{speed}', String(Math.round(crash.speed))));
  });
  return out;
}
