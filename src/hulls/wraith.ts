// Aeldari corsair: a bone-white swan-necked hull, swept crescent wings set
// with glowing gems and a tall translucent solar sail that sways.

import * as THREE from 'three';
import { V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const wraith: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  // Matte bone: a glossy white hull this bright blooms into a blob.
  const bone = k.plain(new THREE.Color(m.color).multiplyScalar(0.8), { roughness: 0.7, metalness: 0.05 });
  const trim = k.plain(m.accent, { roughness: 0.4, metalness: 0.5 });
  k.mesh(k.lathe([[-0.8, 0.02], [-0.55, 0.11], [-0.1, 0.14], [0.4, 0.08], [0.85, 0.04], [1.1, 0]], 32), bone, [0, 0, 0], g).scale.z = 0.45;
  const canopy = k.mesh(new THREE.SphereGeometry(0.07, 16, 10), k.glass('#0c3a48'), [0.35, 0, 0.04], g);
  canopy.scale.set(2.4, 0.8, 0.6);
  for (const side of [1, -1]) {
    const s = new THREE.Shape();
    s.moveTo(0.25, 0.05);
    s.bezierCurveTo(0.1, 0.5, -0.2, 0.85, 0.05, 1.0);
    s.bezierCurveTo(-0.4, 0.85, -0.55, 0.4, -0.6, 0.05);
    s.closePath();
    const wing = k.mesh(k.slab(s, 0.025, 0.012, 3), bone, [0, 0, -0.01], g);
    wing.scale.y = side;
    line(k, g, [V3(0.2, side * 0.08, 0.02), V3(-0.08, side * 0.55, 0.02), V3(0.02, side * 0.95, 0.02)], 0.008, m.accent);
    for (const [x, y] of [[0.0, 0.35], [-0.18, 0.6]]) k.mesh(new THREE.SphereGeometry(0.03, 12, 8), k.glow(m.accent, 2.2), [x, side * y, 0.025], g);
    k.mesh(new THREE.BoxGeometry(0.3, 0.02, 0.015), trim, [-0.4, side * 0.06, 0.05], g);
    k.navLight(g, [0.05, side * 0.98, 0.02], m.accent, side > 0 ? 0 : 0.5);
  }
  // The solar sail on a slender mast. Mast and sail lean out together (so the
  // sail reads from above); the mast runs up the sail's leading edge.
  const sail = new THREE.Group();
  sail.position.set(-0.15, 0, 0.04);
  g.add(sail);
  const rig = new THREE.Group();
  rig.rotation.x = PI / 2 - 0.8;
  sail.add(rig);
  // In the rig, the sail is drawn in its XY plane with the mast up +y.
  const mast = k.mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.54, 6), trim, [0.035, 0.25, 0], rig);
  mast.rotation.z = -Math.atan2(0.03, 0.5);
  const sh = new THREE.Shape();
  sh.moveTo(0.02, 0.0);
  sh.quadraticCurveTo(0.35, 0.18, 0.05, 0.5);
  sh.lineTo(-0.45, 0.06);
  sh.closePath();
  k.mesh(new THREE.ShapeGeometry(sh, 12), k.plain(m.accent, { transparent: true, opacity: 0.45, side: THREE.DoubleSide, emissive: m.accent, emissiveIntensity: 0.35, depthWrite: false, roughness: 0.4 }), [0, 0, 0], rig);
  const gem = k.mesh(new THREE.OctahedronGeometry(0.05, 0), k.glow('#c8a0ff', 2.2), [0.55, 0, 0.05], g);
  const engines = [[-0.8, 0, 0, 0.06]];
  return { group: g, engines, update(t) { sail.rotation.x = 0.15 * wave(t, 1.4); gem.rotation.z = t * 2; } };
};
