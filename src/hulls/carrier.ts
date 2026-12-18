// Long armoured carrier: a heavy prow, ribbed spine, twin flight pods with
// lit hangar mouths, flak turrets everywhere and a cluster of engines.

import * as THREE from 'three';
import type { HullBuilder } from './kit.ts';

export const carrier: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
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
  k.mesh(k.rbox(0.1, 0.36, 0.2, 0.03), k.dark(), [-0.95, 0, 0], g);
  for (const [y, z] of [[0, 0], [0.11, 0.04], [-0.11, 0.04], [0.11, -0.05], [-0.11, -0.05]]) engines.push(k.nozzle(g, -1.0, y, z, 0.055, 0.07));
  return { group: g, engines };
};
