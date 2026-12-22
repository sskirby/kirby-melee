// Drones and shots: small models from src/props.ts, a see-through copy of a
// ship for a decoy, or a plain glowing bolt.

import * as THREE from 'three';
import { copyShipModel, type ShipModel } from '../models.ts';
import { buildDrone, buildProjectile, animateParts, PROJECTILE_SCALE } from '../props.ts';
import { flicker, wave } from '../curves.ts';
import { freeMaterial, freeTree } from '../dispose.ts';
import type { Drone, Projectile, World } from '../sim.ts';
import type { EntityView, ViewHost } from './view.ts';

/** A decoy: a see-through copy of the ship that launched it. */
export class DecoyView implements EntityView<Drone> {
  host: ViewHost;
  obj: THREE.Object3D;
  decoy: ShipModel;

  constructor(host: ViewHost, e: Drone) {
    this.host = host;
    const model = copyShipModel(host.modelOf(e.owner), (of) => {
      const mat = of.clone();
      mat.transparent = true;
      mat.opacity = Math.min(mat.opacity ?? 1, 0.55);
      mat.depthWrite = false;
      return mat;
    });
    model.shield.visible = false;
    host.root.add(model.root);
    this.decoy = model;
    this.obj = model.root;
  }

  update(e: Drone, world: World): void {
    this.obj.rotation.set(0, 0, e.angle);
    this.decoy.update(world.time);
    for (const flame of this.decoy.flames) flame.scale.set(1, 0.6 + 0.3 * flicker(world.time, e.id), 1);
    this.obj.visible = wave(world.time, 31, e.id) > -0.85; // a faint flicker gives it away
  }

  /** (Its shapes are the ship's: only the materials are its own.) */
  dispose(): void {
    this.obj.traverse((o) => { if (o instanceof THREE.Mesh) freeMaterial(o.material); });
  }
}

/** Any other drone, or a shot: it points the way it is heading, and its moving parts move. */
export class PropView implements EntityView<Drone | Projectile> {
  obj: THREE.Object3D;
  /** The parts that spin, blink or twitch (see animateParts). */
  moving?: THREE.Object3D[];

  constructor(host: ViewHost, e: Drone | Projectile) {
    if (e.kind === 'drone') {
      const { obj, anim } = buildDrone(e.type, e.color, e.owner.cfg.model);
      obj.scale.setScalar(e.r);
      this.obj = obj;
      this.moving = anim;
    } else {
      // A detailed model where the look has one, else a glowing bolt.
      const prop = buildProjectile(e.look, e.color, e.owner.cfg.model);
      if (prop) {
        prop.obj.scale.setScalar(e.r * (PROJECTILE_SCALE[e.look] ?? 1));
        this.obj = prop.obj;
        this.moving = prop.anim;
      } else {
        this.obj = new THREE.Mesh(host.geo.bolt, host.material(e.color, 'glow'));
        this.obj.scale.set(e.r * 3, e.r, e.r);
      }
    }
    host.root.add(this.obj);
  }

  update(e: Drone | Projectile, world: World, frameDt: number): void {
    if (e.kind === 'projectile' && e.look === 'mine') {
      // A mine doesn't point anywhere: it turns slowly and throbs.
      this.obj.rotation.z += frameDt * 2;
      this.obj.scale.setScalar(e.r * (1 + 0.15 * wave(world.time, 8, e.id)));
    } else {
      this.obj.rotation.set(0, 0, e.angle);
    }
    if (this.moving) animateParts(this.moving, world.time, frameDt, e.id);
  }

  /** Frees nothing as things stand: a model's parts are its cached original's, and a bolt's are the renderer's. */
  dispose(): void { freeTree(this.obj); }
}
