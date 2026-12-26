#!/usr/bin/env node
// Flies the newest version of each pilot of a run against the computer pilots, and writes to its author how it went.
// It runs code we don't trust, so it needs no access to anything, and shouldn't have any. See pilots/authors/README.md.
//
//   node pilots/authors/practise.ts <folder>

import { COMPUTERS, PRACTICE_SHIPS, schedule } from '../bouts.ts';
import { flyAll } from '../pool.ts';
import { report } from './brief.ts';
import { PRACTICE_ARENAS } from './contestants.ts';
import { codeOf, isDone, loadEntries, saveEntry } from './entries.ts';

/** Every round has arenas of its own, the same for everybody. */
const FIRST_SEED = 100_000, SEEDS_A_ROUND = 1000;

export async function practise(folder: string, arenas = PRACTICE_ARENAS): Promise<number> {
  const all = await loadEntries(folder), due = all.filter((e) => !e.asked && !isDone(e));
  // (Again, in case the one that asked died just before it wrote the pilots that count.)
  for (const e of all.filter(isDone)) await saveEntry(folder, e);
  // Rounds apart, as those who missed one are behind.
  for (const [round, entries] of Map.groupBy(due, (e) => e.rounds.length)) {
    const flying = entries.flatMap((e) => { const code = codeOf(e); return code === null ? [] : [{ name: e.name, code }]; });
    const everybody = [...flying, ...COMPUTERS], guest = (n: number) => n < flying.length;
    const bouts = schedule(everybody.length, PRACTICE_SHIPS, arenas, FIRST_SEED + SEEDS_A_ROUND * round).filter(({ seats: [a, b] }) => guest(a) !== guest(b));
    const { results, disqualified } = await flyAll(everybody, bouts);
    for (const e of entries) {
      const me = flying.findIndex((f) => f.name === e.name), mine = results.filter((r) => r.seats.includes(me));
      e.messages.push({ role: 'user', content: report(e.rounds.at(-1)!, round, mine, me, (n) => everybody[n].name, disqualified.includes(me)) });
      e.asked = true;
      await saveEntry(folder, e);
    }
  }
  return due.length;
}

if (import.meta.main) {
  const [folder] = process.argv.slice(2);
  if (!folder) { console.error('Which folder is the run in?'); process.exit(1); }
  console.log(`${await practise(folder)} pilots tried out`);
}
