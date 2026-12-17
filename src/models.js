// Procedural low-poly ship meshes. Each ship JSON picks a `model.type` and colors;
// every model points along +X and is sized to the ship's collision radius.
// To add a hull style, add a builder here and use its name in a ship file.

import * as THREE from 'three';

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.55, metalness: 0.35, ...opts });
}

// Brushed chrome. Smoother than this and the sun's highlight on the flat facets
// blows past the bloom threshold, so the hull flashes as the ship turns and banks.
const CHROME = { metalness: 0.85, roughness: 0.45 };

function glow(color) {
  // Pushed past 1.0 so engines and glowing parts bloom.
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
}

/** Triangle-ish wedge extruded to a given thickness. Points along +X. */
function wedge(length, width, thick, notch = 0) {
  const s = new THREE.Shape();
  s.moveTo(length / 2, 0);
  s.lineTo(-length / 2, width / 2);
  s.lineTo(-length / 2 + notch, 0);
  s.lineTo(-length / 2, -width / 2);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.3, bevelSize: thick * 0.3, bevelSegments: 1 });
  g.translate(0, 0, -thick / 2);
  return g;
}

const builders = {
  fighter(m) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.9, 6), mat(m.color));
    body.rotation.z = -Math.PI / 2;
    g.add(body);
    for (const side of [1, -1]) {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.08), mat(m.accent));
      wing.position.set(-0.35, side * 0.55, 0);
      wing.rotation.z = side * 0.35;
      g.add(wing);
      const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 5), mat(m.color));
      gun.rotation.z = Math.PI / 2;
      gun.position.set(0.1, side * 0.95, 0);
      g.add(gun);
    }
    const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), mat('#223344', { metalness: 0.9, roughness: 0.1 }));
    cockpit.position.set(0.2, 0, 0.22);
    cockpit.scale.set(1.6, 1, 0.8);
    g.add(cockpit);
    return { group: g, engines: [[-1.0, 0, 0]] };
  },

  cruiser(m) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(wedge(2.2, 1.5, 0.22, 0.15), mat(m.color)));
    const ridge = new THREE.Mesh(wedge(1.6, 0.5, 0.3), mat(m.accent));
    ridge.position.set(-0.2, 0, 0.18);
    g.add(ridge);
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), mat(m.color));
    tower.position.set(-0.75, 0, 0.35);
    g.add(tower);
    return { group: g, engines: [[-1.15, 0.35, 0], [-1.15, -0.35, 0], [-1.15, 0, 0]] };
  },

  alien(m) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 6), mat(m.color, { roughness: 0.3, metalness: 0.6 }));
    core.scale.set(1.3, 1, 0.45);
    g.add(core);
    for (const side of [1, -1]) {
      const claw = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.09, 5, 12, Math.PI * 0.8), mat(m.color, { roughness: 0.3, metalness: 0.6 }));
      claw.rotation.z = side > 0 ? 0.1 : Math.PI - 0.1 + Math.PI * 0.2;
      claw.position.set(-0.05, side * 0.05, 0);
      g.add(claw);
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.55, 4), mat(m.accent, { emissive: m.accent, emissiveIntensity: 0.6 }));
      spike.rotation.z = -Math.PI / 2;
      spike.position.set(0.75, side * 0.25, 0);
      g.add(spike);
    }
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), glow(m.accent));
    eye.position.set(0.45, 0, 0.12);
    g.add(eye);
    return { group: g, engines: [[-0.8, 0, 0]] };
  },

  saucer(m) {
    const g = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.0, 0.18, 16), mat(m.color));
    disc.rotation.x = Math.PI / 2;
    disc.position.x = 0.15;
    g.add(disc);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.18), mat(m.color));
    neck.position.set(-0.75, 0, -0.1);
    g.add(neck);
    for (const side of [1, -1]) {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.1, 8), mat(m.accent));
      nac.rotation.z = Math.PI / 2;
      nac.position.set(-0.9, side * 0.55, 0.1);
      g.add(nac);
    }
    return { group: g, engines: [[-1.45, 0.55, 0.1], [-1.45, -0.55, 0.1]] };
  },

  // Slim dart with swept fins.
  dart(m) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(wedge(2.1, 0.55, 0.2), mat(m.color)));
    for (const side of [1, -1]) {
      const fin = new THREE.Mesh(wedge(0.9, 0.5, 0.06), mat(m.accent));
      fin.position.set(-0.55, side * 0.45, 0);
      fin.rotation.z = side * 2.4;
      g.add(fin);
    }
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mat('#1a2a40', { metalness: 0.9, roughness: 0.1 }));
    canopy.position.set(0.15, 0, 0.16);
    canopy.scale.set(2, 1, 0.8);
    g.add(canopy);
    return { group: g, engines: [[-1.0, 0, 0]] };
  },

  // Flat slab with a glowing hangar mouth and side pods.
  carrier(m) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.95, 0.28), mat(m.color)));
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.25, 0.05), mat(m.accent));
    deck.position.set(0, 0, 0.17);
    g.add(deck);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.16), glow(m.engine));
    mouth.position.set(1.0, 0, 0);
    g.add(mouth);
    for (const side of [1, -1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 1.6, 8), mat(m.color));
      pod.rotation.z = Math.PI / 2;
      pod.position.set(-0.1, side * 0.62, 0);
      g.add(pod);
    }
    const tower = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.2, 0.35), mat(m.accent));
    tower.position.set(-0.6, 0.3, 0.3);
    g.add(tower);
    return { group: g, engines: [[-1.0, 0.62, 0], [-1.0, -0.62, 0], [-1.0, 0, 0]] };
  },

  // Elegant crescent with a glowing core.
  crescent(m) {
    const g = new THREE.Group();
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.2, 6, 24, Math.PI * 1.25), mat(m.color, { roughness: 0.25, metalness: 0.7 }));
    arc.rotation.z = Math.PI - Math.PI * 0.625; // open side forward
    arc.scale.set(1, 1, 0.5);
    g.add(arc);
    const spine = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.6, 6), mat(m.color, { roughness: 0.25, metalness: 0.7 }));
    spine.rotation.z = -Math.PI / 2;
    spine.position.x = 0.1;
    spine.scale.z = 0.5;
    g.add(spine);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), glow(m.accent));
    core.position.set(-0.2, 0, 0.1);
    g.add(core);
    return { group: g, engines: [[-0.9, 0, 0]] };
  },

  // Cluster of crystal shards.
  crystal(m) {
    const g = new THREE.Group();
    const cm = mat(m.color, { roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.85, emissive: m.color, emissiveIntensity: 0.25 });
    const shards = [[0.4, 0, 0, 1.3], [-0.3, 0.45, 0.7, 0.9], [-0.3, -0.45, -0.7, 0.9], [-0.55, 0, Math.PI, 0.8], [0, 0, 0, 0.7]];
    for (const [x, y, rot, len] of shards) {
      const sh = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0), cm);
      sh.scale.set(len, 0.45, 0.45);
      sh.position.set(x, y, 0);
      sh.rotation.z = rot;
      g.add(sh);
    }
    const heart = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), glow(m.accent));
    g.add(heart);
    return { group: g, engines: [[-0.95, 0, 0]] };
  },

  // Bird-of-prey: forward head on a neck, wide down-swept wings.
  raptor(m) {
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), mat(m.color));
    head.scale.set(1.5, 1, 0.6);
    head.position.x = 0.75;
    g.add(head);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.18, 0.12), mat(m.color));
    neck.position.x = 0.3;
    g.add(neck);
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), mat(m.color));
    body.scale.set(1.2, 1, 0.5);
    body.position.x = -0.2;
    g.add(body);
    for (const side of [1, -1]) {
      const wing = new THREE.Mesh(wedge(0.9, 1.4, 0.07), mat(m.accent));
      wing.rotation.z = side * Math.PI / 2 + Math.PI;
      wing.position.set(-0.25, side * 0.65, -0.05);
      wing.rotation.x = side * 0.25;
      g.add(wing);
      const gun = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.4, 4), glow(m.engine));
      gun.rotation.z = -Math.PI / 2;
      gun.position.set(0.05, side * 1.25, 0);
      g.add(gun);
    }
    return { group: g, engines: [[-0.65, 0, 0]] };
  },

  // Chrome disc-and-blade raider with a scanning red eye.
  raider(m) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.75, 0.25, 6), mat(m.color, CHROME));
    hull.rotation.x = Math.PI / 2;
    hull.scale.set(1.4, 1, 1);
    g.add(hull);
    for (const side of [1, -1]) {
      const blade = new THREE.Mesh(wedge(1.1, 0.35, 0.08), mat(m.color, CHROME));
      blade.position.set(-0.3, side * 0.75, 0);
      blade.rotation.z = side * 0.5;
      g.add(blade);
    }
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), glow(m.accent));
    eye.position.set(0.82, 0, 0.05);
    g.add(eye);
    return { group: g, engines: [[-0.85, 0.3, 0], [-0.85, -0.3, 0]] };
  },

  // Lumpy organic body with trailing tendrils.
  organic(m) {
    const g = new THREE.Group();
    const om = mat(m.color, { roughness: 0.8, metalness: 0 });
    const body = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 1), om);
    body.scale.set(1.3, 0.9, 0.5);
    g.add(body);
    for (let i = 0; i < 5; i++) {
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.9, 5), om);
      const y = (i - 2) * 0.22;
      t.rotation.z = Math.PI / 2 + y * 0.6;
      t.position.set(-0.95, y, 0);
      g.add(t);
    }
    for (const side of [1, -1]) {
      const pod = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), glow(m.accent));
      pod.position.set(0.35, side * 0.3, 0.2);
      g.add(pod);
    }
    const maw = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.06, 5, 10), mat(m.accent, { emissive: m.accent, emissiveIntensity: 0.5 }));
    maw.rotation.y = Math.PI / 2;
    maw.position.x = 0.78;
    g.add(maw);
    return { group: g, engines: [[-0.7, 0, 0]] };
  },
};

export const MODEL_TYPES = Object.keys(builders);

/** Build a ship mesh group sized so its body roughly fills the collision radius. */
export function buildShipModel(cfg) {
  const m = cfg.model;
  const build = builders[m.type] ?? builders.fighter;
  const { group, engines } = build(m);
  const inner = new THREE.Group();
  inner.add(group);
  inner.scale.setScalar(cfg.radius * (m.scale ?? 1));

  // Engine flames: cones that stretch while thrusting.
  const flames = engines.map(([x, y, z]) => {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.12, 1, 6), glow(m.engine));
    f.geometry.translate(0, 0.5, 0);  // base at the engine, tip along +Y
    f.rotation.z = Math.PI / 2;        // ...which now points backwards (-X)
    f.position.set(x, y, z);
    group.add(f);
    return f;
  });

  // Shield bubble.
  const shield = new THREE.Mesh(
    new THREE.SphereGeometry(1.35, 20, 12),
    new THREE.MeshBasicMaterial({ color: cfg.secondary?.color ?? '#88bbff', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  shield.visible = false;
  group.add(shield);

  return { root: inner, body: group, flames, shield };
}
