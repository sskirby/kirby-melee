// Protoss-style arbiter: a golden crescent hull engraved with flowing lines,
// layered armour plates over a dark underhull, blue crystal fins and studs,
// a banded central body, and a floating crystal held in a gold cradle, with
// glowing psionic inlays along the plates.

import * as THREE from 'three';
import { V3, NAV, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const protoss: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const gold = new THREE.Color(m.color);
  const Au = k.organic('filigree', 1.2, { color: gold, roughness: 0.62, metalness: 0.6 });
  const AuHi = k.organic('filigree', 1, { color: gold.clone().multiplyScalar(1.1), roughness: 0.58, metalness: 0.6 });
  const under = k.organic('filigree', 0.8, { color: '#2c3348', roughness: 0.55, metalness: 0.6 });
  const crys = k.plain(m.accent, { roughness: 0.15, metalness: 0.2, transparent: true, opacity: 0.85, emissive: m.accent, emissiveIntensity: 0.6 });

  // Hull: a dark underhull a little wider than the gold one shows as a rim.
  const outline: [number, number][] = [[0.9, 0.05], [0.55, 0.35], [0.05, 0.62], [-0.5, 0.7], [-0.75, 0.55], [-0.3, 0.38], [-0.5, 0.1], [-0.7, 0]];
  k.mesh(k.slab(k.mirrored(outline.map(([x, y]) => [x * 1.04, y * 1.06])), 0.08, 0.03), under, [-0.01, 0, -0.06], g);
  k.mesh(k.slab(k.mirrored(outline), 0.12, 0.04), Au, [0, 0, 0], g);

  // Central body, banded, with a strip of blue windows along its spine.
  const body = new THREE.Group();
  body.position.z = 0.06;
  body.scale.z = 0.6;
  g.add(body);
  k.mesh(k.lathe([[-0.55, 0.05], [-0.35, 0.2], [0.3, 0.17], [0.75, 0]], 24), Au, [0, 0, 0], body);
  for (const [x, r] of [[-0.3, 0.205], [0.05, 0.195], [0.4, 0.15]]) {
    const band = k.mesh(new THREE.TorusGeometry(r, 0.018, 6, 28), AuHi, [x, 0, 0], body);
    band.rotation.y = PI / 2;
  }
  line(k, g, [V3(0.62, 0, 0.13), V3(0.45, 0, 0.16), V3(0.25, 0, 0.17)], 0.012, m.accent, 1.7);

  for (const side of [1, -1]) {
    // Raised armour plate over each wing, with a psionic inlay along its inner edge.
    const plate: [number, number][] = [[0.55, 0.13], [0.32, 0.32], [0.02, 0.52], [-0.45, 0.6], [-0.62, 0.5], [-0.3, 0.33], [-0.18, 0.18]];
    k.mesh(k.slab(k.outline(plate.map(([x, y]) => [x, y * side])), 0.03, 0.012), AuHi, [0, 0, 0.115], g);
    line(k, g, [V3(0.5, side * 0.15, 0.14), V3(0.2, side * 0.26, 0.14), V3(-0.15, side * 0.36, 0.14), V3(-0.45, side * 0.5, 0.14)], 0.01, m.accent, 1.7);
    // Gold ridge along the wing's leading edge.
    k.mesh(k.taperTube([V3(0.82, side * 0.09, 0.09), V3(0.55, side * 0.35, 0.1), V3(0.05, side * 0.61, 0.1), V3(-0.48, side * 0.69, 0.09)], 0.025, 0.012, 32, 6), AuHi, [0, 0, 0], g);
    // Crystal studs set into the plate.
    for (const [x, y] of [[0.25, 0.33], [-0.05, 0.45], [-0.35, 0.53]]) {
      const stud = k.mesh(new THREE.OctahedronGeometry(0.035, 0), crys, [x, side * y, 0.15], g);
      stud.scale.z = 0.6;
    }
    const fin = k.mesh(new THREE.OctahedronGeometry(0.2, 0), crys, [-0.45, side * 0.6, 0.06], g);
    fin.scale.set(1.6, 0.35, 0.5);
    fin.rotation.z = side * 0.5;
    k.navLight(g, [-0.72, side * 0.55, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }

  // Floating crystal in a cradle of three gold prongs and a ring.
  k.mesh(new THREE.TorusGeometry(0.13, 0.014, 6, 32), AuHi, [-0.05, 0, 0.22], g);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2 + PI / 3;
    const c = Math.cos(a), s = Math.sin(a);
    k.mesh(k.taperTube([V3(-0.05 + c * 0.1, s * 0.1, 0.15), V3(-0.05 + c * 0.15, s * 0.15, 0.25), V3(-0.05 + c * 0.11, s * 0.11, 0.38)], 0.018, 0.006, 12, 5), AuHi, [0, 0, 0], g);
  }
  const crystal = k.mesh(new THREE.OctahedronGeometry(0.16, 0), crys, [-0.05, 0, 0.32], g);
  crystal.scale.set(1, 1, 1.6);
  const glowCore = k.mesh(new THREE.SphereGeometry(0.07, 10, 8), k.glow(m.engine, 2.4), [-0.05, 0, 0.32], g);

  const engines = [];
  for (const y of [0.18, -0.18]) engines.push(k.nozzle(g, -0.55, y, 0.02, 0.08, 0.1));
  return { group: g, engines, update(t) { crystal.rotation.z = t * 0.8; crystal.position.z = 0.32 + 0.03 * wave(t, 2); glowCore.position.z = crystal.position.z; } };
};
