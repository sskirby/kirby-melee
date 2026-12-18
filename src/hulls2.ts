// Hull builders for the second wave of ships (Warhammer 40,000, Halo, The
// Expanse, Dune, Mass Effect, EVE Online, Doctor Who, Space Battleship Yamato).
// Same contract as the builders in models.ts: each gets the ship's `model`
// block `m` and the toolkit `k`, builds at unit size pointing along +X with +Z
// up, and returns { group, engines, update? }.

import * as THREE from 'three';
import type { HullBuilder, Toolkit, XYZ } from './models.ts';
import type { Color } from './types.ts';

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const PI = Math.PI;
const NAV = (side: number) => (side > 0 ? '#ff3030' : '#30ff60');

/** A thin glowing tube through points: seams, veins, circuit lines. */
function line(k: Toolkit, g: THREE.Object3D, pts: THREE.Vector3[], r: number, color: Color, k2 = 1.6) {
  return k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 8), r, 5), k.glow(color, k2), [0, 0, 0], g);
}

/** A gun barrel along +X (rotated by `angle` in the plane) starting at [x, y, z]. */
function barrel(k: Toolkit, g: THREE.Object3D, [x, y, z]: XYZ, len: number, r: number, angle = 0) {
  const b = k.mesh(new THREE.CylinderGeometry(r, r * 1.15, len, 8), k.dark(), [x + Math.cos(angle) * len / 2, y + Math.sin(angle) * len / 2, z], g);
  b.rotation.z = angle - PI / 2;
  return b;
}

export const builders2: Record<string, HullBuilder> = {
  // Gothic cathedral battleship: an armoured ram prow, a spine of spires that
  // rises to a great cathedral tower aft, flying buttresses, and long rows of
  // lit gun ports along both flanks for its broadsides.
  cathedral(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color);
    const A = k.hull(m.accent, { metalness: 0.8, roughness: 0.4 });
    const D = k.hull(new THREE.Color(m.color).multiplyScalar(0.6));
    k.mesh(k.slab(k.mirrored([[0.98, 0.05], [0.8, 0.2], [0.55, 0.27], [-0.82, 0.3], [-0.95, 0.24], [-0.97, 0]]), 0.2, 0.05), H, [0, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.7, 0.04], [0.5, 0.17], [-0.75, 0.2], [-0.82, 0]]), 0.1, 0.03), D, [0, 0, 0.13], g);
    // Ram prow: a gilded wedge with a spike.
    k.mesh(k.slab(k.mirrored([[1.2, 0], [0.9, 0.2], [0.72, 0.22], [0.78, 0]]), 0.14, 0.04), A, [0, 0, -0.02], g);
    const spike = k.mesh(new THREE.ConeGeometry(0.05, 0.22, 8), A, [1.25, 0, -0.02], g);
    spike.rotation.z = -PI / 2;
    for (const z of [0.05, -0.08]) k.mesh(new THREE.BoxGeometry(0.3, 0.42, 0.02), A, [0.85, 0, z], g).scale.y = 0.9;
    // Spine of spires, rising toward the cathedral.
    [[0.45, 0.08, 0.1], [0.2, 0.1, 0.13], [-0.05, 0.12, 0.16], [-0.28, 0.13, 0.2]].forEach(([x, w, h]) => {
      k.mesh(k.rbox(w, w * 0.9, h, 0.015), H, [x, 0, 0.18 + h / 2], g);
      const sp = k.mesh(new THREE.ConeGeometry(w * 0.45, h * 0.9, 4), D, [x, 0, 0.18 + h + h * 0.45], g);
      sp.rotation.x = PI / 2;
    });
    // The cathedral: a tall nave with flanking towers, a rose window and a gold spire.
    k.mesh(k.rbox(0.32, 0.26, 0.26, 0.03), H, [-0.6, 0, 0.3], g);
    for (const side of [1, -1]) {
      k.mesh(k.rbox(0.1, 0.08, 0.36, 0.02), H, [-0.52, side * 0.15, 0.32], g);
      const t = k.mesh(new THREE.ConeGeometry(0.05, 0.16, 4), D, [-0.52, side * 0.15, 0.58], g);
      t.rotation.x = PI / 2;
    }
    const nave = k.mesh(new THREE.ConeGeometry(0.1, 0.38, 4), A, [-0.62, 0, 0.62], g);
    nave.rotation.x = PI / 2;
    const rose = k.mesh(new THREE.CircleGeometry(0.075, 16), k.glow('#ffb060', 1.6), [-0.44, 0, 0.36], g);
    rose.rotation.y = PI / 2;
    k.mesh(new THREE.TorusGeometry(0.075, 0.012, 6, 16), A, [-0.439, 0, 0.36], g).rotation.y = PI / 2;
    k.windows(g, [-0.44, -0.1, 0.26], [-0.44, 0.1, 0.26], 6, 0.018, '#ffcf8a');
    for (const side of [1, -1]) {
      // Flying buttresses from the flank up to the spine.
      for (let i = 0; i < 6; i++) {
        const x = 0.45 - i * 0.22;
        const b = k.mesh(k.slab(k.outline([[0, 0], [0.04, 0], [0.02, 0.16], [-0.02, 0.16]]), 0.02, 0.006), D, [x, side * 0.27, 0.06], g);
        b.rotation.x = side * (PI / 2 - 0.5);
      }
      // Two decks of gun ports and macrocannon batteries pointing out sideways.
      k.windows(g, [0.5, side * 0.272, 0.03], [-0.8, side * 0.31, 0.03], 18, 0.02, m.engine);
      k.windows(g, [0.45, side * 0.27, -0.05], [-0.8, side * 0.31, -0.05], 16, 0.016, '#ff9a4a');
      for (let i = 0; i < 4; i++) {
        const x = 0.3 - i * 0.3;
        k.mesh(k.rbox(0.12, 0.06, 0.08, 0.015), A, [x, side * 0.31, 0.12], g);
        for (const dx of [-0.03, 0.03]) barrel(k, g, [x + dx, side * 0.33, 0.13], 0.12, 0.012, side * PI / 2);
      }
      k.navLight(g, [-0.9, side * 0.27, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    k.greebles(g, 12, [-0.75, 0.55], [0.04, 0.17], 0.18, 0.04, true, D);
    k.navLight(g, [1.28, 0, 0], '#ffffff', 0.3);
    const engines = [];
    k.mesh(k.rbox(0.1, 0.52, 0.22, 0.03), k.dark(), [-0.96, 0, 0], g);
    for (const [y, z, r] of [[0.13, 0.05, 0.09], [-0.13, 0.05, 0.09], [0.13, -0.07, 0.07], [-0.13, -0.07, 0.07], [0, 0, 0.06]]) engines.push(k.nozzle(g, -1.0, y, z, r, r * 1.1));
    return { group: g, engines, update(t) { rose.material.opacity = 0.75 + 0.2 * Math.sin(t * 1.5); } };
  },

  // Ork kroozer: a lopsided heap of mismatched plates around a toothy prow,
  // a crane arm carrying a great claw, guns jutting every which way and
  // smoking exhaust stacks of different sizes.
  scrapper(m, k) {
    const g = new THREE.Group();
    const rust = k.hull(m.color, { roughness: 0.75, metalness: 0.5 });
    const rust2 = k.hull(new THREE.Color(m.color).lerp(new THREE.Color('#8a5a30'), 0.45), { roughness: 0.8, metalness: 0.4 });
    const red = k.hull(m.accent, { roughness: 0.6, metalness: 0.3 });
    const r = k.rng;
    k.mesh(k.rbox(1.15, 0.6, 0.26, 0.05), rust, [-0.15, 0.02, 0], g).rotation.z = 0.04;
    k.mesh(k.rbox(0.5, 0.36, 0.18, 0.04), rust2, [-0.35, -0.12, 0.17], g).rotation.z = -0.08;
    k.mesh(k.rbox(0.3, 0.25, 0.14, 0.03), rust, [0.05, 0.16, 0.16], g).rotation.z = 0.15;
    // Bolted-on armour plates at odd angles.
    for (let i = 0; i < 12; i++) {
      const p = k.mesh(new THREE.BoxGeometry(0.12 + r() * 0.16, 0.1 + r() * 0.12, 0.02), r() < 0.3 ? red : rust2, [-0.65 + r() * 0.95, (r() - 0.5) * 0.6, 0.13 + r() * 0.04], g);
      p.rotation.set((r() - 0.5) * 0.3, (r() - 0.5) * 0.3, (r() - 0.5) * 0.8);
    }
    // Red prow with jagged teeth (red ones go faster).
    k.mesh(k.slab(k.mirrored([[0.78, 0.1], [0.62, 0.32], [0.38, 0.33], [0.4, 0]]), 0.24, 0.04), red, [0, 0, 0], g);
    const jaw = new THREE.Group();
    jaw.position.set(0.74, 0, 0);
    g.add(jaw);
    k.mesh(new THREE.BoxGeometry(0.05, 0.5, 0.18), k.dark(), [0, 0, 0], jaw);
    for (let i = 0; i < 7; i++) {
      const y = -0.24 + i * 0.08;
      for (const z of [0.07, -0.07]) {
        const tooth = k.mesh(new THREE.ConeGeometry(0.03, 0.12, 4), k.plain('#ddd8c0', { roughness: 0.6, metalness: 0.2 }), [0.05, y + (z > 0 ? 0 : 0.04), z], jaw);
        tooth.rotation.z = -PI / 2;
      }
    }
    // Twin glowing eyes (bridge ports).
    for (const side of [1, -1]) k.mesh(new THREE.SphereGeometry(0.035, 10, 8), k.glow('#ff4020', 2.4), [0.58, side * 0.12, 0.14], g);
    // Crane arm with the grabba klaw.
    const crane = new THREE.Group();
    crane.position.set(-0.1, 0.05, 0.25);
    g.add(crane);
    const boom = k.mesh(k.rbox(0.7, 0.06, 0.06, 0.02), rust2, [0.3, 0, 0.05], crane);
    boom.rotation.y = -0.15;
    const claw = new THREE.Group();
    claw.position.set(0.66, 0, 0.1);
    crane.add(claw);
    k.mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 10), k.dark(), [0, 0, 0], claw).rotation.z = PI / 2;
    const prongs: THREE.Group[] = [];
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Group();
      p.rotation.x = (i / 3) * PI * 2;
      claw.add(p);
      k.mesh(k.taperTube([V3(0, 0, 0.03), V3(0.1, 0, 0.1), V3(0.22, 0, 0.06), V3(0.26, 0, 0)], 0.022, 0.006, 12, 5), red, [0, 0, 0], p);
      prongs.push(p);
    }
    // Dakka: barrels sticking out wherever they fit.
    for (const [x, y, z, a] of [[0.35, 0.3, 0.06, 0.1], [0.35, -0.3, 0.06, -0.12], [0.1, 0.33, -0.05, 0.25], [0.15, -0.33, -0.04, -0.2], [0.5, 0.2, 0.15, 0.05], [0.5, -0.22, 0.15, -0.06]]) {
      barrel(k, g, [x, y, z], 0.3, 0.018, a);
    }
    // Exhaust stacks and mismatched engines.
    for (const [x, y, h] of [[-0.5, 0.2, 0.22], [-0.6, 0.08, 0.3], [-0.45, -0.25, 0.18]]) {
      k.mesh(new THREE.CylinderGeometry(0.03, 0.04, h, 8), k.dark(), [x, y, 0.15 + h / 2], g).rotation.x = PI / 2;
      k.mesh(new THREE.SphereGeometry(0.025, 8, 6), k.glow(m.engine, 1.6), [x, y, 0.16 + h], g);
    }
    k.greebles(g, 10, [-0.7, 0.3], [-0.28, 0.28], 0.13, 0.05, false, rust2);
    const engines = [k.nozzle(g, -0.75, 0.16, 0, 0.12, 0.14), k.nozzle(g, -0.75, -0.18, 0.02, 0.08, 0.12), k.nozzle(g, -0.74, -0.02, -0.08, 0.06, 0.1)];
    return {
      group: g, engines,
      update(t) {
        const open = 0.25 + 0.2 * Math.sin(t * 1.3);
        prongs.forEach((p, i) => { p.children[0].rotation.y = -open; p.rotation.x = (i / 3) * PI * 2 + t * 0.3; });
        jaw.position.x = 0.74 + 0.01 * Math.sin(t * 7);
      },
    };
  },

  // Aeldari corsair: a bone-white swan-necked hull, swept crescent wings set
  // with glowing gems and a tall translucent solar sail that sways.
  wraith(m, k) {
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
    // The solar sail on a slender mast.
    const sail = new THREE.Group();
    sail.position.set(-0.15, 0, 0.04);
    g.add(sail);
    k.mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.5, 6), trim, [0, 0, 0.25], sail).rotation.x = PI / 2;
    const sh = new THREE.Shape();
    sh.moveTo(0.02, 0.0);
    sh.quadraticCurveTo(0.35, 0.18, 0.05, 0.5);
    sh.lineTo(-0.45, 0.06);
    sh.closePath();
    const cloth = k.mesh(new THREE.ShapeGeometry(sh, 12), k.plain(m.accent, { transparent: true, opacity: 0.45, side: THREE.DoubleSide, emissive: m.accent, emissiveIntensity: 0.35, depthWrite: false, roughness: 0.4 }), [0, 0, 0.02], sail);
    cloth.rotation.x = PI / 2 - 0.8; // leaned back so it reads from above
    const gem = k.mesh(new THREE.OctahedronGeometry(0.05, 0), k.glow('#c8a0ff', 2.2), [0.55, 0, 0.05], g);
    const engines = [[-0.8, 0, 0, 0.06]];
    return { group: g, engines, update(t) { sail.rotation.x = 0.15 * Math.sin(t * 1.4); gem.rotation.z = t * 2; } };
  },

  // Necron scythe: two hooked blades sweeping back from a faceted obelisk
  // body, traced with green circuit light, with a glowing core hovering above.
  scythe(m, k) {
    const g = new THREE.Group();
    const metal = k.hull(m.color, { metalness: 0.75, roughness: 0.5, detail: 0.5, flatShading: true });
    const green = m.accent;
    // Faceted obelisk body.
    k.mesh(k.lathe([[-0.55, 0.02], [-0.45, 0.16], [0.2, 0.2], [0.6, 0.1], [0.85, 0]], 4), metal, [0, 0, 0], g).scale.z = 0.7;
    k.mesh(new THREE.ConeGeometry(0.14, 0.3, 4), metal, [0.05, 0, 0.2], g).rotation.x = PI / 2;
    for (const side of [1, -1]) {
      // A hooked blade: curved outline, thick at the root, curling back to a point.
      const s = new THREE.Shape();
      s.moveTo(0.35, 0.05);
      s.bezierCurveTo(0.7, 0.45, 0.4, 0.95, -0.55, 0.98);
      s.bezierCurveTo(0.05, 0.8, 0.2, 0.45, -0.25, 0.08);
      s.closePath();
      const blade = k.mesh(k.slab(s, 0.05, 0.02, 2), metal, [0, 0, 0], g);
      blade.scale.y = side;
      line(k, g, [V3(0.3, side * 0.08, 0.04), V3(0.48, side * 0.45, 0.04), V3(0.3, side * 0.78, 0.04), V3(-0.5, side * 0.96, 0.04)], 0.006, green, 1.1);
      // Circuit traces along the body.
      for (let i = 0; i < 3; i++) k.mesh(new THREE.BoxGeometry(0.22, 0.008, 0.008), k.glow(green, 1.0), [0.3 - i * 0.25, side * (0.08 + i * 0.02), 0.11], g);
      k.mesh(new THREE.BoxGeometry(0.008, 0.12, 0.008), k.glow(green, 1.0), [-0.15, side * 0.1, 0.11], g);
      // Ribs.
      for (let i = 0; i < 4; i++) {
        const rib = k.mesh(new THREE.BoxGeometry(0.03, 0.18, 0.05), metal, [0.15 - i * 0.16, side * 0.16, 0.02], g);
        rib.rotation.z = side * 0.4;
      }
    }
    // The hovering core (a small tesseract-like cube in a cage of light).
    const core = new THREE.Group();
    core.position.set(-0.15, 0, 0.32);
    g.add(core);
    k.mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), k.glow(green, 1.8), [0, 0, 0], core);
    const cage = k.mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), k.glow(green, 0.9, 0.2), [0, 0, 0], core);
    cage.material.wireframe = true;
    const eye = k.mesh(new THREE.SphereGeometry(0.04, 12, 8), k.glow(green, 2.4), [0.82, 0, 0.02], g);
    eye.scale.set(0.6, 1.6, 0.8);
    const engines = [[-0.56, 0.08, 0, 0.05], [-0.56, -0.08, 0, 0.05]];
    return {
      group: g, engines,
      update(t) {
        core.rotation.set(t * 0.7, t * 1.1, t * 0.5);
        core.position.z = 0.32 + 0.02 * Math.sin(t * 2);
        eye.material.opacity = 0.7 + 0.25 * Math.sin(t * 3.1);
      },
    };
  },

  // Tyranid hive ship: overlapping chitin carapace plates over a fleshy body,
  // bone ridges, a crown of tentacles around the maw, glowing spore sacs and a
  // tail of writhing propulsion fronds.
  kraken(m, k) {
    const g = new THREE.Group();
    const chitin = k.organic('chitin', 1.1, { color: m.color, roughness: 0.35, metalness: 0.15 });
    const flesh = k.organic('flesh', 1, { color: new THREE.Color(m.color).lerp(new THREE.Color('#c86b8a'), 0.5), roughness: 0.4 });
    const bone = k.plain(m.accent, { roughness: 0.55, metalness: 0 });
    k.mesh(k.lumpy(0.5, 0.18, 21, 4), flesh, [0, 0, -0.02], g).scale.set(1.35, 0.85, 0.42);
    // Carapace plates, front to back, each overlapping the next.
    [[0.38, 0.28], [0.12, 0.36], [-0.15, 0.38], [-0.42, 0.3]].forEach(([x, r], i) => {
      const p = k.mesh(new THREE.SphereGeometry(r, 24, 12, 0, PI * 2, 0, PI / 2.4), chitin, [x, 0, 0.1], g);
      p.rotation.x = PI / 2;
      p.scale.set(0.7, 0.45, 1.05); // after the turn: x along the ship, y height, z across
      p.rotation.y = 0.2;
      // A bone ridge down each plate.
      const ridge = k.mesh(new THREE.ConeGeometry(0.035, 0.16 + i * 0.02, 5), bone, [x - 0.04, 0, 0.26 + i * 0.005], g);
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
        for (const c of tentacles) c.pivot.rotation.z = 0.35 * Math.sin(t * 2.2 + c.phase);
        for (const f of fronds) f.pivot.rotation.z = 0.25 * Math.sin(t * 3 + f.phase);
        maw.scale.setScalar(0.85 + 0.2 * Math.sin(t * 2));
      },
    };
  },

  // Covenant cruiser: a smooth, swollen, iridescent purple hull, curved
  // blade fins, rows of blue lights and a glowing plasma lantern at the bow.
  covenant(m, k) {
    const g = new THREE.Group();
    const skin = new THREE.MeshPhysicalMaterial({ color: m.color, roughness: 0.3, metalness: 0.6, iridescence: 0.8, iridescenceIOR: 1.4, clearcoat: 0.5, clearcoatRoughness: 0.4 });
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
      // Side pods.
      k.mesh(k.lathe([[-0.4, 0.02], [-0.25, 0.08], [0.25, 0.08], [0.4, 0.02]], 20), skin, [0.55, side * 0.22, -0.02], g).scale.z = 0.7;
      // Light strips.
      line(k, g, [V3(0.85, side * 0.12, 0.08), V3(0.5, side * 0.2, 0.1), V3(0.0, side * 0.2, 0.09), V3(-0.55, side * 0.18, 0.06)], 0.009, m.engine, 1.8);
      k.windows(g, [-0.35, side * 0.42, 0.0], [-0.75, side * 0.7, -0.01], 5, 0.018, m.engine);
      k.navLight(g, [-0.84, side * 0.74, 0], m.engine, side > 0 ? 0 : 0.5);
    }
    k.mesh(new THREE.TorusGeometry(0.12, 0.015, 8, 24), pale, [0.0, 0, 0.16], g);
    k.mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, PI * 2, 0, PI / 2), k.glass('#2a1a50'), [0.0, 0, 0.13], g).rotation.x = PI / 2;
    // Plasma lantern at the bow.
    const lantern = k.mesh(new THREE.SphereGeometry(0.08, 16, 12), k.glow('#ff7af0', 2.3), [0.98, 0, 0.03], g);
    k.mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 20), pale, [0.95, 0, 0.03], g).rotation.y = PI / 2;
    const engines = [[-0.86, 0, 0, 0.08], [-0.6, 0.22, -0.02, 0.05], [-0.6, -0.22, -0.02, 0.05]];
    return { group: g, engines, update(t) { lantern.scale.setScalar(1 + 0.15 * Math.sin(t * 4)); } };
  },

  // Martian corvette: a lean, practical stack of hull segments with a big
  // fusion drive bell, PDC turrets, radiator fins and the keel railgun's long
  // barrel running out past the nose.
  corvette(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color, { roughness: 0.6, metalness: 0.4 });
    const A = k.plain(m.accent, { roughness: 0.5, metalness: 0.3 });
    // Stacked hull segments, nose to tail.
    [[0.55, 0.24, 0.13], [0.25, 0.3, 0.16], [-0.08, 0.32, 0.17], [-0.4, 0.3, 0.16]].forEach(([x, w, h], i) => {
      k.mesh(k.rbox(0.3, w, h * 2 * 0.6, 0.03), H, [x, 0, 0], g);
      k.mesh(new THREE.BoxGeometry(0.02, w + 0.01, h * 1.2 + 0.01), k.dark(), [x - 0.16, 0, 0], g);
      if (i === 1) k.mesh(new THREE.BoxGeometry(0.28, 0.04, 0.012), A, [x, 0, h * 0.6 + 0.006], g);
    });
    k.mesh(k.lathe([[0.7, 0.12], [0.82, 0.09], [0.9, 0.0]], 6), H, [0, 0, 0], g).scale.z = 0.6;
    k.windows(g, [0.7, -0.06, 0.07], [0.7, 0.06, 0.07], 4, 0.016, '#cfe8ff');
    // Keel railgun along the belly, out past the nose.
    k.mesh(new THREE.BoxGeometry(1.15, 0.06, 0.05), k.dark(), [0.25, 0, -0.11], g);
    const rails: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
    for (const y of [0.025, -0.025]) rails.push(k.mesh(new THREE.BoxGeometry(0.5, 0.012, 0.02), k.glow('#9fdcff', 1.3, 0.8), [0.75, y, -0.11], g));
    // PDC turrets on the corners.
    for (const [x, y, z] of [[0.5, 0.13, 0.08], [0.5, -0.13, 0.08], [-0.2, 0.17, 0.1], [-0.2, -0.17, 0.1], [0.1, 0.16, -0.08], [0.1, -0.16, -0.08]]) k.turret(g, [x, y, z], 0.035, Math.sign(y) * 0.4);
    for (const side of [1, -1]) {
      // Radiator fins.
      for (let i = 0; i < 3; i++) k.mesh(new THREE.BoxGeometry(0.06, 0.2, 0.012), k.plain('#3a3f45', { roughness: 0.8 }), [-0.3 - i * 0.08, side * 0.26, 0.0], g);
      k.navLight(g, [-0.5, side * 0.17, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    // The drive: a big bell and its mount.
    k.mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.12, 16), k.dark(), [-0.6, 0, 0], g).rotation.z = PI / 2;
    const engines = [k.nozzle(g, -0.66, 0, 0, 0.15, 0.24)];
    return { group: g, engines, update(t) { for (const r of rails) r.material.opacity = 0.45 + 0.35 * Math.abs(Math.sin(t * 1.7)); } };
  },

  // Guild heighliner: a long ribbed cylinder in sand and bronze with blue
  // bands, and the navigator's tank at the bow, full of swirling orange gas.
  heighliner(m, k) {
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
  },

  // White stealth frigate: a sleek arrow body with a dark blue stripe, twin
  // spinal accelerator prongs, swept engine nacelles and a blue drive core
  // glowing under a clear cowling.
  frigate(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color, { roughness: 0.4, metalness: 0.3, detail: 0.5 });
    const A = k.hull(m.accent, { roughness: 0.4, metalness: 0.4, detail: 0.5 });
    k.mesh(k.slab(k.mirrored([[0.95, 0.03], [0.6, 0.16], [0.1, 0.24], [-0.55, 0.24], [-0.7, 0.14], [-0.72, 0]]), 0.14, 0.05, 3), H, [0, 0, 0], g);
    k.mesh(k.slab(k.mirrored([[0.85, 0.015], [0.5, 0.07], [-0.4, 0.09], [-0.45, 0]]), 0.03, 0.01), A, [0, 0, 0.09], g);
    const canopy = k.mesh(new THREE.SphereGeometry(0.08, 16, 10), k.glass('#0a1830'), [0.45, 0, 0.08], g);
    canopy.scale.set(2, 0.9, 0.5);
    // Spinal accelerator prongs.
    for (const side of [1, -1]) {
      k.mesh(new THREE.BoxGeometry(0.55, 0.035, 0.035), H, [0.9, side * 0.06, -0.03], g);
      k.mesh(new THREE.BoxGeometry(0.5, 0.01, 0.012), k.glow(m.engine, 1.4, 0.7), [0.9, side * 0.04, -0.03], g);
    }
    // Drive core under glass.
    const core = k.mesh(new THREE.SphereGeometry(0.07, 16, 12), k.glow('#6a8cff', 2.4), [-0.15, 0, 0.1], g);
    k.mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, PI * 2, 0, PI / 2), k.plain('#a8c8ff', { transparent: true, opacity: 0.3, roughness: 0.1, depthWrite: false }), [-0.15, 0, 0.08], g).rotation.x = PI / 2;
    const engines = [];
    for (const side of [1, -1]) {
      const pivot = new THREE.Group();
      pivot.rotation.x = -side * 0.25;
      g.add(pivot);
      const wing = k.mesh(k.slab(k.outline([[0.0, 0.15], [-0.42, 0.62], [-0.58, 0.62], [-0.5, 0.15]]), 0.03, 0.01), H, [0, 0, 0], pivot);
      wing.scale.y = side;
      k.mesh(k.lathe([[-0.85, 0.06], [-0.5, 0.075], [-0.3, 0.05], [-0.22, 0]], 16), A, [0, side * 0.6, 0], pivot);
      engines.push(k.nozzle(pivot, -0.85, side * 0.6, 0, 0.055, 0.07));
      k.navLight(pivot, [-0.55, side * 0.66, 0.02], NAV(side), side > 0 ? 0 : 0.5);
      k.windows(g, [0.6, side * 0.13, 0.06], [0.1, side * 0.2, 0.06], 6, 0.014, '#cfe8ff');
    }
    return {
      group: g,
      engines: [...engines.map(([x, y, , r]) => [x, y * Math.cos(0.25), Math.abs(y) * Math.sin(0.25), r]), k.nozzle(g, -0.72, 0, 0, 0.07, 0.07)],
      update(t) { core.scale.setScalar(1 + 0.2 * Math.sin(t * 5)); },
    };
  },

  // Golden battlecruiser: a sweeping crescent of gilded domes and horns, rows
  // of lit windows, missile bays along the flanks and a web emitter dish at
  // the bow.
  warden(m, k) {
    const g = new THREE.Group();
    const gold = k.hull(m.color, { metalness: 0.75, roughness: 0.5, detail: 0.6 });
    const bronze = k.hull(m.accent, { metalness: 0.7, roughness: 0.5 });
    k.mesh(k.lathe([[-0.8, 0.1], [-0.6, 0.24], [0.0, 0.3], [0.5, 0.2], [0.85, 0.06], [0.95, 0]], 32), gold, [0, 0, 0], g).scale.z = 0.5;
    // Domes along the spine.
    for (const [x, r] of [[0.35, 0.12], [0.0, 0.17], [-0.4, 0.14]]) {
      const d = k.mesh(new THREE.SphereGeometry(r, 24, 12, 0, PI * 2, 0, PI / 2), gold, [x, 0, 0.1], g);
      d.rotation.x = PI / 2;
      d.scale.set(1.3, 1, 0.8);
      k.mesh(new THREE.TorusGeometry(r, 0.012, 6, 24), bronze, [x, 0, 0.1], g).scale.set(1.3, 1, 1);
    }
    for (const side of [1, -1]) {
      // Forward-curving horns.
      const s = new THREE.Shape();
      s.moveTo(-0.3, 0.2);
      s.bezierCurveTo(0.0, 0.55, 0.45, 0.6, 0.85, 0.42);
      s.bezierCurveTo(0.4, 0.45, 0.05, 0.38, -0.55, 0.18);
      s.closePath();
      const horn = k.mesh(k.slab(s, 0.06, 0.025, 3), gold, [0, 0, -0.01], g);
      horn.scale.y = side;
      k.mesh(new THREE.SphereGeometry(0.03, 10, 8), k.glow('#ffcf70', 2), [0.84, side * 0.42, 0], g);
      k.windows(g, [0.5, side * 0.21, 0.06], [-0.65, side * 0.24, 0.06], 14, 0.016, '#ffe0a0');
      // Missile bays.
      for (let i = 0; i < 3; i++) {
        k.mesh(k.rbox(0.1, 0.06, 0.06, 0.015), bronze, [0.15 - i * 0.2, side * 0.29, 0.02], g);
        k.mesh(new THREE.CircleGeometry(0.018, 10), k.glow('#ffb060', 1.6), [0.201 - i * 0.2, side * 0.29, 0.02], g).rotation.y = PI / 2;
      }
      k.navLight(g, [-0.75, side * 0.2, 0.05], NAV(side), side > 0 ? 0 : 0.5);
    }
    // Web emitter dish.
    const dish = k.mesh(new THREE.CylinderGeometry(0.09, 0.03, 0.04, 20), bronze, [0.92, 0, 0.04], g);
    dish.rotation.z = PI / 2;
    const emitter = k.mesh(new THREE.CircleGeometry(0.07, 20), k.glow('#6ad8ff', 2), [0.945, 0, 0.04], g);
    emitter.rotation.y = PI / 2;
    const engines = [];
    for (const [y, z, r] of [[0, 0, 0.1], [0.17, 0, 0.07], [-0.17, 0, 0.07]]) engines.push(k.nozzle(g, -0.8, y, z, r, r * 1.1));
    return { group: g, engines, update(t) { emitter.rotation.x = t * 2; emitter.material.opacity = 0.7 + 0.25 * Math.sin(t * 5); } };
  },

  // Time machine: a deep-blue box with panelled sides and lit windows, a
  // beacon on top, and gyroscopic time rings turning around it.
  paradox(m, k) {
    const g = new THREE.Group();
    const blue = k.plain(m.color, { roughness: 0.5, metalness: 0.15 });
    const frame = k.plain(new THREE.Color(m.color).multiplyScalar(0.7), { roughness: 0.5, metalness: 0.2 });
    const box = new THREE.Group();
    g.add(box);
    k.mesh(k.rbox(0.62, 0.62, 0.62, 0.03), blue, [0, 0, 0], box);
    k.mesh(k.rbox(0.68, 0.68, 0.06, 0.02), frame, [0, 0, -0.32], box);
    k.mesh(k.rbox(0.56, 0.56, 0.08, 0.02), frame, [0, 0, 0.34], box);
    // Recessed panels and windows on each side face.
    const win = k.glow(m.accent, 1.3, 0.95);
    for (let f = 0; f < 4; f++) {
      const a = (f / 4) * PI * 2;
      const face = new THREE.Group();
      face.rotation.z = a;
      box.add(face);
      for (const dy of [-0.13, 0.13]) {
        for (const dz of [-0.17, 0.0]) k.mesh(new THREE.BoxGeometry(0.01, 0.2, 0.14), frame, [0.315, dy, dz], face);
        // A window of four panes at the top of each panel.
        for (const [wy, wz] of [[-0.045, 0.16], [0.045, 0.16], [-0.045, 0.22], [0.045, 0.22]]) k.mesh(new THREE.BoxGeometry(0.008, 0.075, 0.05), win, [0.316, dy + wy, wz], face);
      }
      k.mesh(new THREE.BoxGeometry(0.012, 0.02, 0.62), frame, [0.316, 0, 0], face);
    }
    k.mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.06, 12), frame, [0, 0, 0.41], box).rotation.x = PI / 2;
    const lamp = k.mesh(new THREE.SphereGeometry(0.035, 12, 8), k.glow('#ffffff', 2), [0, 0, 0.46], box);
    // Gyroscopic rings.
    const rings: { ring: THREE.Group; torus: THREE.Mesh; speed: number }[] = [];
    [[0.62, 0], [0.7, 1.1], [0.78, -0.7]].forEach(([r, tilt], i) => {
      const ring = new THREE.Group();
      ring.rotation.x = tilt;
      g.add(ring);
      const torus = k.mesh(new THREE.TorusGeometry(r, 0.01, 6, 64), k.glow(i ? '#7fd8ff' : '#ffe07a', 1.1, 0.7), [0, 0, 0], ring);
      for (let j = 0; j < 6; j++) {
        const a = (j / 6) * PI * 2;
        k.mesh(new THREE.BoxGeometry(0.025, 0.025, 0.025), k.glow('#ffffff', 1.2), [Math.cos(a) * r, Math.sin(a) * r, 0], torus);
      }
      rings.push({ ring, torus, speed: [0.9, -1.3, 0.6][i] });
    });
    const engines = [[-0.34, 0, 0, 0.12]];
    return {
      group: g, engines,
      update(t) {
        for (const r of rings) { r.torus.rotation.z = t * r.speed; r.ring.rotation.y = 0.3 * Math.sin(t * 0.5 + r.speed); }
        lamp.material.opacity = 0.5 + 0.5 * Math.max(0, Math.sin(t * 3));
        box.rotation.z = 0.04 * Math.sin(t * 0.8);
      },
    };
  },

  // Space battleship: a warship's hull with a red keel, a huge bow muzzle for
  // the wave cannon, triple-gun turrets fore and aft, a tall pagoda bridge,
  // a stack and a great main engine.
  battleship(m, k) {
    const g = new THREE.Group();
    const H = k.hull(m.color);
    const red = k.hull(m.accent, { roughness: 0.6, metalness: 0.3 });
    // Hull: a deck slab over a red keel, with a flared bow.
    k.mesh(k.slab(k.mirrored([[1.0, 0.07], [0.8, 0.2], [0.4, 0.27], [-0.5, 0.26], [-0.85, 0.18], [-0.95, 0.1], [-0.97, 0]]), 0.1, 0.03), H, [0, 0, 0.05], g);
    k.mesh(k.slab(k.mirrored([[0.98, 0.05], [0.75, 0.17], [0.35, 0.23], [-0.5, 0.22], [-0.85, 0.14], [-0.92, 0]]), 0.1, 0.03), red, [0, 0, -0.06], g);
    // Wave cannon muzzle.
    const muzzleRing = k.mesh(new THREE.TorusGeometry(0.075, 0.025, 8, 24), H, [1.02, 0, 0], g);
    muzzleRing.rotation.y = PI / 2;
    const muzzle = k.mesh(new THREE.CircleGeometry(0.07, 24), k.glow('#7fe0ff', 1.4, 0.8), [1.035, 0, 0], g);
    muzzle.rotation.y = PI / 2;
    k.mesh(new THREE.CircleGeometry(0.05, 20), k.dark({ color: '#05070a' }), [1.04, 0, 0], g).rotation.y = PI / 2;
    // Triple turrets: two forward, one aft.
    const triple = (x: number, angle: number) => {
      const t = new THREE.Group();
      t.position.set(x, 0, 0.12);
      t.rotation.z = angle;
      g.add(t);
      k.mesh(k.rbox(0.14, 0.12, 0.05, 0.02), H, [0, 0, 0], t);
      for (const y of [-0.035, 0, 0.035]) barrel(k, t, [0.05, y, 0.01], 0.17, 0.01);
      return t;
    };
    const turrets = [triple(0.55, 0), triple(0.35, 0), triple(-0.62, PI)];
    // Pagoda bridge tower and stack.
    k.mesh(k.rbox(0.22, 0.16, 0.12, 0.02), H, [0.05, 0, 0.16], g);
    k.mesh(k.rbox(0.14, 0.11, 0.14, 0.02), H, [0.03, 0, 0.28], g);
    k.mesh(k.rbox(0.08, 0.16, 0.04, 0.01), H, [0.04, 0, 0.37], g);
    k.windows(g, [0.085, -0.06, 0.37], [0.085, 0.06, 0.37], 6, 0.014, '#ffe6b0');
    k.windows(g, [0.1, -0.05, 0.29], [0.1, 0.05, 0.29], 5, 0.014, '#ffe6b0');
    const stack = k.mesh(k.lathe([[-0.06, 0.07], [0.06, 0.06]], 16), H, [-0.25, 0, 0.18], g);
    stack.rotation.y = -PI / 2 + 0.25;
    stack.scale.set(1, 1.3, 1);
    for (const side of [1, -1]) {
      k.windows(g, [0.7, side * 0.18, 0.06], [-0.8, side * 0.2, 0.06], 16, 0.014, '#ffe6b0');
      // Secondary guns along the side.
      for (const x of [0.2, -0.15, -0.4]) k.turret(g, [x, side * 0.2, 0.11], 0.03, side * 0.3);
      // Stabiliser fins aft.
      const fin = k.mesh(k.slab(k.outline([[0, 0], [-0.22, 0], [-0.28, 0.14], [-0.12, 0.14]]), 0.02, 0.008), H, [-0.7, side * 0.16, -0.02], g);
      fin.scale.y = side;
      k.navLight(g, [-0.86, side * 0.16, 0.06], NAV(side), side > 0 ? 0 : 0.5);
    }
    k.greebles(g, 10, [-0.55, 0.3], [0.05, 0.16], 0.1, 0.04, true, H);
    const engines = [k.nozzle(g, -0.97, 0, 0, 0.12, 0.14), k.nozzle(g, -0.92, 0.12, -0.03, 0.05, 0.06), k.nozzle(g, -0.92, -0.12, -0.03, 0.05, 0.06)];
    return {
      group: g, engines,
      update(t) {
        muzzle.material.opacity = 0.5 + 0.3 * Math.sin(t * 2.5);
        turrets[0].rotation.z = 0.15 * Math.sin(t * 0.7);
        turrets[1].rotation.z = -0.15 * Math.sin(t * 0.6);
      },
    };
  },
};
