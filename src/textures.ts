// Procedural textures: planet surface and clouds (seamless, sampled on the
// sphere in 3D so there are no seams or pinched poles), nebulas, galaxies and
// soft particle sprites. Planet and sky textures are made at the start of each
// match, from that match's theme (src/theme.ts).

import * as THREE from 'three';
import { makeRng } from './util.ts';
import type { Theme } from './theme.ts';
import type { Color } from './types.ts';

/** A canvas's 2D context (which a canvas always has). */
export function context2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas context');
  return ctx;
}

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
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  function noise(x: number, y: number, z: number) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const X = xi & 255, Y = yi & 255, Z = zi & 255;
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const h = (a: number, b: number, c: number) => vals[perm[perm[perm[X + a] + Y + b] + Z + c]];
    return lerp(
      lerp(lerp(h(0, 0, 0), h(1, 0, 0), u), lerp(h(0, 1, 0), h(1, 1, 0), u), v),
      lerp(lerp(h(0, 0, 1), h(1, 0, 1), u), lerp(h(0, 1, 1), h(1, 1, 1), u), v),
      w,
    );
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

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

type RGB = [number, number, number];
const hex = (c: THREE.ColorRepresentation) => new THREE.Color(c);
const mix = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }, t: number): RGB => [a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t];
const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- planet

/** A planet's textures: surface color, cloud layer (or null), lava glow (or null). */
export interface PlanetTextures { surface: THREE.CanvasTexture; clouds: THREE.CanvasTexture | null; emissive: THREE.CanvasTexture | null }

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
 * Returns { surface, clouds (or null), emissive (lava glow, or null) }.
 */
export function planetTextures(spec: Partial<Theme['planet']>, seed = spec.seed ?? 42): PlanetTextures {
  const W = 1024, H = 512;
  const look = spec.look ?? 'terran';
  const colors = spec.colors ?? ['#3366aa', '#448855', '#ccbb88', '#ffffff'];
  const { fbm } = makeNoise(seed);
  const c0 = hex(colors[0]), c1 = hex(colors[1] ?? colors[0]), c2 = hex(colors[2] ?? colors[1]), c3 = hex(colors[3] ?? '#ffffff');
  const deep = c0.clone().multiplyScalar(0.45);
  const shallow = c0.clone().lerp(new THREE.Color('#7fd8e8'), 0.35);
  const beach = c2.clone().lerp(new THREE.Color('#ffffff'), 0.2);
  const crack = c0.clone().multiplyScalar(0.55);
  const cloudAmount = spec.clouds ?? 0.75;
  const land = spec.land ?? (look === 'water' ? -0.3 : 0.02);
  const iceCaps = spec.iceCaps ?? 0.72;

  // A few big storms on gas giants: latitude, longitude, size.
  const srng = makeRng(seed + 3);
  const storms = look === 'gas' ? Array.from({ length: 1 + Math.floor(srng() * 3) }, () => {
    const lat = (srng() - 0.5) * 1.6, lon = srng() * Math.PI * 2;
    return { x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.sin(lon), size: 0.12 + srng() * 0.16 };
  }) : [];
  const bands = 5 + srng() * 5;

  const surf = canvas(W, H), cloud = canvas(W, H), glow = look === 'magma' ? canvas(W, H) : null;
  const sctx = context2d(surf), cctx = context2d(cloud), gctx = glow ? context2d(glow) : null;
  const simg = sctx.createImageData(W, H), cimg = cctx.createImageData(W, H), gimg = gctx?.createImageData(W, H);
  const cn = makeNoise(seed + 7);
  const C = (c: RGB) => ({ r: c[0], g: c[1], b: c[2] });

  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W) * Math.PI * 2;
      const px = cl * Math.cos(lon), py = sl, pz = cl * Math.sin(lon);
      const i = (y * W + x) * 4;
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
      simg.data[i] = c[0] * 255; simg.data[i + 1] = c[1] * 255; simg.data[i + 2] = c[2] * 255; simg.data[i + 3] = 255;
      if (gimg && e) { gimg.data[i] = e[0] * 255; gimg.data[i + 1] = e[1] * 255; gimg.data[i + 2] = e[2] * 255; gimg.data[i + 3] = 255; }

      if (cloudAmount > 0) {
        // Clouds: stretched along latitude bands like weather systems.
        const cw = cn.fbm(px * 2 + 3, py * 5, pz * 2, 3) * 1.2;
        const cv = cn.fbm(px * 3 + cw, py * 6, pz * 3 - cw, 5);
        const a = smooth(0.1 + Math.max(0, 0.75 - cloudAmount) * 0.3, 0.38, cv) * Math.min(1, cloudAmount);
        cimg.data[i] = cimg.data[i + 1] = cimg.data[i + 2] = 255;
        cimg.data[i + 3] = a * 255;
      }
    }
  }
  sctx.putImageData(simg, 0, 0);
  if (gimg && gctx) gctx.putImageData(gimg, 0, 0);
  if (cloudAmount > 0) cctx.putImageData(cimg, 0, 0);
  return { surface: toTexture(surf), clouds: cloudAmount > 0 ? toTexture(cloud) : null, emissive: glow ? toTexture(glow) : null };
}

/**
 * Atmosphere glow. `halo` is drawn on the back faces of a slightly larger
 * sphere and fades outward from the planet's edge; the front version adds a
 * thin haze on the planet's limb.
 */
export function atmosphereMaterial(color: Color, { halo = false, strength = 1, power = 3, shell = 1.15 } = {}): THREE.ShaderMaterial {
  const inner = Math.sqrt(1 - 1 / (shell * shell)); // |dot| at the planet's silhouette
  return new THREE.ShaderMaterial({
    uniforms: { glowColor: { value: new THREE.Color(color) }, strength: { value: strength }, power: { value: power }, inner: { value: inner } },
    vertexShader: `
      varying vec3 vNormal; varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: halo ? `
      uniform vec3 glowColor; uniform float strength; uniform float power; uniform float inner;
      varying vec3 vNormal; varying vec3 vView;
      void main() {
        float d = -dot(normalize(vNormal), normalize(vView));
        float a = pow(clamp(d / inner, 0.0, 1.0), power) * strength;
        gl_FragColor = vec4(glowColor * a, a);
      }` : `
      uniform vec3 glowColor; uniform float strength; uniform float power;
      varying vec3 vNormal; varying vec3 vView;
      void main() {
        // Clamp: interpolated normals can make the dot product slightly exceed 1,
        // and pow() of a negative number is NaN on some GPUs (Apple/Metal). A
        // single NaN pixel gets smeared across the screen by the bloom pass,
        // which showed up as whole frames flickering to black.
        float rim = clamp(1.0 - dot(normalize(vNormal), normalize(vView)), 0.0, 1.0);
        float a = pow(rim, power) * strength;
        gl_FragColor = vec4(glowColor * a, a);
      }`,
    side: halo ? THREE.BackSide : THREE.FrontSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------- space

/** Cloud density (0-1) and color position (0-1) of a nebula at texture point (u, v). */
function nebulaSample(fbm: Noise['fbm'], u: number, v: number, seed: number): [number, number] {
  // Fade out toward the edges so the plane has no visible border.
  const dx = u - 0.5, dy = v - 0.5;
  const edge = 1 - smooth(0.25, 0.5, Math.sqrt(dx * dx + dy * dy));
  const warp = fbm(u * 3, v * 3, seed, 3) * 1.5;
  const n = fbm(u * 2.5 + warp, v * 2.5 - warp, seed * 0.37, 6);
  const filaments = Math.abs(fbm(u * 6 + warp, v * 6, seed + 1, 4));
  const density = Math.max(0, smooth(-0.05, 0.45, n) * 0.85 + (0.12 - filaments) * 1.4) * edge;
  return [density, Math.min(1, Math.max(0, n * 1.6 + 0.5))];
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

/** Wispy colored nebula clouds with transparent gaps, for additive blending. */
export function nebulaTexture(palette: Color[], seed = 3, size = 512): THREE.CanvasTexture {
  const { fbm } = makeNoise(seed);
  const c = canvas(size, size);
  const ctx = context2d(c);
  const img = ctx.createImageData(size, size);
  const cols = palette.map(hex);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [density, t] = nebulaSample(fbm, x / size, y / size, seed);
      const k = t * (cols.length - 1);
      const i0 = Math.floor(k), i1 = Math.min(cols.length - 1, i0 + 1);
      const col = mix(cols[i0], cols[i1], k - i0);
      const i = (y * size + x) * 4;
      img.data[i] = col[0] * 255 * density;
      img.data[i + 1] = col[1] * 255 * density;
      img.data[i + 2] = col[2] * 255 * density;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c);
}

export const GALAXY_TYPES = ['spiral', 'barred', 'elliptical', 'edgeOn', 'irregular', 'ring', 'lenticular'] as const;
export type GalaxyType = (typeof GALAXY_TYPES)[number];

/**
 * A distant galaxy, drawn face-on into a square texture (the renderer tilts it).
 * type: one of GALAXY_TYPES.
 */
export function galaxyTexture(seed = 1, tint: Color = '#bcd4ff', type: GalaxyType = 'spiral', size = 256): THREE.CanvasTexture {
  const rng = makeRng(seed);
  const c = canvas(size, size);
  const ctx = context2d(c);
  const cx = size / 2;
  const col = hex(tint);
  const rgba = (r: number, g: number, b: number, a: number) => `rgba(${Math.round(255 * Math.min(1, r))},${Math.round(255 * Math.min(1, g))},${Math.round(255 * Math.min(1, b))},${a})`;
  // Older stars are warm, star-forming regions are blue-white.
  const starColor = (t: number, a: number) => rgba(col.r + (1 - t) * 0.4, col.g + (1 - t) * 0.25, col.b + t * 0.1, a);
  const dot = (x: number, y: number, r: number, style: string) => { ctx.fillStyle = style; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const glow = (x: number, y: number, r: number, inner: string, a: number, sx = 1, sy = 1, rot = 0) => {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(sx, sy);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, inner.replace('A', String(a)));
    g.addColorStop(0.35, inner.replace('A', String(a * 0.35)));
    g.addColorStop(1, inner.replace('A', '0'));
    ctx.fillStyle = g;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  };
  const warmCore = 'rgba(255,236,200,A)';
  const tinted = `rgba(${Math.round(col.r * 255)},${Math.round(col.g * 255)},${Math.round(col.b * 255)},A)`;
  const blueKnot = 'rgba(170,200,255,A)';

  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';

  const spiralArms = (arms: number, twist: number, spread: number, count: number, barLen = 0) => {
    for (let i = 0; i < count; i++) {
      const arm = i % arms;
      const t = Math.pow(rng(), 0.75);
      const r = barLen + t * (cx * 0.9 - barLen);
      const a = (arm / arms) * Math.PI * 2 + t * twist * Math.PI + (rng() - 0.5) * spread * (0.4 + t);
      dot(cx + Math.cos(a) * r, cx + Math.sin(a) * r, rng() < 0.03 ? 2.2 : 1.1, starColor(t, (1 - t) * 0.18 + 0.06));
      // Bright blue star-forming knots along the arms.
      if (rng() < 0.012) glow(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 5 + rng() * 5, blueKnot, 0.35);
    }
  };

  switch (type) {
    case 'barred': {
      const bar = cx * (0.22 + rng() * 0.12);
      spiralArms(2, 1.6 + rng() * 0.8, 0.6, 2600, bar);
      glow(cx, cx, bar * 1.25, warmCore, 0.6, 1, 0.28, rng() * 0);
      glow(cx, cx, cx * 0.18, warmCore, 0.95);
      break;
    }
    case 'elliptical': {
      // A smooth, featureless egg of old stars.
      const e = 0.55 + rng() * 0.4;
      glow(cx, cx, cx * 0.95, warmCore, 0.5, 1, e);
      glow(cx, cx, cx * 0.45, warmCore, 0.7, 1, e);
      glow(cx, cx, cx * 0.12, 'rgba(255,248,230,A)', 1);
      break;
    }
    case 'lenticular': {
      // Big bulge and a faint smooth disk, no arms.
      glow(cx, cx, cx * 0.95, tinted, 0.35, 1, 1);
      glow(cx, cx, cx * 0.4, warmCore, 0.85);
      glow(cx, cx, cx * 0.1, 'rgba(255,250,235,A)', 1);
      break;
    }
    case 'edgeOn': {
      // A thin disk seen from the side, with a dark dust lane through the middle.
      glow(cx, cx, cx * 0.95, tinted, 0.6, 1, 0.09);
      glow(cx, cx, cx * 0.7, warmCore, 0.5, 1, 0.07);
      glow(cx, cx, cx * 0.22, warmCore, 0.9, 1, 0.6);
      for (let i = 0; i < 500; i++) {
        const x = cx + (rng() - 0.5) * size * 0.85 * Math.sqrt(rng());
        dot(x, cx + (rng() - 0.5) * 10, 0.9, starColor(0.5, 0.15));
      }
      ctx.globalCompositeOperation = 'source-over';
      glow(cx, cx, cx * 0.85, 'rgba(0,0,0,A)', 0.75, 1, 0.015);
      ctx.globalCompositeOperation = 'lighter';
      break;
    }
    case 'irregular': {
      // Clumpy, lopsided, blue: a dwarf galaxy full of young stars.
      const blobs = 5 + Math.floor(rng() * 5);
      const ox = (rng() - 0.5) * cx * 0.4, oy = (rng() - 0.5) * cx * 0.4;
      for (let i = 0; i < blobs; i++) {
        glow(cx + ox * i / blobs + (rng() - 0.5) * cx, cx + oy * i / blobs + (rng() - 0.5) * cx * 0.8, cx * (0.15 + rng() * 0.3), i % 2 ? blueKnot : tinted, 0.35, 1, 0.6 + rng() * 0.6, rng() * 3);
      }
      for (let i = 0; i < 700; i++) {
        const a = rng() * Math.PI * 2, r = cx * 0.7 * Math.sqrt(rng()) * (0.7 + 0.3 * Math.sin(a * 3 + seed));
        dot(cx + ox * 0.5 + Math.cos(a) * r, cx + oy * 0.5 + Math.sin(a) * r * 0.8, 1, starColor(rng(), 0.2));
      }
      break;
    }
    case 'ring': {
      // A bright core inside a clean ring of young stars, with a gap between.
      const rr = cx * (0.55 + rng() * 0.2);
      for (let i = 0; i < 1800; i++) {
        const a = rng() * Math.PI * 2, r = rr + (rng() - 0.5) * cx * 0.12;
        dot(cx + Math.cos(a) * r, cx + Math.sin(a) * r, 1.1, rgba(0.7, 0.8, 1, 0.12));
      }
      glow(cx, cx, cx * 0.25, warmCore, 0.95);
      break;
    }
    default: { // spiral
      const arms = 2 + Math.floor(rng() * 3);
      spiralArms(arms, 1.8 + rng() * 2, 0.5 + rng() * 0.5, 2600);
      glow(cx, cx, cx * 0.3, warmCore, 0.9);
    }
  }
  glow(cx, cx, cx, tinted, 0.12);
  return toTexture(c);
}

/** Soft round glow used for particles and stars. */
export function glowSprite(size = 64): THREE.CanvasTexture {
  const c = canvas(size, size);
  const ctx = context2d(c);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, false);
}
