// Golden battlecruiser: a sweeping crescent of gilded domes and horns, rows
// of lit windows, missile bays along the flanks and a web emitter dish at
// the bow.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const warden: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const gold = k.hull(m.color, { metalness: 0.75, roughness: 0.5, detail: 0.6 });
  const bronze = k.hull(m.accent, { metalness: 0.7, roughness: 0.5 });
  k.mesh(k.lathe([[-0.8, 0.1], [-0.6, 0.24], [0.0, 0.3], [0.5, 0.2], [0.85, 0.06], [0.95, 0]], 32), gold, [0, 0, 0], g).scale.z = 0.5;
  // Domes along the spine.
  for (const [x, r] of [[0.35, 0.12], [0.0, 0.17], [-0.4, 0.14]]) {
    const d = k.mesh(new THREE.SphereGeometry(r, 24, 12, 0, PI * 2, 0, PI / 2), gold, [x, 0, 0.1], g);
    d.rotation.x = PI / 2;
    d.scale.set(1.3, 1, 0.8);
    k.mesh(new THREE.TorusGeometry(r, 0.012, 6, 24), bronze, [x, 0, 0.1], g).scale.set(1.3, 1, 1);
  }
  for (const side of [1, -1]) {
    // Forward-curving horns.
    const s = new THREE.Shape();
    s.moveTo(-0.3, 0.2);
    s.bezierCurveTo(0.0, 0.55, 0.45, 0.6, 0.85, 0.42);
    s.bezierCurveTo(0.4, 0.45, 0.05, 0.38, -0.55, 0.18);
    s.closePath();
    const horn = k.mesh(k.slab(s, 0.06, 0.025, 3), gold, [0, 0, -0.01], g);
    horn.scale.y = side;
    k.mesh(new THREE.SphereGeometry(0.03, 10, 8), k.glow('#ffcf70', 2), [0.84, side * 0.42, 0], g);
    k.windows(g, [0.5, side * 0.21, 0.06], [-0.65, side * 0.24, 0.06], 14, 0.016, '#ffe0a0');
    // Missile bays.
    for (let i = 0; i < 3; i++) {
      k.mesh(k.rbox(0.1, 0.06, 0.06, 0.015), bronze, [0.15 - i * 0.2, side * 0.29, 0.02], g);
      k.mesh(new THREE.CircleGeometry(0.018, 10), k.glow('#ffb060', 1.6), [0.201 - i * 0.2, side * 0.29, 0.02], g).rotation.y = PI / 2;
    }
    k.navLight(g, [-0.75, side * 0.2, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  // Web emitter dish.
  const dish = k.mesh(new THREE.CylinderGeometry(0.09, 0.03, 0.04, 20), bronze, [0.92, 0, 0.04], g);
  dish.rotation.z = PI / 2;
  const emitter = k.mesh(new THREE.CircleGeometry(0.07, 20), k.glow('#6ad8ff', 2), [0.945, 0, 0.04], g);
  emitter.rotation.y = PI / 2;
  const engines = [];
  for (const [y, z, r] of [[0, 0, 0.1], [0.17, 0, 0.07], [-0.17, 0, 0.07]]) engines.push(k.nozzle(g, -0.8, y, z, r, r * 1.1));
  return { group: g, engines, update(t) { emitter.rotation.x = t * 2; emitter.material.opacity = 0.7 + 0.25 * wave(t, 5); } };
};
