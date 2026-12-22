// Config from outside (imported tweaks, an online host's tweaks) must not be able to smuggle HTML or bad types in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../src/config.ts';
import { tweakedReadJson, parseTweaks, exportTweaks, checkTweakFiles } from '../src/tweaks.ts';
import { withHazardLevel } from '../src/hazard-level.ts';
import type { TweakFiles } from '../src/types.ts';

const fsRead = async (path: string) => {
  let text: string;
  try { text = await readFile(new URL(`../${path}`, import.meta.url), 'utf8'); } catch { throw new Error(`Could not load ${path} (404)`); }
  return JSON.parse(text);
};
const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
const XSS = '<img src=x onerror=alert(1)>';
const TALON = 'config/ships/talon_interceptor.json';

test('the shipped config passes its own checks', async () => {
  await load({});
});

test('a number field cannot become a string of HTML', async () => {
  await assert.rejects(load({ [TALON]: { score: XSS } }), /talon_interceptor\.json\.score: must be a number/);
  await assert.rejects(load({ [TALON]: { energy: { max: XSS } } }), /energy\.max: must be a number/);
  await assert.rejects(load({ 'config/game.json': { arena: { width: XSS } } }), /arena\.width: must be a number/);
  await assert.rejects(load({ 'config/teams.json': { maxBudget: XSS } }), /maxBudget: must be a number/);
});

test('a new ship file is checked against the ship defaults too', async () => {
  const index = await fsRead('config/ships/index.json');
  const ship = { ...(await fsRead(TALON)), id: 'evil', crew: XSS };
  await assert.rejects(load({ 'config/ships/index.json': { ships: [...index.ships, 'evil'] }, 'config/ships/evil.json': ship }), /evil\.json\.crew: must be a number/);
  await assert.rejects(load({ 'config/ships/evil.json': { ...ship, crew: 5, primary: { ...ship.primary, damage: XSS } }, 'config/ships/index.json': { ships: ['evil'] } }), /primary\.damage: must be a number/);
});

test('colors must be #hex', async () => {
  await assert.rejects(load({ 'config/game.json': { render: { playerColors: ['red;background:url(x)', '#fff'] } } }), /playerColors\[0\].*not a color/);
  await assert.rejects(load({ [TALON]: { model: { color: '"><script>' } } }), /model\.color.*not a color/);
});

test('numbers that would freeze the page are refused', async () => {
  const game = (g: object) => load({ 'config/game.json': g });
  await assert.rejects(game({ asteroids: { count: [10, 20000] } }), /asteroids\.count: is 20000, more than the 500/);
  await assert.rejects(game({ asteroids: { fragments: 1e6 } }), /fragments: is 1000000, more than/);
  await assert.rejects(game({ render: { starCount: 1e9 } }), /starCount: is 1000000000, more than/);
  await assert.rejects(game({ render: { explosion: { sparks: 1e9 } } }), /sparks: is 1000000000, more than/);
  await assert.rejects(load({ 'config/teams.json': { drawAttempts: 1e9 } }), /drawAttempts: is 1000000000, more than/);
  const { primary } = await fsRead(TALON);
  await assert.rejects(load({ [TALON]: { primary: { ...primary, count: 1e9 } } }), /primary\.count: is 1000000000, more than the 100/);
  await assert.rejects(load({ [TALON]: { primary: { ...primary, sides: Array(1000).fill(0) } } }), /primary\.sides: has 1000 entries/);
  await assert.rejects(load({ 'config/ships/index.json': { ships: Array.from({ length: 10000 }, (_, i) => `s${i}`) } }), /lists 10000 ships/);
});

test('a high hazard level never asks for more asteroids than a config may', async () => {
  const { game } = await load({ 'config/game.json': { asteroids: { count: [400, 500] }, hazardMultipliers: { high: 1e6 } } });
  assert.deepEqual(withHazardLevel(game, 'high').asteroids.count, [500, 500]);
});

test('ship ids and key codes are plain words', async () => {
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['talon_interceptor', '../evil'] } }), /ship id "..\/evil"/);
  await assert.rejects(load({ 'config/ships/index.json': { ships: ['x" onmouseover="alert(1)'] } }), /must be letters, digits/);
  await assert.rejects(load({ 'config/controls.json': { pause: XSS } }), /controls\.json pause: must be a key code/);
});

test('a player without one of the flight keys is refused, but down is optional', async () => {
  const { controls } = await load({});
  const [one, two] = controls.players;
  const { secondary: _, ...noSecondary } = one, { down: __, ...noDown } = one;
  await assert.rejects(load({ 'config/controls.json': { players: [noSecondary, two] } }), /players\[0\]: needs a "secondary" key/);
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
