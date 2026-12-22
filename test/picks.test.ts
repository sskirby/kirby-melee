// What a duel list shows, and how the keys move through it (src/picks.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { listShips, RANDOM_SHIP, SHIP_SORTS, stepPick } from '../src/picks.ts';
import type { ShipConfig } from '../src/types.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';

const ship = (id: string, name: string, role: string, score: number, special = 'Cloak') =>
  ({ id, name, role, score, primary: { name: 'Beam Lance' }, secondary: { name: special } }) as ShipConfig;
const ships = [ship('z', 'Zed Kingdom', 'Sniper', 9), ship('a', 'Apex', 'Sniper', 21), ship('m', 'Dominion', 'Brawler', 21), ship('c', 'Light-Jet', 'Racer', 9.5, 'Wall')];
const list = (sort: (typeof SHIP_SORTS)[number], filter = '') => listShips(ships, { sort, filter });

test('a list is sorted by score, name or role, with Random on top and the config left alone', () => {
  const before = ships.slice();
  assert.deepEqual(list('score'), [RANDOM_SHIP, 'z', 'c', 'a', 'm']);
  assert.deepEqual(list('name'), [RANDOM_SHIP, 'a', 'm', 'c', 'z']);
  assert.deepEqual(list('role'), [RANDOM_SHIP, 'm', 'c', 'z', 'a']);
  assert.deepEqual(ships, before);
});

test('a filter finds ships by the start of any word of their name, role or abilities', () => {
  assert.deepEqual(list('score', 'dom'), ['m'], 'not the king*dom*, nor ran*dom*');
  assert.deepEqual(list('score', ' SNIP '), ['z', 'a']);
  assert.deepEqual(list('score', 'sniper ap'), ['a'], 'every word counts');
  assert.deepEqual(list('score', 'jet'), ['c']);
  assert.deepEqual(list('score', 'light-j'), ['c']);
  assert.deepEqual(list('score', 'cloak'), ['z', 'a', 'm']);
  assert.deepEqual(list('score', 'rand'), [RANDOM_SHIP]);
  assert.deepEqual(list('score', 'nothing like it'), []);
  for (const none of ['  ', '-', '★']) assert.deepEqual(list('score', none), list('score'), 'no words: no filter');
  assert.deepEqual(list('score', 'r'), ['c', RANDOM_SHIP], 'Random after the ships: Enter picks the first');
  const modded = [ship('e', 'E\u0301toile', 'Star', 5), ship('i', 'İstanbul', 'City', 6), { ...ship('n', 'Nameless', 'Odd', 7), secondary: { type: 'blink' } } as ShipConfig];
  for (const [typed, id] of [['étoile', 'e'], ['etoile', 'e'], ['istanbul', 'i'], ['blink', 'n']]) assert.deepEqual(listShips(modded, { sort: 'score', filter: typed }), [id], typed);
});

test('the keys go round the list, and into it from a pick that it does not show', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(stepPick(ids, 'a', 1), 'b');
  assert.equal(stepPick(ids, 'c', 1), 'a');
  assert.equal(stepPick(ids, 'a', -1), 'c');
  assert.equal(stepPick(ids, 'x', 1), 'a');
  assert.equal(stepPick(ids, 'x', -1), 'c');
  assert.equal(stepPick([], 'x', 1), 'x');
});

test('however it is sorted, a list has every ship of the game once', async () => {
  const { ships: all } = await loadConfig(readJson);
  for (const sort of SHIP_SORTS) assert.deepEqual(listShips(all, { sort, filter: '' }).sort(), [RANDOM_SHIP, ...all.map((s) => s.id)].sort(), sort);
});
