// Field effects: things that fill an area of space rather than fly through it.
//
//  - wellView:  a gravity well (Singularity Charge). A black event horizon with a
//    white-hot photon ring, inside a spinning spiral accretion disc that fades
//    out into faint streaks of infalling matter.
//  - stormView: a psionic storm. Churning, domain-warped clouds with a crackling
//    rim, lit from inside by lightning that strikes somewhere new every moment.
//  - Pulses:    expanding area blasts (Deflector Pulse, Shutdown Field, Effector),
//    each with its own look: a hexagonal shield ripple, an EMP that throws arcs
//    of lightning, or rings of turning glyphs.
//
// All of these are flat, camera-facing planes with small shaders, drawn
// additively in over-bright colors so the bloom pass makes them glow. Each view
// has `update(time, life)`, where life runs 0..1 from creation to the end.

import * as THREE from 'three';
import { makeRng, type Rng } from '../util.ts';
import { boltGeometry, boltMaterial } from './lightning.ts';
import type { PulseLook } from '../types.ts';
import { FULL_TURN } from '../angles.ts';
import { rampUp, rampDown, drain } from '../curves.ts';

/** Value noise and fbm, shared by the shaders below. */
const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
`;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

function shader(fragment: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.AdditiveBlending): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: fragment,
    transparent: true, depthWrite: false, blending,
  });
}

export interface FieldView {
  obj: THREE.Object3D;
  /** time: seconds since the match began; life: 0 at creation, 1 at the end. */
  update: (time: number, life: number) => void;
  dispose: () => void;
}

function disposeAll(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
}

// ------------------------------------------------------------------ well

/** How far out the well's glow reaches, as a share of its pull radius. */
const WELL_EXTENT = 0.48;
/** Event horizon radius in world units. */
const HORIZON = 15;

const WELL_DISC = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float horizon; uniform float fade;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    // Inner matter orbits faster (roughly Keplerian), so the arms wind up.
    float swirl = th + time * 1.6 / (r + 0.12);
    float arms = 0.5 + 0.5 * sin(3.0 * swirl + 4.0 * log(r + 0.02));
    float grain = fbm(vec2(swirl * 2.0, r * 14.0 - time * 0.8));
    float disc = smoothstep(horizon * 1.05, horizon * 1.6, r) * pow(1.0 - smoothstep(horizon, 0.62, r), 1.6);
    float streaks = smoothstep(0.55, 0.95, grain) * (1.0 - smoothstep(0.35, 1.0, r)) * 0.6;
    float lum = disc * (0.08 + 1.1 * arms * arms * grain) + streaks * 0.5;
    // The photon ring: a thin white-hot circle hugging the horizon, brighter on one side (Doppler beaming).
    float ring = exp(-pow((r - horizon * 1.15) / (horizon * 0.08), 2.0)) * (1.1 + 0.6 * sin(th - time * 3.0));
    vec3 hotc = mix(color, vec3(1.0, 0.92, 1.0), 0.5 * smoothstep(0.4, 0.12, r));
    vec3 c = hotc * lum * 1.1 + vec3(1.0, 0.96, 1.0) * ring * 1.4;
    gl_FragColor = vec4(c * fade, 1.0);
  }
`;

const WELL_SHADOW = /* glsl */ `
  uniform float horizon; uniform float fade;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    // Pitch black inside the horizon, with a soft dark halo where light bends away.
    float a = 1.0 - smoothstep(horizon * 0.95, horizon * 2.6, r);
    a = max(a, (1.0 - smoothstep(horizon, horizon * 1.05, r)));
    gl_FragColor = vec4(0.0, 0.0, 0.0, a * 0.92 * fade);
  }
`;

export function wellView(color: THREE.ColorRepresentation, radius: number): FieldView {
  const extent = radius * WELL_EXTENT;
  const horizon = { value: HORIZON / extent };
  const fade = { value: 0 };
  const time = { value: 0 };
  const g = new THREE.Group();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader(WELL_SHADOW, { horizon, fade }, THREE.NormalBlending));
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shader(WELL_DISC, { color: { value: new THREE.Color(color) }, time, horizon, fade }));
  shadow.renderOrder = 1;
  disc.renderOrder = 2;
  g.add(shadow, disc);
  g.scale.setScalar(extent);
  g.position.z = 1;
  return {
    obj: g,
    update(t, life) {
      time.value = t;
      // Opens fast, holds, then the disc spins down and the hole shrinks away.
      const open = rampUp(life, 0.06), close = rampUp(1 - life, 0.08);
      fade.value = Math.min(open, close);
      const s = Math.min(1, 0.35 + 0.65 * open) * (0.4 + 0.6 * close);
      g.scale.setScalar(extent * s);
    },
    dispose: () => disposeAll(g),
  };
}

// ------------------------------------------------------------------ storm

const STORM = /* glsl */ `
  uniform vec3 color; uniform float time; uniform float fade; uniform float flash; uniform vec2 flashAt; uniform float seed;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    vec2 p = vUv * 2.2 + seed;
    // Domain warping makes the clouds roll and curl instead of sliding.
    vec2 q = vec2(fbm(p + time * 0.25), fbm(p + vec2(5.2, 1.3) - time * 0.2));
    float n = fbm(p + 2.5 * q + vec2(time * 0.15, -time * 0.1));
    float body = smoothstep(0.38, 0.85, n) * (1.0 - smoothstep(0.75, 1.0, r));
    // A crackling rim, broken up along its length.
    float th = atan(vUv.y, vUv.x);
    float crack = fbm(vec2(th * 6.0, time * 4.0));
    float rim = exp(-pow((r - 0.95) / 0.035, 2.0)) * (0.35 + 1.2 * smoothstep(0.45, 0.75, crack));
    // Lightning lights up the clouds around where it struck.
    float lit = flash * exp(-dot(vUv - flashAt, vUv - flashAt) * 6.0);
    vec3 deep = color * 0.55;
    vec3 c = deep * (0.25 + body * 1.4) * (1.0 - smoothstep(0.85, 1.0, r))
           + mix(color, vec3(1.0), 0.5) * body * lit * 2.5
           + mix(color, vec3(1.0), 0.3) * rim * 2.2;
    gl_FragColor = vec4(c * fade, 1.0);
  }
`;

interface Bolt { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; t: number; life: number }

export function stormView(color: THREE.ColorRepresentation, radius: number, seed: number): FieldView {
  const rng: Rng = makeRng(seed * 977 + 3);
  const u = {
    color: { value: new THREE.Color(color) }, time: { value: 0 }, fade: { value: 0 },
    flash: { value: 0 }, flashAt: { value: new THREE.Vector2() }, seed: { value: (seed % 97) * 1.37 },
  };
  const g = new THREE.Group();
  const cloud = new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(STORM, u));
  g.add(cloud);
  const boltColor = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55);
  const bolts: Bolt[] = [];
  let last = 0, flash = 0;
  g.position.z = 1;

  function strike(): void {
    // From somewhere in the storm to somewhere else, sometimes out to the rim.
    const a0 = rng() * FULL_TURN, d0 = radius * Math.sqrt(rng()) * 0.8;
    const a1 = a0 + (rng() - 0.5) * 2.5, d1 = radius * (0.3 + 0.65 * rng());
    const from: [number, number] = [Math.cos(a0) * d0, Math.sin(a0) * d0];
    const to: [number, number] = [Math.cos(a1) * d1, Math.sin(a1) * d1];
    const mesh = new THREE.Mesh(boltGeometry(rng, from, to, { width: 3 + rng() * 2, branch: 0.2 }), boltMaterial(boltColor, 3.2));
    mesh.position.z = 2;
    g.add(mesh);
    bolts.push({ mesh, t: 0, life: 0.07 + rng() * 0.1 });
    flash = 1;
    u.flashAt.value.set((from[0] + to[0]) / (2 * radius), (from[1] + to[1]) / (2 * radius));
  }

  return {
    obj: g,
    update(t, life) {
      const dt = Math.max(0, Math.min(0.1, t - last));
      last = t;
      u.time.value = t;
      const open = rampUp(life, 0.08), close = rampUp(1 - life, 0.12);
      u.fade.value = Math.min(open, close);
      g.scale.setScalar(0.5 + 0.5 * Math.min(open, 1) * (0.6 + 0.4 * close));
      if (close > 0.3 && rng() < dt * 18) strike();
      flash = drain(flash, dt * 9);
      u.flash.value = flash * u.fade.value;
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.t += dt;
        b.mesh.material.opacity = rampDown(b.t, b.life) * (0.6 + 0.4 * rng());
        if (b.t >= b.life) { g.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose(); bolts.splice(i, 1); }
      }
    },
    dispose: () => disposeAll(g),
  };
}

// ------------------------------------------------------------------ pulses

const PULSE = /* glsl */ `
  uniform vec3 color; uniform float k; uniform float time; uniform int look;
  varying vec2 vUv;
  ${NOISE}
  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  }
  float hexEdge(vec2 p) {
    // Distance to the nearest edge of a hexagonal tiling.
    vec2 r = vec2(1.0, 1.7320508), h = r * 0.5;
    vec2 a = mod(p, r) - h, b = mod(p - h, r) - h;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    return 0.5 - hexDist(g);
  }
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float th = atan(vUv.y, vUv.x);
    float front = k;                       // where the wave has reached
    float fadeOut = 1.0 - smoothstep(0.55, 1.0, k);
    float edge = exp(-pow((r - front) / 0.03, 2.0));
    float wake = smoothstep(front - 0.35, front, r) * step(r, front);   // the band just behind the front
    vec3 c = vec3(0.0);
    if (look == 0) {
      // Deflector: a ripple of hexagonal shield cells riding behind the front.
      float cells = smoothstep(0.08, 0.0, hexEdge(vUv * 9.0));
      c = color * (edge * 2.6 + wake * (0.12 + cells * 1.3));
    } else if (look == 1) {
      // EMP: a ragged, flickering front with static crawling behind it.
      float jitter = (fbm(vec2(th * 8.0, time * 20.0)) - 0.5) * 0.06;
      float e2 = exp(-pow((r - front - jitter) / 0.025, 2.0));
      float stat = smoothstep(0.62, 0.9, noise(vec2(th * 40.0, r * 40.0 - time * 30.0)));
      c = mix(color, vec3(1.0), 0.25) * (e2 * 2.2 + wake * (0.05 + stat * 0.7));
    } else if (look == 2) {
      // Glyphs: three ripples of dashed, counter-turning rings.
      float sum = 0.0;
      for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float rr = front - fi * 0.14;
        float band = exp(-pow((r - rr) / 0.022, 2.0)) * step(0.0, rr);
        float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
        float dash = step(0.45, fract(th * (10.0 + fi * 4.0) / 6.2831853 + dir * time * 0.6));
        sum += band * (0.4 + dash) * (1.0 - fi * 0.25);
      }
      c = color * (sum * 2.2 + wake * 0.12);
    } else {
      c = color * (edge * 2.4 + wake * 0.15);
    }
    // A brief flash of light at the source as it fires.
    c += mix(color, vec3(1.0), 0.6) * exp(-r * r * 30.0) * (1.0 - smoothstep(0.0, 0.2, k)) * 0.9;
    gl_FragColor = vec4(c * fadeOut, 1.0);
  }
`;

const LOOKS: Record<PulseLook, number> = { deflector: 0, emp: 1, glyphs: 2, plain: 3 };

interface Pulse { obj: THREE.Group; u: { k: THREE.IUniform<number>; time: THREE.IUniform<number> }; t: number; duration: number; bolts: Bolt[]; look: PulseLook; x: number; y: number; radius: number; color: THREE.Color }

/** Expanding area blasts. Add `root` to the scene; call update(dt) every frame. */
export class Pulses {
  root: THREE.Group;
  list: Pulse[] = [];
  rng: Rng = makeRng(4242);
  time = 0;

  constructor(parent: THREE.Object3D) {
    this.root = new THREE.Group();
    parent.add(this.root);
  }

  spawn(x: number, y: number, radius: number, color: THREE.ColorRepresentation, look: PulseLook): void {
    const c = new THREE.Color(color);
    const u = { color: { value: c }, k: { value: 0 }, time: { value: this.time }, look: { value: LOOKS[look] } };
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(new THREE.PlaneGeometry(2 * radius, 2 * radius), shader(PULSE, u)));
    obj.position.set(x, y, 4);
    this.root.add(obj);
    this.list.push({ obj, u, t: 0, duration: look === 'glyphs' ? 0.7 : 0.5, bolts: [], look, x, y, radius, color: c });
  }

  update(dt: number): void {
    this.time += dt;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      const k = rampUp(p.t, p.duration);
      // Fast at first, easing out as it spreads.
      p.u.k.value = 1 - Math.pow(1 - k, 2.2);
      p.u.time.value = this.time;
      if (p.look === 'emp' && k < 0.6 && this.rng() < 0.75) this.arc(p);
      for (let j = p.bolts.length - 1; j >= 0; j--) {
        const b = p.bolts[j];
        b.t += dt;
        b.mesh.material.opacity = rampDown(b.t, b.life);
        if (b.t >= b.life) { p.obj.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh.material.dispose(); p.bolts.splice(j, 1); }
      }
      if (k >= 1) { this.root.remove(p.obj); disposeAll(p.obj); this.list.splice(i, 1); }
    }
  }

  /** An EMP arc from near the center out to the wave front. */
  arc(p: Pulse): void {
    const a = this.rng() * FULL_TURN;
    const reach = p.radius * Math.max(0.15, p.u.k.value);
    const from: [number, number] = [Math.cos(a) * reach * 0.1, Math.sin(a) * reach * 0.1];
    const to: [number, number] = [Math.cos(a + (this.rng() - 0.5) * 0.6) * reach, Math.sin(a + (this.rng() - 0.5) * 0.6) * reach];
    const mesh = new THREE.Mesh(boltGeometry(this.rng, from, to, { width: 2.4, jag: 0.28, branch: 0.2 }), boltMaterial(p.color.clone().lerp(new THREE.Color('#ffffff'), 0.5), 3));
    mesh.position.z = 1;
    p.obj.add(mesh);
    p.bolts.push({ mesh, t: 0, life: 0.08 + this.rng() * 0.06 });
  }

  clear(): void {
    for (const p of this.list) { this.root.remove(p.obj); disposeAll(p.obj); }
    this.list = [];
  }
}
