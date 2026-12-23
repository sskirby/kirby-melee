#!/usr/bin/env node
// Tests judges of rude names on the names in names.ts, and prints how each did (README.md):
//
//   node evals/run.ts                       the word list, then each of MODELS, alone and after the word list
//   node evals/run.ts <model> [<model>...]  these Claude models in place of MODELS
//
// The models need $ANTHROPIC_API_KEY, or a sign-in with `ant auth login`; --words leaves them out. On GitHub the report
// also goes on the page of the job.

import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync } from 'node:fs';
import { nameToShow } from '../leaderboard/names.ts';
import { judge } from './judge.ts';
import { EITHER_WAY, GROUPS } from './names.ts';
import { either, report, type Verdicts } from './score.ts';

/** A small model and a large one. */
const MODELS = ['claude-haiku-5-5', 'claude-opus-5-6'];
/** Names a model judges at the same time. */
const AT_ONCE = 8;
/** After so many names without a verdict, something is wrong with the key, the model or the network, and no more are asked. */
const GIVE_UP = 8;

const groups = Object.values(GROUPS);
const names = [...groups.flatMap((group) => group.names), ...EITHER_WAY];

const args = process.argv.slice(2), wordsOnly = args.includes('--words');
const models = wordsOnly ? [] : args.length ? args : MODELS;

const words: Verdicts = new Map(names.map((name) => [name, { rude: nameToShow(name) === null }]));
const judges = new Map([['Word list', words]]);
const notes: string[] = [];
let failed = false;

if (models.length) {
  const client = new Anthropic({ maxRetries: 5, timeout: 60_000 });
  for (const model of models) {
    const verdicts: Verdicts = new Map(), problems = new Set<string>(), waiting = [...names];
    let input = 0, output = 0, failures = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let name = waiting.shift(); name !== undefined; name = waiting.shift()) {
        try {
          const { tokens, ...verdict } = await judge(client, model, name);
          verdicts.set(name, verdict);
          input += tokens.input;
          output += tokens.output;
        } catch (error) {
          problems.add(error instanceof Error ? error.message : String(error));
          if (++failures >= GIVE_UP) waiting.length = 0;
        }
      }
    }));
    judges.set(model, verdicts);
    judges.set(`Word list, then ${model}`, either(words, verdicts));
    if (verdicts.size) notes.push(`${model}: ${Math.round(input / verdicts.size)} tokens in and ${Math.round(output / verdicts.size)} out per name.`);
    for (const problem of problems) notes.push(`${model} gave no verdict: ${problem}`);
    failed ||= verdicts.size < names.length;
  }
}

const text = ['# Telling rude names from innocent ones', report(groups, EITHER_WAY, judges), ...notes].join('\n\n') + '\n';
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
if (failed) process.exitCode = 1;
