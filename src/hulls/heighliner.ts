// Guild heighliner: a long ribbed cylinder in sand and bronze with blue
// bands, and the navigator's tank at the bow, full of swirling orange gas.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const heighliner: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color, { roughness: 0.6, metalness: 0.45 });
  const A = k.plain(m.accent, { roughness: 0.4, metalness: 0.6 });
  const body = k.mesh(k.lathe([[-0.9, 0.16], [-0.8, 0.22], [0.5, 0.22], [0.6, 0.18], [0.65, 0.1]], 32), H, [0, 0, 0], g);
  body.scale.z = 0.7;
  // Rib rings and bands.
  for (let i = 0; i < 9; i++) {
    const x = 0.42 - i * 0.14;
    const ring = k.mesh(new THREE.TorusGeometry(0.225, 0.014, 6, 32), i % 3 === 1 ? A : H, [x, 0, 0], g);
    ring.rotation.y = PI / 2;
    ring.scale.y = 0.7;
  }
  // Docking bays along the flanks.
  for (const side of [1, -1]) {
    k.windows(g, [0.4, side * 0.2, 0.1], [-0.75, side * 0.2, 0.1], 14, 0.018, '#ffd08a');
    k.mesh(new THREE.BoxGeometry(0.9, 0.04, 0.06), A, [-0.15, side * 0.235, 0], g);
    k.navLight(g, [-0.85, side * 0.21, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }
  // Navigator's tank.
  k.mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24), A, [0.67, 0, 0], g).rotation.z = PI / 2;
  const tank = k.mesh(new THREE.SphereGeometry(0.17, 24, 16), k.plain('#ffb060', { transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.2, depthWrite: false }), [0.82, 0, 0], g);
  tank.scale.set(1, 1, 0.8);
  const gas: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  for (let i = 0; i < 3; i++) {
    const s = k.mesh(new THREE.SphereGeometry(0.06 + i * 0.02, 12, 8), k.glow(i ? '#ffa850' : '#ff7a30', 1.6, 0.5), [0.82, 0, 0], g);
    gas.push(s);
  }
  k.mesh(new THREE.TorusGeometry(0.17, 0.012, 6, 24), A, [0.82, 0, 0], g).rotation.x = PI / 2;
  k.greebles(g, 10, [-0.8, 0.45], [0.05, 0.12], 0.14, 0.04, true, H);
  const engines = [];
  k.mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.06, 24), k.dark(), [-0.92, 0, 0], g).rotation.z = PI / 2;
  for (const [y, z] of [[0.09, 0.05], [-0.09, 0.05], [0.09, -0.06], [-0.09, -0.06]]) engines.push(k.nozzle(g, -0.95, y, z, 0.06, 0.07));
  return {
    group: g, engines,
    update(t) {
      gas.forEach((s, i) => s.position.set(0.82 + 0.06 * Math.cos(t * (1 + i * 0.4) + i * 2), 0.06 * Math.sin(t * (1.3 + i * 0.3) + i), 0));
    },
  };
};
