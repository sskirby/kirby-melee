// A flowing crescent blade with lit seams around a slender spine and a
// softly pulsing core.

import * as THREE from 'three';
import { V2, V3, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const crescent: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color, { roughness: 0.45, metalness: 0.65, detail: 0.35 });
  const s = new THREE.Shape();
  s.moveTo(0.95, 0.78);
  s.bezierCurveTo(0.2, 1.08, -0.95, 0.75, -0.72, 0);
  s.bezierCurveTo(-0.95, -0.75, 0.2, -1.08, 0.95, -0.78);
  s.bezierCurveTo(0.4, -0.7, -0.3, -0.45, -0.22, 0);
  s.bezierCurveTo(-0.3, 0.45, 0.4, 0.7, 0.95, 0.78);
  k.mesh(k.slab(s, 0.06, 0.04, 4), H, [0, 0, 0], g);
  // Lit seam along the outer edge.
  const seam = [];
  const curve = new THREE.CubicBezierCurve(V2(0.9, 0.74), V2(0.2, 1.02), V2(-0.88, 0.7), V2(-0.67, 0));
  for (let i = 0; i <= 20; i++) { const p = curve.getPoint(i / 20); seam.push(V3(p.x, p.y, 0.06)); }
  const seamGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam), 48, 0.012, 5);
  for (const side of [1, -1]) {
    const t = k.mesh(seamGeo, k.glow(m.accent, 1.6), [0, 0, 0], g);
    t.scale.y = side;
  }
  // Spine with a dorsal fin.
  const spine = k.mesh(k.lathe([[-0.82, 0.03], [-0.6, 0.14], [0.1, 0.17], [0.75, 0.08], [1.08, 0]], 24), H, [0, 0, 0.03], g);
  spine.scale.z = 0.6;
  const fin = k.mesh(k.slab(k.outline([[0.2, 0], [-0.55, 0], [-0.7, 0.16], [-0.35, 0.1]]), 0.02, 0.01), k.hull(m.accent), [0, 0, 0.1], g);
  fin.rotation.x = PI / 2;
  k.mesh(new THREE.BoxGeometry(1.1, 0.012, 0.012), k.glow(m.accent, 1.5), [0.2, 0, 0.13], g);
  const core = k.mesh(new THREE.SphereGeometry(0.11, 16, 12), k.glow(m.accent, 2.2), [-0.28, 0, 0.1], g);
  k.navLight(g, [0.95, 0.78, 0.04], m.accent, 0);
  k.navLight(g, [0.95, -0.78, 0.04], m.accent, 0.5);
  const engines = [k.nozzle(g, -0.8, 0, 0.03, 0.08, 0.06)];
  return { group: g, engines, update(t) { core.scale.setScalar(1 + 0.18 * wave(t, 3)); } };
};
