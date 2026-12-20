// Asgard-style warship: a broad grey hammerhead hull, two long forward
// prongs framing a glowing beam emitter, and a dorsal blister of lit panels.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const asgard: HullBuilder = (m, k) => {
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
  return { group: g, engines, update(t) { emitter.material.opacity = 0.7 + 0.25 * wave(t, 3); } };
};
