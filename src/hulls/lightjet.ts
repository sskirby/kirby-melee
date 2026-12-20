// Light jet: a gloss-black dart etched with circuit panels, traced with neon:
// lit edges, raised wing panels with right-angled circuit traces ending in
// glowing pads, a dark glass canopy ringed in light, and glowing wingtips.
// The engine glow matches the light wall it lays.

import * as THREE from 'three';
import { V3, PI, line } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { wave } from '../curves.ts';

export const lightjet: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const body = new THREE.Color(m.color);
  const B = k.organic('circuit', 1.4, { color: body, roughness: 0.35, metalness: 0.6 });
  const panel = k.organic('circuit', 1.1, { color: body.clone().multiplyScalar(1.25), roughness: 0.3, metalness: 0.65 });
  k.mesh(k.slab(k.mirrored([[1.1, 0], [0.4, 0.12], [-0.3, 0.6], [-0.6, 0.62], [-0.5, 0.2], [-0.75, 0.12], [-0.8, 0]]), 0.1, 0.03), B, [0, 0, 0], g);
  k.mesh(k.lathe([[-0.6, 0.05], [-0.3, 0.12], [0.3, 0.1], [0.8, 0]], 16), B, [0, 0, 0.05], g).scale.z = 0.7;

  // Circuit traces: straight glowing strips through `pts`, with a pad at each end.
  const neon: THREE.MeshBasicMaterial[] = [];
  const trace = k.glow(m.accent, 1.8);
  neon.push(trace);
  const strip = new THREE.BoxGeometry(1, 0.012, 0.008), pad = new THREE.CylinderGeometry(0.016, 0.016, 0.01, 12);
  const circuit = (pts: [number, number][], z: number) => {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const s = k.mesh(strip, trace, [(x0 + x1) / 2, (y0 + y1) / 2, z], g);
      s.scale.x = Math.hypot(x1 - x0, y1 - y0) + 0.012;
      s.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    }
    for (const [x, y] of [pts[0], pts[pts.length - 1]]) k.mesh(pad, trace, [x, y, z], g).rotation.x = PI / 2;
  };

  for (const side of [1, -1]) {
    // Raised panel over each wing, set in from the edges.
    const inset: [number, number][] = [[0.25, 0.17], [-0.28, 0.52], [-0.52, 0.53], [-0.44, 0.2]];
    k.mesh(k.slab(k.outline(inset.map(([x, y]) => [x, y * side])), 0.02, 0.007), panel, [0, 0, 0.085], g);
    const S = (pts: [number, number][]) => pts.map(([x, y]): [number, number] => [x, y * side]);
    circuit(S([[0.12, 0.2], [-0.08, 0.2], [-0.22, 0.34], [-0.42, 0.34]]), 0.106);
    circuit(S([[-0.16, 0.25], [-0.4, 0.25]]), 0.106);
    circuit(S([[-0.3, 0.46], [-0.48, 0.46], [-0.48, 0.4]]), 0.106);
    // Lit edges.
    neon.push(line(k, g, [V3(1.08, 0, 0.04), V3(0.4, side * 0.13, 0.05), V3(-0.28, side * 0.6, 0.05), V3(-0.58, side * 0.61, 0.05)], 0.02, m.accent, 2.4).material);
    neon.push(line(k, g, [V3(-0.5, side * 0.2, 0.05), V3(-0.72, side * 0.13, 0.05)], 0.02, m.accent, 2.4).material);
    k.mesh(new THREE.BoxGeometry(0.08, 0.04, 0.04), k.glow(m.accent, 2.4), [-0.58, side * 0.61, 0.03], g);
    // Air intakes at the wing roots.
    k.mesh(k.rbox(0.16, 0.05, 0.05), k.dark(), [0.12, side * 0.13, 0.06], g);
    k.mesh(new THREE.BoxGeometry(0.01, 0.035, 0.03), k.glow(m.accent, 1.2, 0.8), [0.205, side * 0.13, 0.06], g);
  }

  // Dark glass canopy ringed in light, and a lit line down the spine behind it.
  const canopy = k.mesh(new THREE.SphereGeometry(0.1, 20, 10, 0, PI * 2, 0, PI / 2), k.glass('#0a1a24'), [0.3, 0, 0.1], g);
  canopy.rotation.x = PI / 2;
  canopy.scale.set(2.2, 0.75, 0.6);
  const ring = k.mesh(new THREE.TorusGeometry(0.1, 0.008, 6, 32), trace, [0.3, 0, 0.1], g);
  ring.scale.set(2.2, 0.75, 1);
  circuit([[0.06, 0], [-0.5, 0]], 0.112);

  // Engine: a dark block at the tail with a glowing exhaust ring.
  k.mesh(k.rbox(0.12, 0.2, 0.1), k.dark(), [-0.74, 0, 0.02], g);
  k.mesh(new THREE.TorusGeometry(0.075, 0.012, 6, 24), k.glow(m.engine, 2.2), [-0.8, 0, 0.02], g).rotation.y = PI / 2;
  const engines = [[-0.81, 0, 0.02, 0.07]];
  return { group: g, engines, update(t) { for (const n of neon) n.opacity = 0.8 + 0.15 * wave(t, 9); } };
};
