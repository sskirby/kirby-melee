// Small math helpers shared by the simulation, AI and renderer.
// Nothing in here touches the DOM or three.js, so it also runs under Node.

export const DEG = Math.PI / 180;

/** Wrap a delta into [-size/2, size/2): the shortest way across a torus. */
export function wrapDelta(d, size) {
  return d - size * Math.round(d / size);
}

/** Wrap a coordinate into [-size/2, size/2). */
export function wrapCoord(c, size) {
  const half = size / 2;
  return ((((c + half) % size) + size) % size) - half;
}

/** Normalize an angle into (-PI, PI]. */
export function normAngle(a) {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Deterministic PRNG (mulberry32) so simulations can be replayed. */
export function makeRng(seed = Date.now()) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (lo, hi) => lo + (hi - lo) * next();
  // Read or restore the generator's position (online play saves and restores whole worlds).
  Object.defineProperty(next, 'state', { get: () => s, set: (v) => { s = v >>> 0; } });
  return next;
}

/** Deep merge plain objects: values in `over` win. Arrays are replaced. */
export function deepMerge(base, over) {
  if (over === undefined) return structuredClone(base);
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return structuredClone(over);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    out[k] = k in base && typeof v === 'object' && v !== null && !Array.isArray(v) ? deepMerge(base[k], v) : structuredClone(v);
  }
  return out;
}
