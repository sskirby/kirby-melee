// White stealth frigate: a sleek arrow body with a dark blue stripe, twin
// spinal accelerator prongs, swept engine nacelles and a blue drive core
// glowing under a clear cowling.

import * as THREE from 'three';
import { PI, NAV, V3 } from './kit.ts';
import type { Engine, HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const frigate: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color, { roughness: 0.4, metalness: 0.3, detail: 0.5 });
  const A = k.hull(m.accent, { roughness: 0.4, metalness: 0.4, detail: 0.5 });
  k.mesh(k.slab(k.mirrored([[0.95, 0.03], [0.6, 0.16], [0.1, 0.24], [-0.55, 0.24], [-0.7, 0.14], [-0.72, 0]]), 0.14, 0.05, 3), H, [0, 0, 0], g);
  k.mesh(k.slab(k.mirrored([[0.85, 0.015], [0.5, 0.07], [-0.4, 0.09], [-0.45, 0]]), 0.03, 0.01), A, [0, 0, 0.09], g);
  const canopy = k.mesh(new THREE.SphereGeometry(0.08, 16, 10), k.glass('#0a1830'), [0.45, 0, 0.08], g);
  canopy.scale.set(2, 0.9, 0.5);
  // Spinal accelerator prongs.
  for (const side of [1, -1]) {
    k.mesh(new THREE.BoxGeometry(0.55, 0.035, 0.035), H, [0.9, side * 0.06, -0.03], g);
    k.mesh(new THREE.BoxGeometry(0.5, 0.01, 0.012), k.glow(m.engine, 1.4, 0.7), [0.9, side * 0.04, -0.03], g);
  }
  // Drive core under glass.
  const core = k.mesh(new THREE.SphereGeometry(0.07, 16, 12), k.glow('#6a8cff', 2.4), [-0.15, 0, 0.1], g);
  k.mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, PI * 2, 0, PI / 2), k.plain('#a8c8ff', { transparent: true, opacity: 0.3, roughness: 0.1, depthWrite: false }), [-0.15, 0, 0.08], g).rotation.x = PI / 2;
  const engines: Engine[] = [];
  const pivots: THREE.Group[] = [];
  for (const side of [1, -1]) {
    const pivot = new THREE.Group();
    pivot.rotation.x = -side * 0.25;
    g.add(pivot);
    pivots.push(pivot);
    const wing = k.mesh(k.slab(k.outline([[0.0, 0.15], [-0.42, 0.62], [-0.58, 0.62], [-0.5, 0.15]]), 0.03, 0.01), H, [0, 0, 0], pivot);
    wing.scale.y = side;
    k.mesh(k.lathe([[-0.85, 0.06], [-0.5, 0.075], [-0.3, 0.05], [-0.22, 0]], 16), A, [0, side * 0.6, 0], pivot);
    engines.push(k.nozzle(pivot, -0.85, side * 0.6, 0, 0.055, 0.07));
    k.navLight(pivot, [-0.55, side * 0.66, 0.02], NAV(side), side > 0 ? 0 : 0.5);
    k.windows(g, [0.6, side * 0.13, 0.06], [0.1, side * 0.2, 0.06], 6, 0.014, '#cfe8ff');
  }
  return {
    group: g,
    // The side nozzles sit in their tilted pivots: carry the flames along.
    engines: [...engines.map(([x, y, z, r], i) => { const p = V3(x, y, z).applyEuler(pivots[i].rotation); return [p.x, p.y, p.z, r] as Engine; }), k.nozzle(g, -0.72, 0, 0, 0.07, 0.07)],
    update(t) { core.scale.setScalar(1 + 0.2 * wave(t, 5)); },
  };
};
