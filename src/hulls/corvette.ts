// Martian corvette: a lean, practical stack of hull segments with a big
// fusion drive bell, PDC turrets, radiator fins and the keel railgun's long
// barrel running out past the nose.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const corvette: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color, { roughness: 0.6, metalness: 0.4 });
  const A = k.plain(m.accent, { roughness: 0.5, metalness: 0.3 });
  // Stacked hull segments, nose to tail.
  [[0.55, 0.24, 0.13], [0.25, 0.3, 0.16], [-0.08, 0.32, 0.17], [-0.4, 0.3, 0.16]].forEach(([x, w, h], i) => {
    k.mesh(k.rbox(0.3, w, h * 2 * 0.6, 0.03), H, [x, 0, 0], g);
    k.mesh(new THREE.BoxGeometry(0.02, w + 0.01, h * 1.2 + 0.01), k.dark(), [x - 0.16, 0, 0], g);
    if (i === 1) k.mesh(new THREE.BoxGeometry(0.28, 0.04, 0.012), A, [x, 0, h * 0.6 + 0.006], g);
  });
  k.mesh(k.lathe([[0.7, 0.12], [0.82, 0.09], [0.9, 0.0]], 6), H, [0, 0, 0], g).scale.z = 0.6;
  k.windows(g, [0.7, -0.06, 0.07], [0.7, 0.06, 0.07], 4, 0.016, '#cfe8ff');
  // Keel railgun along the belly, out past the nose.
  k.mesh(new THREE.BoxGeometry(1.15, 0.06, 0.05), k.dark(), [0.25, 0, -0.11], g);
  const rails: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  for (const y of [0.025, -0.025]) rails.push(k.mesh(new THREE.BoxGeometry(0.5, 0.012, 0.02), k.glow('#9fdcff', 1.3, 0.8), [0.75, y, -0.11], g));
  // PDC turrets on the corners.
  for (const [x, y, z] of [[0.5, 0.13, 0.08], [0.5, -0.13, 0.08], [-0.2, 0.17, 0.1], [-0.2, -0.17, 0.1], [0.1, 0.16, -0.08], [0.1, -0.16, -0.08]]) k.turret(g, [x, y, z], 0.035, Math.sign(y) * 0.4);
  for (const side of [1, -1]) {
    // Radiator fins.
    for (let i = 0; i < 3; i++) k.mesh(new THREE.BoxGeometry(0.06, 0.2, 0.012), k.plain('#3a3f45', { roughness: 0.8 }), [-0.3 - i * 0.08, side * 0.26, 0.0], g);
    k.navLight(g, [-0.5, side * 0.17, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  // The drive: a big bell and its mount.
  k.mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.12, 16), k.dark(), [-0.6, 0, 0], g).rotation.z = PI / 2;
  const engines = [k.nozzle(g, -0.66, 0, 0, 0.15, 0.24)];
  return { group: g, engines, update(t) { for (const r of rails) r.material.opacity = 0.45 + 0.35 * Math.abs(wave(t, 1.7)); } };
};
