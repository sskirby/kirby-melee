// The remembered menu choices (src/choices.ts): whatever a browser hands back, only what makes sense is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLocalChoices } from '../src/choices.ts';

test('local choices read back as they were saved', () => {
  const saved = { mode: 'team' as const, players: [{ ship: 'a', human: true, skill: 'normal' as const, budget: 60, sort: 'name' as const }, { ship: 'random', human: false, skill: 'easy' as const, budget: 100 }] };
  assert.deepEqual(parseLocalChoices(JSON.stringify(saved)), saved);
});

test('saved choices that make no sense are left out, and the rest kept', () => {
  for (const text of [null, '', '[broken', 'null', '7', '"duel"', '[]', '{"mode":"race","players":{}}']) assert.deepEqual(parseLocalChoices(text), { players: [] }, String(text));
  assert.deepEqual(parseLocalChoices('{"mode":"duel","players":[null,{"ship":5,"human":"no","skill":"godlike","budget":"60","sort":"luck"},{"ship":"b","budget":1e999}]}'),
    { mode: 'duel', players: [{}, {}, { ship: 'b' }] });
});
