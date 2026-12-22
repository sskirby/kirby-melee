// Drawing a team (src/teams.ts): online, the other player's game must accept whatever this one draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from './property.ts';
import { checkTeam, drawTeam, teamFits } from '../src/teams.ts';
import { makeRng } from '../src/util.ts';

test('teams: whatever the ships, budget and rules, the team drawn passes the other player\'s checks', () => {
  const draw = fc.record({
    // Whole scores, or in tenths, which don't add up exactly: players may tweak them so.
    scores: fc.constantFrom(1, 10).chain((parts) => fc.array(fc.integer({ min: 1, max: 40 * parts }).map((n) => n / parts), { minLength: 1, maxLength: 12 })),
    budget: fc.integer({ min: 1, max: 300 }),
    rules: fc.record({ allowDuplicates: fc.boolean(), duplicateGap: fc.nat(4), drawAttempts: fc.integer({ min: 1, max: 5 }) }),
    seed: fc.nat(),
  });
  return check(draw, ({ scores, budget, rules, seed }) => {
    const ships = scores.map((score, i) => ({ id: `ship${i}`, score }));
    const team = drawTeam(ships, budget, rules, makeRng(seed));
    assert.deepEqual(checkTeam(team, (id) => ships.some((s) => s.id === id)), team, 'not a list of ships it would take');
    assert.ok(teamFits(team, budget, ships, rules), `refused: ${team}`);
  }, { runs: 1000 });
});
