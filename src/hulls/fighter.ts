// Heavy-frame fighter: a central cockpit body with four arms in an X,
// each ending in an engine pod, so it can flip and thrust any way.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const fighter: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
  k.mesh(k.rbox(0.9, 0.26, 0.2, 0.06), H, [-0.05, 0, 0], g);
  k.mesh(k.lathe([[0.38, 0.13], [0.65, 0.1], [0.85, 0.04], [0.9, 0]], 16), H, [0, 0, 0], g).scale.z = 0.75;
  const canopy = k.mesh(new THREE.SphereGeometry(0.09, 16, 10), k.glass(), [0.42, 0, 0.1], g);
  canopy.scale.set(1.8, 0.9, 0.6);
  k.mesh(new THREE.BoxGeometry(0.5, 0.05, 0.012), A, [-0.15, 0, 0.105], g);
  const engines = [];
  for (const sy of [1, -1]) {
    for (const sz of [1, -1]) {
      // Arm from the hub out to the pod.
      const arm = k.mesh(k.rbox(0.18, 0.7, 0.05, 0.02), sz > 0 ? H : A, [-0.25, sy * 0.4, sz * 0.12], g);
      arm.rotation.x = sy * sz * 0.38;
      const py = sy * 0.72, pz = sz * 0.25;
      k.mesh(k.lathe([[-0.72, 0], [-0.72, 0.09], [-0.3, 0.1], [-0.1, 0.07], [0.02, 0]], 16), H, [0, py, pz], g);
      k.mesh(new THREE.BoxGeometry(0.08, 0.02, 0.04), A, [-0.4, py + sy * 0.09, pz], g);
      engines.push(k.nozzle(g, -0.72, py, pz, 0.075, 0.1));
    }
    // Gun mount on the body's lower flank, the barrel running forward from it.
    k.mesh(k.rbox(0.26, 0.08, 0.08, 0.025), A, [0.27, sy * 0.15, -0.07], g);
    const gun = k.mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.5, 8), k.dark(), [0.55, sy * 0.15, -0.07], g);
    gun.rotation.z = PI / 2;
    k.navLight(g, [-0.1, sy * 0.86, 0.25], sy > 0 ? '#ff3030' : '#30ff60', sy > 0 ? 0 : 0.5);
  }
  return { group: g, engines };
};
