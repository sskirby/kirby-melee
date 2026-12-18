import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mergePatch, diffPatch, findNull, tweakedReadJson, TweakStore, exportTweaks, parseTweaks } from '../src/tweaks.js';
import { loadConfig } from '../src/config.js';

const fsRead = async (path) => {
  let text;
  try { text = await readFile(new URL(`../${path}`, import.meta.url), 'utf8'); } catch { throw new Error(`Could not load ${path} (404)`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${path} is not valid JSON: ${e.message}`); }
};

test('diffPatch keeps only what changed, and mergePatch turns it back into the edit', () => {
  const base = { a: 1, b: { c: 2, d: 3 }, list: [1, 2], gone: true };
  const edited = { a: 1, b: { c: 5, d: 3 }, list: [1, 2, 3], added: 'x' };
  const patch = diffPatch(base, edited);
  assert.deepEqual(patch, { b: { c: 5 }, list: [1, 2, 3], gone: null, added: 'x' });
  assert.deepEqual(mergePatch(base, patch), edited);
  assert.equal(diffPatch(base, structuredClone(base)), undefined);
});

test('a saved tweak still picks up later changes to the fields it did not touch', () => {
  const patch = diffPatch({ crew: 10, thrust: 200 }, { crew: 30, thrust: 200 });
  assert.deepEqual(mergePatch({ crew: 10, thrust: 250 }, patch), { crew: 30, thrust: 250 });
});

test('findNull points at nulls, which a merge patch would read as deletes', () => {
  assert.equal(findNull({ a: { b: [1, null] } }), 'a.b[1]');
  assert.equal(findNull({ a: 1 }), null);
});

test('tweakedReadJson applies tweaks to the real config, and can add a ship', async () => {
  const files = {
    'config/game.json': { arena: { width: 1000 } },
    'config/ships/index.json': { ships: ['talon_interceptor', 'my_ship'] },
    'config/ships/my_ship.json': { ...(await fsRead('config/ships/talon_interceptor.json')), id: 'my_ship', name: 'Mine', crew: 99 },
  };
  const config = await loadConfig(tweakedReadJson(fsRead, files));
  assert.equal(config.game.arena.width, 1000);
  assert.equal(config.game.arena.height, (await fsRead('config/game.json')).arena.height);
  assert.deepEqual(config.ships.map((s) => s.id), ['talon_interceptor', 'my_ship']);
  assert.equal(config.ships[1].crew, 99);
});

test('tweakedReadJson still reports broken JSON from the server', async () => {
  const read = tweakedReadJson(async () => { throw new Error('x.json is not valid JSON: oops'); }, { 'x.json': { a: 1 } });
  await assert.rejects(read('x.json'), /not valid JSON/);
});

test('TweakStore round-trips through storage, and export/import agree', () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const store = new TweakStore(storage);
  assert.deepEqual(store.load(), {});
  store.save({ 'config/game.json': { arena: { width: 5 } } });
  assert.deepEqual(store.load(), { 'config/game.json': { arena: { width: 5 } } });
  assert.deepEqual(parseTweaks(JSON.stringify(exportTweaks(store.load()))), store.load());
  store.save({});
  assert.equal(mem.size, 0);
  storage.setItem('kirby-melee.tweaks', '{broken');
  assert.deepEqual(store.load(), {});
});

test('parseTweaks rejects files that are not tweak exports', () => {
  assert.throws(() => parseTweaks('nope'), /not valid JSON/);
  assert.throws(() => parseTweaks('{"a":1}'), /not a Kirby Melee tweaks export/);
  assert.throws(() => parseTweaks(JSON.stringify(exportTweaks({ '../evil.json': {} }))), /Unexpected file/);
  assert.throws(() => parseTweaks(JSON.stringify({ ...exportTweaks({}), version: 99 })), /newer version/);
});
