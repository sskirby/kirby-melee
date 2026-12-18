// Protoss-style arbiter: a golden crescent hull with blue crystal fins, a
// floating crystal over the centre and glowing psionic seams.

import * as THREE from 'three';
import { V3, NAV, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const protoss: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const Au = k.plain(m.color, { roughness: 0.55, metalness: 0.7 });
  const crys = k.plain(m.accent, { roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85, emissive: m.accent, emissiveIntensity: 0.6 });
  k.mesh(k.slab(k.mirrored([[0.9, 0.05], [0.55, 0.35], [0.05, 0.62], [-0.5, 0.7], [-0.75, 0.55], [-0.3, 0.38], [-0.5, 0.1], [-0.7, 0]]), 0.12, 0.04), Au, [0, 0, 0], g);
  k.mesh(k.lathe([[-0.55, 0.05], [-0.35, 0.2], [0.3, 0.17], [0.75, 0]], 20), Au, [0, 0, 0.06], g).scale.z = 0.6;
  for (const side of [1, -1]) {
    const fin = k.mesh(new THREE.OctahedronGeometry(0.2, 0), crys, [-0.45, side * 0.6, 0.06], g);
    fin.scale.set(1.6, 0.35, 0.5);
    fin.rotation.z = side * 0.5;
    line(k, g, [V3(0.75, side * 0.06, 0.08), V3(0.3, side * 0.32, 0.08), V3(-0.2, side * 0.55, 0.08), V3(-0.55, side * 0.62, 0.08)], 0.012, m.engine, 1.8);
    k.navLight(g, [-0.72, side * 0.55, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  const crystal = k.mesh(new THREE.OctahedronGeometry(0.16, 0), crys, [-0.05, 0, 0.32], g);
  crystal.scale.set(1, 1, 1.6);
  const glowCore = k.mesh(new THREE.SphereGeometry(0.07, 10, 8), k.glow(m.engine, 2.4), [-0.05, 0, 0.32], g);
  const engines = [];
  for (const y of [0.18, -0.18]) engines.push(k.nozzle(g, -0.55, y, 0.02, 0.08, 0.1));
  return { group: g, engines, update(t) { crystal.rotation.z = t * 0.8; crystal.position.z = 0.32 + 0.03 * Math.sin(t * 2); glowCore.position.z = crystal.position.z; } };
};
