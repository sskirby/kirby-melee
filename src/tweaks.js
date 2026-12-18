// Player tweaks to the config files, saved in the browser.
//
// A tweak is stored as a JSON Merge Patch (RFC 7386) against the file the
// server sends: only the fields that changed, with null meaning "removed".
// So a saved tweak keeps working, and keeps picking up everything else,
// when the game's own config files change later. Arrays are replaced whole.
// A tweak for a file the server doesn't have (a new ship) is the whole file.
//
// Nothing in here touches the DOM, so it also runs under Node for the tests.

export const TWEAKS_KEY = 'kirby-melee.tweaks';
export const TWEAKS_FORMAT = 'kirby-melee-tweaks';
export const TWEAKS_VERSION = 1;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Apply a JSON Merge Patch: objects merge, null deletes, anything else replaces. */
export function mergePatch(target, patch) {
  if (!isObj(patch)) return structuredClone(patch);
  const out = isObj(target) ? structuredClone(target) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/** The smallest merge patch that turns `base` into `edited` (undefined when they are equal). */
export function diffPatch(base, edited) {
  if (!isObj(base) || !isObj(edited)) return sameJson(base, edited) ? undefined : structuredClone(edited);
  const patch = {};
  for (const k of Object.keys(base)) if (!(k in edited)) patch[k] = null;
  for (const [k, v] of Object.entries(edited)) {
    if (!(k in base)) { patch[k] = structuredClone(v); continue; }
    const d = diffPatch(base[k], v);
    if (d !== undefined) patch[k] = d;
  }
  return Object.keys(patch).length ? patch : undefined;
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A null inside a value can't be told apart from "delete" in a merge patch, so the editor refuses them. */
export function findNull(value, path = '') {
  if (value === null) return path || '(top level)';
  if (typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const hit = findNull(v, Array.isArray(value) ? `${path}[${k}]` : path ? `${path}.${k}` : k);
    if (hit) return hit;
  }
  return null;
}

/**
 * Wrap a readJson(path) so saved tweaks are applied on top of what it returns.
 * @param {(path: string) => Promise<any>} readJson
 * @param {Record<string, any>} files  path -> merge patch
 */
export function tweakedReadJson(readJson, files) {
  return async (path) => {
    const patch = files?.[path];
    if (patch === undefined) return readJson(path);
    let base;
    try {
      base = await readJson(path);
    } catch (e) {
      if (/not valid JSON/.test(e.message)) throw e;
      base = {}; // a file that only exists as a tweak, e.g. a new ship
    }
    return mergePatch(base, patch);
  };
}

/** Wrap a whole set of tweaks in the format Export writes and Import reads. */
export function exportTweaks(files) {
  return { format: TWEAKS_FORMAT, version: TWEAKS_VERSION, files: structuredClone(files) };
}

/** Read an exported tweak file; throws a readable error if it isn't one. */
export function parseTweaks(text) {
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error(`That file is not valid JSON: ${e.message}`); }
  if (!isObj(data) || data.format !== TWEAKS_FORMAT || !isObj(data.files)) {
    throw new Error('That file is not a Kirby Melee tweaks export.');
  }
  if (data.version > TWEAKS_VERSION) throw new Error('Those tweaks were saved by a newer version of the game.');
  for (const path of Object.keys(data.files)) {
    if (!/^config\/[\w/.-]+\.json$/.test(path) || path.includes('..')) throw new Error(`Unexpected file in tweaks: ${path}`);
  }
  return data.files;
}

/** Saved tweaks in localStorage (or any object with getItem / setItem / removeItem). */
export class TweakStore {
  constructor(storage = globalThis.localStorage, key = TWEAKS_KEY) {
    this.storage = storage;
    this.key = key;
  }

  /** path -> merge patch. Empty if nothing is saved or storage is unavailable. */
  load() {
    try {
      const raw = this.storage?.getItem(this.key);
      const data = raw ? JSON.parse(raw) : null;
      return isObj(data?.files) ? data.files : {};
    } catch {
      return {};
    }
  }

  save(files) {
    if (!Object.keys(files).length) { this.storage.removeItem(this.key); return; }
    this.storage.setItem(this.key, JSON.stringify(exportTweaks(files)));
  }

  clear() { this.storage?.removeItem(this.key); }
}
