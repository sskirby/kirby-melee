// Arrowhead capital ship: stepped dorsal terraces, a command block aft,
// turret batteries along the edges and a bank of big engines.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const cruiser: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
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
    const strip = k.mesh(new THREE.BoxGeometry(len * 0.88, 0.025, 0.01), k.dark(), [0.08, side * 0.3, 0.075], g);
    strip.rotation.z = -side * Math.atan2(0.62, 1.9);
  }
  // Command block, bridge plate and sensor mast.
  k.mesh(k.rbox(0.28, 0.34, 0.14), H, [-0.7, 0, 0.27], g);
  k.mesh(k.rbox(0.12, 0.56, 0.05, 0.02), A, [-0.66, 0, 0.36], g);
  k.windows(g, [-0.6, -0.24, 0.37], [-0.6, 0.24, 0.37], 9, 0.016);
  const mast = k.mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.18, 6), k.dark(), [-0.78, 0, 0.43], g);
  mast.rotation.x = PI / 2;
  const dish = k.mesh(new THREE.CylinderGeometry(0.06, 0.02, 0.02, 16), k.plain(m.accent), [-0.78, 0, 0.5], g);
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
  k.mesh(new THREE.BoxGeometry(0.08, 1.1, 0.16), k.dark(), [-0.98, 0, 0], g);
  for (const [y, r] of [[0, 0.12], [0.28, 0.11], [-0.28, 0.11], [0.5, 0.07], [-0.5, 0.07]]) engines.push(k.nozzle(g, -1.0, y, 0, r, r * 1.1));
  return { group: g, engines };
};
