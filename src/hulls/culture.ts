// Culture contact unit: a long smooth hull like a pebble drawn out, no guns
// to be seen, a soft line of light along each flank and a gently glowing
// field-generator ring at the stern.

import * as THREE from 'three';
import { V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const culture: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.plain(m.color, { roughness: 0.35, metalness: 0.2 });
  k.mesh(k.lathe([[-1.0, 0.1], [-0.8, 0.28], [-0.2, 0.36], [0.5, 0.3], [0.95, 0.14], [1.12, 0]], 32), H, [0, 0, 0], g).scale.set(1, 1, 0.55);
  k.mesh(k.lathe([[-0.6, 0.18], [0, 0.22], [0.5, 0.15], [0.7, 0]], 24), k.plain(m.accent, { roughness: 0.3, metalness: 0.4 }), [0, 0, 0.12], g).scale.set(1, 1, 0.4);
  for (const side of [1, -1]) {
    line(k, g, [V3(0.9, side * 0.12, 0.02), V3(0.4, side * 0.29, 0.03), V3(-0.3, side * 0.35, 0.03), V3(-0.85, side * 0.25, 0.02)], 0.012, m.engine, 1.4);
    k.windows(g, [0.6, side * 0.22, 0.12], [-0.2, side * 0.28, 0.12], 8, 0.014, '#fff2d8');
  }
  const ring = k.mesh(new THREE.TorusGeometry(0.22, 0.03, 8, 32), k.glow(m.engine, 1.8), [-0.98, 0, 0], g);
  ring.rotation.y = PI / 2;
  const engines = [[-1.0, 0, 0, 0.12]];
  return { group: g, engines, update(t) { ring.material.opacity = 0.6 + 0.3 * wave(t, 1.3); } };
};
