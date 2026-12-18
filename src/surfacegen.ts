// The surface detail on ship hulls, organic skins and asteroid rock: seamless
// height fields turned into normal maps (and, for plating, a color map). Plain
// numbers in, RGBA pixels out, with no DOM or WebGL, so the texture workers
// (src/texture-jobs.ts) can make them while the menu is up. src/models.ts
// turns them into textures.

import { makeRng } from './util.ts';
import { makeNoise } from './texgen.ts';

/** Plating is PLATING_SIZE pixels square, skins SKIN_SIZE. */
export const PLATING_SIZE = 1024, SKIN_SIZE = 512;

export type SkinKind = 'flesh' | 'chitin' | 'rock' | 'filigree';
export const SKIN_KINDS: SkinKind[] = ['flesh', 'chitin', 'rock', 'filigree'];

/** Hull plating: a color map and a normal map, PLATING_SIZE square. */
export interface PlatingPixels { map: Uint8ClampedArray; normal: Uint8ClampedArray }

/** Turn a seamless height field (0..1, N x N) into a tangent-space normal map (RGBA pixels). */
function normalPixels(h: Float32Array, N: number, strength: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)];
      const dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
      // Canvas rows run down while texture v runs up, hence +dy.
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * N + x) * 4;
      data[i] = (nx / l * 0.5 + 0.5) * 255;
      data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return data;
}


/** Soften a height field with a wrapping 3x3 box blur. */
function blur(h: Float32Array, N: number): Float32Array {
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum += h[((y + j + N) % N) * N + ((x + i + N) % N)];
      out[y * N + x] = sum / 9;
    }
  }
  return out;
}

/** Seamless fractal noise over the unit square (blends four offset copies). */
function tileNoise(seed: number, freq: number, octaves: number, ridged = false): (u: number, v: number) => number {
  const n = makeNoise(seed);
  const f = (x: number, y: number) => {
    let sum = 0, amp = 0.5, k = freq;
    for (let o = 0; o < octaves; o++) {
      const v = n.noise(x * k, y * k, o * 17.3);
      sum += amp * (ridged ? 1 - Math.abs(v) * 2 : v);
      k *= 2; amp *= 0.5;
    }
    return sum;
  };
  return (u: number, v: number) => f(u, v) * (1 - u) * (1 - v) + f(u - 1, v) * u * (1 - v) + f(u, v - 1) * (1 - u) * v + f(u - 1, v - 1) * u * v;
}

/** Hull plating: panels at slightly different heights split by recessed seams,
 *  with raised hatches, rivet rows, vent grilles and access ports. */
export function platingPixels(): PlatingPixels {
  const N = PLATING_SIZE;
  const h = new Float32Array(N * N).fill(0.5);
  const tone = new Float32Array(N * N).fill(0.9);
  const rng = makeRng(1701);
  const rect = (x: number, y: number, w: number, hh: number, height: number, shade: number | null, add = false) => {
    for (let j = Math.max(0, y); j < Math.min(N, y + hh); j++) {
      for (let i = Math.max(0, x); i < Math.min(N, x + w); i++) {
        const k = j * N + i;
        h[k] = add ? h[k] + height : height;
        if (shade !== null) tone[k] = add ? tone[k] * shade : shade;
      }
    }
  };
  const dot = (cx: number, cy: number, r: number, height: number) => {
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const d = Math.hypot(i, j);
      if (d <= r) { const k = ((cy + j + N) % N) * N + ((cx + i + N) % N); h[k] += height * Math.sqrt(1 - (d / r) ** 2); }
    }
  };
  const panel = (x: number, y: number, w: number, hh: number) => {
    const base = 0.45 + rng() * 0.12;
    rect(x, y, w, hh, base, 0.8 + rng() * 0.18);
    const r = rng();
    if (r < 0.3 && w > 60 && hh > 60) {
      // Raised hatch with an inset border.
      const m = 12 + Math.floor(rng() * 10);
      rect(x + m, y + m, w - 2 * m, hh - 2 * m, 0.07, 1.03, true);
      rect(x + m + 6, y + m + 6, w - 2 * m - 12, hh - 2 * m - 12, -0.03, null, true);
    } else if (r < 0.4 && w > 40 && hh > 40 && w * hh < 160 * 160) {
      // Vent grille.
      const vertical = w < hh;
      for (let t = 14; t < (vertical ? hh : w) - 14; t += 14) {
        if (vertical) rect(x + 14, y + t, w - 28, 7, -0.12, 0.7, true);
        else rect(x + t, y + 14, 7, hh - 28, -0.12, 0.7, true);
      }
    } else if (r < 0.5 && w > 50 && hh > 50) {
      // Round access port.
      const cx = x + (w >> 1), cy = y + (hh >> 1), rad = Math.min(w, hh) * 0.28;
      for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) {
        const d = Math.hypot(i, j);
        if (d <= rad) { const k = Math.round(cy + j) * N + Math.round(cx + i); h[k] += d > rad - 4 ? 0.06 : -0.04; tone[k] *= d > rad - 4 ? 1 : 0.85; }
      }
    }
    // Rivets along some edges.
    if (rng() < 0.5) {
      for (let t = 12; t < w - 8; t += 20) { dot(x + t, y + 9, 3, 0.07); dot(x + t, y + hh - 9, 3, 0.07); }
    }
    if (rng() < 0.3) {
      for (let t = 12; t < hh - 8; t += 20) { dot(x + 9, y + t, 3, 0.07); dot(x + w - 9, y + t, 3, 0.07); }
    }
    // Recessed seam around the panel (wrapping, so the tile is seamless).
    rect(x, y, w, 5, 0.2, 0.45);
    rect(x, y, 5, hh, 0.2, 0.45);
  };
  const split = (x: number, y: number, w: number, hh: number, depth: number): void => {
    if (depth > 6 || (depth > 2 && rng() < 0.3) || w < 64 || hh < 64) { panel(x, y, w, hh); return; }
    if (w > hh ? rng() < 0.75 : rng() < 0.25) {
      const s = Math.round(w * (0.3 + rng() * 0.4));
      split(x, y, s, hh, depth + 1); split(x + s, y, w - s, hh, depth + 1);
    } else {
      const s = Math.round(hh * (0.3 + rng() * 0.4));
      split(x, y, w, s, depth + 1); split(x, y + s, w, hh - s, depth + 1);
    }
  };
  split(0, 0, N, N, 0);
  // Grime so big panels aren't one flat shade.
  const grain = tileNoise(9, 24, 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const g = grain(i / N, j / N);
    tone[j * N + i] *= 0.94 + g * 0.12;
  }
  const map = new Uint8ClampedArray(N * N * 4);
  for (let k = 0; k < N * N; k++) {
    const v = Math.max(0, Math.min(255, tone[k] * 255));
    map[k * 4] = map[k * 4 + 1] = map[k * 4 + 2] = v;
    map[k * 4 + 3] = 255;
  }
  return { map, normal: normalPixels(blur(h, N), N, 6) };
}

/** Detail normal maps: `flesh` (wrinkled), `chitin` (ridged shell), `rock`
 *  (pitted, gritty stone) and `filigree` (flowing lines engraved into smooth,
 *  faintly hammered metal, for ornate alien hulls). */
export function skinPixels(kind: SkinKind): Uint8ClampedArray {
  const N = SKIN_SIZE;
  const h = new Float32Array(N * N);
  const fns: Record<SkinKind, () => (u: number, v: number) => number> = {
    flesh: () => { const a = tileNoise(21, 14, 3, true), b = tileNoise(22, 32, 2); return (u, v) => a(u, v) * 0.6 + b(u, v) * 0.4; },
    chitin: () => { const a = tileNoise(33, 10, 3, true), b = tileNoise(34, 32, 2); return (u, v) => Math.pow(Math.max(0, a(u, v)), 3) * 0.8 + b(u, v) * 0.15; },
    // Pits are the inverted ridges of one noise; grit is fine noise on top.
    rock: () => { const a = tileNoise(45, 6, 3), p = tileNoise(46, 12, 2, true), b = tileNoise(47, 48, 2); return (u, v) => a(u, v) * 0.5 - Math.pow(Math.max(0, p(u, v)), 4) * 0.5 + b(u, v) * 0.25; },
    // Grooves follow the zero lines of two smooth noises, so they curve and
    // swirl like engraving. Each noise is divided by its slope to get the
    // distance to its line, so lines keep one width everywhere. A raised lip
    // runs beside each groove and a faint hammered dimple covers the rest.
    filigree: () => {
      const a = tileNoise(58, 3, 2), b = tileNoise(59, 7, 1), d = tileNoise(60, 40, 2), e = 1 / N;
      const dist = (n: (u: number, v: number) => number, u: number, v: number) => {
        const x = n(u, v);
        return Math.abs(x) / (Math.hypot(n(u + e, v) - x, n(u, v + e) - x) / e + 1e-6);
      };
      const line = (x: number, w: number) => Math.exp(-((x / w) ** 2));
      return (u, v) => {
        const x = dist(a, u, v), y = dist(b, u, v);
        return line(x, 0.012) * 0.35 - line(x, 0.004) - line(y, 0.003) * 0.6 + line(y, 0.009) * 0.25 + d(u, v) * 0.03;
      };
    },
  };
  const f = fns[kind]();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = f(i / N, j / N);
  return normalPixels(h, N, { flesh: 3, chitin: 4, rock: 9, filigree: 5 }[kind]);
}
