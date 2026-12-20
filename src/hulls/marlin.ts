// Bounty hunter racer: a long red nose ending in the plasma cannon, a
// bubble canopy, short forward-swept wings with vertical tips, and a
// rotating ring engine at the back.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const marlin: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const R = k.hull(m.color, { roughness: 0.4 });
  const W = k.plain(m.accent, { roughness: 0.5 });
  k.mesh(k.lathe([[-0.7, 0.1], [-0.45, 0.17], [0.1, 0.13], [0.8, 0.05], [1.0, 0.03]], 16), R, [0, 0, 0], g).scale.z = 0.8;
  k.mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.4, 10).rotateZ(PI / 2), k.dark(), [1.1, 0, 0], g);
  const muzzle = k.mesh(new THREE.SphereGeometry(0.04, 8, 6), k.glow(m.engine, 2.4), [1.3, 0, 0], g);
  const canopy = k.mesh(new THREE.SphereGeometry(0.13, 14, 10), k.glass(), [-0.15, 0, 0.11], g);
  canopy.scale.set(1.6, 1, 0.9);
  for (const side of [1, -1]) {
    k.mesh(k.slab(k.outline([[-0.35, 0], [0.0, side * 0.45], [-0.12, side * 0.48], [-0.5, 0]]), 0.03, 0.01), W, [0, 0, -0.02], g);
    k.mesh(k.slab(k.outline([[0, 0], [-0.15, 0], [-0.2, 0.18], [-0.08, 0.18]]), 0.02, 0.006), R, [0.02, side * 0.46, -0.02], g).rotation.x = PI / 2;
    k.navLight(g, [-0.05, side * 0.47, 0.15], NAV(side), side > 0 ? 0 : 0.5);
  }
  const ring = new THREE.Group();
  ring.position.set(-0.72, 0, 0);
  g.add(ring);
  k.mesh(new THREE.TorusGeometry(0.2, 0.045, 8, 24), k.dark(), [0, 0, 0], ring).rotation.y = PI / 2;
  for (let i = 0; i < 4; i++) k.mesh(new THREE.BoxGeometry(0.03, 0.18, 0.03), W, [0, 0, 0], ring).rotation.x = i * PI / 4;
  const engines = [[-0.75, 0, 0, 0.16]];
  return { group: g, engines, update(t) { ring.rotation.x = t * 3; muzzle.material.opacity = 0.6 + 0.3 * wave(t, 6); } };
};
