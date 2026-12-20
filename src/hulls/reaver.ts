// Reaver hulk: a rusted freighter with scrap welded on at angles, painted
// with blood-red streaks, harpoon tubes in the nose and an engine bay that
// glows far too hot through the gaps in its shielding.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const reaver: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const r = k.rng;
  const rust = k.hull(m.color, { roughness: 0.85, metalness: 0.4 });
  const red = k.plain(m.accent, { roughness: 0.8, metalness: 0.2 });
  k.mesh(k.rbox(1.3, 0.42, 0.26, 0.06), rust, [-0.1, 0, 0], g);
  k.mesh(k.slab(k.mirrored([[0.9, 0.05], [0.7, 0.22], [0.5, 0.24], [0.5, 0]]), 0.2, 0.04), rust, [0, 0, 0], g);
  for (let i = 0; i < 10; i++) {
    const p = k.mesh(new THREE.BoxGeometry(0.1 + r() * 0.2, 0.08 + r() * 0.12, 0.02), r() < 0.3 ? red : rust, [-0.7 + r() * 1.3, (r() - 0.5) * 0.5, 0.13 + r() * 0.05], g);
    p.rotation.set((r() - 0.5) * 0.5, (r() - 0.5) * 0.5, (r() - 0.5) * 1.2);
  }
  // Jagged scrap spikes.
  for (let i = 0; i < 7; i++) {
    const side = i % 2 ? 1 : -1;
    const s = k.mesh(new THREE.ConeGeometry(0.035, 0.25 + r() * 0.15, 4), k.dark(), [0.5 - i * 0.18, side * 0.24, 0.05], g);
    s.rotation.z = side > 0 ? 0 : PI;
    s.rotation.x = (r() - 0.5) * 0.6;
  }
  // Harpoon tubes in the nose.
  for (const side of [1, -1]) k.mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.3, 8).rotateZ(PI / 2), k.dark(), [0.85, side * 0.1, 0.04], g);
  // The open engine bay.
  const heat = k.mesh(new THREE.BoxGeometry(0.3, 0.3, 0.2), k.glow(m.engine, 2.2), [-0.72, 0, 0.02], g);
  for (let i = 0; i < 4; i++) k.mesh(new THREE.BoxGeometry(0.04, 0.36, 0.22), rust, [-0.6 - i * 0.1, 0, 0.03], g);
  const engines = [];
  for (const y of [0.12, -0.12]) engines.push(k.nozzle(g, -0.8, y, 0, 0.12, 0.16));
  return { group: g, engines, update(t) { heat.material.opacity = 0.6 + 0.35 * Math.abs(wave(t, 17) * wave(t, 5.3)); } };
};
