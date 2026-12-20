// Procedural ship meshes. Each ship JSON picks a `model.type` and colors; every
// model points along +X with +Z up (towards the camera) and is built at unit
// size, then scaled to the ship's collision radius.
//
// The hulls themselves are in src/hulls/, one file each (see src/hulls/kit.ts
// for what a builder gets and returns). This file holds what they share: the
// surface textures, materials and the toolkit `k`, and buildShipModel, which
// sizes a hull to its ship and adds the engine flames and shield bubble.

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from './util.ts';
import { makeNoise, context2d } from './textures.ts';
import { PLATING_SIZE, SKIN_SIZE, SKIN_KINDS, type SkinKind } from './surfacegen.ts';
import { runJob } from './texture-jobs.ts';
import { HULLS } from './hulls/index.ts';
import type { Color, ModelConfig, ShipConfig } from './types.ts';
import type { Ship } from './sim.ts';
import { lerp } from './curves.ts';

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
// for plating, a matching color map. The pixels come from src/surfacegen.ts,
// made in the texture workers; prepareSurfaces() starts them early.

function texture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colorSpace;
  t.anisotropy = 8;
  return t;
}

/** A texture of size x size pixels that shows one flat color until fill() gives it its real pixels. */
function placeholder(size: number, rgb: [number, number, number], colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = context2d(c);
  g.fillStyle = `rgb(${rgb.join(',')})`;
  g.fillRect(0, 0, size, size);
  return texture(c, colorSpace);
}

/** Draw pixels made by a texture worker into a placeholder() texture (same size). */
function fill(t: THREE.CanvasTexture, pixels: Uint8ClampedArray): void {
  const c = t.image as HTMLCanvasElement;
  context2d(c).putImageData(new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, c.width, c.height), 0, 0);
  t.needsUpdate = true;
}

const FLAT_NORMAL: [number, number, number] = [128, 128, 255];

let platingTextures: { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } | null = null;
/** Hull plating (see platingPixels in src/surfacegen.ts). Made in a worker:
 *  plain grey and flat until it arrives, which is usually before the first ship. */
function plating(): { map: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  if (platingTextures) return platingTextures;
  const t = { map: placeholder(PLATING_SIZE, [217, 217, 217], THREE.SRGBColorSpace), normal: placeholder(PLATING_SIZE, FLAT_NORMAL, THREE.NoColorSpace) };
  platingTextures = t;
  runJob({ kind: 'plating' }).then((px) => { fill(t.map, px.map); fill(t.normal, px.normal); }, (err) => console.error('Could not make the plating texture', err));
  return t;
}

const skinTextures: Partial<Record<SkinKind, THREE.CanvasTexture>> = {};
/** A natural detail normal map (see skinPixels in src/surfacegen.ts), made in a worker: flat until it arrives. */
function skin(kind: SkinKind): THREE.CanvasTexture {
  const done = skinTextures[kind];
  if (done) return done;
  const t = placeholder(SKIN_SIZE, FLAT_NORMAL, THREE.NoColorSpace);
  skinTextures[kind] = t;
  runJob({ kind: 'skin', skin: kind }).then((px) => fill(t, px), (err) => console.error(`Could not make the ${kind} texture`, err));
  return t;
}

/** Start making every surface texture now (in the workers), so they're ready by the time the first ships are built. */
export function prepareSurfaces(): void {
  plating();
  for (const kind of SKIN_KINDS) skin(kind);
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
    const r = lerp(r0, r1, i / tubular);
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
        mesh(geo, mat, [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)], g);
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

export const MODEL_TYPES = Object.keys(HULLS);

/** Shared building blocks for other procedural meshes (asteroids, drones, projectiles: see props.ts). */
export const kit = { hull, organic, plain, dark, glass, glow, lathe, slab, outline, mirrored, taperTube, lumpy, mesh, boxUV, makeNoise, mergeVertices };

/** World units covered by one repeat of the plating texture. */
const PLATING_TILE = 150;

const seedOf = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Build a ship mesh group sized so its body roughly fills the collision radius. */
export function buildShipModel(cfg: Pick<ShipConfig, 'model' | 'radius' | 'id' | 'secondary'>): ShipModel {
  const m = cfg.model;
  const type = Object.hasOwn(HULLS, m.type) ? m.type : 'fighter';
  const k = toolkit(m, seedOf(cfg.id ?? type));
  const { group, engines, update } = HULLS[type](m, k);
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
