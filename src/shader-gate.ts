// Building a shader can take a slow GPU driver (Chrome on Windows, through
// ANGLE and Direct3D) a few hundred milliseconds. three.js builds one the
// first time something with a new material is drawn, in the middle of that
// frame, so the first explosion or ability effect of a fight froze the game,
// and online it stalled the other player too (lockstep waits for both).
//
// The ShaderGate builds the shaders of anything new before the frame is
// drawn, and keeps it out of the picture until they are ready. Where the
// browser builds shaders in the background (KHR_parallel_shader_compile,
// which Chrome has everywhere), a new effect shows a frame or a few late
// instead of the whole game stopping. Where it doesn't, building is as before.

import * as THREE from 'three';

/** The part of three.js's compiled program the gate asks about. */
interface Program { isReady(): boolean }

type Drawn = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;

function isDrawn(o: THREE.Object3D): o is Drawn {
  return o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Line || o instanceof THREE.Sprite;
}

export class ShaderGate {
  private gl: THREE.WebGLRenderer;
  /** Materials whose shaders are built: never looked at again. */
  private ready = new WeakSet<THREE.Material>();
  /** What `hold` hid for this frame. */
  private hidden: THREE.Object3D[] = [];

  constructor(gl: THREE.WebGLRenderer) { this.gl = gl; }

  /**
   * Before drawing `scene` with `camera`: start building the shaders of anything
   * in view with a material not seen before, and hide whatever is still building.
   * Call `release` once the frame is drawn.
   */
  hold(scene: THREE.Scene, camera: THREE.Camera): void {
    scene.traverseVisible((o) => {
      if (!isDrawn(o)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (this.ready.has(m)) continue;
        // A material made like an earlier one (same shader code and settings) gets the program already built.
        if (!this.program(m)) this.gl.compile(o, camera, scene);
        const p = this.program(m);
        // (No program after compile: three.js draws nothing with it, so there is nothing to wait for.)
        if (!p || p.isReady()) { this.ready.add(m); continue; }
        o.visible = false;
        this.hidden.push(o);
        return;
      }
    });
  }

  /** Show again what `hold` hid. */
  release(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }

  private program(m: THREE.Material): Program | undefined {
    return (this.gl.properties.get(m) as { currentProgram?: Program }).currentProgram;
  }
}
