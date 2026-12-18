// Procedural ship meshes. Each ship JSON picks a `model.type` and colors; every
// model points along +X with +Z up (towards the camera) and is built at unit
// size, then scaled to the ship's collision radius.
//
// To add a hull style, add a builder to `builders` and use its name in a ship
// file. A builder gets the ship's `model` block plus a toolkit `k` (materials,
// shapes, lights, greebles) and returns { group, engines, update? }.
// `engines` are [x, y, z, radius] nozzle exits (the flames start there) and the
// optional `update(time)` animates moving parts.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './util.ts';
import { makeNoise, context2d } from './textures.ts';
import { builders2 } from './hulls2.ts';
import { builders3 } from './hulls3.ts';
import type { Color, ModelConfig, ShipConfig } from './types.ts';
import type { Ship } from './sim.ts';

/** A point in model space. */
export type XYZ = [number, number, number];
/** A nozzle exit where a flame starts: [x, y, z] and an optional radius. */
export type Engine = number[];
/** What a hull builder returns: the model, its engine exits, and optionally an animation. */
export interface Hull {
  group: THREE.Group;
  engines: Engine[];
  update?: (time: number, ship?: Ship) => void;
}
/** Builds one hull style from a ship's `model` block and the toolkit. */
export type HullBuilder = (m: ModelConfig, k: Toolkit) => Hull;
export type Toolkit = ReturnType<typeof toolkit>;
/** A built ship, ready for the scene. */
export interface ShipModel {
  root: THREE.Group;
  body: THREE.Group;
  flames: THREE.Mesh[];
  shield: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  update(time: number, ship?: Ship): void;
}
/** Settings shared by every three.js material constructor used here. */
type MaterialOptions = THREE.MeshStandardMaterialParameters;

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

// ---------------------------------------------------------------- surface detail
//
// Each surface is drawn once as a seamless height field, which becomes a
// normal map (so seams, rivets, hatches and wrinkles catch the light) and,
// for plating, a matching color map. Generated lazily on first use.

/** Turn a seamless height field (0..1, N x N) into a tangent-space normal map. */
function normalTexture(h: Float32Array, N: number, strength: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = context2d(c);
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)];
      const dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
      // Canvas rows run down while texture v runs up, hence +dy.
      let nx = -dx * strength, ny = dy * strength, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * N + x) * 4;
      img.data[i] = (nx / l * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return texture(c, THREE.NoColorSpace);
}

function texture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = 8;
  return t;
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

let platingTextures: { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } | null = null;
/** Hull plating: panels at slightly different heights split by recessed seams,
 *  with raised hatches, rivet rows, vent grilles and access ports. */
function plating(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  if (platingTextures) return platingTextures;
  const N = 1024;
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
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const ctx = context2d(c);
  const img = ctx.createImageData(N, N);
  for (let k = 0; k < N * N; k++) {
    const v = Math.max(0, Math.min(255, tone[k] * 255));
    img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = v;
    img.data[k * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  platingTextures = { map: texture(c, THREE.SRGBColorSpace), normal: normalTexture(blur(h, N), N, 6) };
  return platingTextures;
}

type SkinKind = 'flesh' | 'chitin' | 'rock';
const skinTextures: Partial<Record<SkinKind, THREE.CanvasTexture>> = {};
/** Natural detail normal maps: `flesh` (wrinkled), `chitin` (ridged shell) and
 *  `rock` (pitted, gritty stone). */
function skin(kind: SkinKind): THREE.CanvasTexture {
  const done = skinTextures[kind];
  if (done) return done;
  const N = 512;
  const h = new Float32Array(N * N);
  const fns: Record<SkinKind, () => (u: number, v: number) => number> = {
    flesh: () => { const a = tileNoise(21, 14, 3, true), b = tileNoise(22, 32, 2); return (u, v) => a(u, v) * 0.6 + b(u, v) * 0.4; },
    chitin: () => { const a = tileNoise(33, 10, 3, true), b = tileNoise(34, 32, 2); return (u, v) => Math.pow(Math.max(0, a(u, v)), 3) * 0.8 + b(u, v) * 0.15; },
    // Pits are the inverted ridges of one noise; grit is fine noise on top.
    rock: () => { const a = tileNoise(45, 6, 3), p = tileNoise(46, 12, 2, true), b = tileNoise(47, 48, 2); return (u, v) => a(u, v) * 0.5 - Math.pow(Math.max(0, p(u, v)), 4) * 0.5 + b(u, v) * 0.25; },
  };
  const f = fns[kind]();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = f(i / N, j / N);
  const t = normalTexture(h, N, { flesh: 3, chitin: 4, rock: 9 }[kind]);
  skinTextures[kind] = t;
  return t;
}

/** Box-projected UVs so plating has the same density on every part. */
function boxUV(geo: THREE.BufferGeometry, sx: number, sy: number, sz: number, density: number): void {
  const p = geo.attributes.position, n = geo.attributes.normal;
  if (!n) return;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i) * sx, y = p.getY(i) * sy, z = p.getZ(i) * sz;
    let u, v;
    if (az >= ax && az >= ay) { u = x; v = y; } else if (ax >= ay) { u = y; v = z; } else { u = x; v = z; }
    uv[i * 2] = u * density;
    uv[i * 2 + 1] = v * density;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ---------------------------------------------------------------- materials

/** Plated hull. Keep roughness up around 0.45+: glossier big panels throw the
 *  sun's highlight past the bloom threshold and the hull flashes as it banks. */
function hull(color: THREE.ColorRepresentation, { detail = 1, ...opts }: MaterialOptions & { detail?: number } = {}): THREE.MeshStandardMaterial {
  const t = plating();
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.45, map: t.map, normalMap: t.normal, normalScale: V2(detail, detail), ...opts });
  m.userData.boxUV = true;
  return m;
}
/** Living surface with a wrinkled (`flesh`) or ridged (`chitin`) detail map. */
function organic(kind: SkinKind, detail = 1, opts: THREE.MeshPhysicalMaterialParameters = {}, Material: typeof THREE.MeshStandardMaterial | typeof THREE.MeshPhysicalMaterial = THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const m = new Material({ roughness: 0.4, metalness: 0.05, normalMap: skin(kind), normalScale: V2(detail, detail), ...opts });
  m.userData.boxUV = true;
  return m;
}
/** Unplated surface (trim, organic skin, crystal). */
function plain(color: THREE.ColorRepresentation, opts: MaterialOptions = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.4, ...opts });
}
/** Dark metal for nozzles, guns and greebles. */
function dark(opts: MaterialOptions = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: '#2a2e35', roughness: 0.6, metalness: 0.7, ...opts });
}
/** Canopy glass: small, so a little gloss reads as a glint rather than a flash. */
function glass(color: THREE.ColorRepresentation = '#1a2a40'): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.9 });
}
/** Additive light. `k` above 1 pushes it over the bloom threshold. */
function glow(color: THREE.ColorRepresentation, k = 2.2, opacity = 0.9): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
}

// ---------------------------------------------------------------- shapes

/** Solid of revolution along X. `profile` is [[x, radius], ...] from tail to nose. */
function lathe(profile: [number, number][], segments = 24): THREE.LatheGeometry {
  const pts = profile.map(([x, r]) => V2(Math.max(r, 1e-4), x));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateZ(-PI / 2); // lathe axis +Y -> +X
  return g;
}
/** Solid of revolution around Z (a disc lying in the play plane). `profile` is [[radius, z], ...] bottom to top. */
function disc(profile: [number, number][], segments = 48): THREE.LatheGeometry {
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => V2(Math.max(r, 1e-4), z)), segments);
  g.rotateX(PI / 2); // lathe axis +Y -> +Z
  return g;
}
/** Outline in the XY plane from [[x, y], ...]. */
function outline(points: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}
/** Outline mirrored across the X axis: give the +Y half from nose to tail. */
function mirrored(half: [number, number][]): THREE.Shape {
  const back = half.slice().reverse().map(([x, y]): [number, number] => [x, -y]).filter(([, y], i) => !(i === 0 && y === 0));
  return outline([...half, ...back]);
}
/** Extrude a shape into a slab of `depth`, centred on z = 0, with rounded edges. */
function slab(shape: THREE.Shape, depth: number, bevel = depth * 0.35, bevelSegments = 2): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments, curveSegments: 20 });
  g.translate(0, 0, -depth / 2);
  return g;
}
/** Tube along a smooth curve through `points`, tapering from r0 to r1. */
function taperTube(points: THREE.Vector3[], r0: number, r1: number, tubular = 24, radial = 8): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const p = g.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    curve.getPointAt(i / tubular, c);
    const r = r0 + (r1 - r0) * (i / tubular);
    for (let j = 0; j <= radial; j++) {
      const idx = i * (radial + 1) + j;
      v.fromBufferAttribute(p, idx).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}
/** A sphere whose surface is pushed in and out by noise: rock, flesh, blobs. */
function lumpy(radius: number, amount: number, seed: number, detail = 4): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(radius, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const noise = makeNoise(seed);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = noise.fbm(v.x * 2.5 + 7, v.y * 2.5, v.z * 2.5, 4);
    v.multiplyScalar(1 + n * amount);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material | THREE.Material[]>(geo: G, material: M, [x, y, z]: XYZ = [0, 0, 0], parent: THREE.Object3D | null = null): THREE.Mesh<G, M> {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  parent?.add(m);
  return m;
}

// ---------------------------------------------------------------- toolkit

function toolkit(m: ModelConfig, seed: number) {
  const rng = makeRng(seed);
  const blinkers: THREE.Mesh[] = [];
  const k = {
    rng, hull, organic, plain, dark, glass, glow, lathe, disc, outline, mirrored, slab, taperTube, lumpy, mesh, V3,
    /** A bell nozzle facing -X with a glowing throat. Returns the flame anchor. */
    nozzle(g: THREE.Object3D, x: number, y: number, z: number, r: number, len = r * 1.4): Engine {
      const bell = mesh(lathe([[-len, r], [-len * 0.35, r * 0.82], [0, r * 0.6]], 16), dark({ side: THREE.DoubleSide }), [x, y, z], g);
      const throat = new THREE.Mesh(new THREE.CircleGeometry(r * 0.78, 16), glow(m.engine, 1.8));
      throat.rotation.y = -PI / 2;
      throat.position.set(-len * 0.55, 0, 0);
      bell.add(throat);
      return [x - len, y, z, r];
    },
    /** A row of lit windows from a to b. */
    windows(g: THREE.Object3D, a: XYZ, b: XYZ, n: number, size = 0.018, color: Color = m.windows ?? '#ffe6b0'): void {
      const mat = glow(color, 1.3, 1);
      const geo = new THREE.BoxGeometry(size, size, size);
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        mesh(geo, mat, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], g);
      }
    },
    /** A blinking navigation light. */
    navLight(g: THREE.Object3D, pos: XYZ, color: Color, phase = 0): THREE.Mesh {
      const l = mesh(new THREE.SphereGeometry(0.025, 8, 6), glow(color, 2.5, 1), pos, g);
      l.userData.phase = phase;
      blinkers.push(l);
      return l;
    },
    /** Little boxes of machinery scattered over a rectangle at height z. */
    greebles(g: THREE.Object3D, n: number, [x0, x1]: [number, number], [y0, y1]: [number, number], z: number, size = 0.06, mirror = true, material: THREE.Material | null = null): void {
      const mat = material ?? hull(m.color, { color: new THREE.Color(m.color).multiplyScalar(0.8) });
      for (let i = 0; i < n; i++) {
        const w = size * (0.4 + rng()), l = size * (0.4 + rng()), h = size * (0.3 + rng() * 0.7);
        const x = x0 + rng() * (x1 - x0), y = y0 + rng() * (y1 - y0);
        const geo = new THREE.BoxGeometry(l, w, h);
        mesh(geo, mat, [x, y, z + h / 2], g);
        if (mirror) mesh(geo, mat, [x, -y, z + h / 2], g);
      }
    },
    /** A small gun turret: dome plus twin barrels pointing forward. */
    turret(g: THREE.Object3D, [x, y, z]: XYZ, s = 0.05, angle = 0): THREE.Group {
      const t = new THREE.Group();
      t.position.set(x, y, z);
      t.rotation.z = angle;
      mesh(new THREE.SphereGeometry(s, 12, 6, 0, PI * 2, 0, PI / 2), dark(), [0, 0, 0], t).rotation.x = PI / 2;
      for (const side of [1, -1]) {
        const b = mesh(new THREE.CylinderGeometry(s * 0.18, s * 0.18, s * 2.2, 6), dark(), [s * 1.1, side * s * 0.35, s * 0.4], t);
        b.rotation.z = PI / 2;
      }
      g.add(t);
      return t;
    },
    /** A rounded box. */
    rbox(w: number, d: number, h: number, r = Math.min(w, d, h) * 0.25): RoundedBoxGeometry {
      return new RoundedBoxGeometry(w, d, h, 2, r);
    },
    blinkers,
  };
  return k;
}

// ---------------------------------------------------------------- hulls

const builders: Record<string, HullBuilder> = {
  // Arrowhead capital ship: stepped dorsal terraces, a command block aft,
  // turret batteries along the edges and a bank of big engines.
  cruiser(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    const A = hull(m.accent);
    const deck = (nose: number, aftX: number, halfW: number, depth: number, z: number, mat: THREE.Material) => {
      const s = k.mirrored([[nose, 0], [aftX + 0.1, halfW], [aftX, halfW - 0.08], [aftX, 0]]);
      return k.mesh(k.slab(s, depth, depth * 0.3), mat, [0, 0, z], g);
    };
    deck(1.12, -0.98, 0.72, 0.12, 0, H);
    deck(0.8, -0.92, 0.48, 0.09, 0.1, H);
    deck(0.35, -0.86, 0.28, 0.07, 0.18, A);
    deck(0.75, -0.9, 0.42, 0.08, -0.09, H); // ventral bulge
    // Trench lines along the top deck's edges.
    for (const side of [1, -1]) {
      const len = Math.hypot(1.9, 0.62);
      const strip = k.mesh(new THREE.BoxGeometry(len * 0.88, 0.025, 0.01), dark(), [0.08, side * 0.3, 0.075], g);
      strip.rotation.z = -side * Math.atan2(0.62, 1.9);
    }
    // Command block, bridge plate and sensor mast.
    k.mesh(k.rbox(0.28, 0.34, 0.14), H, [-0.7, 0, 0.27], g);
    k.mesh(k.rbox(0.12, 0.56, 0.05, 0.02), A, [-0.66, 0, 0.36], g);
    k.windows(g, [-0.6, -0.24, 0.37], [-0.6, 0.24, 0.37], 9, 0.016);
    const mast = k.mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.18, 6), dark(), [-0.78, 0, 0.43], g);
    mast.rotation.x = PI / 2;
    const dish = k.mesh(new THREE.CylinderGeometry(0.06, 0.02, 0.02, 16), plain(m.accent), [-0.78, 0, 0.5], g);
    dish.rotation.x = PI / 2;
    // Turret batteries along the terraces.
    for (const side of [1, -1]) {
      for (let i = 0; i < 4; i++) {
        const t = 0.15 + i * 0.2;
        k.turret(g, [0.8 - t * 1.72, side * (0.48 * t + 0.02), 0.15], 0.035);
      }
      k.windows(g, [0.7, side * 0.07, 0.065], [-0.8, side * 0.66, 0.065], 16, 0.014);
      k.navLight(g, [-0.88, side * 0.72, 0.02], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
    }
    k.greebles(g, 14, [-0.6, 0.2], [0.02, 0.2], 0.21, 0.05);
    k.greebles(g, 10, [-0.85, -0.3], [0.25, 0.42], 0.14, 0.05);
    k.navLight(g, [1.12, 0, 0.02], '#ffffff', 0.25);
    const engines = [];
    k.mesh(new THREE.BoxGeometry(0.08, 1.1, 0.16), dark(), [-0.98, 0, 0], g);
    for (const [y, r] of [[0, 0.12], [0.28, 0.11], [-0.28, 0.11], [0.5, 0.07], [-0.5, 0.07]]) engines.push(k.nozzle(g, -1.0, y, 0, r, r * 1.1));
    return { group: g, engines };
  },

  // Long armoured carrier: a heavy prow, ribbed spine, twin flight pods with
  // lit hangar mouths, flak turrets everywhere and a cluster of engines.
  carrier(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    const A = hull(m.accent);
    k.mesh(k.slab(k.mirrored([[1.05, 0.16], [0.96, 0.27], [0.55, 0.27], [0.48, 0.19], [-0.88, 0.19], [-0.98, 0.14]]), 0.2, 0.05), H, [0, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.98, 0.12], [0.9, 0.2], [0.6, 0.2], [0.55, 0]]), 0.06, 0.02), A, [0, 0, 0.13], g);
    // Ribbed armour along the spine.
    for (let i = 0; i < 9; i++) k.mesh(k.rbox(0.1, 0.34, 0.06, 0.02), H, [0.4 - i * 0.14, 0, 0.13], g);
    k.mesh(k.rbox(0.24, 0.16, 0.14, 0.04), H, [-0.25, 0, 0.22], g); // dorsal tower
    k.windows(g, [-0.15, -0.06, 0.26], [-0.15, 0.06, 0.26], 4, 0.016);
    const engines = [];
    for (const side of [1, -1]) {
      const y = side * 0.5;
      // Flight pod on two struts.
      k.mesh(k.slab(k.mirrored([[0.78, 0.06], [0.7, 0.13], [-0.55, 0.13], [-0.6, 0.09]]), 0.15, 0.03), H, [0, y, 0], g);
      k.mesh(new THREE.BoxGeometry(0.52, 0.06, 0.03), A, [0.05, y, 0.1], g);
      for (const x of [0.25, -0.35]) k.mesh(new THREE.BoxGeometry(0.12, 0.24, 0.07), H, [x, side * 0.3, 0], g);
      // Hangar mouth: a lit slot on the front and a runway of lights.
      k.mesh(new THREE.BoxGeometry(0.03, 0.18, 0.07), k.glow(m.engine, 1.8), [0.8, y, 0], g);
      k.windows(g, [0.7, y + side * 0.135, 0.0], [-0.5, y + side * 0.135, 0.0], 10, 0.016, m.engine);
      for (const x of [0.55, 0.1, -0.35]) k.turret(g, [x, y, 0.09], 0.035);
      engines.push(k.nozzle(g, -0.6, y, 0, 0.06, 0.07));
      k.navLight(g, [0.78, y + side * 0.08, 0.06], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
    }
    for (const [x, y] of [[0.72, 0.18], [-0.65, 0.12]]) for (const s of [1, -1]) k.turret(g, [x, s * y, 0.12], 0.03);
    k.greebles(g, 12, [-0.85, 0.45], [0.12, 0.19], 0.1, 0.04);
    k.mesh(k.rbox(0.1, 0.36, 0.2, 0.03), dark(), [-0.95, 0, 0], g);
    for (const [y, z] of [[0, 0], [0.11, 0.04], [-0.11, 0.04], [0.11, -0.05], [-0.11, -0.05]]) engines.push(k.nozzle(g, -1.0, y, z, 0.055, 0.07));
    return { group: g, engines };
  },

  // A flowing crescent blade with lit seams around a slender spine and a
  // softly pulsing core.
  crescent(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color, { roughness: 0.45, metalness: 0.65, detail: 0.35 });
    const s = new THREE.Shape();
    s.moveTo(0.95, 0.78);
    s.bezierCurveTo(0.2, 1.08, -0.95, 0.75, -0.72, 0);
    s.bezierCurveTo(-0.95, -0.75, 0.2, -1.08, 0.95, -0.78);
    s.bezierCurveTo(0.4, -0.7, -0.3, -0.45, -0.22, 0);
    s.bezierCurveTo(-0.3, 0.45, 0.4, 0.7, 0.95, 0.78);
    k.mesh(k.slab(s, 0.06, 0.04, 4), H, [0, 0, 0], g);
    // Lit seam along the outer edge.
    const seam = [];
    const curve = new THREE.CubicBezierCurve(V2(0.9, 0.74), V2(0.2, 1.02), V2(-0.88, 0.7), V2(-0.67, 0));
    for (let i = 0; i <= 20; i++) { const p = curve.getPoint(i / 20); seam.push(V3(p.x, p.y, 0.06)); }
    const seamGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam), 48, 0.012, 5);
    for (const side of [1, -1]) {
      const t = k.mesh(seamGeo, k.glow(m.accent, 1.6), [0, 0, 0], g);
      t.scale.y = side;
    }
    // Spine with a dorsal fin.
    const spine = k.mesh(k.lathe([[-0.82, 0.03], [-0.6, 0.14], [0.1, 0.17], [0.75, 0.08], [1.08, 0]], 24), H, [0, 0, 0.03], g);
    spine.scale.z = 0.6;
    const fin = k.mesh(k.slab(k.outline([[0.2, 0], [-0.55, 0], [-0.7, 0.16], [-0.35, 0.1]]), 0.02, 0.01), hull(m.accent), [0, 0, 0.1], g);
    fin.rotation.x = PI / 2;
    k.mesh(new THREE.BoxGeometry(1.1, 0.012, 0.012), k.glow(m.accent, 1.5), [0.2, 0, 0.13], g);
    const core = k.mesh(new THREE.SphereGeometry(0.11, 16, 12), k.glow(m.accent, 2.2), [-0.28, 0, 0.1], g);
    k.navLight(g, [0.95, 0.78, 0.04], m.accent, 0);
    k.navLight(g, [0.95, -0.78, 0.04], m.accent, 0.5);
    const engines = [k.nozzle(g, -0.8, 0, 0.03, 0.08, 0.06)];
    return { group: g, engines, update(t) { core.scale.setScalar(1 + 0.18 * Math.sin(t * 3)); } };
  },

  // A lattice of translucent crystal prisms, each with a lit core, joined by
  // glowing struts, with small shards orbiting the heart.
  crystal(m, k) {
    const g = new THREE.Group();
    const shell = k.plain(m.color, { roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.72, emissive: m.color, emissiveIntensity: 0.3, flatShading: true, depthWrite: false });
    const coreMat = k.glow(m.accent, 1.4, 0.8);
    const prism = (len: number, r: number) => k.lathe([[-len / 2, 0], [-len * 0.3, r], [len * 0.3, r], [len / 2, 0]], 6);
    const shards = [[0.3, 0, 0, 1.6, 0.2], [-0.25, 0.48, 0.75, 1.0, 0.14], [-0.25, -0.48, -0.75, 1.0, 0.14], [-0.6, 0.2, 2.9, 0.7, 0.1], [-0.6, -0.2, -2.9, 0.7, 0.1], [0.25, 0.42, 0.35, 0.6, 0.09], [0.25, -0.42, -0.35, 0.6, 0.09]];
    for (const [x, y, rot, len, r] of shards) {
      const p = new THREE.Group();
      p.position.set(x, y, 0);
      p.rotation.z = rot;
      const outer = k.mesh(prism(len, r), shell, [0, 0, 0], p);
      outer.scale.z = 0.75;
      outer.renderOrder = 2;
      k.mesh(prism(len * 0.8, r * 0.3), coreMat, [0, 0, 0], p);
      g.add(p);
      if (Math.hypot(x, y) > 0.05) {
        const strut = k.mesh(new THREE.CylinderGeometry(0.008, 0.008, Math.hypot(x, y), 4), k.glow(m.accent, 1.3, 0.7), [x / 2, y / 2, 0], g);
        strut.rotation.z = Math.atan2(y, x) - PI / 2;
      }
    }
    const heart = k.mesh(new THREE.OctahedronGeometry(0.14, 0), k.glow(m.accent, 2.4), [0, 0, 0.02], g);
    const orbit = new THREE.Group();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * PI * 2;
      const sh = k.mesh(new THREE.OctahedronGeometry(0.05, 0), shell, [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.15], orbit);
      sh.scale.set(1.8, 0.7, 0.7);
      sh.rotation.z = a;
    }
    g.add(orbit);
    const engines = [[-0.95, 0, 0, 0.1]];
    return { group: g, engines, update(t) { orbit.rotation.z = t * 1.2; heart.rotation.z = -t * 2; heart.scale.setScalar(1 + 0.15 * Math.sin(t * 4)); } };
  },

  // Spider-like ancient ship: an iridescent black teardrop with a glowing eye
  // and long curved legs that flex slowly.
  alien(m, k) {
    const g = new THREE.Group();
    const skin = k.organic('chitin', 0.6, { color: m.color, roughness: 0.4, metalness: 0.55, iridescence: 1, iridescenceIOR: 1.5, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 600 }, THREE.MeshPhysicalMaterial);
    const body = k.mesh(k.lathe([[-0.72, 0], [-0.6, 0.18], [-0.2, 0.36], [0.3, 0.3], [0.58, 0.14], [0.7, 0]], 32), skin, [0, 0, 0], g);
    body.scale.z = 0.5;
    // Dorsal ridge of spines and glowing veins.
    for (let i = 0; i < 6; i++) {
      const sp = k.mesh(new THREE.ConeGeometry(0.03, 0.14, 6), skin, [0.3 - i * 0.16, 0, 0.17 - Math.abs(i - 2) * 0.015], g);
      sp.rotation.y = -0.6;
    }
    for (const side of [1, -1]) {
      const vein = [V3(0.55, side * 0.05, 0.08), V3(0.2, side * 0.2, 0.15), V3(-0.25, side * 0.27, 0.14), V3(-0.6, side * 0.1, 0.06)];
      k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vein), 24, 0.008, 4), k.glow(m.accent, 1.5), [0, 0, 0], g);
    }
    const eye = k.mesh(new THREE.SphereGeometry(0.08, 16, 12), k.glow(m.accent, 2.4), [0.6, 0, 0.05], g);
    eye.scale.set(0.6, 1.4, 0.8);
    const legs: { pivot: THREE.Group; phase: number; side: number }[] = [];
    [0.15, -0.05, -0.25, -0.45].forEach((x0, i) => {
      for (const side of [1, -1]) {
        const pivot = new THREE.Group();
        pivot.position.set(x0, side * 0.18, 0);
        const reach = 0.55 - i * 0.08, fwd = 0.55 - i * 0.22;
        const pts = [V3(0, 0, 0), V3(0.12, side * 0.4, 0.14), V3(fwd * 0.6, side * (0.45 + reach), 0.06), V3(fwd, side * (0.5 + reach * 0.9), -0.06)];
        k.mesh(k.taperTube(pts, 0.05, 0.006, 24, 8), skin, [0, 0, 0], pivot);
        g.add(pivot);
        legs.push({ pivot, phase: i * 0.9 + (side > 0 ? 0 : 1.7), side });
      }
    });
    const engines = [[-0.72, 0, 0, 0.08]];
    return {
      group: g, engines,
      update(t) {
        for (const l of legs) l.pivot.rotation.z = l.side * 0.08 * Math.sin(t * 1.6 + l.phase);
        eye.material.opacity = 0.75 + 0.2 * Math.sin(t * 2.3);
      },
    };
  },

  // Exploration cruiser: a big saucer with a ring of lit windows, a secondary
  // hull beneath, and two warp nacelles on swept pylons.
  saucer(m, k) {
    const g = new THREE.Group();
    const H = hull(new THREE.Color(m.color).multiplyScalar(0.85), { roughness: 0.6, metalness: 0.3 });
    const sx = 0.32;
    k.mesh(k.disc([[0, -0.09], [0.3, -0.1], [0.6, -0.05], [0.66, -0.01], [0.66, 0.01], [0.6, 0.05], [0.32, 0.1], [0.15, 0.12], [0.1, 0.16], [0, 0.17]], 64), H, [sx, 0, 0.06], g);
    k.mesh(new THREE.TorusGeometry(0.46, 0.012, 6, 64), plain(m.accent), [sx, 0, 0.145], g);
    k.mesh(new THREE.TorusGeometry(0.25, 0.01, 6, 48), plain(m.accent), [sx, 0, 0.175], g);
    k.mesh(new THREE.SphereGeometry(0.07, 16, 8, 0, PI * 2, 0, PI / 2), glass(), [sx, 0, 0.21], g).rotation.x = PI / 2;
    // Window ring around the rim.
    const winMat = k.glow(m.windows ?? '#ffe6b0', 1.3, 1);
    const winGeo = new THREE.BoxGeometry(0.02, 0.02, 0.012);
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * PI * 2;
      k.mesh(winGeo, winMat, [sx + Math.cos(a) * 0.615, Math.sin(a) * 0.615, 0.075], g).rotation.z = a;
    }
    // Secondary hull with deflector dish, and the neck joining it to the saucer.
    k.mesh(k.lathe([[-0.85, 0.06], [-0.7, 0.12], [-0.2, 0.14], [0.05, 0.1], [0.12, 0.0]], 24), H, [0, 0, -0.14], g).scale.z = 0.85;
    const dish = k.mesh(new THREE.CircleGeometry(0.075, 24), k.glow(m.engine, 1.8), [0.1, 0, -0.14], g);
    dish.rotation.y = PI / 2;
    const neck = k.mesh(k.slab(k.outline([[0.05, 0], [-0.35, 0], [-0.25, 0.2], [0.15, 0.2]]), 0.08, 0.02), H, [-0.05, 0, -0.14], g);
    neck.rotation.x = PI / 2;
    const engines = [];
    for (const side of [1, -1]) {
      // Pylon from the secondary hull up and out to the nacelle.
      const pylon = k.mesh(k.slab(k.outline([[0, 0], [0.12, 0], [-0.05, 0.42], [-0.17, 0.42]]), 0.035, 0.012), H, [-0.45, 0, -0.12], g);
      pylon.scale.y = side;
      pylon.rotation.x = side * -0.55;
      const ny = side * 0.38, nz = 0.12;
      k.mesh(k.lathe([[-1.02, 0.045], [-0.95, 0.07], [-0.3, 0.07], [-0.18, 0.05], [-0.14, 0]], 20), H, [0, ny, nz], g);
      const cap = k.mesh(new THREE.SphereGeometry(0.052, 16, 10), k.glow(m.accent, 2.2), [-0.17, ny, nz], g);
      cap.scale.x = 1.3;
      k.mesh(new THREE.BoxGeometry(0.62, 0.015, 0.03), k.glow(m.engine, 1.8), [-0.6, ny - side * 0.065, nz], g);
      engines.push([-1.03, ny, nz, 0.05]);
      k.navLight(g, [sx + 0.02, side * 0.66, 0.06], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
    }
    k.mesh(new THREE.BoxGeometry(0.03, 0.24, 0.03), k.glow(m.engine, 1.6), [sx - 0.62, 0, 0.06], g); // impulse strip
    return { group: g, engines };
  },

  // Slug-like organism: three wet, lumpy segments, a toothed maw, glowing
  // pustules and a fan of tendrils that writhe behind it.
  organic(m, k) {
    const g = new THREE.Group();
    const skin = k.organic('flesh', 1, { color: m.color, roughness: 0.35, vertexColors: true });
    const tint = (geo: THREE.BufferGeometry, seed: number) => {
      const noise = makeNoise(seed);
      const p = geo.attributes.position, col = new Float32Array(p.count * 3);
      const a = new THREE.Color('#ffffff'), b = new THREE.Color(m.accent).multiplyScalar(0.7), c = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const n = noise.fbm(p.getX(i) * 5, p.getY(i) * 5, p.getZ(i) * 5, 3);
        c.copy(a).lerp(b, Math.max(0, Math.min(1, n * 2.2 + 0.25)));
        col.set([c.r, c.g, c.b], i * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return geo;
    };
    for (const [x, r, seed] of [[0.4, 0.36, 3], [0, 0.46, 5], [-0.42, 0.34, 9]]) {
      const b = k.mesh(tint(k.lumpy(r, 0.35, seed, 4), seed + 1), skin, [x, 0, 0], g);
      b.scale.set(1.05, 0.85, 0.5);
    }
    // Maw: a dark gullet ringed with teeth.
    const maw = new THREE.Group();
    maw.position.set(0.72, 0, 0.02);
    const gullet = k.mesh(new THREE.CircleGeometry(0.11, 20), k.glow(m.accent, 1.6), [0, 0, 0], maw);
    gullet.rotation.y = PI / 2;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * PI * 2;
      const tooth = k.mesh(new THREE.ConeGeometry(0.022, 0.1, 5), k.plain('#e8e2c8', { roughness: 0.5, metalness: 0 }), [0, Math.cos(a) * 0.13, Math.sin(a) * 0.08], maw);
      tooth.rotation.set(a, 0, -PI / 2 + 0.6);
      tooth.rotation.order = 'XZY';
    }
    g.add(maw);
    const pustules: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
    for (const [x, y] of [[0.3, 0.16], [0.05, 0.25], [-0.2, 0.2], [0.1, 0.06]]) {
      for (const side of [1, -1]) {
        const p = k.mesh(new THREE.SphereGeometry(0.05, 12, 8), k.glow(m.accent, 1.8), [x, side * y, 0.19 - Math.abs(y) * 0.2], g);
        pustules.push(p);
      }
    }
    const tendrils: { pivot: THREE.Group; phase: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const y = (i - 3) * 0.1;
      const pivot = new THREE.Group();
      pivot.position.set(-0.6, y * 0.8, 0);
      const len = 0.45 + (1 - Math.abs(i - 3) / 3) * 0.2;
      k.mesh(k.taperTube([V3(0.05, 0, 0), V3(-len * 0.4, y * 0.6, 0.03), V3(-len * 0.8, y * 1.1, -0.02), V3(-len, y * 1.4, 0)], 0.045, 0.005, 20, 6), k.organic('flesh', 0.8, { color: m.color }), [0, 0, 0], pivot);
      g.add(pivot);
      tendrils.push({ pivot, phase: i * 0.8 });
    }
    const engines = [[-0.62, 0, 0, 0.08]];
    return {
      group: g, engines,
      update(t) {
        for (const td of tendrils) td.pivot.rotation.z = 0.22 * Math.sin(t * 3 + td.phase);
        pustules.forEach((p, i) => p.scale.setScalar(0.85 + 0.25 * Math.sin(t * 2.5 + i)));
      },
    };
  },

  // Bird of prey: a head on a long neck, wide down-swept feathered wings with
  // wingtip cannons, and a glowing engine band.
  raptor(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    const A = hull(m.accent);
    k.mesh(k.lathe([[0.45, 0.05], [0.58, 0.17], [0.82, 0.19], [0.98, 0.11], [1.05, 0]], 24), H, [0, 0, 0.02], g).scale.z = 0.55;
    k.mesh(k.lathe([[-0.2, 0.11], [0.2, 0.07], [0.55, 0.07]], 16), H, [0, 0, 0.03], g).scale.z = 0.5;
    k.mesh(k.lathe([[-0.78, 0.05], [-0.66, 0.2], [-0.35, 0.3], [-0.05, 0.22], [0.15, 0.06]], 24), H, [0, 0, 0], g).scale.z = 0.5;
    k.mesh(k.rbox(0.18, 0.12, 0.06, 0.02), A, [0.7, 0, 0.09], g);
    k.windows(g, [0.92, -0.08, 0.05], [0.92, 0.08, 0.05], 4, 0.016, m.engine);
    k.windows(g, [0.68, 0.17, 0.03], [0.85, 0.15, 0.03], 3, 0.014, m.engine);
    k.windows(g, [0.68, -0.17, 0.03], [0.85, -0.15, 0.03], 3, 0.014, m.engine);
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.position.set(0, side * 0.12, 0);
      pivot.rotation.x = -side * 0.28;
      g.add(pivot);
      const wing = k.mesh(k.slab(k.outline([[0.08, 0], [-0.1, 0.82], [0.0, 0.94], [-0.18, 0.9], [-0.5, 0.42], [-0.62, 0]]), 0.04, 0.015), H, [0, 0, 0], pivot);
      wing.scale.y = side;
      // Feather plates.
      for (let i = 0; i < 4; i++) {
        const f = k.mesh(k.slab(k.outline([[0, -0.035], [0.22, 0], [0, 0.035], [-0.04, 0]]), 0.012, 0.005), A, [-0.2 - i * 0.06, side * (0.25 + i * 0.15), 0.03], pivot);
        f.rotation.z = side * (1.9 + i * 0.12);
      }
      const gun = k.mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.3, 8), dark(), [-0.02, side * 0.9, 0.0], pivot);
      gun.rotation.z = PI / 2;
      k.mesh(new THREE.SphereGeometry(0.025, 8, 6), k.glow(m.engine, 2), [0.14, side * 0.9, 0], pivot);
      k.navLight(pivot, [-0.2, side * 0.88, 0.03], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
    }
    k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.05), k.glow(m.engine, 1.8), [-0.72, 0, 0], g);
    const engines = [[-0.76, 0.12, 0, 0.07], [-0.76, -0.12, 0, 0.07]];
    return { group: g, engines };
  },

  // Heavy-frame fighter: a central cockpit body with four arms in an X,
  // each ending in an engine pod, so it can flip and thrust any way.
  fighter(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    const A = hull(m.accent);
    k.mesh(k.rbox(0.9, 0.26, 0.2, 0.06), H, [-0.05, 0, 0], g);
    k.mesh(k.lathe([[0.38, 0.13], [0.65, 0.1], [0.85, 0.04], [0.9, 0]], 16), H, [0, 0, 0], g).scale.z = 0.75;
    const canopy = k.mesh(new THREE.SphereGeometry(0.09, 16, 10), glass(), [0.42, 0, 0.1], g);
    canopy.scale.set(1.8, 0.9, 0.6);
    k.mesh(new THREE.BoxGeometry(0.5, 0.05, 0.012), A, [-0.15, 0, 0.105], g);
    const engines = [];
    for (const sy of [1, -1]) {
      for (const sz of [1, -1]) {
        // Arm from the hub out to the pod.
        const arm = k.mesh(k.rbox(0.18, 0.7, 0.05, 0.02), sz > 0 ? H : A, [-0.25, sy * 0.4, sz * 0.12], g);
        arm.rotation.x = sy * sz * 0.38;
        const py = sy * 0.72, pz = sz * 0.25;
        k.mesh(k.lathe([[-0.72, 0.09], [-0.3, 0.1], [-0.1, 0.07], [0.02, 0]], 16), H, [0, py, pz], g);
        k.mesh(new THREE.BoxGeometry(0.08, 0.02, 0.04), A, [-0.4, py + sy * 0.09, pz], g);
        engines.push(k.nozzle(g, -0.72, py, pz, 0.075, 0.1));
      }
      const gun = k.mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.5, 8), dark(), [0.5, sy * 0.15, -0.08], g);
      gun.rotation.z = PI / 2;
      k.navLight(g, [-0.1, sy * 0.86, 0.25], sy > 0 ? '#ff3030' : '#30ff60', sy > 0 ? 0 : 0.5);
    }
    return { group: g, engines };
  },

  // Tiny line fighter: a round cockpit pod between two angled, ribbed wings.
  swarm(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    k.mesh(new THREE.SphereGeometry(0.34, 32, 16), H, [0, 0, 0], g);
    // Faceted front viewport with a frame.
    const port = k.mesh(new THREE.CircleGeometry(0.17, 8), glass('#101820'), [0.335, 0, 0.02], g);
    port.rotation.y = PI / 2;
    const frame = k.mesh(new THREE.TorusGeometry(0.17, 0.02, 6, 8), dark(), [0.33, 0, 0.02], g);
    frame.rotation.y = PI / 2;
    for (let i = 0; i < 4; i++) {
      const spoke = k.mesh(new THREE.BoxGeometry(0.01, 0.34, 0.012), dark(), [0.34, 0, 0.02], g);
      spoke.rotation.x = (i / 4) * PI;
    }
    k.mesh(new THREE.TorusGeometry(0.3, 0.025, 8, 32), k.plain(m.accent, { roughness: 0.5, metalness: 0.3 }), [0, 0, 0.17], g);
    for (const side of [1, -1]) {
      k.mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.4, 10), H, [0, side * 0.42, 0], g); // pylon
      // Forward-swept claw wings.
      const pivot = new THREE.Group();
      pivot.position.set(0, side * 0.5, 0);
      pivot.rotation.x = -side * 0.25;
      g.add(pivot);
      const wing = k.mesh(k.slab(k.outline([[0.15, -0.02], [0.62, 0.5], [0.5, 0.58], [-0.05, 0.45], [-0.38, 0.1], [-0.32, -0.02]]), 0.035, 0.012), H, [0, 0, 0], pivot);
      wing.scale.y = side;
      for (let i = 0; i < 4; i++) {
        const t = i / 3;
        const rib = k.mesh(new THREE.BoxGeometry(0.022, 0.26, 0.05), dark(), [-0.2 + t * 0.5, side * (0.08 + t * 0.3), 0], pivot);
        rib.rotation.z = -side * 0.75;
      }
      const stripe = k.mesh(new THREE.BoxGeometry(0.69, 0.035, 0.045), k.plain(m.accent, { roughness: 0.5, metalness: 0.3 }), [0.39, side * 0.24, 0], pivot);
      stripe.rotation.z = side * 0.857;
      k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25, 6), dark(), [0.3, side * 0.12, -0.24], g).rotation.z = PI / 2;
    }
    const engines = [k.nozzle(g, -0.3, 0.1, 0, 0.06, 0.08), k.nozzle(g, -0.3, -0.1, 0, 0.06, 0.08)];
    return { group: g, engines };
  },

  // Slim interceptor: needle fuselage, swept wings carrying engine nacelles
  // and long wingtip cannons.
  dart(m, k) {
    const g = new THREE.Group();
    const H = hull(m.color);
    const A = hull(m.accent);
    k.mesh(k.lathe([[-0.85, 0.11], [-0.45, 0.16], [0.15, 0.13], [0.8, 0.05], [1.08, 0]], 16), H, [0, 0, 0], g).scale.z = 0.7;
    const canopy = k.mesh(new THREE.SphereGeometry(0.09, 16, 10), glass(), [0.18, 0, 0.08], g);
    canopy.scale.set(2.2, 0.8, 0.7);
    k.mesh(new THREE.BoxGeometry(0.45, 0.04, 0.01), A, [0.55, 0, 0.075], g);
    const engines = [];
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.rotation.x = side * 0.12;
      g.add(pivot);
      const wing = k.mesh(k.slab(k.outline([[0.0, 0.08], [-0.5, 0.85], [-0.68, 0.85], [-0.6, 0.08]]), 0.035, 0.012), H, [0, 0, 0], pivot);
      wing.scale.y = side;
      const stripe = k.mesh(new THREE.BoxGeometry(0.5, 0.05, 0.04), A, [-0.3, side * 0.5, 0], pivot);
      stripe.rotation.z = -side * 1.0;
      k.mesh(k.lathe([[-0.82, 0.075], [-0.4, 0.085], [-0.2, 0.06], [-0.12, 0]], 16), H, [0, side * 0.34, 0], pivot);
      engines.push(k.nozzle(pivot, -0.82, side * 0.34, 0, 0.065, 0.08));
      const gun = k.mesh(new THREE.CylinderGeometry(0.026, 0.032, 1.05, 8), dark(), [-0.12, side * 0.86, 0], pivot);
      gun.rotation.z = PI / 2;
      k.mesh(new THREE.SphereGeometry(0.02, 8, 6), k.glow('#ff5040', 2), [0.41, side * 0.86, 0], pivot);
      k.navLight(pivot, [-0.62, side * 0.86, 0.02], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
    }
    // Nacelles tilt with their wings; the flames follow closely enough.
    return { group: g, engines: engines.map(([x, y, , r]) => [x, y * Math.cos(0.12), Math.abs(y) * Math.sin(0.12), r]) };
  },

  // Chrome raider: a rounded hull with swept blade wings and a red eye that
  // sweeps side to side in a dark visor slot.
  raider(m, k) {
    const g = new THREE.Group();
    // Brushed chrome. Smoother than this and the sun's highlight on the hull
    // blows past the bloom threshold, so it flashes as the ship turns and banks.
    const C = hull(new THREE.Color(m.color).multiplyScalar(0.72), { metalness: 0.85, roughness: 0.5, detail: 0.7 });
    k.mesh(k.slab(k.mirrored([[0.82, 0.22], [0.55, 0.4], [0.3, 0.42], [-0.3, 0.28], [-0.68, 0.18], [-0.72, 0]]), 0.18, 0.07, 3), C, [0, 0, 0], g);
    const head = k.mesh(new THREE.SphereGeometry(0.4, 32, 16), C, [0.4, 0, 0.1], g);
    head.scale.set(1.1, 0.75, 0.32);
    // Visor slot and the sweeping eye.
    k.mesh(new THREE.BoxGeometry(0.06, 0.42, 0.07), dark({ color: '#08090c' }), [0.86, 0, 0.03], g);
    const eye = k.mesh(new THREE.BoxGeometry(0.03, 0.08, 0.04), k.glow(m.accent, 2.6), [0.895, 0, 0.03], g);
    k.mesh(new THREE.BoxGeometry(0.02, 0.4, 0.02), k.glow(m.accent, 1.2, 0.35), [0.892, 0, 0.03], g);
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.rotation.x = side * 0.18;
      g.add(pivot);
      const blade = k.mesh(k.slab(k.outline([[0.4, 0.3], [-0.42, 1.02], [-0.6, 1.0], [-0.3, 0.28]]), 0.045, 0.02, 3), C, [0, 0, 0], pivot);
      blade.scale.y = side;
      const line = k.mesh(new THREE.BoxGeometry(0.8, 0.012, 0.012), k.glow(m.accent, 1.4, 0.8), [0, side * 0.62, 0.035], pivot);
      line.rotation.z = -side * Math.atan2(0.72, 0.82);
      k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), dark(), [0.4, side * 0.6, -0.03], pivot).rotation.z = PI / 2;
    }
    k.greebles(g, 6, [-0.55, -0.1], [0.05, 0.18], 0.08, 0.05, true, C);
    const engines = [k.nozzle(g, -0.68, 0.11, 0, 0.07, 0.08), k.nozzle(g, -0.68, -0.11, 0, 0.07, 0.08)];
    return { group: g, engines, update(t) { eye.position.y = 0.17 * Math.sin(t * 2.2); } };
  },
  // The second wave of ships lives in hulls2.js.
  ...builders2,
  // And the third wave in hulls3.js.
  ...builders3,
};

export const MODEL_TYPES = Object.keys(builders);

/** Shared building blocks for other procedural meshes (asteroids, drones, projectiles: see props.js). */
export const kit = { hull, organic, plain, dark, glass, glow, lathe, slab, outline, mirrored, taperTube, lumpy, mesh, boxUV, makeNoise, mergeVertices };

/** World units covered by one repeat of the plating texture. */
const PLATING_TILE = 150;

const seedOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Build a ship mesh group sized so its body roughly fills the collision radius. */
export function buildShipModel(cfg: Pick<ShipConfig, 'model' | 'radius' | 'id' | 'secondary'>): ShipModel {
  const m = cfg.model;
  const type = builders[m.type] ? m.type : 'fighter';
  const k = toolkit(m, seedOf(cfg.id ?? type));
  const { group, engines, update } = builders[type](m, k);
  const size = cfg.radius * (m.scale ?? 1);
  // One plating tile spans PLATING_TILE world units, so big ships show more
  // panels; small ships still get at least one tile across. UVs are computed in
  // model units, before the ship is scaled up.
  const density = Math.max(size / PLATING_TILE, 0.5);
  const s = new THREE.Vector3();
  group.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material.userData?.boxUV && !o.geometry.userData.uvDone) {
      o.getWorldScale(s);
      boxUV(o.geometry, s.x, s.y, s.z, density);
      o.geometry.userData.uvDone = true;
    }
  });

  const inner = new THREE.Group();
  inner.add(group);
  inner.scale.setScalar(size);

  // Engine flames: cones that stretch while thrusting.
  const flames = engines.map(([x, y, z, r = 0.12]: Engine) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(r * 0.9, 1, 8), glow(m.engine));
    f.geometry.translate(0, 0.5, 0);  // base at the engine, tip along +Y
    f.rotation.z = PI / 2;             // ...which now points backwards (-X)
    f.position.set(x, y, z);
    group.add(f);
    return f;
  });

  // Shield bubble.
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.35, 32, 16),
    new THREE.MeshBasicMaterial({ color: cfg.secondary?.color ?? '#88bbff', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  shield.visible = false;
  group.add(shield);

  const blinkers = k.blinkers;
  return {
    root: inner, body: group, flames, shield,
    /** Animate moving parts and blink the nav lights. */
    update(time: number, ship?: Ship) {
      for (const b of blinkers) b.visible = ((time * 0.8 + b.userData.phase) % 1) < 0.18;
      update?.(time, ship);
    },
  };
}
