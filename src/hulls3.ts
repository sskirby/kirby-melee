// Hull builders for the third wave of ships (Macross, Stargate, Hitchhiker's
// Guide, Elite Dangerous, the Culture, StarCraft, Firefly, Cowboy Bebop, The
// Three-Body Problem, Ender's Game, Andromeda, Tron). Same contract as the
// builders in models.ts: each gets the ship's `model` block `m` and the toolkit
// `k`, builds at unit size pointing along +X with +Z up, and returns
// { group, engines, update? }. `update(t, ship)` also gets the ship, so a hull
// can show what the ship is doing (the transforming fighter unfolds).

import * as THREE from 'three';
import type { HullBuilder, Toolkit, XYZ } from './models.ts';
import type { Color } from './types.ts';

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const NAV = (side: number) => (side > 0 ? '#ff3030' : '#30ff60');

/** A thin glowing tube through points: seams, circuit lines, veins. */
function line(k: Toolkit, g: THREE.Object3D, pts: THREE.Vector3[], r: number, color: Color, k2 = 1.6) {
  return k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 8), r, 5), k.glow(color, k2), [0, 0, 0], g);
}

/** Ease a value toward a target, frame-rate independent enough for a model. */
const ease = (v: number, to: number, rate = 0.12) => v + (to - v) * rate;

export const builders3: Record<string, HullBuilder> = {
  // Transforming fighter: a slim jet with a long nose, a canopy and swing
  // wings. In guardian mode (ship.mode 1) the wings swing out wide, a pair of
  // legs drops under the tail and the gunpod arm swings forward.
  valkyrie(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color, { roughness: 0.45 });
    const A = k.hull(m.accent, { roughness: 0.45 });
    k.mesh(k.lathe([[-0.85, 0.12], [-0.5, 0.17], [0.2, 0.15], [0.75, 0.07], [1.15, 0]], 16), H, [0, 0, 0], g).scale.z = 0.75;
    const canopy = k.mesh(new THREE.SphereGeometry(0.1, 14, 10), k.glass(), [0.42, 0, 0.09], g);
    canopy.scale.set(2.2, 0.8, 0.7);
    // Intakes and the twin tail fins.
    for (const side of [1, -1]) {
      k.mesh(k.rbox(0.5, 0.12, 0.12, 0.03), H, [-0.35, side * 0.17, -0.02], g);
      const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.25, 0], [-0.35, 0.3], [-0.22, 0.3]]), 0.02, 0.006), A, [-0.55, side * 0.15, 0.05], g);
      fin.rotation.x = PI / 2 - side * 0.35;
      k.mesh(k.slab(k.mirrored([[0.15, 0], [-0.2, 0.22], [-0.3, 0.22], [-0.25, 0]]), 0.02, 0.006), H, [-0.6, side * 0.12, 0], g).scale.y = side;
    }
    // Swing wings on pivots by the intakes.
    const wings = [1, -1].map((side) => {
      const w = new THREE.Group();
      w.position.set(-0.05, side * 0.2, 0);
      g.add(w);
      const shape = k.outline([[0.1, 0], [-0.2, 0.7], [-0.35, 0.7], [-0.25, 0]]);
      const wing = k.mesh(k.slab(shape, 0.025, 0.008), H, [0, 0, 0], w);
      wing.scale.y = side;
      k.mesh(new THREE.BoxGeometry(0.08, 0.06, 0.03), A, [-0.28, side * 0.66, 0.01], w);
      k.navLight(w, [-0.3, side * 0.7, 0.02], NAV(side), side > 0 ? 0 : 0.5);
      return { w, side };
    });
    // Legs (hidden in fighter mode) and the gunpod arm.
    const legs = [1, -1].map((side) => {
      const leg = new THREE.Group();
      leg.position.set(-0.55, side * 0.17, -0.08);
      g.add(leg);
      k.mesh(k.rbox(0.32, 0.1, 0.1, 0.03), H, [-0.16, 0, 0], leg);
      k.mesh(k.rbox(0.14, 0.13, 0.06, 0.02), A, [-0.34, 0, -0.02], leg);
      return leg;
    });
    const arm = new THREE.Group();
    arm.position.set(0.05, -0.24, -0.06);
    g.add(arm);
    k.mesh(k.rbox(0.24, 0.06, 0.06, 0.02), H, [0.1, 0, 0], arm);
    k.mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.4, 8).rotateZ(PI / 2), k.dark(), [0.32, 0, 0], arm);
    k.navLight(g, [1.15, 0, 0], '#ffffff', 0.3);
    const engines = [];
    for (const side of [1, -1]) engines.push(k.nozzle(g, -0.62, side * 0.17, -0.02, 0.075, 0.12));
    let f = 0;
    return {
      group: g, engines,
      update(t, ship) {
        f = ease(f, ship?.mode ? 1 : 0);
        for (const { w, side } of wings) w.rotation.z = side * (-0.55 + f * 0.75);
        for (const leg of legs) { leg.rotation.y = f * -1.2; leg.scale.setScalar(0.4 + f * 0.6); }
        arm.rotation.z = (1 - f) * -0.5;
        arm.position.y = -0.18 - f * 0.12;
        canopy.material.emissiveIntensity = f;
      },
    };
  },

  // Asgard-style warship: a broad grey hammerhead hull, two long forward
  // prongs framing a glowing beam emitter, and a dorsal blister of lit panels.
  asgard(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color, { roughness: 0.5, metalness: 0.6 });
    const D = k.hull(new THREE.Color(m.color).multiplyScalar(0.65));
    k.mesh(k.slab(k.mirrored([[0.45, 0.2], [0.2, 0.62], [-0.55, 0.7], [-0.9, 0.45], [-0.95, 0]]), 0.16, 0.05), H, [0, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.25, 0.15], [0.05, 0.42], [-0.6, 0.45], [-0.75, 0]]), 0.1, 0.03), D, [0, 0, 0.11], g);
    // The forward prongs and the emitter between them.
    for (const side of [1, -1]) {
      k.mesh(k.slab(k.outline([[1.2, side * 0.2], [0.95, side * 0.3], [0.3, side * 0.42], [0.25, side * 0.22]]), 0.1, 0.03), H, [0, 0, 0], g);
      k.windows(g, [1.0, side * 0.27, 0.06], [0.35, side * 0.38, 0.06], 7, 0.016, m.accent);
      k.navLight(g, [-0.9, side * 0.6, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    const emitter = k.mesh(new THREE.SphereGeometry(0.11, 16, 12), k.glow(m.accent, 2.4), [0.75, 0, 0.02], g);
    k.mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 20), k.dark(), [0.75, 0, 0.02], g).rotation.y = PI / 2;
    // Dorsal blister with a grid of glowing panels.
    const blister = k.mesh(new THREE.SphereGeometry(0.32, 24, 12, 0, PI * 2, 0, PI / 2), H, [-0.3, 0, 0.16], g);
    blister.rotation.x = PI / 2;
    blister.scale.set(1.3, 1, 0.45);
    for (let i = 0; i < 5; i++) for (const side of [1, -1]) k.mesh(new THREE.BoxGeometry(0.06, 0.04, 0.01), k.glow(m.accent, 1.4), [-0.5 + i * 0.1, side * (0.12 + (i % 2) * 0.05), 0.29 - Math.abs(i - 2) * 0.02], g);
    k.greebles(g, 10, [-0.85, -0.55], [0.15, 0.55], 0.08, 0.05, true, D);
    const engines = [];
    for (const y of [0.3, 0, -0.3]) engines.push(k.nozzle(g, -0.95, y, 0, 0.1, 0.12));
    return { group: g, engines, update(t) { emitter.material.opacity = 0.7 + 0.25 * Math.sin(t * 3); } };
  },

  // Improbability ship: a gleaming white egg-shaped hull with a golden band,
  // a ring of portholes and a lazily spinning gold ring around its middle.
  improbable(m, k) {
    const g = new THREE.Group();
    const W = k.plain(m.color, { roughness: 0.3, metalness: 0.3 });
    const Au = k.plain(m.accent, { roughness: 0.25, metalness: 1 });
    k.mesh(k.lathe([[-0.95, 0.05], [-0.8, 0.38], [-0.2, 0.55], [0.5, 0.45], [1.0, 0.15], [1.08, 0]], 32), W, [0, 0, 0], g).scale.z = 0.7;
    k.mesh(k.lathe([[-0.05, 0.56], [0.12, 0.555]], 32), Au, [0, 0, 0], g).scale.z = 0.71;
    k.windows(g, [0.7, -0.22, 0.2], [0.7, 0.22, 0.2], 5, 0.03, '#ffe6b0');
    const canopy = k.mesh(new THREE.SphereGeometry(0.2, 16, 10), k.glass('#2a2040'), [0.55, 0, 0.22], g);
    canopy.scale.set(1.3, 1, 0.5);
    const ring = new THREE.Group();
    k.mesh(new THREE.TorusGeometry(0.68, 0.035, 8, 48), Au, [0, 0, 0], ring);
    for (let i = 0; i < 8; i++) k.mesh(new THREE.SphereGeometry(0.035, 8, 6), k.glow(i % 2 ? '#ff7ad8' : '#7affe0', 2.2), [Math.cos(i * PI / 4) * 0.68, Math.sin(i * PI / 4) * 0.68, 0], ring);
    ring.position.set(-0.1, 0, 0);
    g.add(ring);
    // Little fins of no obvious purpose.
    for (const side of [1, -1]) {
      const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.3, 0], [-0.42, 0.2], [-0.25, 0.2]]), 0.03, 0.01), Au, [-0.6, side * 0.3, 0.05], g);
      fin.rotation.x = side * 0.9;
      k.navLight(g, [-0.88, side * 0.25, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    const engines = [k.nozzle(g, -0.95, 0, 0, 0.13, 0.14)];
    return { group: g, engines, update(t) { ring.rotation.x = Math.sin(t * 0.7) * 0.6; ring.rotation.y = t * 0.9; ring.rotation.z = t * 0.4; } };
  },

  // Thargoid-style flower: an eight-petalled dark hull around a glowing green
  // heart, the petals breathing open and shut, vents glowing between them.
  thargoid(m, k) {
    const g = new THREE.Group();
    const shell = k.organic('chitin', 1.1, { color: m.color, roughness: 0.45, metalness: 0.3 });
    const core = k.mesh(new THREE.SphereGeometry(0.2, 20, 14), k.glow(m.accent, 1.5), [0, 0, 0.05], g);
    k.mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.16, 8).rotateX(PI / 2), shell, [0, 0, -0.02], g);
    const petals: THREE.Group[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * PI * 2;
      const p = new THREE.Group();
      p.rotation.z = a;
      g.add(p);
      const inner = new THREE.Group();
      inner.position.set(0.32, 0, 0);
      p.add(inner);
      k.mesh(k.slab(k.mirrored([[0.68, 0], [0.45, 0.17], [0.05, 0.2], [0, 0]]), 0.06, 0.02), shell, [0, 0, 0], inner);
      line(k, inner, [V3(0.05, 0, 0.04), V3(0.35, 0.03, 0.05), V3(0.6, 0, 0.04)], 0.01, m.accent, 1.2);
      // Glowing vents between petals.
      k.mesh(new THREE.BoxGeometry(0.16, 0.03, 0.02), k.glow(m.accent, 1.1), [0.45 * Math.cos(PI / 8), 0.45 * Math.sin(PI / 8), 0.06], p).rotation.z = PI / 8;
      petals.push(inner);
    }
    const engines = [k.nozzle(g, -0.4, 0, -0.02, 0.1, 0.1)];
    return {
      group: g, engines,
      update(t) {
        petals.forEach((p, i) => { p.rotation.y = -0.12 - 0.1 * Math.sin(t * 1.8 + i * 0.8); });
        core.scale.setScalar(1 + 0.08 * Math.sin(t * 3.1));
      },
    };
  },

  // Culture contact unit: a long smooth hull like a pebble drawn out, no guns
  // to be seen, a soft line of light along each flank and a gently glowing
  // field-generator ring at the stern.
  culture(m, k) {
    const g = new THREE.Group();
    const H = k.plain(m.color, { roughness: 0.35, metalness: 0.2 });
    k.mesh(k.lathe([[-1.0, 0.1], [-0.8, 0.28], [-0.2, 0.36], [0.5, 0.3], [0.95, 0.14], [1.12, 0]], 32), H, [0, 0, 0], g).scale.set(1, 1, 0.55);
    k.mesh(k.lathe([[-0.6, 0.18], [0, 0.22], [0.5, 0.15], [0.7, 0]], 24), k.plain(m.accent, { roughness: 0.3, metalness: 0.4 }), [0, 0, 0.12], g).scale.set(1, 1, 0.4);
    for (const side of [1, -1]) {
      line(k, g, [V3(0.9, side * 0.12, 0.02), V3(0.4, side * 0.29, 0.03), V3(-0.3, side * 0.35, 0.03), V3(-0.85, side * 0.25, 0.02)], 0.012, m.engine, 1.4);
      k.windows(g, [0.6, side * 0.22, 0.12], [-0.2, side * 0.28, 0.12], 8, 0.014, '#fff2d8');
    }
    const ring = k.mesh(new THREE.TorusGeometry(0.22, 0.03, 8, 32), k.glow(m.engine, 1.8), [-0.98, 0, 0], g);
    ring.rotation.y = PI / 2;
    const engines = [[-1.0, 0, 0, 0.12]];
    return { group: g, engines, update(t) { ring.material.opacity = 0.6 + 0.3 * Math.sin(t * 1.3); } };
  },

  // Protoss-style arbiter: a golden crescent hull with blue crystal fins, a
  // floating crystal over the centre and glowing psionic seams.
  protoss(m, k) {
    const g = new THREE.Group();
    const Au = k.plain(m.color, { roughness: 0.55, metalness: 0.7 });
    const crys = k.plain(m.accent, { roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85, emissive: m.accent, emissiveIntensity: 0.6 });
    k.mesh(k.slab(k.mirrored([[0.9, 0.05], [0.55, 0.35], [0.05, 0.62], [-0.5, 0.7], [-0.75, 0.55], [-0.3, 0.38], [-0.5, 0.1], [-0.7, 0]]), 0.12, 0.04), Au, [0, 0, 0], g);
    k.mesh(k.lathe([[-0.55, 0.05], [-0.35, 0.2], [0.3, 0.17], [0.75, 0]], 20), Au, [0, 0, 0.06], g).scale.z = 0.6;
    for (const side of [1, -1]) {
      const fin = k.mesh(new THREE.OctahedronGeometry(0.2, 0), crys, [-0.45, side * 0.6, 0.06], g);
      fin.scale.set(1.6, 0.35, 0.5);
      fin.rotation.z = side * 0.5;
      line(k, g, [V3(0.75, side * 0.06, 0.08), V3(0.3, side * 0.32, 0.08), V3(-0.2, side * 0.55, 0.08), V3(-0.55, side * 0.62, 0.08)], 0.012, m.engine, 1.8);
      k.navLight(g, [-0.72, side * 0.55, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    const crystal = k.mesh(new THREE.OctahedronGeometry(0.16, 0), crys, [-0.05, 0, 0.32], g);
    crystal.scale.set(1, 1, 1.6);
    const glowCore = k.mesh(new THREE.SphereGeometry(0.07, 10, 8), k.glow(m.engine, 2.4), [-0.05, 0, 0.32], g);
    const engines = [];
    for (const y of [0.18, -0.18]) engines.push(k.nozzle(g, -0.55, y, 0.02, 0.08, 0.1));
    return { group: g, engines, update(t) { crystal.rotation.z = t * 0.8; crystal.position.z = 0.32 + 0.03 * Math.sin(t * 2); glowCore.position.z = crystal.position.z; } };
  },

  // Reaver hulk: a rusted freighter with scrap welded on at angles, painted
  // with blood-red streaks, harpoon tubes in the nose and an engine bay that
  // glows far too hot through the gaps in its shielding.
  reaver(m, k) {
    const g = new THREE.Group();
    const r = k.rng;
    const rust = k.hull(m.color, { roughness: 0.85, metalness: 0.4 });
    const red = k.plain(m.accent, { roughness: 0.8, metalness: 0.2 });
    k.mesh(k.rbox(1.3, 0.42, 0.26, 0.06), rust, [-0.1, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.9, 0.05], [0.7, 0.22], [0.5, 0.24], [0.5, 0]]), 0.2, 0.04), rust, [0, 0, 0], g);
    for (let i = 0; i < 10; i++) {
      const p = k.mesh(new THREE.BoxGeometry(0.1 + r() * 0.2, 0.08 + r() * 0.12, 0.02), r() < 0.3 ? red : rust, [-0.7 + r() * 1.3, (r() - 0.5) * 0.5, 0.13 + r() * 0.05], g);
      p.rotation.set((r() - 0.5) * 0.5, (r() - 0.5) * 0.5, (r() - 0.5) * 1.2);
    }
    // Jagged scrap spikes.
    for (let i = 0; i < 7; i++) {
      const side = i % 2 ? 1 : -1;
      const s = k.mesh(new THREE.ConeGeometry(0.035, 0.25 + r() * 0.15, 4), k.dark(), [0.5 - i * 0.18, side * 0.24, 0.05], g);
      s.rotation.z = side > 0 ? 0 : PI;
      s.rotation.x = (r() - 0.5) * 0.6;
    }
    // Harpoon tubes in the nose.
    for (const side of [1, -1]) k.mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.3, 8).rotateZ(PI / 2), k.dark(), [0.85, side * 0.1, 0.04], g);
    // The open engine bay.
    const heat = k.mesh(new THREE.BoxGeometry(0.3, 0.3, 0.2), k.glow(m.engine, 2.2), [-0.72, 0, 0.02], g);
    for (let i = 0; i < 4; i++) k.mesh(new THREE.BoxGeometry(0.04, 0.36, 0.22), rust, [-0.6 - i * 0.1, 0, 0.03], g);
    const engines = [];
    for (const y of [0.12, -0.12]) engines.push(k.nozzle(g, -0.8, y, 0, 0.12, 0.16));
    return { group: g, engines, update(t) { heat.material.opacity = 0.6 + 0.35 * Math.abs(Math.sin(t * 17) * Math.sin(t * 5.3)); } };
  },

  // Bounty hunter racer: a long red nose ending in the plasma cannon, a
  // bubble canopy, short forward-swept wings with vertical tips, and a
  // rotating ring engine at the back.
  marlin(m, k) {
    const g = new THREE.Group();
    const R = k.hull(m.color, { roughness: 0.4 });
    const W = k.plain(m.accent, { roughness: 0.5 });
    k.mesh(k.lathe([[-0.7, 0.1], [-0.45, 0.17], [0.1, 0.13], [0.8, 0.05], [1.0, 0.03]], 16), R, [0, 0, 0], g).scale.z = 0.8;
    k.mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.4, 10).rotateZ(PI / 2), k.dark(), [1.1, 0, 0], g);
    const muzzle = k.mesh(new THREE.SphereGeometry(0.04, 8, 6), k.glow(m.engine, 2.4), [1.3, 0, 0], g);
    const canopy = k.mesh(new THREE.SphereGeometry(0.13, 14, 10), k.glass(), [-0.15, 0, 0.11], g);
    canopy.scale.set(1.6, 1, 0.9);
    for (const side of [1, -1]) {
      k.mesh(k.slab(k.outline([[-0.35, 0], [0.0, side * 0.45], [-0.12, side * 0.48], [-0.5, 0]]), 0.03, 0.01), W, [0, 0, -0.02], g);
      k.mesh(k.slab(k.outline([[0, 0], [-0.15, 0], [-0.2, 0.18], [-0.08, 0.18]]), 0.02, 0.006), R, [0.02, side * 0.46, -0.02], g).rotation.x = PI / 2;
      k.navLight(g, [-0.05, side * 0.47, 0.15], NAV(side), side > 0 ? 0 : 0.5);
    }
    const ring = new THREE.Group();
    ring.position.set(-0.72, 0, 0);
    g.add(ring);
    k.mesh(new THREE.TorusGeometry(0.2, 0.045, 8, 24), k.dark(), [0, 0, 0], ring).rotation.y = PI / 2;
    for (let i = 0; i < 4; i++) k.mesh(new THREE.BoxGeometry(0.03, 0.18, 0.03), W, [0, 0, 0], ring).rotation.x = i * PI / 4;
    const engines = [[-0.75, 0, 0, 0.16]];
    return { group: g, engines, update(t) { ring.rotation.x = t * 3; muzzle.material.opacity = 0.6 + 0.3 * Math.sin(t * 6); } };
  },

  // Strong-interaction droplet: a flawless teardrop of mirror. Nothing else.
  droplet(m, k) {
    const g = new THREE.Group();
    const mirror = k.plain(m.color, { roughness: 0.02, metalness: 1, envMapIntensity: 1.4 });
    // A smooth teardrop: round nose forward, drawn out to a point aft.
    const curve = new THREE.SplineCurve([[-1.1, 0], [-0.8, 0.12], [-0.4, 0.3], [0, 0.44], [0.4, 0.48], [0.7, 0.42], [0.9, 0.28], [1.0, 0.12], [1.02, 0]].map(([x, r]) => new THREE.Vector2(x, r)));
    const pts = curve.getPoints(40).map((v): [number, number] => [v.x, v.y]);
    k.mesh(k.lathe(pts, 48), mirror, [0, 0, 0], g);
    // A faint glint that slides over the surface.
    const glint = k.mesh(new THREE.SphereGeometry(0.06, 10, 8), k.glow('#ffffff', 2.2, 0.8), [0.3, 0, 0.42], g);
    const engines = [[-1.05, 0, 0, 0.05]];
    return { group: g, engines, update(t) { const a = Math.sin(t * 0.6); glint.position.set(0.3 + a * 0.4, a * 0.1, 0.4 - Math.abs(a) * 0.12); } };
  },

  // Fleet monitor: a blunt armoured slab carrying one enormous lensed
  // disruptor projector on its spine, with sensor booms and a bridge tower.
  monitor(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color);
    const A = k.hull(m.accent, { roughness: 0.6 });
    k.mesh(k.slab(k.mirrored([[0.85, 0.2], [0.6, 0.45], [-0.8, 0.5], [-0.95, 0.3], [-0.95, 0]]), 0.2, 0.05), H, [0, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.6, 0.15], [0.4, 0.32], [-0.7, 0.34], [-0.8, 0]]), 0.1, 0.03), A, [0, 0, 0.13], g);
    // The projector: a long barrel ending in a dark lens ringed with red.
    k.mesh(new THREE.CylinderGeometry(0.11, 0.14, 1.1, 16).rotateZ(PI / 2), k.dark(), [0.2, 0, 0.26], g);
    const lens = k.mesh(new THREE.CircleGeometry(0.12, 24), k.glow(m.engine, 1.6), [0.76, 0, 0.26], g);
    lens.rotation.y = PI / 2;
    for (let i = 0; i < 4; i++) k.mesh(new THREE.TorusGeometry(0.15, 0.018, 6, 20), A, [-0.2 + i * 0.25, 0, 0.26], g).rotation.y = PI / 2;
    const charge = k.mesh(new THREE.TorusGeometry(0.15, 0.02, 6, 24), k.glow('#ff6040', 2), [0.74, 0, 0.26], g);
    charge.rotation.y = PI / 2;
    // Bridge tower and sensor booms.
    k.mesh(k.rbox(0.18, 0.2, 0.22, 0.03), H, [-0.6, 0, 0.3], g);
    k.windows(g, [-0.5, -0.08, 0.38], [-0.5, 0.08, 0.38], 5, 0.016);
    for (const side of [1, -1]) {
      const boom = k.mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 6), k.dark(), [0.35, side * 0.55, 0.02], g);
      boom.rotation.z = side * 0.4;
      k.mesh(new THREE.SphereGeometry(0.03, 8, 6), k.glow('#bfe8ff', 1.8), [0.45, side * 0.78, 0.02], g);
      k.windows(g, [0.55, side * 0.42, 0.06], [-0.8, side * 0.48, 0.06], 12, 0.016, '#ffd88a');
      k.navLight(g, [-0.92, side * 0.45, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    k.greebles(g, 10, [-0.85, 0.4], [0.18, 0.3], 0.18, 0.05);
    const engines = [];
    for (const y of [0.3, 0.1, -0.1, -0.3]) engines.push(k.nozzle(g, -0.95, y, 0, 0.08, 0.1));
    return { group: g, engines, update(t) { charge.material.opacity = 0.5 + 0.4 * Math.sin(t * 4); } };
  },

  // Andromeda-style warship: a long central hull with three rings of
  // decks forward, a slipstream drive pod, point-defence turrets everywhere
  // and two outrigger fins.
  andromeda(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color);
    const A = k.hull(m.accent);
    k.mesh(k.lathe([[-1.0, 0.1], [-0.8, 0.16], [0.6, 0.16], [0.95, 0.1], [1.1, 0]], 20), H, [0, 0, 0], g).scale.z = 0.8;
    // Three stacked rings of decks around the forward hull.
    [[0.45, 0.42], [0.15, 0.5], [-0.15, 0.44]].forEach(([x, r]) => {
      k.mesh(k.disc([[0.15, -0.05], [r, -0.03], [r, 0.03], [0.15, 0.05]], 40), H, [x, 0, 0], g).scale.z = 1;
      k.mesh(new THREE.TorusGeometry(r, 0.01, 4, 40), k.glow('#bcd4ff', 0.8, 0.6), [x, 0, 0.035], g);
      k.windows(g, [x, -r * 0.8, 0.04], [x, r * 0.8, 0.04], 7, 0.016, '#fff0c8');
    });
    for (const side of [1, -1]) {
      const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.5, 0], [-0.7, 0.55], [-0.45, 0.55]]), 0.03, 0.01), A, [-0.3, side * 0.1, 0], g);
      fin.scale.y = side;
      for (let i = 0; i < 3; i++) k.turret(g, [-0.45 - i * 0.12, side * (0.25 + i * 0.1), 0.03], 0.03, side * PI / 2);
      k.navLight(g, [-0.98, side * 0.56, 0.02], NAV(side), side > 0 ? 0 : 0.5);
    }
    for (const a of [0, 2, 4]) k.turret(g, [0.15 + Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.06], 0.03, a);
    const pod = k.mesh(new THREE.SphereGeometry(0.16, 16, 10), k.glow(m.engine, 1.4, 0.7), [-0.85, 0, 0.12], g);
    pod.scale.set(1.6, 1, 0.6);
    const engines = [];
    for (const y of [0.12, -0.12]) engines.push(k.nozzle(g, -1.0, y, 0, 0.09, 0.12));
    return { group: g, engines, update(t) { pod.material.opacity = 0.5 + 0.3 * Math.sin(t * 2.2); } };
  },

  // Light jet: a matte black dart traced with neon lines, a canopy strip and
  // glowing wingtips. The engine glow matches the light wall it lays.
  lightjet(m, k) {
    const g = new THREE.Group();
    const B = k.plain(m.color, { roughness: 0.35, metalness: 0.6 });
    k.mesh(k.slab(k.mirrored([[1.1, 0], [0.4, 0.12], [-0.3, 0.6], [-0.6, 0.62], [-0.5, 0.2], [-0.75, 0.12], [-0.8, 0]]), 0.1, 0.03), B, [0, 0, 0], g);
    k.mesh(k.lathe([[-0.6, 0.05], [-0.3, 0.12], [0.3, 0.1], [0.8, 0]], 12), B, [0, 0, 0.05], g).scale.z = 0.7;
    const neon: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
    for (const side of [1, -1]) {
      neon.push(line(k, g, [V3(1.08, 0, 0.04), V3(0.4, side * 0.13, 0.05), V3(-0.28, side * 0.6, 0.05), V3(-0.58, side * 0.61, 0.05)], 0.02, m.accent, 2.4));
      neon.push(line(k, g, [V3(-0.5, side * 0.2, 0.05), V3(-0.72, side * 0.13, 0.05)], 0.02, m.accent, 2.4));
      k.mesh(new THREE.BoxGeometry(0.08, 0.04, 0.04), k.glow(m.accent, 2.4), [-0.58, side * 0.61, 0.03], g);
    }
    k.mesh(new THREE.BoxGeometry(0.4, 0.05, 0.03), k.glow(m.accent, 1.2, 0.7), [0.15, 0, 0.13], g);
    const engines = [[-0.8, 0, 0, 0.09]];
    return { group: g, engines, update(t) { for (const n of neon) n.material.opacity = 0.8 + 0.15 * Math.sin(t * 9); } };
  },
};
