// Explains a config field: what the config editor shows for the field under
// the cursor, and what docs/config-reference.md is generated from.
// Ship and ability fields are described in code (src/ship-fields.ts and
// src/abilities/); the other files explain themselves with "_doc" entries.

import { ABILITIES, ABILITY_TYPES, abilityField } from './abilities/index.ts';
import { SHIP_FIELDS, SHIP_SUBFIELDS } from './ship-fields.ts';
import type { Json } from './types.ts';

export interface FieldHelp {
  /** The field, as a dotted path ("primary.homing"). */
  field: string;
  doc: string;
}

const isShipFile = (file: string) => /^config\/ships\/(?!index\.json$)[^/]+\.json$/.test(file);
const own = (obj: Json, k: string | number): Json => (obj !== null && typeof obj === 'object' && Object.hasOwn(obj, k) ? obj[k] : undefined);

/**
 * What the field at `path` in config file `file` is for. `value` is the file's
 * content (to tell which type an ability is), or undefined if it doesn't parse.
 */
export function fieldHelp(file: string, path: (string | number)[], value: Json): FieldHelp | null {
  if (isShipFile(file)) return shipHelp(path, value);
  // Other files: the nearest "_doc" in the objects around the cursor.
  for (let n = path.length; n >= 0; n--) {
    let obj = value;
    for (const k of path.slice(0, n)) obj = own(obj, k);
    const doc = own(obj, '_doc');
    if (typeof doc === 'string') return { field: path.slice(0, n).join('.') || file, doc };
  }
  return null;
}

function shipHelp(path: (string | number)[], ship: Json): FieldHelp | null {
  const [top, field] = path;
  if (typeof top !== 'string' || !Object.hasOwn(SHIP_FIELDS, top)) return null;
  if ((top === 'primary' || top === 'secondary') && typeof field === 'string') {
    const type = own(own(ship, top), 'type');
    if (field === 'type') {
      const kind = typeof type === 'string' && Object.hasOwn(ABILITIES, type) ? ABILITIES[type as keyof typeof ABILITIES] : null;
      return { field: `${top}.type`, doc: `${kind ? `${kind.type}: ${kind.doc} ` : ''}One of ${ABILITY_TYPES.join(', ')}.` };
    }
    const info = typeof type === 'string' ? abilityField(type, field) : undefined;
    if (info) return { field: `${top}.${field}`, doc: info.doc };
    return { field: `${top}.${field}`, doc: typeof type === 'string' ? `Not a ${type} setting: the game ignores it.` : 'Set this ability\'s type first.' };
  }
  const sub = typeof field === 'string' ? SHIP_SUBFIELDS[`${top}.${field}`] : undefined;
  if (sub) return { field: `${top}.${field}`, doc: sub };
  return { field: top, doc: SHIP_FIELDS[top as keyof typeof SHIP_FIELDS] };
}

/** The ship and ability reference as Markdown (docs/config-reference.md; `mise run docs` writes it). */
export function configReference(): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  const out: string[] = [
    '# Config reference: ships and abilities',
    '',
    '<!-- Generated from src/ship-fields.ts and src/abilities/ by `mise run docs`. Edit those, not this file. -->',
    '',
    'Each ship is one file, `config/ships/<id>.json`. Any field a ship leaves out takes its default.',
    'The in-game config editor (Tweak config) shows these notes for the field under the cursor.',
    '',
    '## Ship fields',
    '',
    '| Field | What it does |',
    '|---|---|',
  ];
  for (const [k, doc] of Object.entries(SHIP_FIELDS)) out.push(`| \`${k}\` | ${esc(doc)} |`);
  for (const [k, doc] of Object.entries(SHIP_SUBFIELDS)) out.push(`| \`${k}\` | ${esc(doc)} |`);
  out.push('', '## Abilities', '',
    'A ship\'s `primary` and `secondary` are abilities, each with a `type`. Holding a key repeats an ability at one shared',
    'rate for every ship (`combat.repeatsPerSecond` in `config/game.json`), so energy is what limits it. An ability that lasts',
    'a while (shield, buff, cloak, a grapple) can\'t be renewed while it is on; a held key fires it again once it runs out.');
  for (const type of ABILITY_TYPES) {
    const kind = ABILITIES[type];
    const defaults = kind.defaults as Record<string, unknown>;
    out.push('', `### \`${type}\``, '', kind.doc, '', '| Field | Default | What it does |', '|---|---|---|');
    for (const [k, info] of Object.entries(kind.fields) as [string, { doc: string }][]) {
      const d = defaults[k];
      out.push(`| \`${k}\` | ${d === undefined ? '' : `\`${esc(JSON.stringify(d))}\``} | ${esc(info.doc)} |`);
    }
  }
  return out.join('\n') + '\n';
}
