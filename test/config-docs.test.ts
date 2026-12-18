import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { jsonPathAt } from '../src/jsonpath.ts';
import { fieldHelp, configReference } from '../src/config-docs.ts';
import { abilityField, cardRows, ABILITY_TYPES } from '../src/abilities/index.ts';
import { SHIP_FIELDS, SHIP_SUBFIELDS } from '../src/ship-fields.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';
import type { Json } from '../src/types.ts';

const { ships } = await loadConfig(readJson);
const index = await readJson('config/ships/index.json');
const raw: Record<string, Json> = Object.fromEntries(await Promise.all(index.ships.map(async (id: string) => [id, await readJson(`config/ships/${id}.json`)])));

/** The path at the first `|` in `marked`, with the `|` taken out. */
const at = (marked: string) => jsonPathAt(marked.replace('|', ''), marked.indexOf('|'));

test('jsonPathAt finds the key or value under the cursor', () => {
  const doc = '{\n  "crew": 12,\n  "primary": {\n    "type": "projectile",\n    "homing": { "turnRate": 90 },\n    "sides": [90, -90]\n  }\n}';
  const mark = (needle: string, after = 0) => { const i = doc.indexOf(needle) + after; return doc.slice(0, i) + '|' + doc.slice(i); };
  assert.deepEqual(at(mark('"crew"', 2)), ['crew']);           // inside the key
  assert.deepEqual(at(mark('12', 1)), ['crew']);               // inside the value
  assert.deepEqual(at(mark('projectile')), ['primary', 'type']);
  assert.deepEqual(at(mark('turnRate')), ['primary', 'homing', 'turnRate']);
  assert.deepEqual(at(mark('-90')), ['primary', 'sides', 1]);
  assert.deepEqual(at('{ "a": 1, | }'), []);                   // between fields
  assert.deepEqual(at('{ "a": { "b": "x\\"y|" } }'), ['a', 'b']); // escaped quotes
  assert.deepEqual(at('{ "a": [ { "k": |'), ['a', 0, 'k']);     // half-typed
});

test('every field the ships use is described', () => {
  const missing: string[] = [];
  for (const [id, ship] of Object.entries(raw)) {
    for (const [k, v] of Object.entries(ship as Record<string, Json>)) {
      if (!Object.hasOwn(SHIP_FIELDS, k)) missing.push(`${id}: ${k}`);
      else if (k === 'primary' || k === 'secondary') {
        for (const f of Object.keys(v)) if (f !== 'type' && !abilityField(v.type, f)) missing.push(`${id}: ${k}.${f} (${v.type})`);
      } else if (v && typeof v === 'object') {
        for (const f of Object.keys(v)) if (!SHIP_SUBFIELDS[`${k}.${f}`]) missing.push(`${id}: ${k}.${f}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('the config editor explains ship and ability fields, and _doc elsewhere', () => {
  const marlin = raw.red_marlin;
  const ship = 'config/ships/red_marlin.json';
  assert.match(fieldHelp(ship, ['turnRate'], marlin)!.doc, /degrees per second/);
  assert.match(fieldHelp(ship, ['energy', 'regenPerSecond'], marlin)!.doc, /regained per second/);
  const type = marlin.primary.type;
  assert.deepEqual(fieldHelp(ship, ['primary', 'damage'], marlin), { field: 'primary.damage', doc: abilityField(type, 'damage')!.doc });
  assert.match(fieldHelp(ship, ['primary', 'type'], marlin)!.doc, new RegExp(`^${type}: .*One of ${ABILITY_TYPES.join(', ')}`));
  assert.match(fieldHelp(ship, ['primary', 'nonsense'], marlin)!.doc, /ignores it/);
  assert.equal(fieldHelp(ship, ['nonsense'], marlin), null);
  const teams = { _doc: 'Team battles.', defaultBudget: 100 };
  assert.deepEqual(fieldHelp('config/teams.json', ['defaultBudget'], teams), { field: 'config/teams.json', doc: 'Team battles.' });
  const game = { _doc: 'Rules.', planet: { slingshot: { _doc: 'Slingshot.', radius: 2 } } };
  assert.deepEqual(fieldHelp('config/game.json', ['planet', 'slingshot', 'radius'], game), { field: 'planet.slingshot', doc: 'Slingshot.' });
});

test('every ship\'s stat card has words for every setting (no [object Object])', () => {
  for (const s of ships) for (const ab of [s.primary, s.secondary]) {
    if (!ab) continue;
    for (const [label, v] of cardRows(ab)) assert.ok(v === null || typeof v !== 'object', `${s.id} ${ab.type} "${label}" shows an object`);
  }
});

test('docs/config-reference.md is up to date (mise run docs)', async () => {
  assert.equal(await readFile(new URL('../docs/config-reference.md', import.meta.url), 'utf8'), configReference());
});
