// Tyranid hive ship: overlapping chitin carapace plates over a fleshy body,
// bone ridges, a crown of tentacles around the maw, glowing spore sacs and a
// tail of writhing propulsion fronds.

import * as THREE from 'three';
import { V3, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const kraken: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const chitin = k.organic('chitin', 1.1, { color: m.color, roughness: 0.35, metalness: 0.15 });
  const flesh = k.organic('flesh', 1, { color: new THREE.Color(m.color).lerp(new THREE.Color('#c86b8a'), 0.5), roughness: 0.4 });
  const bone = k.plain(m.accent, { roughness: 0.55, metalness: 0 });
  k.mesh(k.lumpy(0.5, 0.18, 21, 4), flesh, [0, 0, -0.02], g).scale.set(1.35, 0.85, 0.42);
  // Carapace plates, front to back, each overlapping the next. Each is a full
  // half-shell sized to the body under it (an ellipsoid 0.675 long, 0.425
  // wide and 0.21 high), its rim on the body's widest line, so it hugs the
  // back instead of floating above it.
  const z0 = -0.03;
  [[0.38, 0.28], [0.12, 0.36], [-0.15, 0.38], [-0.42, 0.3]].forEach(([x, r], i) => {
    const f = Math.sqrt(Math.max(0, 1 - (x / 0.675) ** 2));
    const h = -0.02 + 0.21 * f + 0.05 - z0, w = 0.425 * f + 0.04;
    const p = k.mesh(new THREE.SphereGeometry(r, 24, 12, 0, PI * 2, 0, PI / 2), chitin, [x, 0, z0], g);
    p.rotation.x = PI / 2;
    p.scale.set(0.7, h / r, w / r); // after the turn: x along the ship, y height, z across
    // A bone ridge down each plate.
    const ridge = k.mesh(new THREE.ConeGeometry(0.035, 0.16 + i * 0.02, 5), bone, [x - 0.04, 0, z0 + h + 0.005], g);
    ridge.rotation.y = -0.9;
  });
  for (const side of [1, -1]) {
    for (let i = 0; i < 5; i++) {
      const sp = k.mesh(new THREE.ConeGeometry(0.025, 0.14, 5), bone, [0.3 - i * 0.18, side * (0.33 - Math.abs(i - 2) * 0.02), 0.02], g);
      sp.rotation.z = side * (PI / 2 + 0.5);
    }
    for (const [x, y] of [[0.15, 0.28], [-0.12, 0.33], [-0.38, 0.27]]) k.mesh(new THREE.SphereGeometry(0.045, 12, 8), k.glow(m.engine, 1.8), [x, side * y, -0.08], g);
  }
  // Tentacles around the maw.
  const tentacles: { pivot: THREE.Group; phase: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(0.6, Math.cos(a) * 0.14, Math.sin(a) * 0.06);
    const dy = Math.cos(a) * 0.18, dz = Math.sin(a) * 0.05;
    k.mesh(k.taperTube([V3(0, 0, 0), V3(0.15, dy * 0.6, dz), V3(0.32, dy, dz * 0.5), V3(0.45, dy * 0.6, 0)], 0.04, 0.006, 16, 6), flesh, [0, 0, 0], pivot);
    g.add(pivot);
    tentacles.push({ pivot, phase: i * 1.1 });
  }
  const maw = k.mesh(new THREE.CircleGeometry(0.1, 16), k.glow('#ff6bd0', 1.6), [0.63, 0, 0], g);
  maw.rotation.y = PI / 2;
  const fronds: { pivot: THREE.Group; phase: number }[] = [];
  for (let i = 0; i < 5; i++) {
    const y = (i - 2) * 0.09;
    const pivot = new THREE.Group();
    pivot.position.set(-0.6, y, 0);
    k.mesh(k.taperTube([V3(0, 0, 0), V3(-0.18, y * 0.5, 0.02), V3(-0.38, y, -0.02), V3(-0.5, y * 1.4, 0)], 0.04, 0.004, 16, 6), chitin, [0, 0, 0], pivot);
    g.add(pivot);
    fronds.push({ pivot, phase: i * 0.9 });
  }
  const engines = [[-0.62, 0, 0, 0.09]];
  return {
    group: g, engines,
    update(t) {
      for (const c of tentacles) c.pivot.rotation.z = 0.35 * wave(t, 2.2, c.phase);
      for (const f of fronds) f.pivot.rotation.z = 0.25 * wave(t, 3, f.phase);
      maw.scale.setScalar(0.85 + 0.2 * wave(t, 2));
    },
  };
};
