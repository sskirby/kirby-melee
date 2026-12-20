// Andromeda-style warship: a long central hull with three rings of
// decks forward, a slipstream drive pod, point-defence turrets everywhere
// and two outrigger fins.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const andromeda: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const A = k.hull(m.accent);
  k.mesh(k.lathe([[-1.0, 0.1], [-0.8, 0.16], [0.6, 0.16], [0.95, 0.1], [1.1, 0]], 20), H, [0, 0, 0], g).scale.z = 0.8;
  // Three stacked rings of decks around the forward hull.
  [[0.45, 0.42], [0.15, 0.5], [-0.15, 0.44]].forEach(([x, r]) => {
    k.mesh(k.disc([[0.15, -0.05], [r, -0.03], [r, 0.03], [0.15, 0.05]], 40), H, [x, 0, 0], g).scale.z = 1;
    k.mesh(new THREE.TorusGeometry(r, 0.01, 4, 40), k.glow('#bcd4ff', 0.8, 0.6), [x, 0, 0.035], g);
    k.windows(g, [x, -r * 0.8, 0.04], [x, r * 0.8, 0.04], 7, 0.016, '#fff0c8');
  });
  for (const side of [1, -1]) {
    const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.5, 0], [-0.7, 0.55], [-0.45, 0.55]]), 0.03, 0.01), A, [-0.3, side * 0.1, 0], g);
    fin.scale.y = side;
    for (let i = 0; i < 3; i++) k.turret(g, [-0.45 - i * 0.12, side * (0.25 + i * 0.1), 0.03], 0.03, side * PI / 2);
    k.navLight(g, [-0.98, side * 0.56, 0.02], NAV(side), side > 0 ? 0 : 0.5);
  }
  for (const a of [0, 2, 4]) k.turret(g, [0.15 + Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.06], 0.03, a);
  const pod = k.mesh(new THREE.SphereGeometry(0.16, 16, 10), k.glow(m.engine, 1.4, 0.7), [-0.85, 0, 0.12], g);
  pod.scale.set(1.6, 1, 0.6);
  const engines = [];
  for (const y of [0.12, -0.12]) engines.push(k.nozzle(g, -1.0, y, 0, 0.09, 0.12));
  return { group: g, engines, update(t) { pod.material.opacity = 0.5 + 0.3 * wave(t, 2.2); } };
};
