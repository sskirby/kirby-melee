// Fleet monitor: a blunt armoured slab carrying one enormous lensed
// disruptor projector on its spine, with sensor booms and a bridge tower.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const monitor: HullBuilder = (m, k) => {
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
    boom.rotation.z = -side * 0.4; // outer end at the light
    k.mesh(new THREE.SphereGeometry(0.03, 8, 6), k.glow('#bfe8ff', 1.8), [0.45, side * 0.78, 0.02], g);
    k.windows(g, [0.55, side * 0.42, 0.06], [-0.8, side * 0.48, 0.06], 12, 0.016, '#ffd88a');
    k.navLight(g, [-0.92, side * 0.45, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  k.greebles(g, 10, [-0.85, 0.4], [0.18, 0.3], 0.18, 0.05);
  const engines = [];
  for (const y of [0.3, 0.1, -0.1, -0.3]) engines.push(k.nozzle(g, -0.95, y, 0, 0.08, 0.1));
  return { group: g, engines, update(t) { charge.material.opacity = 0.5 + 0.4 * wave(t, 4); } };
};
