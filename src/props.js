// Procedural meshes for everything that isn't a ship: asteroids, drones and the
// bigger projectiles. They share the ship models' materials and detail maps
// (see `kit` in models.js) so the whole battlefield has the same look.
//
// Drones and projectiles are built once per look and color, then cloned, since
// some weapons fire many shots a second. Parts that move carry
// `userData.anim` and are driven by `animateParts` each frame.

import * as THREE from 'three';
import { kit } from './models.js';
import { makeRng } from './util.js';

const { hull, organic, plain, dark, glass, glow, lathe, slab, mirrored, taperTube, mesh, boxUV, makeNoise } = kit;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

// ---------------------------------------------------------------- asteroids

/**
 * A unique rock for one asteroid: a noise-shaped, slightly elongated body with
 * craters (a bowl and a raised rim), patchy mineral coloring and a pitted
 * stone detail map. Sized to radius 1; the renderer scales it.
 */
export function buildAsteroid(seed, color, radius) {
  const rng = makeRng(seed);
  const noise = makeNoise(seed);
  // Big rocks get more triangles; detail maps carry the rest.
  let g = new THREE.IcosahedronGeometry(1, radius >= 24 ? 4 : 3);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = kit.mergeVertices(g);
  const craters = Array.from({ length: 6 + Math.floor(rng() * 6) }, () => ({
    dir: V3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
    size: 0.15 + rng() * 0.35,
    depth: 0.08 + rng() * 0.12,
  }));
  const p = g.attributes.position, u = new THREE.Vector3();
  const tint = new Float32Array(p.count * 3);
  const off = rng() * 100;
  for (let i = 0; i < p.count; i++) {
    u.fromBufferAttribute(p, i).normalize();
    let d = 1 + noise.fbm(u.x * 1.4 + off, u.y * 1.4, u.z * 1.4, 4) * 0.42 + noise.fbm(u.x * 5, u.y * 5 + off, u.z * 5, 3) * 0.14 + Math.abs(noise.fbm(u.x * 11 - off, u.y * 11, u.z * 11, 2)) * -0.08;
    let floor = 0;
    for (const c of craters) {
      const t = u.angleTo(c.dir) / c.size;
      if (t < 1) { d -= c.depth * (1 - t * t); floor = Math.max(floor, 1 - t); }
      else if (t < 1.45) d += c.depth * 0.35 * Math.sin(((t - 1) / 0.45) * PI);
    }
    p.setXYZ(i, u.x * d, u.y * d, u.z * d);
    // Mineral patches, darker crater floors.
    const m = noise.fbm(u.x * 3 + 11, u.y * 3, u.z * 3 - off, 3);
    const k = Math.max(0.35, Math.min(1.25, 0.85 + m * 1.1 - floor * 0.35));
    tint.set([k, k * (0.97 + m * 0.05), k * (0.94 + m * 0.08)], i * 3);
  }
  g.scale(1, 0.75 + rng() * 0.25, 0.6 + rng() * 0.3);
  g.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  g.computeVertexNormals();
  boxUV(g, 1, 1, 1, Math.max(radius / 25, 0.6));
  return new THREE.Mesh(g, organic('rock', 1, { color, roughness: 0.95, metalness: 0, vertexColors: true }));
}

// ---------------------------------------------------------------- drones

const drones = {
  // Strike fighter: a small delta-wing craft in the carrier's colors, with
  // trim and engine in the ability's color.
  fighter(hullColor, color) {
    const g = new THREE.Group();
    const H = hull(hullColor);
    mesh(lathe([[-0.9, 0.12], [-0.6, 0.24], [0.3, 0.22], [0.9, 0.08], [1.15, 0]], 16), H, [0, 0, 0], g).scale.z = 0.7;
    mesh(slab(mirrored([[0.35, 0], [-0.55, 0.95], [-0.8, 0.95], [-0.7, 0]]), 0.05, 0.02), H, [0, 0, -0.02], g);
    for (const side of [1, -1]) {
      mesh(new THREE.BoxGeometry(0.22, 0.1, 0.07), plain(color, { roughness: 0.5 }), [-0.62, side * 0.85, -0.01], g);
      const gun = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), dark(), [0.3, side * 0.3, -0.03], g);
      gun.rotation.z = PI / 2;
    }
    const canopy = mesh(new THREE.SphereGeometry(0.12, 12, 8), glass(), [0.35, 0, 0.12], g);
    canopy.scale.set(1.8, 0.8, 0.6);
    mesh(new THREE.SphereGeometry(0.12, 10, 8), glow(color, 2.4), [-0.92, 0, 0], g).scale.set(0.6, 1, 1);
    addFlame(g, [-0.95, 0, 0], 0.11, 0.7, color);
    return g;
  },

  // Leech drone: a crystal tick with a lit core, six legs and two glowing
  // mandibles that flex as it hunts.
  leech(hullColor, color) {
    const g = new THREE.Group();
    const shell = plain(hullColor, { roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.75, emissive: hullColor, emissiveIntensity: 0.3, flatShading: true, depthWrite: false });
    const body = mesh(lathe([[-0.75, 0], [-0.3, 0.42], [0.35, 0.36], [0.8, 0]], 6), shell, [0, 0, 0], g);
    body.scale.z = 0.7;
    mesh(lathe([[-0.5, 0], [0, 0.16], [0.5, 0]], 6), glow(color, 2.2), [0, 0, 0], g);
    [0.25, -0.05, -0.35].forEach((x, i) => {
      for (const side of [1, -1]) {
        const leg = new THREE.Group();
        leg.position.set(x, side * 0.3, 0);
        mesh(taperTube([V3(0, 0, 0), V3(0.05, side * 0.4, 0.15), V3(0.25 - i * 0.15, side * 0.75, -0.1)], 0.07, 0.015, 12, 5), shell, [0, 0, 0], leg);
        leg.userData.anim = { type: 'twitch', amp: 0.25, speed: 9, phase: i * 1.3 + (side > 0 ? 0 : 0.6), axis: 'z', sign: side };
        g.add(leg);
      }
    });
    for (const side of [1, -1]) {
      const jaw = new THREE.Group();
      jaw.position.set(0.7, side * 0.12, 0);
      mesh(taperTube([V3(0, 0, 0), V3(0.25, side * 0.12, 0), V3(0.45, -side * 0.02, 0)], 0.05, 0.01, 10, 5), glow(color, 1.8), [0, 0, 0], jaw);
      jaw.userData.anim = { type: 'twitch', amp: 0.35, speed: 6, phase: 0, axis: 'z', sign: -side };
      g.add(jaw);
    }
    return g;
  },

  // Spore swarmer: a fat little bio-dart with a glowing sac, a bone beak and
  // two beating fins.
  swarmer(hullColor, color) {
    const g = new THREE.Group();
    const skin = organic('chitin', 1, { color: hullColor, roughness: 0.4 });
    mesh(lathe([[-0.8, 0], [-0.5, 0.35], [0.2, 0.42], [0.6, 0.25], [0.9, 0]], 12), skin, [0, 0, 0], g).scale.z = 0.7;
    const beak = mesh(new THREE.ConeGeometry(0.16, 0.5, 6), plain('#e0d4b0', { roughness: 0.6, metalness: 0 }), [1.05, 0, 0], g);
    beak.rotation.z = -PI / 2;
    const sac = mesh(new THREE.SphereGeometry(0.28, 12, 8), glow(color, 1.8, 0.85), [-0.2, 0, 0.22], g);
    sac.userData.anim = { type: 'flicker', base: 1, amount: 0.25 };
    for (const side of [1, -1]) {
      const fin = new THREE.Group();
      fin.position.set(-0.2, side * 0.3, 0);
      mesh(slab(mirrored([[0.2, 0], [-0.3, 0.5], [-0.5, 0.45], [-0.3, 0]]), 0.04, 0.015), skin, [0, 0, 0], fin).scale.y = side;
      fin.userData.anim = { type: 'twitch', amp: 0.45, speed: 18, phase: 0, axis: 'x', sign: side };
      g.add(fin);
    }
    return g;
  },
};

// ---------------------------------------------------------------- projectiles

const projectiles = {
  // Kinetic shell: a brass-colored body with a driving band and a glowing
  // tracer. Used for autocannon slugs and big flak shells alike.
  slug(color) {
    const g = new THREE.Group();
    const roll = new THREE.Group();
    const metal = plain(new THREE.Color(color).lerp(new THREE.Color('#b08850'), 0.6), { roughness: 0.45, metalness: 0.8 });
    mesh(lathe([[-1.15, 0.5], [-1.0, 0.62], [0.15, 0.62], [0.75, 0.42], [1.2, 0.05], [1.25, 0]], 16), metal, [0, 0, 0], roll);
    mesh(lathe([[-0.75, 0.66], [-0.45, 0.66]], 16), plain('#7a4a2a', { roughness: 0.5, metalness: 0.7 }), [0, 0, 0], roll);
    mesh(lathe([[-1.0, 0.64], [-0.95, 0.64]], 16), dark(), [0, 0, 0], roll);
    roll.userData.anim = { type: 'spin', speed: 14 };
    g.add(roll);
    mesh(new THREE.SphereGeometry(0.45, 12, 8), glow(color, 2.2), [-1.2, 0, 0], g);
    const trail = mesh(new THREE.ConeGeometry(0.4, 2.2, 10).rotateZ(PI / 2).translate(-1.1, 0, 0), glow(color, 1.4, 0.6), [-1.1, 0, 0], g);
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.3 };
    return g;
  },

  // Seeker torpedo: a finned body with a colored warhead band, a blinking
  // nose light and a flickering exhaust.
  missile(color) {
    const g = new THREE.Group();
    const H = hull('#c8ccd4', { detail: 0.6 });
    mesh(lathe([[-1.5, 0.28], [-1.25, 0.42], [0.6, 0.42], [1.15, 0.26], [1.5, 0]], 16), H, [0, 0, 0], g);
    mesh(lathe([[0.55, 0.44], [0.85, 0.37]], 16), plain(color, { roughness: 0.5, metalness: 0.4 }), [0, 0, 0], g);
    for (let i = 0; i < 4; i++) {
      const fin = mesh(slab(finShape(), 0.06, 0.02), dark(), [0, 0, 0], g);
      fin.rotation.x = (i / 4) * PI * 2 + PI / 4;
    }
    const tip = mesh(new THREE.SphereGeometry(0.12, 8, 6), glow('#ff4040', 2.5), [1.45, 0, 0], g);
    tip.userData.anim = { type: 'blink', speed: 6 };
    mesh(new THREE.SphereGeometry(0.4, 12, 8), glow('#ffb060', 2.4), [-1.55, 0, 0], g).scale.set(0.8, 1, 1);
    addFlame(g, [-1.6, 0, 0], 0.32, 1.8, '#ffb060');
    return g;
  },

  // Burst crystal: a slowly turning hexagonal crystal with a lit heart and a
  // few loose shards orbiting it.
  crystal(color) {
    const g = new THREE.Group();
    const spin = new THREE.Group();
    const shell = plain(color, { roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.7, emissive: color, emissiveIntensity: 0.35, flatShading: true, depthWrite: false });
    mesh(lathe([[-1.4, 0], [-0.5, 0.6], [0.5, 0.6], [1.4, 0]], 6), shell, [0, 0, 0], spin);
    mesh(lathe([[-1, 0], [0, 0.22], [1, 0]], 6), glow(color, 2.2), [0, 0, 0], spin);
    spin.userData.anim = { type: 'spin', speed: 2.5 };
    g.add(spin);
    const orbit = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * PI * 2;
      const sh = mesh(new THREE.OctahedronGeometry(0.22, 0), shell, [Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0.2], orbit);
      sh.scale.set(1.8, 0.7, 0.7);
      sh.rotation.z = a;
    }
    orbit.userData.anim = { type: 'orbit', speed: 3 };
    g.add(orbit);
    return g;
  },

  // Spore mine: a fleshy pod bristling with spines, with glowing spore sacs.
  mine(color, hullColor) {
    const g = new THREE.Group();
    const skin = organic('flesh', 1.2, { color: hullColor, roughness: 0.4 });
    mesh(kit.lumpy(0.75, 0.25, 77, 3), skin, [0, 0, 0], g);
    const spine = plain(new THREE.Color(hullColor).multiplyScalar(0.7), { roughness: 0.6, metalness: 0 });
    const dirs = new THREE.IcosahedronGeometry(1, 0).attributes.position;
    const seen = new Set();
    for (let i = 0; i < dirs.count; i++) {
      const d = V3(dirs.getX(i), dirs.getY(i), dirs.getZ(i)).normalize();
      const key = d.toArray().map((v) => v.toFixed(2)).join();
      if (seen.has(key)) continue;
      seen.add(key);
      const s = mesh(new THREE.ConeGeometry(0.1, 0.55, 6), spine, d.clone().multiplyScalar(0.85).toArray(), g);
      s.quaternion.setFromUnitVectors(V3(0, 1, 0), d);
      mesh(new THREE.SphereGeometry(0.07, 8, 6), glow(color, 1.4), d.clone().multiplyScalar(1.12).toArray(), g);
    }
    for (const [x, y, z] of [[0.35, 0.3, 0.55], [-0.4, 0.2, 0.55], [0.05, -0.45, 0.55]]) mesh(new THREE.SphereGeometry(0.13, 10, 8), glow(color, 1.2, 0.8), [x, y, z], g);
    return g;
  },

  // Grabba klaw: three hooked prongs on a hub, trailing a stub of cable.
  claw(color) {
    const g = new THREE.Group();
    const metal = plain('#6f6a5c', { roughness: 0.7, metalness: 0.6 });
    mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.4, 10).rotateZ(PI / 2), metal, [0, 0, 0], g);
    const spin = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Group();
      p.rotation.x = (i / 3) * PI * 2;
      mesh(taperTube([V3(0, 0, 0.25), V3(0.5, 0, 0.6), V3(1.0, 0, 0.45), V3(1.2, 0, 0.1)], 0.12, 0.03, 12, 5), plain(color, { roughness: 0.5, metalness: 0.4 }), [0, 0, 0], p);
      spin.add(p);
    }
    spin.userData.anim = { type: 'spin', speed: 6 };
    g.add(spin);
    mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.6, 6).rotateZ(PI / 2), dark(), [-1, 0, 0], g);
    return g;
  },

  // Bio-plasma: a wobbling glob of glowing acid with a darker skin.
  spit(color) {
    const g = new THREE.Group();
    const blob = mesh(kit.lumpy(0.8, 0.3, 13, 3), plain(color, { transparent: true, opacity: 0.7, emissive: color, emissiveIntensity: 0.6, roughness: 0.2, metalness: 0, depthWrite: false }), [0, 0, 0], g);
    blob.userData.anim = { type: 'spin', speed: 5 };
    mesh(new THREE.SphereGeometry(0.45, 12, 8), glow(color, 2.2), [0, 0, 0], g);
    const trail = mesh(new THREE.ConeGeometry(0.5, 1.8, 10).rotateZ(PI / 2).translate(-1.0, 0, 0), glow(color, 1.2, 0.5), [-0.6, 0, 0], g);
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.4 };
    return g;
  },

  // Plasma torpedo: a bright core in a crackling shell with a short tail.
  plasma(color) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.5, 16, 12), glow('#ffffff', 2.4), [0, 0, 0], g);
    const shell = mesh(new THREE.IcosahedronGeometry(1, 1), glow(color, 1.6, 0.55), [0, 0, 0], g);
    shell.userData.anim = { type: 'spin', speed: 9 };
    const trail = mesh(new THREE.ConeGeometry(0.7, 2.4, 12).rotateZ(PI / 2).translate(-1.2, 0, 0), glow(color, 1.3, 0.45), [-0.5, 0, 0], g);
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.35 };
    return g;
  },

  // Singularity charge: a black pearl inside a spinning accretion ring.
  singularity(color) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.55, 16, 12), new THREE.MeshBasicMaterial({ color: '#000000' }), [0, 0, 0.3], g);
    const ring = new THREE.Group();
    mesh(new THREE.TorusGeometry(0.9, 0.18, 8, 32), glow(color, 2), [0, 0, 0], ring);
    mesh(new THREE.TorusGeometry(1.25, 0.05, 6, 32), glow('#ffffff', 1.4, 0.6), [0, 0, 0], ring);
    ring.rotation.x = 0.5;
    ring.userData.anim = { type: 'orbit', speed: 8 };
    g.add(ring);
    return g;
  },

  // Shard: a sliver of glowing crystal.
  shard(color) {
    const g = new THREE.Group();
    mesh(lathe([[-1, 0], [-0.3, 0.32], [0.4, 0.32], [1, 0]], 6), glow(color, 2.2), [0, 0, 0], g).scale.z = 0.7;
    return g;
  },
};

function finShape() {
  const s = new THREE.Shape();
  s.moveTo(-0.75, 0.35);
  s.lineTo(-1.2, 0.75);
  s.lineTo(-1.5, 0.75);
  s.lineTo(-1.45, 0.35);
  s.closePath();
  return s;
}

/** A cone of engine glow pointing backwards (-X) from `at`. */
function addFlame(g, at, r, len, color) {
  const f = mesh(new THREE.ConeGeometry(r, len, 10).translate(0, len / 2, 0).rotateZ(PI / 2), glow(color, 2), at, g);
  f.userData.anim = { type: 'flicker', base: 1, amount: 0.35 };
  return f;
}

/** Looks with a detailed model; anything else is drawn by the renderer as before. */
export const PROJECTILE_LOOKS = Object.keys(projectiles);
/** Model size relative to the projectile's collision radius. */
export const PROJECTILE_SCALE = { missile: 0.9, shard: 2, claw: 1.1, spit: 1, plasma: 1, singularity: 1 };
export const DRONE_TYPES = Object.keys(drones);

const protos = new Map();
function instance(key, build) {
  if (!protos.has(key)) protos.set(key, build());
  const obj = protos.get(key).clone();
  const anim = [];
  obj.traverse((o) => { if (o.userData.anim) anim.push(o); });
  return { obj, anim };
}

/** A drone mesh at unit size: hull in the owner ship's colors, trim in the ability's. */
export function buildDrone(type, color, ownerModel) {
  const make = drones[type] ?? drones.fighter;
  const hullColor = ownerModel?.color ?? '#9aa0a8';
  return instance(`drone:${type}:${color}:${hullColor}`, () => make(hullColor, color));
}

/** A projectile mesh at unit size, or null when the look has no model (bolts). */
export function buildProjectile(look, color, ownerModel) {
  const make = projectiles[look];
  if (!make) return null;
  const hullColor = ownerModel?.color ?? '#5a6a3a';
  return instance(`shot:${look}:${color}:${hullColor}`, () => make(color, hullColor));
}

/** Drive the moving parts of a drone or projectile. */
export function animateParts(parts, time, dt, seed) {
  for (const o of parts) {
    const a = o.userData.anim;
    switch (a.type) {
      case 'spin': o.rotation.x += a.speed * dt; break;
      case 'orbit': o.rotation.z += a.speed * dt; break;
      case 'flicker': o.scale.x = a.base + a.amount * Math.sin(time * 47 + seed * 3.1) * Math.sin(time * 31 + seed); break;
      case 'blink': o.visible = Math.sin(time * a.speed + seed) > 0.3; break;
      case 'twitch': o.rotation[a.axis] = a.sign * a.amp * Math.sin(time * a.speed + a.phase + seed); break;
    }
  }
}
