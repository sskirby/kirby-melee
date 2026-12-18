// Light jet: a matte black dart traced with neon lines, a canopy strip and
// glowing wingtips. The engine glow matches the light wall it lays.

import * as THREE from 'three';
import { V3, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const lightjet: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const B = k.plain(m.color, { roughness: 0.35, metalness: 0.6 });
  k.mesh(k.slab(k.mirrored([[1.1, 0], [0.4, 0.12], [-0.3, 0.6], [-0.6, 0.62], [-0.5, 0.2], [-0.75, 0.12], [-0.8, 0]]), 0.1, 0.03), B, [0, 0, 0], g);
  k.mesh(k.lathe([[-0.6, 0.05], [-0.3, 0.12], [0.3, 0.1], [0.8, 0]], 12), B, [0, 0, 0.05], g).scale.z = 0.7;
  const neon: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  for (const side of [1, -1]) {
    neon.push(line(k, g, [V3(1.08, 0, 0.04), V3(0.4, side * 0.13, 0.05), V3(-0.28, side * 0.6, 0.05), V3(-0.58, side * 0.61, 0.05)], 0.02, m.accent, 2.4));
    neon.push(line(k, g, [V3(-0.5, side * 0.2, 0.05), V3(-0.72, side * 0.13, 0.05)], 0.02, m.accent, 2.4));
    k.mesh(new THREE.BoxGeometry(0.08, 0.04, 0.04), k.glow(m.accent, 2.4), [-0.58, side * 0.61, 0.03], g);
  }
  k.mesh(new THREE.BoxGeometry(0.4, 0.05, 0.03), k.glow(m.accent, 1.2, 0.7), [0.15, 0, 0.13], g);
  const engines = [[-0.8, 0, 0, 0.09]];
  return { group: g, engines, update(t) { for (const n of neon) n.material.opacity = 0.8 + 0.15 * Math.sin(t * 9); } };
};
