// Each match's look: which kind of planet, how big (and so how heavy), how many
// asteroids and what they look like, and which nebulas fill the sky. Rolled from
// the match seed with its own generator, so both players of an online match get
// the same arena and the simulation's own random numbers are left alone.
//
// Pure data: no three.js, so the headless simulator can use it too.

import { makeRng, type Rng } from './util.ts';
import type { Color, GameConfig } from './types.ts';

/** One match's planet, asteroids and sky. */
export interface Theme {
  planet: {
    name: string;
    type?: string;
    look: string;
    radius: number;
    mass: number;
    size: number;
    colors: Color[];
    atmosphereColor: Color;
    cloudColor?: Color;
    clouds: number;
    land?: number;
    iceCaps?: number;
    glow?: number;
    rotationSpeed: number;
    seed: number;
  };
  asteroidCount: number;
  asteroidColor: Color;
  /** Indexes into render.nebulaPalettes (null = all of them). */
  background: { seed: number; palettes: number[] | null };
}

const pick = <T>(rng: Rng, list: T[]): T => list[Math.floor(rng() * list.length)];

/**
 * `base` to the power `exponent`, without leaning on `Math.pow`, whose last
 * bit differs from one engine version to the next (Node 22 and Node 26
 * disagree), so the same seed could give two online players planets a hair
 * apart. A multiplication is rounded the same way everywhere, so a whole
 * exponent is multiplied out. Any other exponent is rounded to single
 * precision, which hides a last-bit difference unless the two engines'
 * answers fall either side of a rounding boundary (about one chance in 500
 * million).
 */
export function samePower(base: number, exponent: number): number {
  if (Number.isInteger(exponent) && exponent >= 0 && exponent <= 64) {
    let power = 1;
    for (let i = 0; i < exponent; i++) power *= base;
    return power;
  }
  return Math.fround(Math.pow(base, exponent));
}

/** The planet and asteroids exactly as config/game.json describes them, with no variation. */
export function fixedTheme(game: GameConfig): Theme {
  const p = game.planet;
  return {
    planet: {
      name: p.name, look: p.look ?? 'terran', radius: p.radius, mass: p.mass,
      colors: p.colors, atmosphereColor: p.atmosphereColor, clouds: p.clouds ?? 0.75,
      rotationSpeed: p.rotationSpeed ?? 6, seed: p.seed ?? 42, size: 1,
    },
    asteroidCount: game.asteroids.count,
    asteroidColor: game.asteroids.color ?? '#888888',
    background: { seed: 7, palettes: null },
  };
}

/**
 * Roll a match's look from its seed. With `game.variety` missing or switched
 * off this is just the configured planet and asteroids.
 */
export function rollTheme(game: GameConfig, seed: number): Theme {
  const v = game.variety;
  const base = fixedTheme(game);
  if (!v || v.enabled === false || !v.planetTypes?.length) return base;

  // A separate stream from the simulation's, so turning variety on or off
  // doesn't reshuffle everything else a seed produces.
  const rng = makeRng((seed ^ 0x5bd1e995) >>> 0);
  const types = v.planetTypes;
  const total = types.reduce((sum, t) => sum + (t.weight ?? 1), 0);
  let roll = rng() * total, type = types[types.length - 1];
  for (const t of types) { roll -= t.weight ?? 1; if (roll < 0) { type = t; break; } }

  const [lo, hi] = v.planetSize ?? [1, 1];
  const size = lo + (hi - lo) * rng();
  // Same density at every size: mass grows with volume, so a bigger planet pulls harder.
  const mass = game.planet.mass * samePower(size, v.massExponent ?? 3);

  const [cLo, cHi] = v.asteroidCount ?? [base.asteroidCount, base.asteroidCount];
  const palettes = game.render?.nebulaPalettes ?? [];
  const nPal = Math.min(palettes.length, v.nebulaPalettes ?? 3);
  const order = palettes.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }

  // The atmosphere goes with the palette: same position in its list, wrapping.
  const pal = type.palettes?.length ? Math.floor(rng() * type.palettes.length) : -1;
  const atmos = type.atmosphereColors ?? [];

  return {
    planet: {
      name: type.names?.length ? pick(rng, type.names) : base.planet.name,
      type: type.type,
      look: type.look ?? type.type,
      radius: game.planet.radius * size,
      mass,
      size,
      colors: pal >= 0 ? type.palettes![pal] : base.planet.colors,
      atmosphereColor: atmos.length ? atmos[Math.max(0, pal) % atmos.length] : base.planet.atmosphereColor,
      cloudColor: type.cloudColor ?? '#ffffff',
      clouds: type.clouds ?? 0.75,
      land: type.land,
      iceCaps: type.iceCaps,
      glow: type.glow ?? 0,
      rotationSpeed: type.rotationSpeed ?? base.planet.rotationSpeed,
      seed: Math.floor(rng() * 1e6),
    },
    asteroidCount: cLo + Math.floor(rng() * (cHi - cLo + 1)),
    asteroidColor: type.asteroidColors?.length ? pick(rng, type.asteroidColors) : base.asteroidColor,
    background: { seed: Math.floor(rng() * 1e6), palettes: nPal ? order.slice(0, nPal) : null },
  };
}
