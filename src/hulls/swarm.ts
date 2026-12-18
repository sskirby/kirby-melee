// Tiny line fighter: a round cockpit pod between two angled, ribbed wings.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const swarm: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  k.mesh(new THREE.SphereGeometry(0.34, 32, 16), H, [0, 0, 0], g);
  // Faceted front viewport with a frame.
  const port = k.mesh(new THREE.CircleGeometry(0.17, 8), k.glass('#101820'), [0.335, 0, 0.02], g);
  port.rotation.y = PI / 2;
  const frame = k.mesh(new THREE.TorusGeometry(0.17, 0.02, 6, 8), k.dark(), [0.33, 0, 0.02], g);
  frame.rotation.y = PI / 2;
  for (let i = 0; i < 4; i++) {
    const spoke = k.mesh(new THREE.BoxGeometry(0.01, 0.34, 0.012), k.dark(), [0.34, 0, 0.02], g);
    spoke.rotation.x = (i / 4) * PI;
  }
  k.mesh(new THREE.TorusGeometry(0.3, 0.025, 8, 32), k.plain(m.accent, { roughness: 0.5, metalness: 0.3 }), [0, 0, 0.17], g);
  for (const side of [1, -1]) {
    k.mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.4, 10), H, [0, side * 0.42, 0], g); // pylon
    // Forward-swept claw wings.
    const pivot = new THREE.Group();
    pivot.position.set(0, side * 0.5, 0);
    pivot.rotation.x = -side * 0.25;
    g.add(pivot);
    const wing = k.mesh(k.slab(k.outline([[0.15, -0.02], [0.62, 0.5], [0.5, 0.58], [-0.05, 0.45], [-0.38, 0.1], [-0.32, -0.02]]), 0.035, 0.012), H, [0, 0, 0], pivot);
    wing.scale.y = side;
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      const rib = k.mesh(new THREE.BoxGeometry(0.022, 0.26, 0.05), k.dark(), [-0.2 + t * 0.5, side * (0.08 + t * 0.3), 0], pivot);
      rib.rotation.z = -side * 0.75;
    }
    const stripe = k.mesh(new THREE.BoxGeometry(0.69, 0.035, 0.045), k.plain(m.accent, { roughness: 0.5, metalness: 0.3 }), [0.39, side * 0.24, 0], pivot);
    stripe.rotation.z = side * 0.857;
    k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25, 6), k.dark(), [0.3, side * 0.12, -0.24], g).rotation.z = PI / 2;
  }
  const engines = [k.nozzle(g, -0.3, 0.1, 0, 0.06, 0.08), k.nozzle(g, -0.3, -0.1, 0, 0.06, 0.08)];
  return { group: g, engines };
};
