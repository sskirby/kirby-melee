import { clamp01 } from './curves.ts';
// How far a beam reaches sideways from its line. The renderer draws a beam this
// wide and the simulation hurts what it touches, so what you see is what hits.
// No three.js here: the simulation imports it too.

/** The whipping tendril (look "tendril"): a tapering ribbon that writhes in a wave pinned at both ends. */
export const TENDRIL = {
  /** Ribbon half-width at the ship, in beam widths; it tapers to 40% of that at the tip. */
  glow: 2.6,
  /** Sideways wave: amplitude is waveShare of the beam's length, at most waveMax. */
  waveShare: 0.08,
  waveMax: 16,
} as const;

/** Half-width of a tendril's ribbon `s` units along a beam `len` long (before the wave). */
export function tendrilRibbon(width: number, s: number, len: number): number {
  return width * TENDRIL.glow * (1.25 - 0.75 * clamp01(s / len));
}

/** How far a tendril of this length swings sideways at its middle. */
export function tendrilWave(len: number): number {
  return Math.min(TENDRIL.waveMax, len * TENDRIL.waveShare);
}

/**
 * How far to each side of its line a beam reaches `s` units along, for a beam
 * `len` long: 0 for a plain beam (a thin line), the whole swept band for a tendril.
 */
export function beamReach(look: string | undefined, width: number, s: number, len: number): number {
  if (look !== 'tendril') return 0;
  const k = clamp01(s / len);
  return tendrilRibbon(width, s, len) + tendrilWave(len) * Math.sin(Math.PI * k);
}
