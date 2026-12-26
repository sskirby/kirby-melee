// The limpets clamped to a ship's hull (Ship.limpets): the same model as one in flight (src/props.ts), without its
// exhaust. Each is fixed to the part of the hull it sits on, so it turns, swings, blows up and vanishes under a cloak with that.

import * as THREE from 'three';
import { animateParts, buildDrone, EXHAUST } from '../props.ts';
import type { Limpet, Ship } from '../sim.ts';
import type { ShipModel } from '../models.ts';
import type { ViewHost } from './view.ts';

/** How far out from the middle it makes for, as a share of how far out it hit: hulls aren't round, and their tips are thin. */
const INWARD = 0.75;
/** How near two may sit, as a share of their size: limpets that come from one side would sit in a heap. */
const ELBOW_ROOM = 1.5;
/** How far round where it sits it looks for the top of the hull, as a share of its size. */
const FEET = 0.6;
/** How far into the hull its feet go, as a share of its size. */
const SUNK = 0.15;
/** The biggest one is drawn, as a share of the ship's size: at its own, a few would hide a small fighter. */
const BIGGEST = 0.24;

interface Clamped { obj: THREE.Object3D; moving: THREE.Object3D[]; x: number; y: number; player: number; /** Where it sits, on the body as it was then. */ seat: THREE.Vector3 }

export class HullLimpets {
  /** Those that are drawn, by id. */
  private readonly drawn = new Map<number, Clamped>();
  private readonly host: ViewHost;
  private readonly model: ShipModel;
  /** The solid parts of the hull: what a limpet can sit on. (Not its lights, which blink.) */
  private readonly hull: THREE.Mesh[] = [];

  constructor(host: ViewHost, model: ShipModel) {
    this.host = host;
    this.model = model;
    model.body.traverse((o) => { if (o instanceof THREE.Mesh && !(o.material instanceof THREE.MeshBasicMaterial)) this.hull.push(o); });
  }

  /** Draw the limpets on `e`, a ship of the size this hull is for. */
  update(e: Ship, time: number, frameDt: number): void {
    const { limpets } = e;
    if (!limpets && !this.drawn.size) return;
    // One moves if the hull under it is shot away, or if it turns out to have landed elsewhere (online).
    for (const [id, c] of this.drawn) {
      if (limpets?.some((l) => l.id === id && l.x === c.x && l.y === c.y && l.player === c.player) && this.shows(c.obj.parent)) continue;
      c.obj.removeFromParent();
      this.drawn.delete(id);
    }
    for (const l of limpets ?? []) {
      if (!this.drawn.has(l.id)) this.drawn.set(l.id, this.clamp(l, e));
      animateParts(this.drawn.get(l.id)!.moving, time, frameDt, l.id);
    }
  }

  private clamp(l: Limpet, ship: Ship): Clamped {
    const { body, root } = this.model, size = 1 / root.scale.x, r = Math.min(l.r, ship.r * BIGGEST) * size;
    const { obj, anim } = buildDrone('limpet', this.host.colors[l.player] ?? '#ffffff', { color: l.hull });
    obj.getObjectByName(EXHAUST)?.removeFromParent();
    obj.traverse((o) => { o.userData.fxSkip = true; }); // (a flash of the hull leaves it out)
    const { on, seat } = this.seatFor(l.x * size * INWARD, l.y * size * INWARD, r);
    obj.scale.setScalar(r);
    obj.position.copy(seat).setZ(seat.z - r * SUNK);
    body.add(obj);
    on.attach(obj);
    return { obj, moving: anim.filter((o) => o.name !== EXHAUST), x: l.x, y: l.y, player: l.player, seat };
  }

  /** Whether this part of the hull is there to be seen (whatever hides the whole ship). */
  private shows(o: THREE.Object3D | null): boolean {
    for (; o && o !== this.model.body; o = o.parent) if (!o.visible) return false;
    return !!o;
  }

  /**
   * The point of the hull nearest to this place with no other limpet too near it (or the nearest at all, on a full hull),
   * as high as the hull is there, and the part it is on. It looks at the corners of the hull's shapes, once: much quicker than casting rays at them.
   */
  private seatFor(x: number, y: number, r: number): { on: THREE.Object3D; seat: THREE.Vector3 } {
    const { body } = this.model, others = [...this.drawn.values()].map((c) => c.seat);
    body.updateWorldMatrix(true, true);
    const toBody = body.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    const meshes = this.hull.filter((mesh) => this.shows(mesh));
    const eachPoint = (look: (mesh: THREE.Mesh) => void) => {
      for (const mesh of meshes) {
        const at = mesh.geometry.attributes.position;
        m.multiplyMatrices(toBody, mesh.matrixWorld);
        for (let i = 0; i < at.count; i++) { v.fromBufferAttribute(at, i).applyMatrix4(m); look(mesh); }
      }
    };
    const seat = new THREE.Vector3(x, y, 0);
    let on: THREE.Object3D = body, nearest = Infinity;
    eachPoint(() => {
      // (Any free place comes before all that are taken.)
      const d = Math.hypot(v.x - x, v.y - y) + (others.every((o) => Math.hypot(o.x - v.x, o.y - v.y) >= r * ELBOW_ROOM) ? 0 : 1000);
      if (d < nearest) { nearest = d; seat.copy(v); }
    });
    let top = -Infinity;
    eachPoint((mesh) => { if (v.z > top && Math.hypot(v.x - seat.x, v.y - seat.y) <= r * FEET) { top = v.z; on = mesh; } });
    return { on, seat: seat.setZ(on === body ? 0 : top) };
  }
}
