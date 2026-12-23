// A stand-in for the GPU, for the real Renderer (src/render.ts) under plain Node. The game's tests there
// don't draw: this has only what making a Renderer, resizing it and handing it on ask for.
import type * as THREE from 'three';
import type { Gpu } from '../../src/render.ts';

export function fakeGpu(): Gpu {
  let ratio = 1;
  const gl = {
    setClearColor() {}, setSize() {}, dispose() {},
    getPixelRatio: () => ratio,
    setPixelRatio(to: number) { ratio = to; },
    getSize: (size: THREE.Vector2) => size.set(window.innerWidth, window.innerHeight),
    info: { programs: [] },
    properties: { get: () => ({}) }, // what three.js keeps on a material it has drawn
  };
  return { gl: gl as unknown as THREE.WebGLRenderer, environment: null };
}
