#!/usr/bin/env node
// Asks each author of a run for its next version, and stops before the cap on what the whole run may cost.
// It has access to our accounts, and never runs what it is sent. See pilots/authors/README.md.
//
//   node pilots/authors/ask.ts <folder> --cap 5 --models claude-haiku-5.5 --pilots 1    # a new run
//   node pilots/authors/ask.ts <folder> --cap 5                                         # the next round

import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { brief } from './brief.ts';
import { CONTESTANTS, mostItCosts } from './contestants.ts';
import { authorOf, codeIn, isDone, loadEntries, saveEntry, spentOn, type Entry } from './entries.ts';
import { ask as askModel, Failed, type Ask } from './models.ts';

/** How many questions are out at once. */
const AT_ONCE = 6;

export interface Round { answered: number; /** What went wrong, for each pilot that has no answer. */ problems: string[] }

/** Add these pilots to a run, if they aren't in it yet. */
export async function enter(folder: string, ids: readonly string[], pilots: number): Promise<void> {
  await mkdir(folder, { recursive: true });
  const there = new Set((await loadEntries(folder)).map((e) => e.name)), first = await brief();
  for (const contestant of ids) for (let n = 1; n <= pilots; n++) {
    const name = `${contestant}-${n}`;
    if (!there.has(name)) await saveEntry(folder, { name, contestant, messages: [{ role: 'user', content: first }], rounds: [], asked: true, lost: 0 });
  }
}

/** One question to every author who has one waiting. Never spends more than `cap` dollars on the whole folder. */
export async function askAll(folder: string, cap: number, ask: Ask = askModel): Promise<Round> {
  const entries = await loadEntries(folder), waiting = entries.filter((e) => e.asked && !isDone(e)), problems: string[] = [];
  let answered = 0, promised = 0;
  const out = new Set<Promise<void>>();
  for (const e of waiting) {
    const most = mostItCosts(authorOf(e), e.messages), room = () => spentOn(entries) + promised + most <= cap;
    // (What is still out mostly costs less than it could, so there may be room later.)
    while (out.size >= AT_ONCE || (out.size && !room())) await Promise.race(out);
    if (!room()) { problems.push(`${e.name}: not asked, as it could cost $${most.toFixed(2)}, and $${spentOn(entries).toFixed(2)} of the $${cap} are spent`); continue; }
    promised += most;
    const one = question(folder, e, most, ask).then((problem) => { if (problem) problems.push(problem); else answered++; }).finally(() => { promised -= most; out.delete(one); });
    out.add(one);
  }
  await Promise.all(out);
  return { answered, problems };
}

async function question(folder: string, e: Entry, most: number, ask: Ask): Promise<string | null> {
  try {
    const { text, cut, message, dollars, written } = await ask(authorOf(e), e.messages);
    if (message) e.messages.push(message);
    e.rounds.push({ code: codeIn(text), cut, dollars, written });
    e.asked = false;
    await saveEntry(folder, e);
    return null;
  } catch (error) {
    if (!(error instanceof Failed)) throw error;
    if (error.charged) { e.lost += most; await saveEntry(folder, e); }
    return `${e.name}: ${error.message}`;
  }
}

if (import.meta.main) {
  const fail = (message: string): never => { console.error(message); process.exit(1); };
  const { values, positionals: [folder] } = parseArgs({ allowPositionals: true, options: { cap: { type: 'string' }, models: { type: 'string' }, pilots: { type: 'string', default: '1' } } });
  const cap = Number(values.cap), pilots = Number(values.pilots), ids = values.models?.split(',') ?? [];
  if (!folder) fail('Which folder does the run go in?');
  if (!(cap > 0)) fail('Say with --cap how many dollars the whole run may cost');
  if (!Number.isInteger(pilots) || pilots < 1) fail(`--pilots must be a whole number, 1 or more, not "${values.pilots}"`);
  for (const id of ids) if (!CONTESTANTS.some((c) => c.id === id)) fail(`No such model: ${id}. There are ${CONTESTANTS.map((c) => c.id).join(', ')}`);
  await enter(folder, ids, pilots);
  const { answered, problems } = await askAll(folder, cap);
  console.log(`${answered} answers, $${spentOn(await loadEntries(folder)).toFixed(2)} spent in all`);
  // (2: the run can go on with the others.)
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = answered ? 2 : 1; }
}
