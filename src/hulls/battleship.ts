// Space battleship: a warship's hull with a red keel, a huge bow muzzle for
// the wave cannon, triple-gun turrets fore and aft, a tall pagoda bridge,
// a stack and a great main engine.

import * as THREE from 'three';
import { PI, NAV, barrel } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const battleship: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const red = k.hull(m.accent, { roughness: 0.6, metalness: 0.3 });
  // Hull: a deck slab over a red keel, with a flared bow.
  k.mesh(k.slab(k.mirrored([[1.0, 0.07], [0.8, 0.2], [0.4, 0.27], [-0.5, 0.26], [-0.85, 0.18], [-0.95, 0.1], [-0.97, 0]]), 0.1, 0.03), H, [0, 0, 0.05], g);
  k.mesh(k.slab(k.mirrored([[0.98, 0.05], [0.75, 0.17], [0.35, 0.23], [-0.5, 0.22], [-0.85, 0.14], [-0.92, 0]]), 0.1, 0.03), red, [0, 0, -0.06], g);
  // Wave cannon muzzle.
  const muzzleRing = k.mesh(new THREE.TorusGeometry(0.075, 0.025, 8, 24), H, [1.02, 0, 0], g);
  muzzleRing.rotation.y = PI / 2;
  const muzzle = k.mesh(new THREE.CircleGeometry(0.07, 24), k.glow('#7fe0ff', 1.4, 0.8), [1.035, 0, 0], g);
  muzzle.rotation.y = PI / 2;
  k.mesh(new THREE.CircleGeometry(0.05, 20), k.dark({ color: '#05070a' }), [1.04, 0, 0], g).rotation.y = PI / 2;
  // Triple turrets: two forward, one aft.
  const triple = (x: number, angle: number, z = 0.12) => {
    const t = new THREE.Group();
    t.position.set(x, 0, z);
    t.rotation.z = angle;
    g.add(t);
    k.mesh(k.rbox(0.14, 0.12, 0.05, 0.02), H, [0, 0, 0], t);
    for (const y of [-0.035, 0, 0.035]) barrel(k, t, [0.05, y, 0.01], 0.17, 0.01);
    return t;
  };
  // The second forward turret superfires: raised on a barbette so its guns
  // clear the first turret's roof.
  const turrets = [triple(0.55, 0), triple(0.35, 0, 0.19), triple(-0.62, PI)];
  k.mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.08, 20), H, [0.35, 0, 0.14], g).rotation.x = PI / 2;
  // Pagoda bridge tower and stack.
  k.mesh(k.rbox(0.22, 0.16, 0.12, 0.02), H, [0.05, 0, 0.16], g);
  k.mesh(k.rbox(0.14, 0.11, 0.14, 0.02), H, [0.03, 0, 0.28], g);
  k.mesh(k.rbox(0.08, 0.16, 0.04, 0.01), H, [0.04, 0, 0.37], g);
  k.windows(g, [0.085, -0.06, 0.37], [0.085, 0.06, 0.37], 6, 0.014, '#ffe6b0');
  k.windows(g, [0.1, -0.05, 0.29], [0.1, 0.05, 0.29], 5, 0.014, '#ffe6b0');
  // Stack: closed at the base, with a capped rim and a dark recessed vent on top.
  const stack = k.mesh(k.lathe([[-0.06, 0], [-0.06, 0.07], [0.06, 0.06], [0.065, 0.045], [0.05, 0.045], [0.05, 0]], 16), H, [-0.25, 0, 0.18], g);
  k.mesh(new THREE.CircleGeometry(0.045, 16), k.dark({ color: '#15171a' }), [0.051, 0, 0], stack).rotation.y = PI / 2;
  stack.rotation.y = -PI / 2 + 0.25;
  stack.scale.set(1, 1.3, 1);
  for (const side of [1, -1]) {
    k.windows(g, [0.7, side * 0.18, 0.06], [-0.8, side * 0.2, 0.06], 16, 0.014, '#ffe6b0');
    // Secondary guns along the side.
    for (const x of [0.2, -0.15, -0.4]) k.turret(g, [x, side * 0.2, 0.11], 0.03, side * 0.3);
    // Stabiliser fins aft.
    const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.22, 0], [-0.28, 0.14], [-0.12, 0.14]]), 0.02, 0.008), H, [-0.7, side * 0.16, -0.02], g);
    fin.scale.y = side;
    k.navLight(g, [-0.86, side * 0.16, 0.06], NAV(side), side > 0 ? 0 : 0.5);
  }
  k.greebles(g, 10, [-0.55, 0.3], [0.05, 0.16], 0.1, 0.04, true, H);
  const engines = [k.nozzle(g, -0.97, 0, 0, 0.12, 0.14), k.nozzle(g, -0.92, 0.12, -0.03, 0.05, 0.06), k.nozzle(g, -0.92, -0.12, -0.03, 0.05, 0.06)];
  return {
    group: g, engines,
    update(t) {
      muzzle.material.opacity = 0.5 + 0.3 * wave(t, 2.5);
      turrets[0].rotation.z = 0.15 * wave(t, 0.7);
      turrets[1].rotation.z = -0.15 * wave(t, 0.6);
    },
  };
};
