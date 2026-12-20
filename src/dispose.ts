// Freeing what things in the arena hold on the GPU once they are gone, without
// freeing what other things still use.

import * as THREE from 'three';

/**
 * Mark a geometry or material that outlives any one thing (a shared shape, a
 * cached material, a cached prop's parts), so `freeTree` leaves it alone.
 */
export function markShared<T extends THREE.BufferGeometry | THREE.Material>(res: T): T {
  res.userData.shared = true;
  return res;
}

/**
 * Free the geometry under `obj` that belongs to it alone: what `markShared`
 * marked stays. Materials are left to the garbage collector rather than
 * disposed: disposing the last material that uses a shader makes three.js
 * throw the compiled shader away, and the next match compiles it again, a
 * hitch as it starts. Textures stay too: the only ones on things in the
 * arena are the shared surface textures (plating, skins).
 *
 * three.js copies `userData` when it clones a geometry, so a clone of a
 * shared one is marked too: clear the mark on a copy that is the thing's own.
 */
export function freeTree(obj: THREE.Object3D): void {
  obj.traverse((node) => {
    const o = node as Partial<THREE.Mesh>;
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
  });
}
