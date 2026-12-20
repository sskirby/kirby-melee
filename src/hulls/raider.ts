// Chrome raider: a rounded hull with swept blade wings and a red eye that
// sweeps side to side in a dark visor slot.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const raider: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  // Brushed chrome. Smoother than this and the sun's highlight on the hull
  // blows past the bloom threshold, so it flashes as the ship turns and banks.
  const C = k.hull(new THREE.Color(m.color).multiplyScalar(0.72), { metalness: 0.85, roughness: 0.5, detail: 0.7 });
  k.mesh(k.slab(k.mirrored([[0.82, 0.22], [0.55, 0.4], [0.3, 0.42], [-0.3, 0.28], [-0.68, 0.18], [-0.72, 0]]), 0.18, 0.07, 3), C, [0, 0, 0], g);
  const head = k.mesh(new THREE.SphereGeometry(0.4, 32, 16), C, [0.4, 0, 0.1], g);
  head.scale.set(1.1, 0.75, 0.32);
  // Visor slot and the sweeping eye.
  k.mesh(new THREE.BoxGeometry(0.06, 0.42, 0.07), k.dark({ color: '#08090c' }), [0.86, 0, 0.03], g);
  const eye = k.mesh(new THREE.BoxGeometry(0.03, 0.08, 0.04), k.glow(m.accent, 2.6), [0.895, 0, 0.03], g);
  k.mesh(new THREE.BoxGeometry(0.02, 0.4, 0.02), k.glow(m.accent, 1.2, 0.35), [0.892, 0, 0.03], g);
  for (const side of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.rotation.x = side * 0.18;
    g.add(pivot);
    const blade = k.mesh(k.slab(k.outline([[0.4, 0.3], [-0.42, 1.02], [-0.6, 1.0], [-0.3, 0.28]]), 0.045, 0.02, 3), C, [0, 0, 0], pivot);
    blade.scale.y = side;
    const line = k.mesh(new THREE.BoxGeometry(0.8, 0.012, 0.012), k.glow(m.accent, 1.4, 0.8), [0, side * 0.62, 0.035], pivot);
    line.rotation.z = -side * Math.atan2(0.72, 0.82);
    // Wing gun: a pod slung under the blade, its barrel reaching forward
    // past the leading edge (which crosses y = 0.6 at x = 0.06).
    k.mesh(k.rbox(0.26, 0.07, 0.06, 0.02), C, [-0.04, side * 0.6, -0.04], pivot);
    k.mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.36, 8), k.dark(), [0.24, side * 0.6, -0.04], pivot).rotation.z = PI / 2;
  }
  k.greebles(g, 6, [-0.55, -0.1], [0.05, 0.18], 0.08, 0.05, true, C);
  const engines = [k.nozzle(g, -0.68, 0.11, 0, 0.07, 0.08), k.nozzle(g, -0.68, -0.11, 0, 0.07, 0.08)];
  return { group: g, engines, update(t) { eye.position.y = 0.17 * wave(t, 2.2); } };
};
