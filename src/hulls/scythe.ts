// Necron scythe: two hooked blades sweeping back from a faceted obelisk
// body, traced with green circuit light, with a glowing core hovering above.

import * as THREE from 'three';
import { V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const scythe: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const metal = k.hull(m.color, { metalness: 0.75, roughness: 0.5, detail: 0.5, flatShading: true });
  const green = m.accent;
  // Faceted obelisk body.
  k.mesh(k.lathe([[-0.55, 0.02], [-0.45, 0.16], [0.2, 0.2], [0.6, 0.1], [0.85, 0]], 4), metal, [0, 0, 0], g).scale.z = 0.7;
  k.mesh(new THREE.ConeGeometry(0.14, 0.3, 4), metal, [0.05, 0, 0.2], g).rotation.x = PI / 2;
  for (const side of [1, -1]) {
    // A hooked blade: curved outline, thick at the root, curling back to a point.
    const s = new THREE.Shape();
    s.moveTo(0.35, 0.05);
    s.bezierCurveTo(0.7, 0.45, 0.4, 0.95, -0.55, 0.98);
    s.bezierCurveTo(0.05, 0.8, 0.2, 0.45, -0.25, 0.08);
    s.closePath();
    const blade = k.mesh(k.slab(s, 0.05, 0.02, 2), metal, [0, 0, 0], g);
    blade.scale.y = side;
    line(k, g, [V3(0.3, side * 0.08, 0.04), V3(0.48, side * 0.45, 0.04), V3(0.3, side * 0.78, 0.04), V3(-0.5, side * 0.96, 0.04)], 0.006, green, 1.1);
    // Circuit traces along the body.
    for (let i = 0; i < 3; i++) k.mesh(new THREE.BoxGeometry(0.22, 0.008, 0.008), k.glow(green, 1.0), [0.3 - i * 0.25, side * (0.08 + i * 0.02), 0.11], g);
    k.mesh(new THREE.BoxGeometry(0.008, 0.12, 0.008), k.glow(green, 1.0), [-0.15, side * 0.1, 0.11], g);
    // Ribs.
    for (let i = 0; i < 4; i++) {
      const rib = k.mesh(new THREE.BoxGeometry(0.03, 0.18, 0.05), metal, [0.15 - i * 0.16, side * 0.16, 0.02], g);
      rib.rotation.z = side * 0.4;
    }
  }
  // The hovering core (a small tesseract-like cube in a cage of light).
  const core = new THREE.Group();
  core.position.set(-0.15, 0, 0.32);
  g.add(core);
  k.mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), k.glow(green, 1.8), [0, 0, 0], core);
  const cage = k.mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), k.glow(green, 0.9, 0.2), [0, 0, 0], core);
  cage.material.wireframe = true;
  const eye = k.mesh(new THREE.SphereGeometry(0.04, 12, 8), k.glow(green, 2.4), [0.82, 0, 0.02], g);
  eye.scale.set(0.6, 1.6, 0.8);
  const engines = [[-0.56, 0.08, 0, 0.05], [-0.56, -0.08, 0, 0.05]];
  return {
    group: g, engines,
    update(t) {
      core.rotation.set(t * 0.7, t * 1.1, t * 0.5);
      core.position.z = 0.32 + 0.02 * wave(t, 2);
      eye.material.opacity = 0.7 + 0.25 * wave(t, 3.1);
    },
  };
};
