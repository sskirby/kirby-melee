// Gothic cathedral battleship: an armoured ram prow, a spine of spires that
// rises to a great cathedral tower aft, flying buttresses, and long rows of
// lit gun ports along both flanks for its broadsides.

import * as THREE from 'three';
import { PI, NAV, barrel } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const cathedral: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent, { metalness: 0.8, roughness: 0.4 });
  const D = k.hull(new THREE.Color(m.color).multiplyScalar(0.6));
  k.mesh(k.slab(k.mirrored([[0.98, 0.05], [0.8, 0.2], [0.55, 0.27], [-0.82, 0.3], [-0.95, 0.24], [-0.97, 0]]), 0.2, 0.05), H, [0, 0, 0], g);
  k.mesh(k.slab(k.mirrored([[0.7, 0.04], [0.5, 0.17], [-0.75, 0.2], [-0.82, 0]]), 0.1, 0.03), D, [0, 0, 0.13], g);
  // Ram prow: a gilded wedge with a spike.
  k.mesh(k.slab(k.mirrored([[1.2, 0], [0.9, 0.2], [0.72, 0.22], [0.78, 0]]), 0.14, 0.04), A, [0, 0, -0.02], g);
  const spike = k.mesh(new THREE.ConeGeometry(0.05, 0.22, 8), A, [1.25, 0, -0.02], g);
  spike.rotation.z = -PI / 2;
  for (const z of [0.05, -0.08]) k.mesh(new THREE.BoxGeometry(0.3, 0.42, 0.02), A, [0.85, 0, z], g).scale.y = 0.9;
  // Spine of spires, rising toward the cathedral.
  [[0.45, 0.08, 0.1], [0.2, 0.1, 0.13], [-0.05, 0.12, 0.16], [-0.28, 0.13, 0.2]].forEach(([x, w, h]) => {
    k.mesh(k.rbox(w, w * 0.9, h, 0.015), H, [x, 0, 0.18 + h / 2], g);
    const sp = k.mesh(new THREE.ConeGeometry(w * 0.45, h * 0.9, 4), D, [x, 0, 0.18 + h + h * 0.45], g);
    sp.rotation.x = PI / 2;
  });
  // The cathedral: a tall nave with flanking towers, a rose window and a gold spire.
  k.mesh(k.rbox(0.32, 0.26, 0.26, 0.03), H, [-0.6, 0, 0.3], g);
  for (const side of [1, -1]) {
    k.mesh(k.rbox(0.1, 0.08, 0.36, 0.02), H, [-0.52, side * 0.15, 0.32], g);
    const t = k.mesh(new THREE.ConeGeometry(0.05, 0.16, 4), D, [-0.52, side * 0.15, 0.58], g);
    t.rotation.x = PI / 2;
  }
  const nave = k.mesh(new THREE.ConeGeometry(0.1, 0.38, 4), A, [-0.62, 0, 0.62], g);
  nave.rotation.x = PI / 2;
  const rose = k.mesh(new THREE.CircleGeometry(0.075, 16), k.glow('#ffb060', 1.6), [-0.44, 0, 0.36], g);
  rose.rotation.y = PI / 2;
  k.mesh(new THREE.TorusGeometry(0.075, 0.012, 6, 16), A, [-0.439, 0, 0.36], g).rotation.y = PI / 2;
  k.windows(g, [-0.44, -0.1, 0.26], [-0.44, 0.1, 0.26], 6, 0.018, '#ffcf8a');
  for (const side of [1, -1]) {
    // Flying buttresses from the flank up to the spine.
    for (let i = 0; i < 6; i++) {
      const x = 0.45 - i * 0.22;
      const b = k.mesh(k.slab(k.outline([[0, 0], [0.04, 0], [0.02, 0.16], [-0.02, 0.16]]), 0.02, 0.006), D, [x, side * 0.27, 0.06], g);
      b.rotation.x = side * (PI / 2 - 0.5);
    }
    // Two decks of gun ports and macrocannon batteries pointing out sideways.
    k.windows(g, [0.5, side * 0.272, 0.03], [-0.8, side * 0.31, 0.03], 18, 0.02, m.engine);
    k.windows(g, [0.45, side * 0.27, -0.05], [-0.8, side * 0.31, -0.05], 16, 0.016, '#ff9a4a');
    for (let i = 0; i < 4; i++) {
      const x = 0.3 - i * 0.3;
      k.mesh(k.rbox(0.12, 0.06, 0.08, 0.015), A, [x, side * 0.31, 0.12], g);
      for (const dx of [-0.03, 0.03]) barrel(k, g, [x + dx, side * 0.33, 0.13], 0.12, 0.012, side * PI / 2);
    }
    k.navLight(g, [-0.9, side * 0.27, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  k.greebles(g, 12, [-0.75, 0.55], [0.04, 0.17], 0.18, 0.04, true, D);
  k.navLight(g, [1.28, 0, 0], '#ffffff', 0.3);
  const engines = [];
  k.mesh(k.rbox(0.1, 0.52, 0.22, 0.03), k.dark(), [-0.96, 0, 0], g);
  for (const [y, z, r] of [[0.13, 0.05, 0.09], [-0.13, 0.05, 0.09], [0.13, -0.07, 0.07], [-0.13, -0.07, 0.07], [0, 0, 0.06]]) engines.push(k.nozzle(g, -1.0, y, z, r, r * 1.1));
  return { group: g, engines, update(t) { rose.material.opacity = 0.75 + 0.2 * wave(t, 1.5); } };
};
