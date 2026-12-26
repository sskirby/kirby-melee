#!/usr/bin/env node
// A whole run on one machine: asks the authors, tries their pilots out, and so on for all rounds. Takes what ask.ts takes,
// and goes on with a run that stopped. See pilots/authors/README.md.
//
//   node pilots/authors/run.ts <folder> --cap 5 --models claude-haiku-5.5 --pilots 1

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDone, loadEntries, spentOn } from './entries.ts';

const args = process.argv.slice(2), folder = args.find((a, n) => !a.startsWith('--') && !args[n - 1]?.startsWith('--'));
const run = (file: string, given: string[], env?: NodeJS.ProcessEnv) => spawnSync(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...given], { stdio: 'inherit', env }).status;

let left: number;
do {
  // (2: some had no answer, and are asked again after the next fights.)
  const asked = run('ask.ts', args);
  // A program of its own, so that the one that flies the pilots gets no keys.
  if ((asked !== 0 && asked !== 2) || !folder || run('practise.ts', [folder], { PATH: process.env.PATH }) !== 0) process.exit(1);
  left = (await loadEntries(folder)).filter((e) => !isDone(e)).length;
} while (left);
console.log(`Done, for $${spentOn(await loadEntries(folder)).toFixed(2)}. The pilots are in ${folder}/final. To rate them: node pilots/run.ts ${folder}/final/*.js --rated`);
