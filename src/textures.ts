// Procedural textures: planet surface and clouds (seamless, sampled on the
// sphere in 3D so there are no seams or pinched poles), the sky's nebulas and
// galaxies, and soft particle sprites. Planet and sky textures are made at the
// start of each match, from that match's theme (src/theme.ts). Their pixels
// come from src/texgen.ts and src/skygen.ts, made in Web Workers
// (src/texture-jobs.ts), so they arrive a moment later, as promises.

import * as THREE from 'three';
import { PLANET_W, PLANET_H, type PlanetPixels } from './texgen.ts';
import { SKY_H, SKY_W, type GalaxySpec, type SkySpec } from './skygen.ts';
import { runBands, runJob } from './texture-jobs.ts';
import type { Theme } from './theme.ts';
import type { Color } from './types.ts';

export { makeNoise, type Noise } from './texgen.ts';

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
  const parts = await runBands(PLANET_H, (y0, y1) => ({ kind: 'planet', spec, seed, y0, y1 }));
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

/** RGBA pixels (bottom row first) as a texture that keeps their colours where alpha is 0, which a canvas would lose. */
function rawTexture(data: Uint8ClampedArray, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(data.buffer as ArrayBuffer), w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The painting of nebulas that fills the sky (see skyPixels in src/skygen.ts for how to blend it). */
export async function skyTexture(sky: SkySpec): Promise<THREE.DataTexture> {
  const all = new Uint8ClampedArray(SKY_W * SKY_H * 4);
  let at = 0;
  for (const part of await runBands(SKY_H, (y0, y1) => ({ kind: 'sky', sky, y0, y1 }))) { all.set(part, at); at += part.length; }
  return rawTexture(all, SKY_W, SKY_H);
}

/** A distant galaxy on black, for additive blending. */
export async function galaxyTexture(galaxy: GalaxySpec): Promise<THREE.DataTexture> {
  const t = rawTexture(await runJob({ kind: 'galaxy', galaxy }), galaxy.size, galaxy.size);
  // Most are drawn smaller than they are made.
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Soft round glow used for particles. */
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
