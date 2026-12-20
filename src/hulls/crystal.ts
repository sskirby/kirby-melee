// A lattice of translucent crystal prisms, each with a lit core, joined by
// glowing struts, with small shards orbiting the heart.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const crystal: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shell = k.plain(m.color, { roughness: 0.3, metalness: 0.1, transparent: true, opacity: 0.72, emissive: m.color, emissiveIntensity: 0.3, flatShading: true, depthWrite: false });
  const coreMat = k.glow(m.accent, 1.4, 0.8);
  const prism = (len: number, r: number) => k.lathe([[-len / 2, 0], [-len * 0.3, r], [len * 0.3, r], [len / 2, 0]], 6);
  const shards = [[0.3, 0, 0, 1.6, 0.2], [-0.25, 0.48, 0.75, 1.0, 0.14], [-0.25, -0.48, -0.75, 1.0, 0.14], [-0.6, 0.2, 2.9, 0.7, 0.1], [-0.6, -0.2, -2.9, 0.7, 0.1], [0.25, 0.42, 0.35, 0.6, 0.09], [0.25, -0.42, -0.35, 0.6, 0.09]];
  for (const [x, y, rot, len, r] of shards) {
    const p = new THREE.Group();
    p.position.set(x, y, 0);
    p.rotation.z = rot;
    const outer = k.mesh(prism(len, r), shell, [0, 0, 0], p);
    outer.scale.z = 0.75;
    outer.renderOrder = 2;
    k.mesh(prism(len * 0.8, r * 0.3), coreMat, [0, 0, 0], p);
    g.add(p);
    if (Math.hypot(x, y) > 0.05) {
      const strut = k.mesh(new THREE.CylinderGeometry(0.008, 0.008, Math.hypot(x, y), 4), k.glow(m.accent, 1.3, 0.7), [x / 2, y / 2, 0], g);
      strut.rotation.z = Math.atan2(y, x) - PI / 2;
    }
  }
  const heart = k.mesh(new THREE.OctahedronGeometry(0.14, 0), k.glow(m.accent, 2.4), [0, 0, 0.02], g);
  const orbit = new THREE.Group();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2;
    const sh = k.mesh(new THREE.OctahedronGeometry(0.05, 0), shell, [Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.15], orbit);
    sh.scale.set(1.8, 0.7, 0.7);
    sh.rotation.z = a;
  }
  g.add(orbit);
  const engines = [[-0.95, 0, 0, 0.1]];
  return { group: g, engines, update(t) { orbit.rotation.z = t * 1.2; heart.rotation.z = -t * 2; heart.scale.setScalar(1 + 0.15 * wave(t, 4)); } };
};
