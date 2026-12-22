// The pixel math behind the procedural planet and nebula textures: plain
// numbers in, RGBA pixel arrays out, with no DOM or WebGL. That lets it run
// in Web Workers (src/texture-worker.ts), several textures at once and off
// the main thread, so making a match's sky never freezes the page.
// src/textures.ts turns the pixels into three.js textures.

import { Color } from 'three';
import { makeRng } from './util.ts';
import type { Theme } from './theme.ts';
import type { Color as ColorString } from './types.ts';
import { skinPixels, type SkinKind, type SkinPixels } from './surfacegen.ts';
import { platingPixels, type PlatingKind, type PlatingPixels } from './plating.ts';
import { rockPixels, type RockPixels, type RockSpec } from './rockgen.ts';
import { FULL_TURN } from './angles.ts';
import { clamp01 } from './curves.ts';

/** Seeded noise: noise() in [-1, 1], fbm() a fractal sum of it. */
export interface Noise {
  noise(x: number, y: number, z: number): number;
  fbm(x: number, y: number, z: number, octaves?: number, lacunarity?: number, gain?: number): number;
}

// ---------------------------------------------------------------- noise

/** Seeded 3D value noise with smooth interpolation, plus fractal sums. */
export function makeNoise(seed = 1): Noise {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) vals[i] = rng() * 2 - 1;
  // Written out by hand (no helper calls or closures): the sky and planet
  // textures call this millions of times while the page loads. Same
  // arithmetic, in the same order, as fade(t) = t³(t(6t - 15) + 10) and
  // lerp(a, b, t) = a + (b - a)t, so the textures come out identical.
  function noise(x: number, y: number, z: number) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const X = xi & 255, Y = yi & 255, Z = zi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
    const a0 = perm[X] + Y, a1 = perm[X + 1] + Y;
    const b00 = perm[a0] + Z, b10 = perm[a1] + Z, b01 = perm[a0 + 1] + Z, b11 = perm[a1 + 1] + Z;
    const v000 = vals[perm[b00]], v100 = vals[perm[b10]], v010 = vals[perm[b01]], v110 = vals[perm[b11]];
    const v001 = vals[perm[b00 + 1]], v101 = vals[perm[b10 + 1]], v011 = vals[perm[b01 + 1]], v111 = vals[perm[b11 + 1]];
    const x00 = v000 + (v100 - v000) * u, x10 = v010 + (v110 - v010) * u;
    const x01 = v001 + (v101 - v001) * u, x11 = v011 + (v111 - v011) * u;
    const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
    return y0 + (y1 - y0) * w;
  }
  function fbm(x: number, y: number, z: number, octaves = 5, lacunarity = 2.03, gain = 0.5) {
    let sum = 0, amp = 0.5, f = 1;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise(x * f, y * f, z * f);
      f *= lacunarity;
      amp *= gain;
    }
    return sum;
  }
  return { noise, fbm };
}

// ---------------------------------------------------------------- helpers

type RGB = [number, number, number];
const hex = (c: ColorString) => new Color(c);
export const mix = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }, t: number): RGB => [a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t];
export const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };


// ---------------------------------------------------------------- planet

/** Planet texture size: equirectangular, twice as wide as tall. */
export const PLANET_W = 1024, PLANET_H = 512;

/**
 * Rows y0..y1 of a planet's textures, as RGBA pixels (row y0 first):
 * surface color, cloud layer (null without clouds) and lava glow (null unless magma).
 */
export interface PlanetPixels { y0: number; y1: number; surface: Uint8ClampedArray; clouds: Uint8ClampedArray | null; glow: Uint8ClampedArray | null }

/**
 * Equirectangular planet surface. Each pixel samples noise at its point on
 * the unit sphere, so the left/right edges and the poles join seamlessly.
 *
 * spec: { look, colors, clouds, land, glow, seed }
 *   look   terran (oceans, continents, ice caps), water (mostly ocean, a few
 *          islands), ice (cracked glaciers), magma (dark crust, glowing lava
 *          rivers and seas) or gas (banded giant with storms, no surface)
 *   colors [low, mid, high, accent]: ocean/land/highland/ice, glacier shades,
 *          basalt/crust/lava/hot lava, or the gas bands and storm color
 *   clouds 0-1 cloud cover (0 = no cloud layer)
 *   land   shifts the coastline (terran and water)
 *   iceCaps sine of the latitude where polar ice starts (terran and water; 1 = none)
 * Rows y0..y1 only (default: all), so several workers can share one planet.
 */
export function planetPixels(spec: Partial<Theme['centralBody']>, seed = spec.seed ?? 42, y0 = 0, y1 = PLANET_H): PlanetPixels {
  const W = PLANET_W, H = PLANET_H;
  const look = spec.look ?? 'terran';
  const colors = spec.colors ?? ['#3366aa', '#448855', '#ccbb88', '#ffffff'];
  const { fbm } = makeNoise(seed);
  const c0 = hex(colors[0]), c1 = hex(colors[1] ?? colors[0]), c2 = hex(colors[2] ?? colors[1]), c3 = hex(colors[3] ?? '#ffffff');
  const deep = c0.clone().multiplyScalar(0.45);
  const shallow = c0.clone().lerp(new Color('#7fd8e8'), 0.35);
  const beach = c2.clone().lerp(new Color('#ffffff'), 0.2);
  const crack = c0.clone().multiplyScalar(0.55);
  const cloudAmount = spec.clouds ?? 0.75;
  const land = spec.land ?? (look === 'water' ? -0.3 : 0.02);
  const iceCaps = spec.iceCaps ?? 0.72;

  // A few big storms on gas giants: latitude, longitude, size.
  const srng = makeRng(seed + 3);
  const storms = look === 'gas' ? Array.from({ length: 1 + Math.floor(srng() * 3) }, () => {
    const lat = (srng() - 0.5) * 1.6, lon = srng() * FULL_TURN;
    return { x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.sin(lon), size: 0.12 + srng() * 0.16 };
  }) : [];
  const bands = 5 + srng() * 5;

  const size = W * (y1 - y0) * 4;
  const surface = new Uint8ClampedArray(size);
  const clouds = cloudAmount > 0 ? new Uint8ClampedArray(size) : null;
  const glow = look === 'magma' ? new Uint8ClampedArray(size) : null;
  const cn = makeNoise(seed + 7);
  const C = (c: RGB) => ({ r: c[0], g: c[1], b: c[2] });

  for (let y = y0; y < y1; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W) * FULL_TURN;
      const px = cl * Math.cos(lon), py = sl, pz = cl * Math.sin(lon);
      const i = ((y - y0) * W + x) * 4;
      let c: RGB, e: RGB | null = null;
      if (look === 'gas') {
        // Latitude bands, bent by turbulence, with finer streaks and a few oval storms.
        const warp = fbm(px * 2, py * 5, pz * 2, 4) * 0.35;
        const b1 = 0.5 + 0.5 * Math.sin((py * bands + warp * 3) * Math.PI);
        const b2 = 0.5 + 0.5 * Math.sin((py * bands * 2.7 + warp * 5 + 1.3) * Math.PI);
        const streak = fbm(px * 3, py * 24 + warp * 6, pz * 3, 4) * 0.5;
        c = mix(c0, c1, b1);
        c = mix(C(c), c2, smooth(0.55, 1, b2) * 0.6);
        const shade = 0.9 + streak * 0.5;
        c = [c[0] * shade, c[1] * shade, c[2] * shade];
        for (const st of storms) {
          // Stretch storms along the bands; swirl them with noise.
          const dx = px - st.x, dy = (py - st.y) * 2.2, dz = pz - st.z;
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / st.size + fbm(px * 8, py * 8, pz * 8, 3) * 0.4;
          if (d < 1.2) {
            const ring = smooth(1.2, 0.85, d) * (1 - smooth(0.85, 0.55, d) * 0.5);
            c = mix(C(c), c3, ring * 0.8);
            c = mix(C(c), c2, smooth(0.5, 0, d) * 0.7);
          }
        }
      } else {
        const wx = fbm(px * 1.5 + 11, py * 1.5, pz * 1.5, 3) * 0.6;
        const h = fbm(px * 2.2 + wx, py * 2.2 + wx, pz * 2.2 - wx, 6);
        const detail = fbm(px * 9, py * 9, pz * 9, 3) * 0.5;
        if (look === 'ice') {
          // Glacier shades by height, a web of dark cracks, bright snowfields.
          c = mix(c0, c1, smooth(-0.35, 0.15, h));
          c = mix(C(c), c2, smooth(0.0, 0.35, h + detail * 0.4));
          const r = Math.abs(fbm(px * 4 + wx, py * 4, pz * 4 - wx, 4));
          c = mix(C(c), crack, (1 - smooth(0.0, 0.03, r)) * 0.75);
          c = mix(C(c), c3, smooth(0.6, 0.85, Math.abs(sl) + detail * 0.3));
        } else if (look === 'magma') {
          // Cooled crust, cut by glowing rivers along noise ridges and pooling in the lowlands.
          const crust = mix(c0, c1, smooth(-0.2, 0.35, h + detail * 0.4));
          const r = Math.abs(fbm(px * 3 + wx, py * 3 - wx, pz * 3, 5));
          const river = 1 - smooth(0.0, 0.025, r);
          const sea = smooth(-0.27, -0.36, h);
          const lava = Math.min(1, Math.max(river * (0.7 + detail), sea));
          const heat = smooth(0.5, 1.2, lava + detail * 0.4);
          const hot = mix(c2, c3, heat);
          c = mix(C(crust), C(hot), lava * 0.85);
          e = [hot[0] * lava, hot[1] * lava, hot[2] * lava];
        } else {
          // terran and water: oceans, beaches, land, highlands and ice caps.
          const hh = h + land;
          if (hh < 0) {
            // Depth shading follows the sea floor, so ocean worlds aren't all abyss.
            c = mix(deep, shallow, smooth(-0.35, 0, hh - land * 0.7));
          } else if (hh < 0.025) {
            c = mix(beach, c1, smooth(0, 0.025, hh));
          } else {
            c = mix(c1, c2, smooth(0.04, 0.28, hh + detail * 0.3));
            const shade = 0.85 + detail * 0.5;
            c = [c[0] * shade, c[1] * shade, c[2] * shade];
          }
          // Ice caps with ragged edges, and snow on the highest peaks.
          const iceAmt = Math.max(smooth(iceCaps, iceCaps + 0.08, Math.abs(sl) + fbm(px * 4, py * 4, pz * 4, 3) * 0.12), hh > 0.3 ? smooth(0.3, 0.38, hh) : 0);
          c = mix(C(c), c3, iceAmt);
        }
      }
      surface[i] = c[0] * 255; surface[i + 1] = c[1] * 255; surface[i + 2] = c[2] * 255; surface[i + 3] = 255;
      if (glow && e) { glow[i] = e[0] * 255; glow[i + 1] = e[1] * 255; glow[i + 2] = e[2] * 255; glow[i + 3] = 255; }

      if (clouds) {
        // Clouds: stretched along latitude bands like weather systems.
        const cw = cn.fbm(px * 2 + 3, py * 5, pz * 2, 3) * 1.2;
        const cv = cn.fbm(px * 3 + cw, py * 6, pz * 3 - cw, 5);
        const a = smooth(0.1 + Math.max(0, 0.75 - cloudAmount) * 0.3, 0.38, cv) * Math.min(1, cloudAmount);
        clouds[i] = clouds[i + 1] = clouds[i + 2] = 255;
        clouds[i + 3] = a * 255;
      }
    }
  }
  return { y0, y1, surface, clouds, glow };
}

// ---------------------------------------------------------------- nebulas

/** Cloud density (0-1) and color position (0-1) of a nebula at texture point (u, v). */
function nebulaSample(fbm: Noise['fbm'], u: number, v: number, seed: number): [number, number] {
  // Fade out toward the edges so the plane has no visible border.
  const dx = u - 0.5, dy = v - 0.5;
  const edge = 1 - smooth(0.25, 0.5, Math.sqrt(dx * dx + dy * dy));
  const warp = fbm(u * 3, v * 3, seed, 3) * 1.5;
  const n = fbm(u * 2.5 + warp, v * 2.5 - warp, seed * 0.37, 6);
  const filaments = Math.abs(fbm(u * 6 + warp, v * 6, seed + 1, 4));
  const density = Math.max(0, smooth(-0.05, 0.45, n) * 0.85 + (0.12 - filaments) * 1.4) * edge;
  return [density, clamp01(n * 1.6 + 0.5)];
}

/**
 * How much cloud a nebula seed makes, as a fraction of the brightest seeds
 * (some seeds come out almost empty). Cheap: samples a coarse grid.
 */
export function nebulaFullness(seed: number, grid = 40): number {
  const { fbm } = makeNoise(seed);
  let sum = 0;
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) sum += nebulaSample(fbm, (x + 0.5) / grid, (y + 0.5) / grid, seed)[0];
  return sum / (grid * grid) / 0.12; // ~0.12 mean density is a rich, full cloud
}

/** Wispy colored nebula clouds with transparent gaps, for additive blending: size x size RGBA pixels. */
export function nebulaPixels(palette: ColorString[], seed = 3, size = 512): Uint8ClampedArray {
  const { fbm } = makeNoise(seed);
  const data = new Uint8ClampedArray(size * size * 4);
  const cols = palette.map(hex);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [density, t] = nebulaSample(fbm, x / size, y / size, seed);
      const k = t * (cols.length - 1);
      const i0 = Math.floor(k), i1 = Math.min(cols.length - 1, i0 + 1);
      const col = mix(cols[i0], cols[i1], k - i0);
      const i = (y * size + x) * 4;
      data[i] = col[0] * 255 * density;
      data[i + 1] = col[1] * 255 * density;
      data[i + 2] = col[2] * 255 * density;
      data[i + 3] = 255;
    }
  }
  return data;
}

// ---------------------------------------------------------------- jobs

/** One texture (or part of one) to make. */
export type TextureJob =
  | { kind: 'planet'; spec: Partial<Theme['centralBody']>; seed: number; y0: number; y1: number }
  | { kind: 'nebula'; palette: ColorString[]; seed: number; size: number }
  | { kind: 'plating'; plating: PlatingKind }
  | { kind: 'skin'; skin: SkinKind }
  | { kind: 'rock'; rock: RockSpec };

/** What a job makes: a planet's rows, a hull surface's maps, a rock, or one texture's pixels. */
export type JobResult<J extends TextureJob> = J extends { kind: 'planet' } ? PlanetPixels : J extends { kind: 'plating' } ? PlatingPixels : J extends { kind: 'skin' } ? SkinPixels : J extends { kind: 'rock' } ? RockPixels : Uint8ClampedArray;
type AnyResult = PlanetPixels | PlatingPixels | SkinPixels | RockPixels | Uint8ClampedArray;

/** Messages to and from src/texture-worker.ts. */
export interface JobRequest { id: number; job: TextureJob }
export type JobReply = { id: number; result: AnyResult } | { id: number; error: string };

/** Make a texture's pixels (src/texture-worker.ts calls this; so does src/texture-jobs.ts without workers). */
export function runHere(job: TextureJob): AnyResult {
  switch (job.kind) {
    case 'planet': return planetPixels(job.spec, job.seed, job.y0, job.y1);
    case 'nebula': return nebulaPixels(job.palette, job.seed, job.size);
    case 'plating': return platingPixels(job.plating);
    case 'skin': return skinPixels(job.skin);
    case 'rock': return rockPixels(job.rock);
  }
}

/** The buffers in a job's result, to hand over to the other thread instead of copying. */
export function resultBuffers(result: AnyResult): ArrayBuffer[] {
  const arrays = result instanceof Uint8ClampedArray ? [result] : Object.values(result).filter((v) => v instanceof Uint8ClampedArray || v instanceof Float32Array);
  return arrays.map((a) => a.buffer as ArrayBuffer);
}
