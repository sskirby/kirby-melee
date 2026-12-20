// Slug-like organism: three wet, lumpy segments, a toothed maw, glowing
// pustules and a fan of tendrils that writhe behind it.

import * as THREE from 'three';
import { V3, PI, makeNoise } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { clamp01, wave } from '../curves.ts';

export const organic: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const skin = k.organic('flesh', 1, { color: m.color, roughness: 0.35, vertexColors: true });
  const tint = (geo: THREE.BufferGeometry, seed: number) => {
    const noise = makeNoise(seed);
    const p = geo.attributes.position, col = new Float32Array(p.count * 3);
    const a = new THREE.Color('#ffffff'), b = new THREE.Color(m.accent).multiplyScalar(0.7), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const n = noise.fbm(p.getX(i) * 5, p.getY(i) * 5, p.getZ(i) * 5, 3);
      c.copy(a).lerp(b, clamp01(n * 2.2 + 0.25));
      col.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  };
  for (const [x, r, seed] of [[0.4, 0.36, 3], [0, 0.46, 5], [-0.42, 0.34, 9]]) {
    const b = k.mesh(tint(k.lumpy(r, 0.35, seed, 4), seed + 1), skin, [x, 0, 0], g);
    b.scale.set(1.05, 0.85, 0.5);
  }
  // Maw: a dark gullet ringed with teeth.
  const maw = new THREE.Group();
  maw.position.set(0.72, 0, 0.02);
  const gullet = k.mesh(new THREE.CircleGeometry(0.11, 20), k.glow(m.accent, 1.6), [0, 0, 0], maw);
  gullet.rotation.y = PI / 2;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * PI * 2;
    const tooth = k.mesh(new THREE.ConeGeometry(0.022, 0.1, 5), k.plain('#e8e2c8', { roughness: 0.5, metalness: 0 }), [0, Math.cos(a) * 0.13, Math.sin(a) * 0.08], maw);
    tooth.rotation.set(a, 0, -PI / 2 + 0.6);
    tooth.rotation.order = 'XZY';
  }
  g.add(maw);
  const pustules: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  for (const [x, y] of [[0.3, 0.16], [0.05, 0.25], [-0.2, 0.2], [0.1, 0.06]]) {
    for (const side of [1, -1]) {
      const p = k.mesh(new THREE.SphereGeometry(0.05, 12, 8), k.glow(m.accent, 1.8), [x, side * y, 0.19 - Math.abs(y) * 0.2], g);
      pustules.push(p);
    }
  }
  const tendrils: { pivot: THREE.Group; phase: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const y = (i - 3) * 0.1;
    const pivot = new THREE.Group();
    pivot.position.set(-0.6, y * 0.8, 0);
    const len = 0.45 + (1 - Math.abs(i - 3) / 3) * 0.2;
    k.mesh(k.taperTube([V3(0.05, 0, 0), V3(-len * 0.4, y * 0.6, 0.03), V3(-len * 0.8, y * 1.1, -0.02), V3(-len, y * 1.4, 0)], 0.045, 0.005, 20, 6), k.organic('flesh', 0.8, { color: m.color }), [0, 0, 0], pivot);
    g.add(pivot);
    tendrils.push({ pivot, phase: i * 0.8 });
  }
  const engines = [[-0.62, 0, 0, 0.08]];
  return {
    group: g, engines,
    update(t) {
      for (const td of tendrils) td.pivot.rotation.z = 0.22 * wave(t, 3, td.phase);
      pustules.forEach((p, i) => p.scale.setScalar(0.85 + 0.25 * wave(t, 2.5, i)));
    },
  };
};
