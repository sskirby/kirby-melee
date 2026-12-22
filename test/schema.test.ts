// What the game accepts as config (src/schema.ts, schemas/): enough to be played with, and nothing
// that smuggles HTML in from outside (imported tweaks, an online host's tweaks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.ts';
import { ABILITY_DEFAULTS } from '../src/config-defaults.ts';
import { checkFile, checkValue, describeProblems, type Problem, type Schema } from '../src/schema.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { makeRng } from '../src/util.ts';
import { configSchemas } from '../tools/config-schemas.ts';
import { tweakedReadJson, parseTweaks, exportTweaks, checkTweakFiles } from '../src/tweaks.ts';
import type { Json, TweakFiles } from '../src/types.ts';

const fsRead = async (path: string) => {
  let text: string;
  try { text = await readFile(new URL(`../${path}`, import.meta.url), 'utf8'); } catch { throw new Error(`Could not load ${path} (404)`); }
  return JSON.parse(text);
};
const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
const XSS = '<img src=x onerror=alert(1)>';
const TALON = 'config/ships/talon_interceptor.json';

const SINGULARITY = 'config/ships/singularity_frigate.json', GAME = 'config/game.json';
/** What loadConfig() says about tweaks that don't stop it. */
async function harmless(files: TweakFiles): Promise<string> {
  let found: Problem[] = [];
  await loadConfig(tweakedReadJson(fsRead, files), (problems) => { found = problems; });
  return describeProblems(found);
}

test('the shipped config passes its own checks', async () => {
  assert.equal(await harmless({}), '');
});

test('schemas/ is up to date with the config types (mise run docs)', async () => {
  for (const [file, text] of Object.entries(configSchemas())) assert.equal(await readFile(new URL(`../schemas/${file}`, import.meta.url), 'utf8'), text, file);
});

test('the checker knows every keyword the schemas use', () => {
  // (Record: the type checker insists that this lists every keyword of Schema.)
  const known: Record<keyof Schema, true> = {
    $schema: true, $ref: true, definitions: true, description: true, type: true, const: true, enum: true, anyOf: true, properties: true, patternProperties: true,
    additionalProperties: true, required: true, minProperties: true, items: true, minItems: true, maxItems: true, uniqueItems: true, minimum: true, maximum: true, exclusiveMinimum: true, pattern: true,
  };
  const visit = (s: Schema, at: string) => {
    for (const key of Object.keys(s)) assert.ok(Object.hasOwn(known, key), `${at}: ${key}`);
    for (const [key, part] of [...Object.entries({ ...s.definitions, ...s.properties }), ...(s.anyOf ?? []).entries(), ['items', s.items], ['other', s.additionalProperties]] as [string, Schema | undefined][]) if (part) visit(part, `${at}.${key}`);
  };
  for (const [file, text] of Object.entries(configSchemas())) visit(JSON.parse(text), file);
});

test('a setting the game needs cannot be left out, however deep it is', async () => {
  for (const key of ['physics', 'arena', 'centralBody', 'asteroids', 'collisions', 'combat', 'match', 'ai', 'render']) {
    await assert.rejects(load({ [GAME]: { [key]: null } }), new RegExp(`game\\.json: ${key} is missing`), key);
  }
  await assert.rejects(load({ [GAME]: { match: { endDelay: null } } }), /match\.endDelay is missing/);
  await assert.rejects(load({ [GAME]: { centralBody: { solarFlares: { interval: null } } } }), /solarFlares\.interval is missing/);
  await assert.rejects(load({ [GAME]: { asteroids: { layouts: { belt: { width: null } } } } }), /belt\.width is missing/);
  await assert.rejects(load({ [GAME]: { match: { startPositions: [] } } }), /startPositions needs at least 2 in its list, not 0/);
  await assert.rejects(load({ [GAME]: { render: { quality: { high: null, low: null } } } }), /quality needs "high" or "low"/);
  // Issue 129: it used to be accepted, and turned positions into NaN once the well opened.
  await assert.rejects(load({ [SINGULARITY]: { secondary: { well: { strength: null } } } }), /singularity_frigate\.json: secondary\.well\.strength is missing/);
});

test('a setting with a default or a fallback can be left out', async () => {
  for (const key of ['variety', 'hazardMultipliers', 'roasts']) await load({ [GAME]: { [key]: null } });
  for (const key of ['high', 'low']) await load({ [GAME]: { render: { quality: { [key]: null } } } });
  await load({ [GAME]: { centralBody: { solarFlares: null, ionJets: null, slingshot: null } } });
  for (const type of Object.keys(ABILITY_DEFAULTS)) assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', primary: { type } }, 'x.json'), [], type);
  assert.deepEqual(checkFile('ship', { id: 'x', name: 'X', energy: { max: 5 }, primary: { type: 'projectile', burst: { count: 3 } } }, 'x.json'), []);
  for (const kind of ['net', 'teams', 'sound'] as const) assert.deepEqual(checkFile(kind, {}, kind), []);
});

test('a bad value is refused even where the shipped files have nothing to compare it with', async () => {
  await assert.rejects(load({ [GAME]: { asteroids: { count: ['few', 20] } } }), /asteroids\.count\[0\] must be a whole number, not "few"/);
  await assert.rejects(load({ [SINGULARITY]: { secondary: { homing: 'yes' } } }), /secondary\.homing must be an object, not "yes"/);
  await assert.rejects(load({ [SINGULARITY]: { secondary: { type: 'summon', drone: 'dragon' } } }), /secondary\.drone must be "fighter", .* or "decoy", not "dragon"/);
  await assert.rejects(load({ [SINGULARITY]: { secondary: { type: 'laser' } } }), /secondary\.type must be "projectile", .*, not "laser"/);
  await assert.rejects(load({ 'config/sound.json': { sounds: { blaster: { layers: [{ freq: 'high' }] } } } }), /sounds\.blaster\.layers\[0\]\.freq must be a number or a list, not "high"/);
});

test('a number the game cannot work with is refused', async () => {
  await assert.rejects(load({ [GAME]: { physics: { timestep: 0 } } }), /physics\.timestep must be at least 0\.001, not 0/);
  await assert.rejects(load({ [GAME]: { asteroids: { count: [10, 100000] } } }), /asteroids\.count\[1\] must be at most 500/);
  await assert.rejects(load({ [GAME]: { asteroids: { splitMinRadius: 0 } } }), /splitMinRadius must be at least 5/); // it froze the page
  await assert.rejects(load({ [TALON]: { mass: -6 } }), /mass must be more than 0, not -6/);
});

test('a colour set too short to draw with is refused', async () => {
  const { game } = await load({});
  const [star] = game.variety!.centralBodyTypes!.filter((t) => t.kind === 'star');
  await assert.rejects(load({ [GAME]: { variety: { centralBodyTypes: [{ ...star, palettes: [['#ffffff', '#ff0000']] }] } } }), /palettes\[0\] needs at least 4 in its list, not 2/);
  await assert.rejects(load({ [GAME]: { render: { nebulaPalettes: [] } } }), /nebulaPalettes needs at least 1 in its list, not 0/);
});

test('a setting the game does not know is pointed out, but can be played with', async () => {
  assert.equal(await harmless({ [SINGULARITY]: { secondary: { well: { strenght: 3 } } } }), `${SINGULARITY}: secondary.well.strenght is not a setting the game knows (did you mean "strength"?)`);
  assert.equal(await harmless({ [GAME]: { zzz: 3 } }), `${GAME}: zzz is not a setting the game knows`);
  assert.equal(await harmless({ [GAME]: { _note: 'mine', physics: { _why: ['slower'] } }, [TALON]: { primary: { _old: 5 } } }), '', 'notes are fine anywhere');
});

test('settings that contradict each other are pointed out, but can be played with', async () => {
  assert.equal(await harmless({ [GAME]: { asteroids: { minRadius: 50, count: [9, 3] } } }), `${GAME}: asteroids.minRadius (50) must not be more than asteroids.maxRadius (34)\n${GAME}: asteroids.count[0] (9) must not be more than asteroids.count[1] (3)`);
  assert.equal(await harmless({ 'config/teams.json': { minBudget: 400 } }), 'config/teams.json: minBudget (400) must not be more than maxBudget (300)\nconfig/teams.json: minBudget (400) must not be more than defaultBudget (100)');
});

test('a long list of problems is cut short', () => {
  const problems = checkValue({}, { type: 'object', required: ['a', 'b', 'c', 'd', 'e'] }, 'f.json');
  assert.equal(describeProblems(problems), 'f.json: a is missing, and the game needs it\nf.json: b is missing, and the game needs it\nf.json: c is missing, and the game needs it\n(and 2 more)');
});

/** Every object, list and value inside `v`, by path. */
function* pathsIn(v: Json, path: (string | number)[] = []): Generator<(string | number)[]> {
  if (path.length) yield path;
  if (v && typeof v === 'object') for (const k of Object.keys(v)) yield* pathsIn(v[k], [...path, Array.isArray(v) ? Number(k) : k]);
}

test('whatever the checks let through can be fought with', async () => {
  // One thing changed at a time, picked at random (from a fixed seed): left out, or a number at an extreme.
  const index = await fsRead('config/ships/index.json');
  const rng = makeRng(129), any = <T>(list: readonly T[]) => list[Math.floor(rng() * list.length)];
  let fights = 0;
  for (let i = 0; fights < 150; i++) {
    const id: string = any(index.ships), file = i % 3 ? `config/ships/${id}.json` : GAME;
    const changed = await fsRead(file);
    // (Looks don't change a fight.)
    const path = any([...pathsIn(changed)].filter(([top]) => !['render', 'roasts', 'model'].includes(String(top))));
    const parent = path.slice(0, -1).reduce((v, k) => v[k], changed), key = path.at(-1)!;
    const value = typeof parent[key] === 'number' ? any([undefined, 0, 1e-6, 5, -parent[key], 500, 1e6]) : undefined;
    if (value !== undefined) parent[key] = value;
    else if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];

    const what = `${file} ${path.join('.')} = ${value}`;
    const config = await loadConfig(async (p) => (p === file ? changed : fsRead(p))).catch((e) => { assert.equal(e.name === 'Error' && /^config\//.test(e.message), true, `${what}: ${e.stack}`); return null; });
    if (!config) continue;
    fights++;
    const world = new World(config.game, [config.ships.find((s) => s.id === id)!, any(config.ships)], { seed: i });
    const pilots = world.ships.map((s) => new AIPilot(world, s));
    while (world.time < 6) world.step(pilots.map((p) => p.update()));
    for (const o of [...world.ships, ...world.asteroids, ...world.projectiles, ...world.drones]) assert.ok([o.x, o.y, o.vx, o.vy].every(Number.isFinite), `${what}: a ${o.kind} is nowhere`);
  }
});

test('a number field cannot become a string of HTML', async () => {
  await assert.rejects(load({ [TALON]: { score: XSS } }), /talon_interceptor\.json: score must be a number/);
  await assert.rejects(load({ [TALON]: { energy: { max: XSS } } }), /energy\.max must be a number/);
  await assert.rejects(load({ 'config/game.json': { arena: { width: XSS } } }), /arena\.width must be a number/);
  await assert.rejects(load({ 'config/teams.json': { maxBudget: XSS } }), /maxBudget must be a number/);
});

test('a new ship file is checked too', async () => {
  const index = await fsRead('config/ships/index.json');
  const ship = { ...(await fsRead(TALON)), id: 'evil', crew: XSS };
  await assert.rejects(load({ 'config/ships/index.json': { ships: [...index.ships, 'evil'] }, 'config/ships/evil.json': ship }), /evil\.json: crew must be a number/);
  await assert.rejects(load({ 'config/ships/evil.json': { ...ship, crew: 5, primary: { ...ship.primary, damage: XSS } }, 'config/ships/index.json': { ships: ['evil'] } }), /primary\.damage must be a number/);
});

test('colors must be #hex', async () => {
  await assert.rejects(load({ 'config/game.json': { render: { playerColors: ['red;background:url(x)', '#fff'] } } }), /playerColors\[0\] must be a color/);
  await assert.rejects(load({ [TALON]: { model: { color: '"><script>' } } }), /model\.color must be a color/);
});

test('ship ids and key codes are plain words', async () => {
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['talon_interceptor', '../evil'] } }), /ships\[1\] must be a ship id.*evil/);
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['x" onmouseover="alert(1)'] } }), /ships\[0\] must be a ship id made of letters, digits/);
  await assert.rejects(load({ 'config/controls.json': { pause: XSS } }), /controls\.json: pause must be a key code/);
});

test('a player without one of the flight keys is refused, but down is optional', async () => {
  const { controls } = await load({});
  const [one, two] = controls.players;
  const { secondary: _, ...noSecondary } = one, { down: __, ...noDown } = one;
  await assert.rejects(load({ 'config/controls.json': { players: [noSecondary, two] } }), /players\[0\]\.secondary is missing/);
  await load({ 'config/controls.json': { players: [noDown, two] } });
});

test('free text stays allowed (it is escaped when shown)', async () => {
  const config = await load({ [TALON]: { name: XSS } });
  assert.equal(config.ships.find((s) => s.id === 'talon_interceptor')?.name, XSS);
});

test('imported and online tweak files must be config files of objects', () => {
  assert.throws(() => checkTweakFiles({ 'config/../index.html': {} }), /Unexpected file/);
  assert.throws(() => checkTweakFiles({ 'src/main.ts': {} }), /Unexpected file/);
  assert.throws(() => checkTweakFiles({ 'config/game.json': 5 }), /must be an object/);
  assert.throws(() => checkTweakFiles([]), /must be an object/);
  assert.throws(() => checkTweakFiles({ 'config/game.json': { pad: 'x'.repeat(600 * 1024) } }), /too big/);
  assert.throws(() => parseTweaks(JSON.stringify(exportTweaks({ 'config/game.json': 'nope' }))), /must be an object/);
});
