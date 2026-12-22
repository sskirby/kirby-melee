// Does the camera shake when something blows up? It starts off for players whose system asks for
// less motion, and on for everyone else, until they say otherwise on the pause screen (remembered by src/choices.ts).

import { loadCameraShake, saveCameraShake } from './choices.ts';

const lessMotion = typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)');
/** What the player picked, if they ever did. */
let picked = loadCameraShake();
const listeners = new Set<() => void>();

export const cameraShakes = (): boolean => picked ?? !lessMotion?.matches;

export function setCameraShake(on: boolean): void {
  picked = on;
  saveCameraShake(on);
  for (const changed of listeners) changed();
}

/** Calls `changed` whenever `cameraShakes` may have. Returns how to stop that. */
export function watchCameraShake(changed: () => void): () => void {
  listeners.add(changed);
  lessMotion?.addEventListener('change', changed);
  return () => { listeners.delete(changed); lessMotion?.removeEventListener('change', changed); };
}
