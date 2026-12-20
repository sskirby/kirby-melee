// Strong-interaction droplet: a flawless teardrop of mirror. Nothing else.

import * as THREE from 'three';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const droplet: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const mirror = k.plain(m.color, { roughness: 0.02, metalness: 1, envMapIntensity: 1.4 });
  // A smooth teardrop: round nose forward, drawn out to a point aft.
  const curve = new THREE.SplineCurve([[-1.1, 0], [-0.8, 0.12], [-0.4, 0.3], [0, 0.44], [0.4, 0.48], [0.7, 0.42], [0.9, 0.28], [1.0, 0.12], [1.02, 0]].map(([x, r]) => new THREE.Vector2(x, r)));
  const pts = curve.getPoints(40).map((v): [number, number] => [v.x, v.y]);
  k.mesh(k.lathe(pts, 48), mirror, [0, 0, 0], g);
  // A faint glint that slides over the surface.
  const glint = k.mesh(new THREE.SphereGeometry(0.06, 10, 8), k.glow('#ffffff', 2.2, 0.8), [0.3, 0, 0.42], g);
  const engines = [[-1.05, 0, 0, 0.05]];
  return { group: g, engines, update(t) { const a = wave(t, 0.6); glint.position.set(0.3 + a * 0.4, a * 0.1, 0.4 - Math.abs(a) * 0.12); } };
};
