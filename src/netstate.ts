// Save, restore and fingerprint a World, for online play.
//
// Both players run the same simulation from the same seed and the same inputs
// (lockstep). These helpers let the two sides check that they still agree
// (hashWorld) and, if they ever drift apart, copy the host's world over the
// guest's (saveWorld / loadWorld). Pure JavaScript, so tests run it in Node.
//
// The encoder is generic: entity references (a projectile's owner, a tractor
// target) become { $e: id }, the central body becomes { $centralBody: 1 }, config objects
// (ship stats, ability settings) become { $cfg: path } so both sides keep
// sharing their own copies, and Sets become { $set: [...] }. New fields added
// to the simulation are picked up without touching this file. That is also why
// the encoder works on loosely typed JSON rather than the entity types.

import { MAX_ASTEROIDS, MAX_BODIES, MAX_SAVED_LIST, overLimit } from './limits.ts';
import type { World } from './sim.ts';
import type { Json } from './types.ts';

/** A saved world: JSON-safe, sent over the network as is. */
export type WorldState = Record<string, Json>;

/** The World as the encoder sees it: its state fields by name. */
type Fields = Record<string, Json>;

const STATE_KEYS = ['time', 'nextId', 'ships', 'projectiles', 'drones', 'asteroids', 'wells', 'zones', 'walls', 'hazards', 'asteroidRespawnTimers', 'sight', 'over', 'winner', 'endTimer'];
const ENTITY_LISTS = ['ships', 'projectiles', 'drones', 'asteroids'] as const;
const ENTITY_KINDS = new Set(['ship', 'projectile', 'drone', 'asteroid']);
const HAZARD_PHASES = ['calm', 'warning', 'firing'];
const isList = (k: string) => (ENTITY_LISTS as readonly string[]).includes(k);

/** Map every object inside the configs the world was built from to a path, so they can be sent by name. */
function configPaths(world: World): Map<object, string> {
  const paths = new Map<object, string>();
  const walk = (obj: Json, path: string) => {
    if (!obj || typeof obj !== 'object' || paths.has(obj)) return;
    paths.set(obj, path);
    for (const [k, v] of Object.entries(obj)) walk(v, `${path}.${k}`);
  };
  walk(world.game, 'game');
  world.ships.forEach((s, i) => walk(s.cfg, `ship${i}`));
  return paths;
}

function resolvePath(roots: Record<string, Json>, path: string): Json {
  const [root, ...rest] = path.split('.');
  // Own properties only: a snapshot can name config values, never prototypes.
  let obj = Object.hasOwn(roots, root) ? roots[root] : undefined;
  for (const k of rest) obj = obj !== null && typeof obj === 'object' && Object.hasOwn(obj, k) ? obj[k] : undefined;
  return obj;
}

/** A JSON-safe copy of everything that changes during a match. */
export function saveWorld(world: World): WorldState {
  const fields = world as unknown as Fields;
  const cfg = configPaths(world);
  const listed = new Set<object>(ENTITY_LISTS.flatMap((k): object[] => world[k]));
  const orphans = new Map<number, Json>(); // referenced entities no longer in any list (e.g. a dead tractor target)

  const enc = (v: Json, top = false): Json => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (v === null || typeof v !== 'object') return v;
    if (cfg.has(v)) return { $cfg: cfg.get(v) };
    if (v === world.centralBody) return { $centralBody: 1 };
    if (!top && ENTITY_KINDS.has(v.kind) && typeof v.id === 'number') {
      if (!listed.has(v) && !orphans.has(v.id)) { orphans.set(v.id, null); orphans.set(v.id, encEntity(v)); }
      return { $e: v.id };
    }
    if (v instanceof Set) return { $set: [...v].map((x) => enc(x)) };
    if (Array.isArray(v)) return v.map((x) => enc(x));
    const out: Record<string, Json> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined && typeof x !== 'function') out[k] = enc(x);
    return out;
  };
  const encEntity = (e: Json) => enc(e, true);

  const state: WorldState = {};
  for (const k of STATE_KEYS) state[k] = isList(k) ? fields[k].map(encEntity) : enc(fields[k]);
  state.rng = world.rng.state;
  // The match's central body size and gravity come from its seed; carry them so a
  // snapshot is complete on its own.
  state.theme = JSON.parse(JSON.stringify(world.theme));
  state.centralBody = { r: world.centralBody.r, mass: world.centralBody.mass, GM: world.GM };
  state.orphans = [...orphans.values()];
  return state;
}

/** Lists of things that take time every step, besides ENTITY_LISTS. */
const OTHER_LISTS = ['wells', 'zones', 'walls', 'hazards', 'asteroidRespawnTimers'] as const;

/** How many things there are in the world. */
export function bodyCount(world: World): number {
  return [...ENTITY_LISTS, ...OTHER_LISTS].reduce((n, k) => n + world[k].length, 0);
}

/** A saved world from the other browser that can't be played: broken, or with more in it than the page could take. */
export class BadWorldError extends Error {}

/** Throws unless a saved world has its lists and a sane number of things in them, before any of it is loaded. */
function checkSize(state: WorldState): void {
  const lists = [...ENTITY_LISTS, ...OTHER_LISTS, 'orphans'].map((k) => state[k]);
  if (!lists.every(Array.isArray)) throw new BadWorldError('a saved world without its lists');
  const bodies = lists.reduce((n, list) => n + list.length, 0);
  if (bodies > MAX_BODIES) throw new BadWorldError(`a saved world with ${bodies} things in it`);
  // Rocks that leave are replaced up to this many.
  if (state.theme && !(state.theme.asteroidCount <= MAX_ASTEROIDS)) throw new BadWorldError('a saved world with too many asteroids to come');
}

/**
 * Replace the world's state with a saved one, in place (the renderer keeps its meshes, keyed by id).
 * It comes from the other browser: throws if it can't be used, perhaps with part of it loaded.
 */
export function loadWorld(world: World, state: WorldState): void {
  checkSize(state);
  const fields = world as unknown as Fields;
  const roots: Record<string, Json> = { game: world.game };
  world.ships.forEach((s, i) => { roots[`ship${i}`] = s.cfg; });
  const byId = new Map<number, Fields>();
  const shells: [Fields, Fields][] = [];
  const known = new Map(ENTITY_LISTS.flatMap((k) => fields[k] as Fields[]).map((e) => [e.id, e]));
  for (const raw of [...ENTITY_LISTS.flatMap((k) => state[k]), ...state.orphans] as Fields[]) {
    // Reuse the existing object when there is one, so outside references (AI, renderer) stay valid.
    const obj: Fields = known.get(raw.id) ?? {};
    for (const k of Object.keys(obj)) delete obj[k];
    byId.set(raw.id, obj);
    shells.push([obj, raw]);
  }
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
  const dec = (v: Json): Json => {
    if (v === null || typeof v !== 'object') return v;
    const list = '$set' in v ? v.$set : v;
    if (Array.isArray(list) && list.length > MAX_SAVED_LIST) throw new BadWorldError(`a saved world with a list of ${list.length}`);
    if (Array.isArray(v)) return v.map((x) => dec(x));
    if ('$n' in v) return Number(v.$n);
    if ('$cfg' in v) return resolvePath(roots, v.$cfg);
    if ('$centralBody' in v) return world.centralBody;
    if ('$e' in v) return byId.get(v.$e);
    if ('$set' in v) return new Set(v.$set.map((x: Json) => dec(x)));
    const out: Record<string, Json> = {};
    for (const [k, x] of Object.entries(v)) {
      if (UNSAFE.has(k)) continue;
      // Ability settings are sent by name ($cfg), but nothing makes the other browser do so.
      const over = overLimit('', k, x);
      if (over) throw new BadWorldError(`a saved world whose ${k} ${over}`);
      out[k] = dec(x);
    }
    return out;
  };
  for (const [obj, raw] of shells) for (const [k, x] of Object.entries(raw)) if (!UNSAFE.has(k)) obj[k] = dec(x);
  for (const k of STATE_KEYS) fields[k] = isList(k) ? state[k].map((raw: Fields) => byId.get(raw.id)) : dec(state[k]);
  world.rng.state = state.rng;
  if (state.theme) world.theme = state.theme;
  if (state.centralBody) { world.centralBody.r = state.centralBody.r; world.centralBody.mass = state.centralBody.mass; world.GM = state.centralBody.GM; }
}

/** A 32-bit fingerprint of the world, sensitive to the last bit of every position and speed. */
export function hashWorld(world: World): number {
  const f64 = new Float64Array(1);
  const u32 = new Uint32Array(f64.buffer);
  let h = 0x811c9dc5;
  const mix = (n: number) => {
    f64[0] = n;
    h = Math.imul(h ^ u32[0], 0x01000193);
    h = Math.imul(h ^ u32[1], 0x01000193);
  };
  mix(world.nextId);
  mix(world.rng.state);
  mix(world.wells.length);
  for (const w of world.wells) { mix(w.x); mix(w.y); mix(w.t); }
  mix(world.zones.length);
  for (const z of world.zones) { mix(z.x); mix(z.y); mix(z.t); }
  mix(world.walls.length);
  for (const w of world.walls) { mix(w.x); mix(w.y); mix(w.t); }
  // A match has its hazard from start to end, so its count needs no mixing (and planet matches hash as they always did).
  for (const z of world.hazards) { mix(HAZARD_PHASES.indexOf(z.phase)); mix(z.t); mix(z.angle); mix(z.front); mix(z.caught.length); }
  for (const k of ENTITY_LISTS) {
    mix(world[k].length);
    for (const e of world[k] as Fields[]) {
      mix(e.id); mix(e.x); mix(e.y); mix(e.vx); mix(e.vy);
      if (e.angle !== undefined) mix(e.angle);
      if (e.crew !== undefined) mix(e.crew);
      if (e.energy !== undefined) mix(e.energy);
      if (e.hp !== undefined) mix(e.hp);
    }
  }
  return h >>> 0;
}
