// A Web Worker that makes texture pixels for src/texture-jobs.ts.

import { runHere, type JobReply, type JobRequest } from './texgen.ts';

/** The parts of a worker's global scope used here (the DOM typings don't describe workers). */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<JobRequest>) => void) | null;
  postMessage(msg: JobReply, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, job } = e.data;
  try {
    const result = runHere(job);
    // Hand the pixel buffers over instead of copying them.
    const buffers = result instanceof Uint8ClampedArray ? [result] : [result.surface, result.clouds, result.glow].filter((b) => b !== null);
    scope.postMessage({ id, result }, buffers.map((b) => b.buffer as ArrayBuffer));
  } catch (err) {
    scope.postMessage({ id, error: String((err as Error)?.message ?? err) }, []);
  }
};
