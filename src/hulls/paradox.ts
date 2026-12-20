// Time machine: a deep-blue box with panelled sides and lit windows, a
// beacon on top, and gyroscopic time rings turning around it.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const paradox: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const blue = k.plain(m.color, { roughness: 0.5, metalness: 0.15 });
  const frame = k.plain(new THREE.Color(m.color).multiplyScalar(0.7), { roughness: 0.5, metalness: 0.2 });
  const box = new THREE.Group();
  g.add(box);
  k.mesh(k.rbox(0.62, 0.62, 0.62, 0.03), blue, [0, 0, 0], box);
  k.mesh(k.rbox(0.68, 0.68, 0.06, 0.02), frame, [0, 0, -0.32], box);
  k.mesh(k.rbox(0.56, 0.56, 0.08, 0.02), frame, [0, 0, 0.34], box);
  // Recessed panels and windows on each side face.
  const win = k.glow(m.accent, 1.3, 0.95);
  for (let f = 0; f < 4; f++) {
    const a = (f / 4) * PI * 2;
    const face = new THREE.Group();
    face.rotation.z = a;
    box.add(face);
    for (const dy of [-0.13, 0.13]) {
      for (const dz of [-0.17, 0.0]) k.mesh(new THREE.BoxGeometry(0.01, 0.2, 0.14), frame, [0.315, dy, dz], face);
      // A window of four panes at the top of each panel.
      for (const [wy, wz] of [[-0.045, 0.16], [0.045, 0.16], [-0.045, 0.22], [0.045, 0.22]]) k.mesh(new THREE.BoxGeometry(0.008, 0.075, 0.05), win, [0.316, dy + wy, wz], face);
    }
    k.mesh(new THREE.BoxGeometry(0.012, 0.02, 0.62), frame, [0.316, 0, 0], face);
  }
  k.mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.06, 12), frame, [0, 0, 0.41], box).rotation.x = PI / 2;
  const lamp = k.mesh(new THREE.SphereGeometry(0.035, 12, 8), k.glow('#ffffff', 2), [0, 0, 0.46], box);
  // Gyroscopic rings.
  const rings: { ring: THREE.Group; torus: THREE.Mesh; speed: number }[] = [];
  [[0.62, 0], [0.7, 1.1], [0.78, -0.7]].forEach(([r, tilt], i) => {
    const ring = new THREE.Group();
    ring.rotation.x = tilt;
    g.add(ring);
    const torus = k.mesh(new THREE.TorusGeometry(r, 0.01, 6, 64), k.glow(i ? '#7fd8ff' : '#ffe07a', 1.1, 0.7), [0, 0, 0], ring);
    for (let j = 0; j < 6; j++) {
      const a = (j / 6) * PI * 2;
      k.mesh(new THREE.BoxGeometry(0.025, 0.025, 0.025), k.glow('#ffffff', 1.2), [Math.cos(a) * r, Math.sin(a) * r, 0], torus);
    }
    rings.push({ ring, torus, speed: [0.9, -1.3, 0.6][i] });
  });
  const engines = [[-0.34, 0, 0, 0.12]];
  return {
    group: g, engines,
    update(t) {
      for (const r of rings) { r.torus.rotation.z = t * r.speed; r.ring.rotation.y = 0.3 * wave(t, 0.5, r.speed); }
      lamp.material.opacity = 0.5 + 0.5 * Math.max(0, wave(t, 3));
      box.rotation.z = 0.04 * wave(t, 0.8);
    },
  };
};
