// Improbability ship: a gleaming white egg-shaped hull with a golden band,
// a ring of portholes and a lazily spinning gold ring around its middle.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const improbable: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const W = k.plain(m.color, { roughness: 0.3, metalness: 0.3 });
  const Au = k.plain(m.accent, { roughness: 0.25, metalness: 1 });
  k.mesh(k.lathe([[-0.95, 0.05], [-0.8, 0.38], [-0.2, 0.55], [0.5, 0.45], [1.0, 0.15], [1.08, 0]], 32), W, [0, 0, 0], g).scale.z = 0.7;
  k.mesh(k.lathe([[-0.05, 0.56], [0.12, 0.555]], 32), Au, [0, 0, 0], g).scale.z = 0.71;
  k.windows(g, [0.7, -0.22, 0.2], [0.7, 0.22, 0.2], 5, 0.03, '#ffe6b0');
  const canopy = k.mesh(new THREE.SphereGeometry(0.2, 16, 10), k.glass('#2a2040'), [0.55, 0, 0.22], g);
  canopy.scale.set(1.3, 1, 0.5);
  const ring = new THREE.Group();
  k.mesh(new THREE.TorusGeometry(0.68, 0.035, 8, 48), Au, [0, 0, 0], ring);
  for (let i = 0; i < 8; i++) k.mesh(new THREE.SphereGeometry(0.035, 8, 6), k.glow(i % 2 ? '#ff7ad8' : '#7affe0', 2.2), [Math.cos(i * PI / 4) * 0.68, Math.sin(i * PI / 4) * 0.68, 0], ring);
  ring.position.set(-0.1, 0, 0);
  g.add(ring);
  // Little fins of no obvious purpose.
  for (const side of [1, -1]) {
    const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.3, 0], [-0.42, 0.2], [-0.25, 0.2]]), 0.03, 0.01), Au, [-0.6, side * 0.3, 0.05], g);
    fin.scale.y = side;
    fin.rotation.x = side * 0.9;
    k.navLight(g, [-0.88, side * 0.25, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  const engines = [k.nozzle(g, -0.95, 0, 0, 0.13, 0.14)];
  return { group: g, engines, update(t) { ring.rotation.x = wave(t, 0.7) * 0.6; ring.rotation.y = t * 0.9; ring.rotation.z = t * 0.4; } };
};
