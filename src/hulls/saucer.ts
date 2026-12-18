// Exploration cruiser: a big saucer with a ring of lit windows, a secondary
// hull beneath, and two warp nacelles on swept pylons.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';

export const saucer: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(new THREE.Color(m.color).multiplyScalar(0.85), { roughness: 0.6, metalness: 0.3 });
  const sx = 0.32;
  k.mesh(k.disc([[0, -0.09], [0.3, -0.1], [0.6, -0.05], [0.66, -0.01], [0.66, 0.01], [0.6, 0.05], [0.32, 0.1], [0.15, 0.12], [0.1, 0.16], [0, 0.17]], 64), H, [sx, 0, 0.06], g);
  k.mesh(new THREE.TorusGeometry(0.46, 0.012, 6, 64), k.plain(m.accent), [sx, 0, 0.145], g);
  k.mesh(new THREE.TorusGeometry(0.25, 0.01, 6, 48), k.plain(m.accent), [sx, 0, 0.175], g);
  k.mesh(new THREE.SphereGeometry(0.07, 16, 8, 0, PI * 2, 0, PI / 2), k.glass(), [sx, 0, 0.21], g).rotation.x = PI / 2;
  // Window ring around the rim.
  const winMat = k.glow(m.windows ?? '#ffe6b0', 1.3, 1);
  const winGeo = new THREE.BoxGeometry(0.02, 0.02, 0.012);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * PI * 2;
    k.mesh(winGeo, winMat, [sx + Math.cos(a) * 0.615, Math.sin(a) * 0.615, 0.075], g).rotation.z = a;
  }
  // Secondary hull with deflector dish, and the neck joining it to the saucer.
  k.mesh(k.lathe([[-0.86, 0], [-0.85, 0.06], [-0.7, 0.12], [-0.2, 0.14], [0.05, 0.1], [0.12, 0.0]], 24), H, [0, 0, -0.14], g).scale.z = 0.85;
  const dish = k.mesh(new THREE.CircleGeometry(0.075, 24), k.glow(m.engine, 1.8), [0.1, 0, -0.14], g);
  dish.rotation.y = PI / 2;
  const neck = k.mesh(k.slab(k.outline([[0.05, 0], [-0.35, 0], [-0.25, 0.2], [0.15, 0.2]]), 0.08, 0.02), H, [-0.05, 0, -0.14], g);
  neck.rotation.x = PI / 2;
  const engines = [];
  for (const side of [1, -1]) {
    // Swept pylon from the secondary hull up and out to the nacelle's belly.
    // Built flat with its span along +y, then tilted up about x around its root.
    const ny = side * 0.38, nz = 0.12;
    const root: [number, number] = [side * 0.04, -0.1];
    const span = Math.hypot(ny - root[0], nz - 0.05 - root[1]);
    const pylon = k.mesh(k.slab(k.outline([[-0.5, 0], [-0.76, 0], [-0.9, span], [-0.64, span]]), 0.035, 0.012), H, [0, root[0], root[1]], g);
    pylon.scale.y = side;
    pylon.rotation.x = Math.atan2(nz - 0.05 - root[1], Math.abs(ny - root[0])) * side;
    // Nacelle, set back behind the saucer's rim.
    k.mesh(k.lathe([[-1.16, 0.045], [-1.09, 0.07], [-0.5, 0.07], [-0.38, 0.05], [-0.34, 0]], 20), H, [0, ny, nz], g);
    const cap = k.mesh(new THREE.SphereGeometry(0.052, 16, 10), k.glow(m.accent, 2.2), [-0.37, ny, nz], g);
    cap.scale.x = 1.3;
    k.mesh(new THREE.BoxGeometry(0.6, 0.015, 0.03), k.glow(m.engine, 1.8), [-0.78, ny - side * 0.065, nz], g);
    engines.push([-1.17, ny, nz, 0.05]);
    k.navLight(g, [sx + 0.02, side * 0.66, 0.06], side > 0 ? '#ff3030' : '#30ff60', side > 0 ? 0 : 0.5);
  }
  k.mesh(new THREE.BoxGeometry(0.03, 0.24, 0.03), k.glow(m.engine, 1.6), [sx - 0.62, 0, 0.06], g); // impulse strip
  return { group: g, engines };
};
