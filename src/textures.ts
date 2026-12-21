// Procedural textures: planet surface and clouds (seamless, sampled on the
// sphere in 3D so there are no seams or pinched poles), nebulas, galaxies and
// soft particle sprites. Planet and sky textures are made at the start of each
// match, from that match's theme (src/theme.ts). The planet and nebula pixels
// come from src/texgen.ts, made in Web Workers (src/texture-jobs.ts), so those
// two arrive a moment later, as promises.

import * as THREE from 'three';
import { makeRng } from './util.ts';
import { PLANET_W, PLANET_H, type PlanetPixels } from './texgen.ts';
import { runJob, PLANET_BANDS } from './texture-jobs.ts';
import type { Theme } from './theme.ts';
import type { Color } from './types.ts';
import { FULL_TURN } from './angles.ts';

export { makeNoise, nebulaFullness, type Noise } from './texgen.ts';

/** A canvas's 2D context (which a canvas always has). */
export function context2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas context');
  return ctx;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const hex = (c: THREE.ColorRepresentation) => new THREE.Color(c);

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- planet

/** RGBA pixels as a texture. */
function pixelTexture(data: Uint8ClampedArray, w: number, h: number): THREE.CanvasTexture {
  const c = canvas(w, h);
  context2d(c).putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return toTexture(c);
}

/** A planet's textures: surface color, cloud layer (or null), lava glow (or null). */
export interface PlanetTextures { surface: THREE.CanvasTexture; clouds: THREE.CanvasTexture | null; emissive: THREE.CanvasTexture | null }

/**
 * A planet's textures, from its theme's planet `spec` (see planetPixels in
 * src/texgen.ts). The rows are split across the workers and joined here.
 */
export async function planetTextures(spec: Partial<Theme['centralBody']>, seed = spec.seed ?? 42): Promise<PlanetTextures> {
  const parts = await Promise.all(Array.from({ length: PLANET_BANDS }, (_, b) => runJob({
    kind: 'planet', spec, seed, y0: Math.round((b * PLANET_H) / PLANET_BANDS), y1: Math.round(((b + 1) * PLANET_H) / PLANET_BANDS),
  })));
  const join = (layer: (p: PlanetPixels) => Uint8ClampedArray | null): THREE.CanvasTexture | null => {
    if (!layer(parts[0])) return null;
    const all = new Uint8ClampedArray(PLANET_W * PLANET_H * 4);
    for (const p of parts) all.set(layer(p)!, p.y0 * PLANET_W * 4);
    return pixelTexture(all, PLANET_W, PLANET_H);
  };
  return { surface: join((p) => p.surface)!, clouds: join((p) => p.clouds), emissive: join((p) => p.glow) };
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

/** Wispy colored nebula clouds with transparent gaps, for additive blending (see nebulaPixels in src/texgen.ts). */
export async function nebulaTexture(palette: Color[], seed = 3, size = 512): Promise<THREE.CanvasTexture> {
  return pixelTexture(await runJob({ kind: 'nebula', palette, seed, size }), size, size);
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
  const dot = (x: number, y: number, r: number, style: string) => { ctx.fillStyle = style; ctx.beginPath(); ctx.arc(x, y, r, 0, FULL_TURN); ctx.fill(); };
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
      const a = (arm / arms) * FULL_TURN + t * twist * Math.PI + (rng() - 0.5) * spread * (0.4 + t);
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
        const a = rng() * FULL_TURN, r = cx * 0.7 * Math.sqrt(rng()) * (0.7 + 0.3 * Math.sin(a * 3 + seed));
        dot(cx + ox * 0.5 + Math.cos(a) * r, cx + oy * 0.5 + Math.sin(a) * r * 0.8, 1, starColor(rng(), 0.2));
      }
      break;
    }
    case 'ring': {
      // A bright core inside a clean ring of young stars, with a gap between.
      const rr = cx * (0.55 + rng() * 0.2);
      for (let i = 0; i < 1800; i++) {
        const a = rng() * FULL_TURN, r = rr + (rng() - 0.5) * cx * 0.12;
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
