// Small shader kit for ability effects: flat effect planes (a fragment body
// drawn on a quad, in -1..1 coordinates) and materials for copies of a ship's
// hull (holograms, dissolves, glowing shells).

import * as THREE from 'three';
import { FBM_ROUND, SQ } from './glsl.ts';
import { markShared } from '../dispose.ts';
import type { ShipModel } from '../models.ts';
import type { Color } from '../types.ts';

/** Value noise and fbm, shared by every effect shader. */
const NOISE = /* glsl */ `
${SQ}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}
${FBM_ROUND}
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0, 4, 2), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
`;

export interface FxUniforms {
  [name: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uK: THREE.IUniform<number>;
  uAlpha: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
}

export type FxMaterial = THREE.ShaderMaterial & { uniforms: FxUniforms };
export type FxMesh = THREE.Mesh<THREE.BufferGeometry, FxMaterial>;

/** A color pushed above 1.0 so the bloom pass picks it up. */
export const hot = (c: THREE.ColorRepresentation, k = 2.5) => new THREE.Color(c).multiplyScalar(k);

function uniforms(color: Color, extra: Record<string, THREE.IUniform> = {}): FxUniforms {
  return { uTime: { value: 0 }, uK: { value: 0 }, uAlpha: { value: 1 }, uColor: { value: hot(color, 1) }, ...extra };
}

const quad = markShared(new THREE.PlaneGeometry(2, 2));

/**
 * A flat quad whose fragment `body` sets `vec4 c` (rgb, a) from `p` (-1..1),
 * uTime, uK (0..1 progress) and uColor. Drawn additively; uAlpha scales it all.
 */
export function plane(body: string, color: Color, extra: Record<string, THREE.IUniform> = {}): FxMesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: uniforms(color, extra),
    vertexShader: /* glsl */ `varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha; uniform vec3 uColor;
      ${Object.keys(extra).map((k) => `uniform ${glslType(extra[k].value)} ${k};`).join('\n')}
      varying vec2 vP;
      ${NOISE}
      void main() {
        vec2 p = vP; float r = length(p), a = atan(p.y, p.x);
        vec4 c = vec4(0.0);
        ${body}
        gl_FragColor = vec4(c.rgb * c.a * uAlpha, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }) as FxMaterial;
  return new THREE.Mesh(quad, mat);
}

function glslType(v: unknown): string {
  if (typeof v === 'number') return 'float';
  if (v instanceof THREE.Color || v instanceof THREE.Vector3) return 'vec3';
  if (v instanceof THREE.Vector2) return 'vec2';
  throw new Error('fx: unsupported uniform');
}

/**
 * Materials for copies of a hull. Every kind gets the view-space normal (`n`),
 * a fresnel term (`f`, 1 at the silhouette), the mesh-local position (`q`) and
 * the usual uniforms, and sets `vec4 c`.
 */
const HULL_BODIES = {
  /** A flickering hologram: rim light, scan lines and a little static. */
  holo: `
    float scan = 0.55 + 0.45 * sin(gl_FragCoord.y * 1.4 - uTime * 30.0);
    float flick = 0.75 + 0.25 * noise(vec2(uTime * 40.0, q.x * 3.0));
    c = vec4(uColor * (0.8 + 1.6 * sq(f)), (0.6 + 0.4 * f) * scan * flick);`,
  /** Burns away (uK 0 -> 1) along noise, edges glowing. */
  dissolve: `
    float nz = fbm(q.xy * 7.0 + q.z * 3.0);
    float edge = nz - uK * 1.15 + 0.08;
    if (edge < 0.0) discard;
    float rim = 1.0 - smoothstep(0.0, 0.1, edge);
    c = vec4(uColor * (rim * 3.0 + 0.25 + f), rim + 0.15 + 0.4 * f);`,
  /** A plain rim-lit shell, brighter at the silhouette. */
  shell: `c = vec4(uColor * (0.5 + 2.5 * pow(f, 1.5)), 0.2 + 0.8 * f);`,
  /** Struck: the whole hull lit, a little brighter at the silhouette. */
  hit: `c = vec4(uColor * (0.5 + 0.6 * f), 1.0);`,
  /** A rim-lit shell with rainbow bands running over it. */
  rainbow: `c = vec4(hue(fract(q.x * 1.5 + q.y + uTime * 1.5)) * (0.6 + 2.4 * f), 0.3 + 0.7 * f);`,
  /** Frost creeping over the hull (uK 0 -> 1 = bare -> covered): pale facets, glinting. */
  frost: `
    float nz = fbm(q.xy * 9.0 + q.z * 4.0);
    float cover = smoothstep(0.0, 0.12, uK * 1.25 - nz);
    float facet = 1.0 - smoothstep(0.0, 0.12, abs(fract(nz * 7.0) - 0.5));
    float glint = pow(noise(q.xy * 45.0 + floor(uTime * 6.0) * 7.0), 14.0) * 5.0;
    vec3 ice = mix(uColor * 0.8, vec3(1.6), facet * 0.4 + glint * 0.4);
    c = vec4(ice * (0.35 + 1.1 * f), cover * (0.12 + 0.55 * facet + 0.35 * f + glint));`,
  /** Power out: dim static bands rolling over the hull, the whole thing stuttering. */
  static: `
    float row = floor(q.y * 18.0 + q.x * 3.0);
    float band = step(0.62, noise(vec2(row, floor(uTime * 14.0))));
    float snow = noise(q.xy * 70.0 + vec2(uTime * 90.0, uTime * 37.0));
    float stutter = 0.35 + 0.65 * step(0.35, noise(vec2(uTime * 11.0, 3.7)));
    c = vec4(uColor * (0.6 + 1.8 * f), (0.12 + 0.8 * band * snow + 0.45 * f) * stutter);`,
} as const;
export type HullLook = keyof typeof HULL_BODIES;

export function hullMaterial(kind: HullLook, color: Color): FxMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms(color),
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vQ;
      void main() {
        vQ = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha; uniform vec3 uColor;
      varying vec3 vN, vV, vQ;
      ${NOISE}
      void main() {
        vec3 n = normalize(vN), q = vQ;
        float f = max(0.0, 1.0 - abs(dot(n, normalize(vV)))); // (rounding can put the dot above 1)
        vec4 c = vec4(0.0);
        ${HULL_BODIES[kind]}
        gl_FragColor = vec4(c.rgb * c.a * uAlpha, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }) as FxMaterial;
}

/** Mark the parts of a model that copies of its hull leave out (flames, the old shield). */
export function markUncopied(model: ShipModel): void {
  for (const f of model.flames) f.userData.fxSkip = true;
  model.shield.userData.fxSkip = true;
}

/** Lay `mat` over the hull itself: a slightly bigger copy of each of its meshes, on that mesh, so it follows the hull's animation. */
export function coverHull(model: ShipModel, mat: FxMaterial): THREE.Mesh[] {
  markUncopied(model);
  const targets: THREE.Mesh[] = [];
  model.body.traverse((o) => { if (o instanceof THREE.Mesh && !o.userData.fxSkip) targets.push(o); });
  return targets.map((t) => {
    const m = new THREE.Mesh(t.geometry, mat);
    m.userData.fxSkip = true;
    m.scale.setScalar(1.04);
    t.add(m);
    return m;
  });
}

/** A shield sphere: a hex lattice seen from above, a bright rim and a sweeping pulse. */
export function shieldMaterial(color: Color): FxMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms(color, { uHit: { value: 0 } }),
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vQ;
      void main() {
        vQ = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uK, uAlpha, uHit; uniform vec3 uColor;
      varying vec3 vN, vV, vQ;
      ${NOISE}
      // Distance from the centre of the hex cell p is in: 0 at the centre, 0.5 on its edge.
      float hexDist(vec2 p) {
        const vec2 s = vec2(1.0, 1.7320508);
        vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
        vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
        vec2 g = dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw;
        vec2 a = abs(g);
        return max(dot(a, s * 0.5), a.x);
      }
      void main() {
        float f = max(0.0, 1.0 - abs(dot(normalize(vN), normalize(vV))));
        vec2 hp = vQ.xy * 3.2;
        float line = smoothstep(0.43, 0.49, hexDist(hp));
        float sweep = pow(0.5 + 0.5 * sin(length(vQ.xy) * 7.0 - uTime * 6.0), 8.0);
        // Now and then a cell lights up, like a glyph flaring on the barrier.
        float cell = step(0.9, hash(floor(hp * 1.0 + floor(uTime * 5.0))));
        float a = 0.025 + line * (0.12 + 0.55 * sweep) + 0.8 * pow(f, 3.0) + 0.05 * cell * (1.0 - line) + uHit * 0.5;
        gl_FragColor = vec4(uColor * a * uAlpha * (1.0 + uHit), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }) as FxMaterial;
}
