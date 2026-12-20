// Thargoid-style flower: an eight-petalled dark hull around a glowing green
// heart, the petals breathing open and shut, vents glowing between them.

import * as THREE from 'three';
import { V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const thargoid: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shell = k.organic('chitin', 1.1, { color: m.color, roughness: 0.45, metalness: 0.3 });
  const core = k.mesh(new THREE.SphereGeometry(0.2, 20, 14), k.glow(m.accent, 1.5), [0, 0, 0.05], g);
  k.mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.16, 8).rotateX(PI / 2), shell, [0, 0, -0.02], g);
  const petals: THREE.Group[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2;
    const p = new THREE.Group();
    p.rotation.z = a;
    g.add(p);
    const inner = new THREE.Group();
    inner.position.set(0.32, 0, 0);
    p.add(inner);
    k.mesh(k.slab(k.mirrored([[0.68, 0], [0.45, 0.17], [0.05, 0.2], [0, 0]]), 0.06, 0.02), shell, [0, 0, 0], inner);
    line(k, inner, [V3(0.05, 0, 0.04), V3(0.35, 0.03, 0.05), V3(0.6, 0, 0.04)], 0.01, m.accent, 1.2);
    // Glowing vents between petals.
    k.mesh(new THREE.BoxGeometry(0.16, 0.03, 0.02), k.glow(m.accent, 1.1), [0.45 * Math.cos(PI / 8), 0.45 * Math.sin(PI / 8), 0.06], p).rotation.z = PI / 8;
    petals.push(inner);
  }
  const engines = [k.nozzle(g, -0.4, 0, -0.02, 0.1, 0.1)];
  return {
    group: g, engines,
    update(t) {
      petals.forEach((p, i) => { p.rotation.y = -0.12 - 0.1 * wave(t, 1.8, i * 0.8); });
      core.scale.setScalar(1 + 0.08 * wave(t, 3.1));
    },
  };
};
