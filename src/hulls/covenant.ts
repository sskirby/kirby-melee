// Covenant cruiser: a smooth, swollen, iridescent purple hull grown in domed,
// overlapping plates, with a raised dorsal shell, curved blade fins with pale
// trim and glowing veins, banded side pods, rows of blue lights and a glowing
// plasma lantern at the bow.

import * as THREE from 'three';
import { V2, V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const covenant: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const iridescent = { roughness: 0.3, metalness: 0.6, iridescence: 0.8, iridescenceIOR: 1.4, clearcoat: 0.5, clearcoatRoughness: 0.4 };
  const skin = k.organic('nacre', 1.2, { color: m.color, ...iridescent }, THREE.MeshPhysicalMaterial);
  const shell = k.organic('nacre', 1, { color: new THREE.Color(m.color).lerp(new THREE.Color(m.accent), 0.25), ...iridescent }, THREE.MeshPhysicalMaterial);
  const pale = k.plain(m.accent, { roughness: 0.35, metalness: 0.6 });
  k.mesh(k.lathe([[-0.85, 0.05], [-0.7, 0.2], [-0.3, 0.3], [0.1, 0.2], [0.35, 0.16], [0.7, 0.26], [0.95, 0.15], [1.05, 0]], 40), skin, [0, 0, 0], g).scale.z = 0.5;
  for (const side of [1, -1]) {
    // Swept blade fins.
    const s = new THREE.Shape();
    s.moveTo(-0.1, 0.1);
    s.bezierCurveTo(-0.2, 0.45, -0.55, 0.7, -0.85, 0.75);
    s.bezierCurveTo(-0.6, 0.5, -0.55, 0.25, -0.6, 0.1);
    s.closePath();
    const fin = k.mesh(k.slab(s, 0.04, 0.02, 3), skin, [0, 0, -0.02], g);
    fin.scale.y = side;
    // Pale trim along the fin's outer curve and a glowing vein down its middle.
    const curve = (t0: number, t1: number, inset: number) => new THREE.CubicBezierCurve(V2(-0.1, 0.1 + inset), V2(-0.2, 0.45 + inset), V2(-0.55, 0.7 - inset), V2(-0.85, 0.75))
      .getPoints(12).filter((_, i) => i >= t0 && i <= t1).map((p) => V3(p.x, side * p.y, 0.045));
    k.mesh(k.taperTube(curve(1, 11, 0), 0.018, 0.008, 24, 5), pale, [0, 0, -0.01], g);
    line(k, g, curve(1, 10, -0.06).map((p) => p.setY(p.y * 0.93)), 0.011, m.engine, 2.2);
    // Side pods.
    k.mesh(k.lathe([[-0.4, 0.02], [-0.25, 0.08], [0.25, 0.08], [0.4, 0.02]], 20), skin, [0.55, side * 0.22, -0.02], g).scale.z = 0.7;
    for (const x of [0.38, 0.72]) {
      const band = k.mesh(new THREE.TorusGeometry(0.075, 0.01, 6, 20), pale, [x, side * 0.22, -0.02], g);
      band.rotation.y = PI / 2;
      band.scale.y = 0.7;
    }
    k.mesh(new THREE.SphereGeometry(0.025, 10, 8), k.glow(m.engine, 2), [0.95, side * 0.22, -0.02], g);
    // Light strips.
    line(k, g, [V3(0.85, side * 0.12, 0.08), V3(0.5, side * 0.2, 0.1), V3(0.0, side * 0.2, 0.09), V3(-0.55, side * 0.18, 0.06)], 0.009, m.engine, 1.8);
    k.windows(g, [-0.35, side * 0.42, 0.0], [-0.75, side * 0.7, -0.01], 5, 0.018, m.engine);
    k.windows(g, [0.72, side * 0.17, 0.07], [0.42, side * 0.14, 0.07], 4, 0.014, m.engine);
    k.windows(g, [-0.22, side * 0.24, 0.07], [-0.55, side * 0.17, 0.05], 4, 0.014, m.engine);
    k.navLight(g, [-0.84, side * 0.74, 0], m.engine, side > 0 ? 0 : 0.5);
  }
  // Raised dorsal shell over the forward hull, and a lit seam where it ends.
  k.mesh(k.lathe([[0.18, 0.02], [0.3, 0.1], [0.55, 0.11], [0.82, 0.02]], 28), shell, [0, 0, 0.075], g).scale.z = 0.4;
  line(k, g, [V3(0.2, -0.05, 0.11), V3(0.18, 0, 0.12), V3(0.2, 0.05, 0.11)], 0.008, m.engine, 1.6);
  k.mesh(new THREE.TorusGeometry(0.12, 0.015, 8, 24), pale, [0.0, 0, 0.16], g);
  k.mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, PI * 2, 0, PI / 2), k.glass('#2a1a50'), [0.0, 0, 0.13], g).rotation.x = PI / 2;
  // Plasma lantern at the bow.
  const lantern = k.mesh(new THREE.SphereGeometry(0.08, 16, 12), k.glow('#ff7af0', 2.3), [0.98, 0, 0.03], g);
  k.mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 20), pale, [0.95, 0, 0.03], g).rotation.y = PI / 2;
  const engines = [[-0.86, 0, 0, 0.08], [-0.6, 0.22, -0.02, 0.05], [-0.6, -0.22, -0.02, 0.05]];
  return { group: g, engines, update(t) { lantern.scale.setScalar(1 + 0.15 * wave(t, 4)); } };
};
