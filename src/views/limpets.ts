// The limpets clamped to a ship's hull (Ship.limpets): the same model as one in flight (src/props.ts), without its
// exhaust. They are a part of the hull, so they turn, roll and vanish under a cloak with it.

import * as THREE from 'three';
import { animateParts, buildDrone, EXHAUST } from '../props.ts';
import type { Limpet, Ship } from '../sim.ts';
import type { ShipModel } from '../models.ts';
import type { ViewHost } from './view.ts';

/** Where along the way from where it hit to the middle of the ship it looks for hull to sit on, as shares of the way out. */
const PLACES = [1, 0.85, 0.7, 0.55, 0.4, 0.25, 0.1];
/** The ways round the hull from there that it tries, in radians, until it finds room among those already on: limpets that come from one side would sit in a heap. */
const ROUND = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4, Math.PI];
/** How near two may sit, as a share of their size. */
const ELBOW_ROOM = 1.5;
/** How far above the ship it starts looking down from, in the hull's own units: over anything on it. */
const ABOVE = 10;
/** How far into the hull its feet go, as a share of its size. */
const SUNK = 0.15;
/** The biggest one is drawn, as a share of the ship's size: at its own, a few would hide a small fighter. */
const BIGGEST = 0.24;

export class HullLimpets {
  /** Those that are drawn, by id. */
  private readonly drawn = new Map<number, { obj: THREE.Object3D; moving: THREE.Object3D[] }>();
  private readonly host: ViewHost;
  private readonly model: ShipModel;
  /** The hull's own meshes: what a limpet can sit on. */
  private readonly hull: THREE.Object3D[];

  constructor(host: ViewHost, model: ShipModel) {
    this.host = host;
    this.model = model;
    this.hull = model.body.children.filter((o) => o !== model.shield && !(model.flames as THREE.Object3D[]).includes(o));
  }

  update(e: Ship, time: number, frameDt: number): void {
    const { limpets } = e;
    if (!limpets && !this.drawn.size) return;
    for (const [id, { obj }] of this.drawn) if (!limpets?.some((l) => l.id === id)) { obj.removeFromParent(); this.drawn.delete(id); }
    for (const l of limpets ?? []) {
      if (!this.drawn.has(l.id)) this.drawn.set(l.id, this.clamp(l, e));
      animateParts(this.drawn.get(l.id)!.moving, time, frameDt, l.id);
    }
  }

  private clamp(l: Limpet, ship: Ship): { obj: THREE.Object3D; moving: THREE.Object3D[] } {
    const { obj, anim } = buildDrone('limpet', this.host.colors[l.player] ?? '#ffffff', { color: l.hull });
    obj.getObjectByName(EXHAUST)?.removeFromParent();
    const size = 1 / this.model.root.scale.x, r = Math.min(l.r, ship.r * BIGGEST) * size;
    obj.scale.setScalar(r);
    obj.position.copy(this.seat(l.x * size, l.y * size, r * ELBOW_ROOM));
    obj.position.z -= r * SUNK;
    this.model.body.add(obj);
    return { obj, moving: anim.filter((o) => o.name !== EXHAUST) };
  }

  /** The top of the hull at this place, or as near as there is hull and no other limpet within `room`. (On a full hull, on top of one.) */
  private seat(x: number, y: number, room: number): THREE.Vector3 {
    const { body } = this.model;
    body.updateWorldMatrix(true, true);
    const down = new THREE.Vector3(0, 0, -1).transformDirection(body.matrixWorld);
    const others = [...this.drawn.values()].map(({ obj }) => obj.position), at = new THREE.Vector3(x, y, 0), up = new THREE.Vector3(0, 0, 1);
    let best: THREE.Vector3 | undefined;
    for (const share of PLACES) {
      for (const round of ROUND) {
        const spot = at.clone().multiplyScalar(share).applyAxisAngle(up, round);
        const free = others.every((o) => Math.hypot(o.x - spot.x, o.y - spot.y) >= room);
        if (!free && best) continue;
        const [hit] = new THREE.Raycaster(body.localToWorld(spot.setZ(ABOVE)), down).intersectObjects(this.hull);
        if (!hit) continue;
        const seat = body.worldToLocal(hit.point);
        if (free) return seat;
        best = seat;
      }
    }
    return best ?? at.multiplyScalar(PLACES.at(-1)!);
  }
}
