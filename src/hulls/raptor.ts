// Bird of prey: a head on a long neck, wide down-swept feathered wings with
// wingtip cannons, and a glowing engine band.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const raptor: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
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
    const gun = k.mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.3, 8), k.dark(), [-0.02, side * 0.9, 0.0], pivot);
    gun.rotation.z = PI / 2;
    k.mesh(new THREE.SphereGeometry(0.025, 8, 6), k.glow(m.engine, 2), [0.14, side * 0.9, 0], pivot);
    k.navLight(pivot, [-0.2, side * 0.88, 0.03], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
  }
  k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.05), k.glow(m.engine, 1.8), [-0.72, 0, 0], g);
  const engines = [[-0.76, 0.12, 0, 0.07], [-0.76, -0.12, 0, 0.07]];
  return { group: g, engines };
};
