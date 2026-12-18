// Keeps players' saved config tweaks working when the config file format changes.
//
// Saved and exported tweaks are stamped with CONFIG_VERSION. When the game loads
// tweaks from an older version, it runs every migration newer than that, in
// order, then saves the result with the current version. A tweak a migration
// can't carry over is dropped and the player sees a warning saying which.
//
// When you rename, move or remove a config field (or a file), add one entry to
// the END of MIGRATIONS. That bumps CONFIG_VERSION by itself. Never edit or
// reorder an entry once it has shipped: someone's browser may still need it.
//
//   {
//     note: 'planet.colours is now planet.colors',
//     run: (m) => {
//       m.rename('config/game.json', 'planet.colours', 'planet.colors');
//       m.move('config/game.json', 'ai', 'config/ai.json', '');           // a whole section to its own file
//       m.transform('config/ships/*.json', 'turnRate', (deg) => deg / 2);  // units changed
//       m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
//       m.renameFile('config/ships/old_id.json', 'config/ships/new_id.json');
//     },
//   },
//
// Field paths are dotted ('energy.max'); '' is the whole file. File paths may use
// one '*' ('config/ships/*.json'). Steps that find nothing to change do nothing.

export const MIGRATIONS = [
  // Version 1 is the format the editor shipped with. Add migrations below this line.
];

export const CONFIG_VERSION = 1 + MIGRATIONS.length;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const split = (field) => (field ? field.split('.') : []);

function getAt(obj, keys) {
  let o = obj;
  for (const k of keys) {
    if (!isObj(o) || !(k in o)) return undefined;
    o = o[k];
  }
  return o;
}

/** Remove a field and any objects it leaves empty. Returns the removed value. */
function takeAt(obj, keys) {
  if (!keys.length) return undefined;
  const [k, ...rest] = keys;
  if (!isObj(obj) || !(k in obj)) return undefined;
  if (!rest.length) { const v = obj[k]; delete obj[k]; return v; }
  const v = takeAt(obj[k], rest);
  if (isObj(obj[k]) && !Object.keys(obj[k]).length) delete obj[k];
  return v;
}

function putAt(obj, keys, value) {
  let o = obj;
  keys.slice(0, -1).forEach((k) => { if (!isObj(o[k])) o[k] = {}; o = o[k]; });
  o[keys.at(-1)] = value;
}

function matcher(pattern) {
  const [a, b] = pattern.split('*');
  return b === undefined ? (p) => p === pattern : (p) => p.length >= a.length + b.length && p.startsWith(a) && p.endsWith(b);
}

/** The helper a migration's run() gets. It edits `files` (path -> merge patch) in place. */
class Migrator {
  constructor(files, warn) {
    this.files = files;
    this.warn = warn;
  }

  paths(pattern) { return Object.keys(this.files).filter(matcher(pattern)); }

  /** Move a field from one place to another (in this file, or another with move()). */
  rename(pattern, from, to) {
    for (const path of this.paths(pattern)) this.moveOne(path, from, path, to);
  }

  /** Move a field to another file. A '*' in toFile is filled with what it matched in fromPattern. */
  move(fromPattern, from, toFile, to) {
    const [a, b] = fromPattern.split('*');
    for (const path of this.paths(fromPattern)) {
      const star = b === undefined ? '' : path.slice(a.length, path.length - b.length);
      this.moveOne(path, from, toFile.replace('*', star), to);
    }
  }

  moveOne(fromFile, from, toFile, to) {
    const src = this.files[fromFile];
    const value = from ? takeAt(src, split(from)) : src;
    if (value === undefined) return;
    if (!from || (isObj(src) && !Object.keys(src).length)) delete this.files[fromFile];
    if (!to) { this.files[toFile] = value; return; }
    if (!isObj(this.files[toFile])) this.files[toFile] = {};
    putAt(this.files[toFile], split(to), value);
  }

  /** Change a tweaked value, e.g. for new units. fn gets the old value and returns the new one. */
  transform(pattern, field, fn) {
    for (const path of this.paths(pattern)) {
      const keys = split(field);
      const v = keys.length ? getAt(this.files[path], keys) : this.files[path];
      if (v === undefined || v === null) continue;
      if (keys.length) putAt(this.files[path], keys, fn(v)); else this.files[path] = fn(v);
    }
  }

  /** Throw away a tweak that has nowhere to go, and tell the player why. */
  drop(pattern, field, why) {
    for (const path of this.paths(pattern)) {
      const keys = split(field);
      const v = keys.length ? takeAt(this.files[path], keys) : this.files[path];
      if (v === undefined) continue;
      if (!keys.length || !Object.keys(this.files[path]).length) delete this.files[path];
      this.warn(`Dropped your tweak to ${field ? `${field} in ` : ''}${path}: ${why}.`);
    }
  }

  renameFile(from, to) {
    if (!(from in this.files)) return;
    this.files[to] = this.files[from];
    delete this.files[from];
  }
}

/**
 * Bring tweaks saved at `version` up to the current format.
 * @returns {{ files: object, version: number, warnings: string[], changed: boolean }}
 */
export function migrateTweaks(files, version = 1, migrations = MIGRATIONS) {
  const current = 1 + migrations.length;
  const warnings = [];
  if (!Number.isInteger(version) || version < 1) version = 1;
  if (version > current) {
    return { files: {}, version: current, warnings: ['Your saved config tweaks come from a newer version of the game, so they are off. Reload once the game updates.'], changed: false, newer: true };
  }
  const out = structuredClone(files ?? {});
  for (let v = version; v < current; v++) {
    const step = migrations[v - 1];
    try {
      step.run(new Migrator(out, (w) => warnings.push(w)));
    } catch (e) {
      // A migration that can't cope with what it found: drop everything rather than load a half-converted mess.
      return { files: {}, version: current, warnings: [`Your config tweaks couldn't be updated to the new config format (${step.note}: ${e.message}), so they were removed.`], changed: true };
    }
  }
  return { files: out, version: current, warnings, changed: version !== current };
}
