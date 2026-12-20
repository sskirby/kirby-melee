// Transforming fighter: a slim jet with a long nose, a canopy and swing
// wings. In guardian mode (ship.mode 1) the wings swing out wide, a pair of
// legs drops under the tail and the gunpod arm swings forward.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import { approach } from '../curves.ts';
import { clamp } from '../util.ts';

import type { HullBuilder } from './kit.ts';

/** How quickly it changes shape: after 1 / this many seconds, about two thirds of the way there. (12% of the way each 60th of a second.) */
const TRANSFORM_RATE = 7.67;

export const valkyrie: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color, { roughness: 0.45 });
  const A = k.hull(m.accent, { roughness: 0.45 });
  k.mesh(k.lathe([[-0.86, 0], [-0.85, 0.12], [-0.5, 0.17], [0.2, 0.15], [0.75, 0.07], [1.15, 0]], 16), H, [0, 0, 0], g).scale.z = 0.75;
  const canopy = k.mesh(new THREE.SphereGeometry(0.1, 14, 10), k.glass(), [0.42, 0, 0.09], g);
  canopy.scale.set(2.2, 0.8, 0.7);
  // Intakes and the twin tail fins.
  for (const side of [1, -1]) {
    k.mesh(k.rbox(0.5, 0.12, 0.12, 0.03), H, [-0.35, side * 0.17, -0.02], g);
    const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.25, 0], [-0.35, 0.3], [-0.22, 0.3]]), 0.02, 0.006), A, [-0.55, side * 0.15, 0.05], g);
    fin.rotation.x = PI / 2 - side * 0.35;
    k.mesh(k.slab(k.mirrored([[0.15, 0], [-0.2, 0.22], [-0.3, 0.22], [-0.25, 0]]), 0.02, 0.006), H, [-0.6, side * 0.12, 0], g).scale.y = side;
  }
  // Swing wings on pivots by the intakes.
  const wings = [1, -1].map((side) => {
    const w = new THREE.Group();
    w.position.set(-0.05, side * 0.2, 0);
    g.add(w);
    const shape = k.outline([[0.1, 0], [-0.2, 0.7], [-0.35, 0.7], [-0.25, 0]]);
    const wing = k.mesh(k.slab(shape, 0.025, 0.008), H, [0, 0, 0], w);
    wing.scale.y = side;
    k.mesh(new THREE.BoxGeometry(0.08, 0.06, 0.03), A, [-0.28, side * 0.66, 0.01], w);
    k.navLight(w, [-0.3, side * 0.7, 0.02], NAV(side), side > 0 ? 0 : 0.5);
    return { w, side };
  });
  // Legs (hidden in fighter mode) and the gunpod arm.
  const legs = [1, -1].map((side) => {
    const leg = new THREE.Group();
    leg.position.set(-0.55, side * 0.17, -0.08);
    g.add(leg);
    k.mesh(k.rbox(0.32, 0.1, 0.1, 0.03), H, [-0.16, 0, 0], leg);
    k.mesh(k.rbox(0.14, 0.13, 0.06, 0.02), A, [-0.34, 0, -0.02], leg);
    return leg;
  });
  // Slung along the lower right flank in fighter mode; moves out to the side,
  // still pointing forward, in guardian mode.
  const arm = new THREE.Group();
  arm.position.set(0.05, -0.16, -0.07);
  g.add(arm);
  k.mesh(k.rbox(0.24, 0.06, 0.06, 0.02), H, [0.1, 0, 0], arm);
  k.mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.4, 8).rotateZ(PI / 2), k.dark(), [0.32, 0, 0], arm);
  k.navLight(g, [1.15, 0, 0], '#ffffff', 0.3);
  const engines = [];
  for (const side of [1, -1]) engines.push(k.nozzle(g, -0.62, side * 0.17, -0.02, 0.075, 0.12));
  // How far it is into guardian shape: 0 fighter, 1 guardian.
  let f = 0;
  let lastTime: number | undefined;
  return {
    group: g, engines,
    update(t, ship) {
      // Move by the time that has passed, not by the frame, so it looks the same on any display.
      const dt = lastTime === undefined ? 0 : clamp(t - lastTime, 0, 0.1);
      lastTime = t;
      f = approach(f, ship?.mode ? 1 : 0, TRANSFORM_RATE, dt);
      for (const { w, side } of wings) w.rotation.z = side * (-0.55 + f * 0.75);
      for (const leg of legs) { leg.rotation.y = f * -1.2; leg.scale.setScalar(0.4 + f * 0.6); }
      arm.position.set(0.05, -0.16 - f * 0.14, -0.07 + f * 0.01);
      canopy.material.emissiveIntensity = f;
    },
  };
};
