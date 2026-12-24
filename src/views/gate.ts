// A gate that a player's next ship comes through (src/sim/gates.ts). What it looks like: src/fx/gate.ts.

import type * as THREE from 'three';
import { freeTree } from '../dispose.ts';
import { GatePortal } from '../fx/gate.ts';
import type { Gate, World } from '../sim.ts';
import type { EntityView, ViewHost } from './view.ts';

export class GateView implements EntityView<Gate> {
  obj: THREE.Object3D;
  portal: GatePortal;

  constructor(host: ViewHost, e: Gate) {
    const { game } = host;
    this.portal = new GatePortal(game.render.playerColors[e.player] ?? '#ffffff', e.r, game.match.gate.openSeconds);
    this.obj = this.portal.mesh;
    host.root.add(this.obj);
  }

  update(e: Gate, world: World): void { this.portal.update(e.t, world.time); }

  dispose(): void { freeTree(this.obj); }
}
