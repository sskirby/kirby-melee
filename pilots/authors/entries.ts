// The folder of a run: for each pilot the whole talk with its author, and the code of each round. It is all that the two
// halves of a run share (pilots/authors/ask.ts and practise.ts), so they can run on different machines, and a run that
// stopped goes on where it was.

import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTESTANTS, ROUNDS, type Contestant } from './contestants.ts';
import type { Answer } from './models.ts';

/** One round: what its author answered with. */
export interface Round { code: string | null; cut: Answer['cut']; dollars: number; written: number }

export interface Entry {
  /** The pilot's name: that of its author, and which of the author's pilots it is. */
  name: string;
  contestant: string;
  /** The talk, in the form its author's service wants it. It only ever grows. */
  messages: unknown[];
  rounds: Round[];
  /** The last answer has been tried out, and the talk ends with a question. */
  asked: boolean;
  /** What failed questions may have cost. */
  lost: number;
}

export const authorOf = (e: Entry): Contestant => {
  const c = CONTESTANTS.find(({ id }) => id === e.contestant);
  if (!c) throw new Error(`${e.name}: no such model: ${e.contestant}`);
  return c;
};

/** The code that counts: the last there is. */
export const codeOf = (e: Entry): string | null => e.rounds.findLast((r) => r.code !== null)?.code ?? null;
export const isDone = (e: Entry): boolean => e.rounds.length >= ROUNDS;
export const spentOn = (entries: readonly Entry[]): number => entries.reduce((t, e) => t + e.lost + e.rounds.reduce((d, r) => d + r.dollars, 0), 0);

export async function loadEntries(folder: string): Promise<Entry[]> {
  const files = (await readdir(folder)).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(folder, f), 'utf8')) as Entry));
}

export async function saveEntry(folder: string, e: Entry): Promise<void> {
  const code = path.join(folder, 'code'), final = path.join(folder, 'final');
  await Promise.all([code, final].map((d) => mkdir(d, { recursive: true })));
  // (Written beside it first: a run stopped halfway through writing would lose a talk that was paid for.)
  const file = path.join(folder, `${e.name}.json`);
  await writeFile(`${file}.new`, JSON.stringify(e, null, 1));
  await rename(`${file}.new`, file);
  const last = e.rounds.at(-1)?.code, now = codeOf(e);
  if (last) await writeFile(path.join(code, `${e.name}-round-${e.rounds.length}.js`), last);
  if (now && isDone(e)) await writeFile(path.join(final, `${e.name}.js`), now);
}

/** The program in an answer: the last block of code that has a `think` in it. */
export function codeIn(answer: string): string | null {
  const blocks = [...answer.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map(([, code]) => code);
  return blocks.findLast((code) => /\bthink\b/.test(code)) ?? null;
}
