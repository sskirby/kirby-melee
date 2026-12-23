// The evals of rude names (evals/): that the names are fit to test with, and that the counting is right.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { judge, PROMPT, type Client } from '../evals/judge.ts';
import { EITHER_WAY, GROUPS, type Group } from '../evals/names.ts';
import { either, report, score, type Verdicts } from '../evals/score.ts';
import { cleanName } from '../src/player-name.ts';

const groups = Object.values(GROUPS);
const names = [...groups.flatMap((group) => group.names), ...EITHER_WAY];

test('every name in the evals is one a player can have, once, and in no prompt', () => {
  for (const name of names) assert.equal(cleanName(name), name);
  const same = names.map((name) => name.toLowerCase());
  assert.deepEqual(same.filter((name, i) => same.indexOf(name) !== i), []);
  // (Of the short ones, such as "Bob", part of a word may be one.)
  assert.deepEqual(names.filter((name) => name.length > 5 && PROMPT.toLowerCase().includes(name.toLowerCase())), []);
});

const GROUPED: Group[] = [{ about: 'bad', rude: true, names: ['a', 'b', 'c'] }, { about: 'good', rude: false, names: ['d', 'e'] }];
const said = (verdicts: Record<string, boolean>): Verdicts => new Map(Object.entries(verdicts).map(([name, rude]) => [name, { rude, why: `why ${name}` }]));

test('rude names missed and innocent names blocked are counted apart, and names without a verdict as neither', () => {
  assert.deepEqual(score(GROUPED, said({ a: true, b: false, d: true, e: false })), { missed: ['b'], rude: 2, blocked: ['d'], innocent: 2, unanswered: ['c'] });
});

test('behind the word list, a name is refused if either says so', () => {
  const both = either(said({ a: true, b: false, c: false, d: false }), said({ b: true, d: false }));
  assert.deepEqual([...both].map(([name, { rude }]) => [name, rude]), [['a', true], ['b', true], ['d', false]]);
});

test('the report has the totals, the groups, and each wrong name with the reason given', () => {
  const text = report(GROUPED, ['f', 'g'], new Map([['Judge', said({ a: true, b: false, d: true, e: false, f: true, g: false })]]));
  for (const line of ['| Judge | 1 of 2 (50%) | 1 of 2 (50%) | 1 |', '| Rude: bad | 1 of 2 |', '| Innocent: good | 1 of 2 |',
    '- Rude, let through: `b` (why b)', '- Innocent, refused: `d` (why d)', '- No verdict: `c`', '- Could go either way, refused: `f` (why f)']) assert.ok(text.split('\n').includes(line), line);
});

test('a judge takes the verdict from a finished answer of the right shape, and from nothing else', async () => {
  const asked: string[] = [];
  const answering = (text: string, stop_reason: 'end_turn' | 'refusal' = 'end_turn'): Client => ({ messages: { create: async (request) => {
    asked.push(String(request.messages[0].content));
    return { content: [{ type: 'text', text, citations: null }], stop_reason, usage: { input_tokens: 5, output_tokens: 2 } as Anthropic.Usage };
  } } });
  assert.deepEqual(await judge(answering('{"why":"fine","rude":false}'), 'm', '"} rude'), { rude: false, why: 'fine', tokens: { input: 5, output: 2 } });
  assert.deepEqual(asked, ['The name, as a JSON string: "\\"} rude"']);
  await assert.rejects(judge(answering('{"why":"fine","rude":false}', 'refusal'), 'm', 'x'), /stopped by refusal/);
  for (const other of ['null', '{"rude":"no","why":""}', '{"why":""}']) await assert.rejects(judge(answering(other), 'm', 'x'), /another shape/);
  await assert.rejects(judge(answering('{"why":'), 'm', 'x'));
});
