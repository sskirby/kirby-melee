// Checks a loaded config before the game uses it. Config can come from places a
// player doesn't control (an imported tweaks file, an online host's tweaks), so
// every value must have the type the game expects: numbers are finite numbers,
// colors are #hex, ids and key codes are plain words, and nothing asks for more
// than the page can take (limits.ts). Anything else is refused
// with an error naming the field. (HTML is escaped as well; this is the first wall.)

import { MAX_SHIPS, overLimit } from './limits.ts';
import type { Config } from './types.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

export const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
export const SHIP_ID = /^[a-z0-9_-]{1,64}$/i;
const KEY_CODE = /^[A-Za-z0-9]{1,32}$/;
/** Keys whose values (or array items) are colors. */
const COLOR_KEY = /(?:colou?rs?|palettes?|accent|engine|tint)$/i;
const MAX_STRING = 2000;

/** A config value the game refuses (as opposed to a file that's simply missing). */
export class ConfigError extends Error {}

function fail(where: string, msg: string): never {
  throw new ConfigError(`${where}: ${msg}`);
}

/**
 * Every leaf: no nulls, numbers finite and within the limits, strings short, colors as #hex.
 * Under a color key (a string, or arrays of them), every string is a color.
 */
function checkLeaves(value: unknown, where: string, inColor = false): void {
  switch (kind(value)) {
    case 'number': if (!Number.isFinite(value as number)) fail(where, 'must be a number'); return;
    case 'string': {
      const value_ = value as string;
      if (value_.length > MAX_STRING) fail(where, 'is too long');
      if ((inColor || value_.startsWith('#')) && !HEX_COLOR.test(value_)) fail(where, `"${value_.slice(0, 40)}" is not a color like #ff8800`);
      return;
    }
    case 'boolean': return;
    case 'array': (value as unknown[]).forEach((v, i) => checkLeaves(v, `${where}[${i}]`, inColor)); return;
    case 'object': {
      const parent = where.slice(where.lastIndexOf('.') + 1);
      for (const [k, v] of Object.entries(value as Obj)) {
        const over = overLimit(parent, k, v);
        if (over) fail(`${where}.${k}`, over);
        checkLeaves(v, `${where}.${k}`, !isObj(v) && COLOR_KEY.test(k));
      }
      return;
    }
    default: fail(where, `${kind(value)} is not allowed here`);
  }
}

/** Where `defaults` has a value, `value` must have the same type (recursively into objects). */
export function checkTypes(value: unknown, defaults: unknown, where: string): void {
  if (defaults === undefined || value === undefined) return;
  const want = kind(defaults), got = kind(value);
  if (want !== got) fail(where, `must be ${want === 'object' ? 'an object' : `a ${want}`}, not ${got === 'object' ? 'an object' : `a ${got}`}`);
  if (want === 'object') for (const [k, v] of Object.entries(value as Obj)) checkTypes(v, (defaults as Obj)[k], `${where}.${k}`);
}

/** The keys every player needs (`down` is optional). */
const PLAYER_KEYS = ['thrust', 'left', 'right', 'primary', 'secondary'];

function checkControls(controls: unknown): void {
  if (!isObj(controls) || !Array.isArray(controls.players) || controls.players.length < 2) fail('config/controls.json', 'needs "players" with two key sets');
  controls.players.forEach((p, i) => {
    if (!isObj(p)) fail(`config/controls.json players[${i}]`, 'must be an object');
    for (const k of PLAYER_KEYS) if (!(k in p)) fail(`config/controls.json players[${i}]`, `needs a "${k}" key`);
    for (const [k, v] of Object.entries(p)) if (typeof v !== 'string' || !KEY_CODE.test(v)) fail(`config/controls.json players[${i}].${k}`, 'must be a key code like "KeyW"');
  });
  for (const [k, v] of Object.entries(controls)) {
    if (k === 'players' || k.startsWith('_')) continue;
    if (typeof v !== 'string' || !KEY_CODE.test(v)) fail(`config/controls.json ${k}`, 'must be a key code like "Escape"');
  }
}

/** The defaults checkConfig() type-checks against. */
export interface ConfigDefaults { ship: object; abilities: Record<string, object>; net: object; teams: object }

/** Throws if any part of a loaded config (what loadConfig() builds) is not what the game expects. */
export function checkConfig(config: Config, d: ConfigDefaults): void {
  const { game, controls, ships, sound, net, teams } = config;
  for (const [name, part] of Object.entries({ game, sound, net, teams })) {
    if (!isObj(part)) fail(`config/${name}.json`, 'must be an object');
    checkLeaves(part, `config/${name}.json`);
  }
  checkTypes(net, d.net, 'config/net.json');
  checkTypes(teams, d.teams, 'config/teams.json');
  checkControls(controls);
  if (!Array.isArray(ships) || !ships.length) fail('config/ships/index.json', 'lists no ships');
  const seen = new Set();
  for (const ship of ships) {
    const where = `config/ships/${ship.id}.json`;
    if (typeof ship.id !== 'string' || !SHIP_ID.test(ship.id)) fail('ship', `id "${String(ship.id).slice(0, 40)}" must be letters, digits, _ or -`);
    if (seen.has(ship.id)) fail(where, 'is listed twice');
    seen.add(ship.id);
    checkLeaves(ship, where);
    const { primary, secondary, ...rest } = ship;
    checkTypes(rest, d.ship, where);
    for (const [slot, ab] of Object.entries({ primary, secondary })) {
      if (ab === undefined) continue;
      checkTypes(ab, d.abilities[ab.type], `${where} ${slot}`);
    }
  }
}

/** Ship ids from the ship list, checked before they're used in file paths. */
export function checkShipIndex(index: unknown): string[] {
  if (!isObj(index) || !Array.isArray(index.ships)) fail('config/ships/index.json', 'needs a "ships" list');
  if (index.ships.length > MAX_SHIPS) fail('config/ships/index.json', `lists ${index.ships.length} ships, more than the ${MAX_SHIPS} it may`);
  for (const id of index.ships) if (typeof id !== 'string' || !SHIP_ID.test(id)) fail('config/ships/index.json', `ship id "${String(id).slice(0, 40)}" must be letters, digits, _ or -`);
  return index.ships as string[];
}
