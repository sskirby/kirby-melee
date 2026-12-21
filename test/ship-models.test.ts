// The ship models: what keeps detailed hulls cheap to draw (src/hull-merge.ts),
// and what every hull in src/hulls/ has to keep to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { fakeCanvas } from './fakes/canvas.ts';
import { markLive, markMoving, mergeHull, partsOf } from '../src/hull-merge.ts';
import { buildHull, buildShipModel, copyShipModel } from '../src/models.ts';
import type { ShipConfig } from '../src/types.ts';
import type { Ship } from '../src/sim.ts';

fakeCanvas();

const DIR = new URL('../config/ships/', import.meta.url);
const ships = readdirSync(DIR).filter((f) => f !== 'index.json').map((f) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as ShipConfig);

/** The most draw calls and triangles a hull may take, and the fewest triangles that still count as detailed. */
const MAX_MESHES = 45, MAX_TRIANGLES = 90_000, MIN_TRIANGLES = 6_000;
/** How far from its centre a hull may reach, in ship radii: the player ring is drawn just outside this. */
const MAX_REACH = 1.3;

const meshesIn = (o: THREE.Object3D) => { const out: THREE.Mesh[] = []; o.traverse((c) => { if (c instanceof THREE.Mesh) out.push(c); }); return out; };
const triangles = (m: THREE.Mesh) => (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;

/** Every corner under `root`, where it is in the world, sorted so two builds compare. */
function corners(root: THREE.Object3D): string[] {
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3(), out: string[] = [];
  for (const m of meshesIn(root)) {
    const p = m.geometry.attributes.position, index = m.geometry.index;
    for (let i = 0; i < (index?.count ?? p.count); i++) out.push(v.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(m.matrixWorld).toArray().map((n) => (n + 0).toFixed(3).replace('-0.000', '0.000')).join());
  }
  return out.sort();
}

/** A small hull with one of everything the merge has to look out for. */
function sample() {
  const root = new THREE.Group(), box = new THREE.BoxGeometry(1, 2, 3);
  const red = () => new THREE.MeshStandardMaterial({ color: 'red' });
  const add = (parent: THREE.Object3D, material: THREE.Material, x: number) => { const m = new THREE.Mesh(box, material); m.position.x = x; parent.add(m); return m; };
  add(root, red(), 0);
  add(root, red(), 5).scale.y = -1;
  add(root, new THREE.MeshStandardMaterial({ color: 'blue' }), 10);
  const lamp = add(root, markLive(red()), 15);
  // A moving arm of two parts, inside a still part that is itself turned.
  const base = add(root, red(), 20);
  base.rotation.z = 0.7;
  const arm = markMoving(new THREE.Group());
  arm.position.y = 4;
  base.add(arm);
  add(arm, red(), 1);
  add(arm, red(), 3);
  return { root, arm, lamp };
}

test('parts that look alike become one mesh, and everything stays where it was', () => {
  const { root, arm, lamp } = sample();
  const before = corners(root);
  mergeHull(root);
  assert.deepEqual(corners(root), before);
  assert.equal(meshesIn(arm).length, 1, 'the arm is one mesh');
  assert.equal(meshesIn(root).length, 4, 'red parts, the blue one, the lamp and the arm');
  assert.ok(meshesIn(root).some((m) => m.material === lamp.material && triangles(m) === 12), 'the lamp keeps its own material, on nothing else');
});

test('a moving part still turns about its own place once merged', () => {
  const plain = sample(), merged = sample();
  mergeHull(merged.root);
  for (const { arm } of [plain, merged]) arm.rotation.z = 1.1;
  assert.deepEqual(corners(merged.root), corners(plain.root));
});

test('a mirrored part is not turned inside out by the merge', () => {
  const root = new THREE.Group(), part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  part.scale.y = -1;
  root.add(part);
  mergeHull(root);
  const g = meshesIn(root)[0].geometry, [a, b, c, n] = Array.from({ length: 4 }, () => new THREE.Vector3());
  for (let i = 0; i < g.index!.count; i += 3) {
    a.fromBufferAttribute(g.attributes.position, g.index!.getX(i));
    b.fromBufferAttribute(g.attributes.position, g.index!.getX(i + 1));
    c.fromBufferAttribute(g.attributes.position, g.index!.getX(i + 2));
    n.fromBufferAttribute(g.attributes.normal, g.index!.getX(i));
    assert.ok(b.sub(a).cross(c.sub(a)).dot(n) > 0, `face ${i / 3} points the way its light says`);
  }
});

test('a merged mesh remembers the parts it was made of, for the wreckage', () => {
  const { root } = sample();
  mergeHull(root);
  const red = meshesIn(root).find((m) => triangles(m) === 36)!;
  assert.deepEqual(partsOf(red)!.map((p) => Math.round(new THREE.Vector3().setFromMatrixPosition(p.matrix).x)), [0, 5, 20]);
});

test('a decoy draws its ship’s own shapes, moves as it does and leaves out effects hung on it', () => {
  const ship = buildShipModel(ships.find((s) => s.id === 'hive_kraken')!);
  const count = meshesIn(ship.root).length;
  ship.body.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  meshesIn(ship.body)[0].add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const decoy = copyShipModel(ship, (m) => m.clone());
  const theirs = new Set(meshesIn(ship.root).map((m) => m.geometry)), painted = new Set(meshesIn(ship.root).map((m) => m.material));
  assert.equal(meshesIn(decoy.root).length, count);
  assert.ok(meshesIn(decoy.root).every((m) => theirs.has(m.geometry) && !painted.has(m.material)));
  ship.update(1.3);
  decoy.update(1.3);
  assert.ok(ship.moving.length > 10);
  assert.deepEqual(decoy.moving.map((o) => [...o.quaternion.toArray(), o.visible]), ship.moving.map((o) => [...o.quaternion.toArray(), o.visible]));
});

for (const cfg of ships) {
  test(`${cfg.name}: its hull is detailed, cheap to draw and inside its ring`, () => {
    const model = buildShipModel(cfg);
    // The hull alone, without the flames and the shield bubble every ship gets.
    const hull = meshesIn(model.body).filter((m) => !model.flames.includes(m) && m !== model.shield);
    const total = hull.reduce((sum, m) => sum + triangles(m), 0);
    assert.ok(hull.length <= MAX_MESHES, `${hull.length} draw calls`);
    assert.ok(total >= MIN_TRIANGLES && total <= MAX_TRIANGLES, `${total} triangles`);
    model.root.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    let reach = 0;
    for (const m of hull) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); assert.ok(!Number.isNaN(v.x + v.y + v.z), 'a corner is nowhere'); reach = Math.max(reach, Math.hypot(v.x, v.y)); }
    }
    assert.ok(reach / cfg.radius <= MAX_REACH, `reaches ${(reach / cfg.radius).toFixed(2)} radii`);
  });

  test(`${cfg.name}: everything its animation changes is marked as moving or live`, () => {
    const { group, update } = buildHull(cfg);
    const look = () => {
      const out = new Map<THREE.Object3D | THREE.Material, string>();
      group.traverse((o) => {
        o.updateMatrix();
        out.set(o, [...o.matrix.elements, o.visible].join());
        if (o instanceof THREE.Mesh) out.set(o.material, [o.material.opacity, o.material.color.getHex(), o.material.emissiveIntensity].join());
      });
      return out;
    };
    update?.(0);
    const before = look();
    for (let t = 0.1; t < 2; t += 0.1) update?.(t, { mode: 1 } as Ship);
    const after = look();
    for (const [o, was] of before) {
      if (after.get(o) !== was) assert.ok(o.userData.moving || o.userData.live, `a ${o instanceof THREE.Material ? 'material is changed but not marked with k.live' : 'part is moved but not marked with k.moving'}`);
    }
  });
}
