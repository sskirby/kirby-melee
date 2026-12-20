// Spider-like ancient ship: an iridescent black teardrop with a glowing eye
// and long curved legs that flex slowly.

import * as THREE from 'three';
import { V3 } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const alien: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const skin = k.organic('chitin', 0.6, { color: m.color, roughness: 0.4, metalness: 0.55, iridescence: 1, iridescenceIOR: 1.5, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 600 }, THREE.MeshPhysicalMaterial);
  const body = k.mesh(k.lathe([[-0.72, 0], [-0.6, 0.18], [-0.2, 0.36], [0.3, 0.3], [0.58, 0.14], [0.7, 0]], 32), skin, [0, 0, 0], g);
  body.scale.z = 0.5;
  // Dorsal ridge of spines and glowing veins.
  for (let i = 0; i < 6; i++) {
    const sp = k.mesh(new THREE.ConeGeometry(0.03, 0.14, 6), skin, [0.3 - i * 0.16, 0, 0.17 - Math.abs(i - 2) * 0.015], g);
    sp.rotation.y = -0.6;
  }
  for (const side of [1, -1]) {
    const vein = [V3(0.55, side * 0.05, 0.08), V3(0.2, side * 0.2, 0.15), V3(-0.25, side * 0.27, 0.14), V3(-0.6, side * 0.1, 0.06)];
    k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vein), 24, 0.008, 4), k.glow(m.accent, 1.5), [0, 0, 0], g);
  }
  const eye = k.mesh(new THREE.SphereGeometry(0.08, 16, 12), k.glow(m.accent, 2.4), [0.6, 0, 0.05], g);
  eye.scale.set(0.6, 1.4, 0.8);
  const legs: { pivot: THREE.Group; phase: number; side: number }[] = [];
  [0.15, -0.05, -0.25, -0.45].forEach((x0, i) => {
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.position.set(x0, side * 0.18, 0);
      const reach = 0.55 - i * 0.08, fwd = 0.55 - i * 0.22;
      const pts = [V3(0, 0, 0), V3(0.12, side * 0.4, 0.14), V3(fwd * 0.6, side * (0.45 + reach), 0.06), V3(fwd, side * (0.5 + reach * 0.9), -0.06)];
      k.mesh(k.taperTube(pts, 0.05, 0.006, 24, 8), skin, [0, 0, 0], pivot);
      g.add(pivot);
      legs.push({ pivot, phase: i * 0.9 + (side > 0 ? 0 : 1.7), side });
    }
  });
  const engines = [[-0.72, 0, 0, 0.08]];
  return {
    group: g, engines,
    update(t) {
      for (const l of legs) l.pivot.rotation.z = l.side * 0.08 * wave(t, 1.6, l.phase);
      eye.material.opacity = 0.75 + 0.2 * wave(t, 2.3);
    },
  };
};
