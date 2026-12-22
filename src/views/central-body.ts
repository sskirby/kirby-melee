// The central body: a planet, a star or a black hole, with the rings that mark
// its slingshot zone and its pull. Each match rolls its own (src/theme.ts), and the
// renderer makes a new view when it changes.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FULL_TURN, times, turnIn } from '../angles.ts';
import { freeTree } from '../dispose.ts';
import { blackHoleView, starView, type BodyView } from '../fx/bodies.ts';
import { atmosphereMaterial, planetTextures } from '../textures.ts';
import type { Theme } from '../theme.ts';
import type { Color, GameConfig } from '../types.ts';
import type { SolidMesh } from './view.ts';

export class CentralBodyView {
  obj = new THREE.Group();
  body: Theme['centralBody'];
  /** What turns at the body's rotationSpeed: a planet's surface, a star's, a black hole's horizon. */
  spin: THREE.Object3D;
  /** A planet's clouds, once they arrive. */
  clouds: SolidMesh | null = null;
  /** A star's or black hole's animated look (src/fx/bodies.ts); null for a planet. */
  look: BodyView | null = null;
  /** The dashed ring marking the slingshot zone (turns slowly). */
  slingRing: THREE.Mesh | null = null;
  disposed = false;

  constructor(game: GameConfig, p: Theme['centralBody']) {
    const at = game.centralBody;
    this.body = p;
    this.obj.position.set(at.x, at.y, 0);
    const atmoColor = p.atmosphereColor ?? '#6ab8ff';
    if (p.kind === 'planet') {
      this.spin = this.buildPlanet(p, atmoColor);
    } else {
      this.look = p.kind === 'star' ? starView(p) : blackHoleView(p);
      this.obj.add(this.look.obj);
      this.spin = this.look.spin;
    }

    // The slingshot zone: inside this dashed ring, thrust may pass top speed.
    const sling = at.slingshot && at.slingshot.radiusMultiplier > 0 ? at.slingshot.radiusMultiplier : 0;
    if (sling) {
      const r = p.radius * sling, dashes = 48, mat = new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: 0.22, depthWrite: false });
      const dash = FULL_TURN / dashes;
      // One shape for all the dashes: one draw, and it reaches the GPU whole
      // (as separate meshes, each dash was uploaded only once it came into view).
      const parts = Array.from({ length: dashes }, (_, i) => new THREE.RingGeometry(r - 1.2, r + 1.2, 6, 1, i * dash, dash * 0.55));
      const ring = new THREE.Mesh(mergeGeometries(parts), mat);
      for (const g of parts) g.dispose();
      ring.position.z = -p.radius;
      this.obj.add(ring);
      this.slingRing = ring;
    }

    if (game.render?.showGravityRings) {
      // Ring spacing follows the body's size; brightness hints at its pull.
      const pull = Math.min(1.6, Math.max(0.6, p.mass / at.mass));
      for (const k of [2, 3.2, 4.6]) {
        if (sling && Math.abs(k - sling) < 0.5) continue; // the dashed slingshot ring stands in for it (by default the outer one)
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(p.radius * k - 0.6, p.radius * k + 0.6, 128),
          new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: (0.16 / k) * pull, depthWrite: false }),
        );
        ring.position.z = -p.radius;
        this.obj.add(ring);
      }
    }
  }

  /** A planet: a textured sphere (made in workers), clouds, and its atmosphere. */
  buildPlanet(p: Theme['centralBody'], atmoColor: Color): THREE.Object3D {
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.45;
    tilt.rotation.y = 0.2;
    const material = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, envMapIntensity: 0.15 });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(p.radius, 96, 64), material);
    // The surface is made in workers: until it arrives only the atmosphere shows (a moment at most).
    mesh.visible = false;
    tilt.add(mesh);
    planetTextures(p).then(({ surface, clouds, emissive }) => {
      if (this.disposed) { surface.dispose(); clouds?.dispose(); emissive?.dispose(); return; } // a newer body replaced this one
      material.map = surface;
      if (emissive) Object.assign(material, { emissiveMap: emissive, emissive: new THREE.Color('#ffffff'), emissiveIntensity: p.glow || 1 });
      material.needsUpdate = true;
      mesh.visible = true;
      if (clouds) {
        this.clouds = new THREE.Mesh(
          new THREE.SphereGeometry(p.radius * 1.02, 96, 64),
          new THREE.MeshStandardMaterial({ map: clouds, color: p.cloudColor ?? '#ffffff', transparent: true, depthWrite: false, roughness: 1, metalness: 0, envMapIntensity: 0.1 }),
        );
        this.clouds.rotation.y = mesh.rotation.y;
        tilt.add(this.clouds);
      }
    }, (err) => console.error('Could not make the planet textures', err));

    this.obj.add(tilt);
    this.obj.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius * 1.15, 64, 48), atmosphereMaterial(atmoColor, { halo: true, strength: 0.9, power: 2.2, shell: 1.15 })));
    this.obj.add(new THREE.Mesh(new THREE.SphereGeometry(p.radius * 1.025, 64, 48), atmosphereMaterial(atmoColor, { strength: 0.8, power: 3.5 })));
    return mesh;
  }

  /** `time`: seconds since the renderer started. `frameDt`: seconds since the last drawn frame. */
  update(time: number, frameDt: number): void {
    const spin = turnIn(this.body.rotationSpeed, frameDt);
    this.spin.rotation.y += spin;
    if (this.clouds) this.clouds.rotation.y += times(spin, 1.35);
    if (this.slingRing) this.slingRing.rotation.z += frameDt * 0.15;
    this.look?.update(time);
  }

  dispose(): void {
    this.disposed = true;
    freeTree(this.obj, { pictures: true });
  }
}
