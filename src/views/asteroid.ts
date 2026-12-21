// An asteroid: a tumbling rock that flashes when hit, and darkens and shrinks as it is worn down.

import * as THREE from 'three';
import { buildAsteroid } from '../props.ts';
import { makeRng } from '../util.ts';
import { drain } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import type { Asteroid, World } from '../sim.ts';
import type { EntityView, SolidMesh, ViewHost } from './view.ts';

/** How long a hit keeps the rock glowing, in seconds. */
const HIT_GLOW_TIME = 0.15;

export class AsteroidView implements EntityView<Asteroid> {
  host: ViewHost;
  obj: SolidMesh;
  baseColor: THREE.Color;
  /** The axis it tumbles about, and how fast (radians a second). */
  spin: THREE.Vector3;
  spinRate: number;
  lastHp?: number;
  /** Seconds of hit glow left. */
  glow = 0;

  constructor(host: ViewHost, e: Asteroid) {
    this.host = host;
    // Seeded by the asteroid's id, so the same rock looks the same every time.
    const rng = makeRng(e.id * 7919);
    const color = new THREE.Color(host.theme.asteroidColor).multiplyScalar(0.75 + rng() * 0.4);
    this.obj = buildAsteroid(e.id * 7919 + 1, color, e.r) as SolidMesh;
    this.obj.scale.setScalar(e.r);
    host.root.add(this.obj);
    this.baseColor = color.clone();
    this.spin = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
    this.spinRate = 0.3 + rng() * 1.2;
  }

  update(e: Asteroid, _world: World, frameDt: number): void {
    this.obj.rotateOnAxis(this.spin, this.spinRate * frameDt);
    if (this.lastHp !== undefined && e.hp < this.lastHp) {
      this.glow = HIT_GLOW_TIME;
      this.host.spawnParticles(e.x, e.y, 6 + 3 * (this.lastHp - e.hp), '#b8a890', 70, 0.5);
    }
    this.lastHp = e.hp;
    this.glow = drain(this.glow, frameDt);
    const health = Math.max(0, e.hp / (e.maxHp ?? e.hp));
    const mat = this.obj.material;
    mat.color.copy(this.baseColor).multiplyScalar(0.55 + 0.45 * health);
    mat.emissive.set(this.glow > 0 ? '#ff8a40' : '#000000');
    mat.emissiveIntensity = this.glow > 0 ? this.glow / HIT_GLOW_TIME : 0;
    // Worn rocks look smaller; a new rock grows in, and a shower rock shrinks away once it has wrapped and is out of sight.
    this.obj.scale.setScalar(e.r * (0.85 + 0.15 * health) * (e.presence ?? 1));
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
