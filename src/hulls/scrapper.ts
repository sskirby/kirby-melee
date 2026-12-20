// Ork kroozer: a lopsided heap of mismatched plates around a toothy prow,
// a crane arm carrying a great claw, guns jutting every which way and
// smoking exhaust stacks of different sizes.

import * as THREE from 'three';
import { V3, PI, barrel } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const scrapper: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const rust = k.hull(m.color, { roughness: 0.75, metalness: 0.5 });
  const rust2 = k.hull(new THREE.Color(m.color).lerp(new THREE.Color('#8a5a30'), 0.45), { roughness: 0.8, metalness: 0.4 });
  const red = k.hull(m.accent, { roughness: 0.6, metalness: 0.3 });
  const r = k.rng;
  k.mesh(k.rbox(1.15, 0.6, 0.26, 0.05), rust, [-0.15, 0.02, 0], g).rotation.z = 0.04;
  k.mesh(k.rbox(0.5, 0.36, 0.18, 0.04), rust2, [-0.35, -0.12, 0.17], g).rotation.z = -0.08;
  k.mesh(k.rbox(0.3, 0.25, 0.14, 0.03), rust, [0.05, 0.16, 0.16], g).rotation.z = 0.15;
  // Bolted-on armour plates at odd angles.
  for (let i = 0; i < 12; i++) {
    const p = k.mesh(new THREE.BoxGeometry(0.12 + r() * 0.16, 0.1 + r() * 0.12, 0.02), r() < 0.3 ? red : rust2, [-0.65 + r() * 0.95, (r() - 0.5) * 0.6, 0.13 + r() * 0.04], g);
    p.rotation.set((r() - 0.5) * 0.3, (r() - 0.5) * 0.3, (r() - 0.5) * 0.8);
  }
  // Red prow with jagged teeth (red ones go faster).
  k.mesh(k.slab(k.mirrored([[0.78, 0.1], [0.62, 0.32], [0.38, 0.33], [0.4, 0]]), 0.24, 0.04), red, [0, 0, 0], g);
  const jaw = new THREE.Group();
  jaw.position.set(0.74, 0, 0);
  g.add(jaw);
  k.mesh(new THREE.BoxGeometry(0.05, 0.5, 0.18), k.dark(), [0, 0, 0], jaw);
  for (let i = 0; i < 7; i++) {
    const y = -0.24 + i * 0.08;
    for (const z of [0.07, -0.07]) {
      const tooth = k.mesh(new THREE.ConeGeometry(0.03, 0.12, 4), k.plain('#ddd8c0', { roughness: 0.6, metalness: 0.2 }), [0.05, y + (z > 0 ? 0 : 0.04), z], jaw);
      tooth.rotation.z = -PI / 2;
    }
  }
  // Twin glowing eyes (bridge ports).
  for (const side of [1, -1]) k.mesh(new THREE.SphereGeometry(0.035, 10, 8), k.glow('#ff4020', 2.4), [0.58, side * 0.12, 0.14], g);
  // Crane arm with the grabba klaw.
  const crane = new THREE.Group();
  crane.position.set(-0.1, 0.05, 0.25);
  g.add(crane);
  const boom = k.mesh(k.rbox(0.7, 0.06, 0.06, 0.02), rust2, [0.3, 0, 0.05], crane);
  boom.rotation.y = -0.15;
  const claw = new THREE.Group();
  claw.position.set(0.66, 0, 0.1);
  crane.add(claw);
  k.mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 10), k.dark(), [0, 0, 0], claw).rotation.z = PI / 2;
  const prongs: THREE.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Group();
    p.rotation.x = (i / 3) * PI * 2;
    claw.add(p);
    k.mesh(k.taperTube([V3(0, 0, 0.03), V3(0.1, 0, 0.1), V3(0.22, 0, 0.06), V3(0.26, 0, 0)], 0.022, 0.006, 12, 5), red, [0, 0, 0], p);
    prongs.push(p);
  }
  // Dakka: barrels sticking out wherever they fit.
  for (const [x, y, z, a] of [[0.35, 0.3, 0.06, 0.1], [0.35, -0.3, 0.06, -0.12], [0.1, 0.33, -0.05, 0.25], [0.15, -0.33, -0.04, -0.2], [0.5, 0.2, 0.15, 0.05], [0.5, -0.22, 0.15, -0.06]]) {
    barrel(k, g, [x, y, z], 0.3, 0.018, a);
  }
  // Exhaust stacks and mismatched engines.
  for (const [x, y, h] of [[-0.5, 0.2, 0.22], [-0.6, 0.08, 0.3], [-0.45, -0.25, 0.18]]) {
    k.mesh(new THREE.CylinderGeometry(0.03, 0.04, h, 8), k.dark(), [x, y, 0.15 + h / 2], g).rotation.x = PI / 2;
    k.mesh(new THREE.SphereGeometry(0.025, 8, 6), k.glow(m.engine, 1.6), [x, y, 0.16 + h], g);
  }
  k.greebles(g, 10, [-0.7, 0.3], [-0.28, 0.28], 0.13, 0.05, false, rust2);
  const engines = [k.nozzle(g, -0.75, 0.16, 0, 0.12, 0.14), k.nozzle(g, -0.75, -0.18, 0.02, 0.08, 0.12), k.nozzle(g, -0.74, -0.02, -0.08, 0.06, 0.1)];
  return {
    group: g, engines,
    update(t) {
      const open = 0.25 + 0.2 * wave(t, 1.3);
      prongs.forEach((p, i) => { p.children[0].rotation.y = -open; p.rotation.x = (i / 3) * PI * 2 + t * 0.3; });
      jaw.position.x = 0.74 + 0.01 * wave(t, 7);
    },
  };
};
