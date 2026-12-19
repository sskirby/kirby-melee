// Slim interceptor: needle fuselage, swept wings carrying engine nacelles
// and long wingtip cannons.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const dart: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
  k.mesh(k.lathe([[-0.87, 0], [-0.86, 0.08], [-0.85, 0.11], [-0.45, 0.16], [0.15, 0.13], [0.8, 0.05], [1.08, 0]], 16), H, [0, 0, 0], g).scale.z = 0.7;
  const canopy = k.mesh(new THREE.SphereGeometry(0.09, 16, 10), k.glass(), [0.18, 0, 0.08], g);
  canopy.scale.set(2.2, 0.8, 0.7);
  k.mesh(new THREE.BoxGeometry(0.45, 0.04, 0.01), A, [0.55, 0, 0.075], g);
  const engines = [];
  for (const side of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.rotation.x = side * 0.12;
    g.add(pivot);
    const wing = k.mesh(k.slab(k.outline([[0.0, 0.08], [-0.5, 0.85], [-0.68, 0.85], [-0.6, 0.08]]), 0.035, 0.012), H, [0, 0, 0], pivot);
    wing.scale.y = side;
    const stripe = k.mesh(new THREE.BoxGeometry(0.5, 0.05, 0.04), A, [-0.3, side * 0.5, 0], pivot);
    stripe.rotation.z = -side * 1.0;
    k.mesh(k.lathe([[-0.82, 0], [-0.82, 0.075], [-0.4, 0.085], [-0.2, 0.06], [-0.12, 0]], 16), H, [0, side * 0.34, 0], pivot);
    engines.push(k.nozzle(pivot, -0.82, side * 0.34, 0, 0.065, 0.08));
    const gun = k.mesh(new THREE.CylinderGeometry(0.026, 0.032, 1.05, 8), k.dark(), [-0.12, side * 0.86, 0], pivot);
    gun.rotation.z = PI / 2;
    k.mesh(new THREE.SphereGeometry(0.02, 8, 6), k.glow('#ff5040', 2), [0.41, side * 0.86, 0], pivot);
    k.navLight(pivot, [-0.62, side * 0.86, 0.02], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
  }
  // Nacelles tilt with their wings; the flames follow closely enough.
  return { group: g, engines: engines.map(([x, y, , r]) => [x, y * Math.cos(0.12), Math.abs(y) * Math.sin(0.12), r]) };
};
