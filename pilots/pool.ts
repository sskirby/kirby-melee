// Flies many bouts at once, a thread for each core. A pilot whose code never comes back (src/guest-pilot.ts says how that
// can be) is stopped with its thread and disqualified: the bouts it was in don't count for anybody.

import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { Bout, Entrant, Result } from './bouts.ts';
import type { Orders } from './bout-worker.ts';

/** A pilot that takes this long over one decision isn't coming back. The limit on its work stops the others within a tenth of a second or so. */
const PATIENCE = 10_000;

export interface Flown { results: Result[]; /** The names of those who hung. */ disqualified: string[] }

export async function flyAll(entrants: Entrant[], bouts: readonly Bout[], { threads = availableParallelism(), patience = PATIENCE } = {}): Promise<Flown> {
  const flown: Result[] = [], out = new Set<number>();
  let next = 0;
  const counts = (b: Bout) => !b.seats.some((n) => out.has(n));

  const lane = async (): Promise<void> => {
    while (next < bouts.length) await new Promise<void>((resolve, reject) => {
      const thinking = new Int32Array(new SharedArrayBuffer(8));
      const worker = new Worker(new URL('./bout-worker.ts', import.meta.url), { workerData: { entrants, thinking } satisfies Orders });
      let at = -1, seen = -1;
      const done = (error?: unknown) => { clearInterval(watch); void worker.terminate(); if (error) reject(error as Error); else resolve(); };
      const more = () => {
        while (next < bouts.length && !counts(bouts[next])) next++;
        if (next >= bouts.length) return done();
        at = next++;
        worker.postMessage(bouts[at]);
      };
      const watch = setInterval(() => {
        const seat = Atomics.load(thinking, 0), times = Atomics.load(thinking, 1);
        // Still at the thought it was at when we last looked.
        if (seat && times === seen) { out.add(bouts[at].seats[seat - 1]); done(); }
        seen = seat ? times : -1;
      }, patience);
      worker.on('message', (result: Result) => { flown[at] = result; more(); });
      worker.on('error', done);
      more();
    });
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(threads, bouts.length)) }, lane));
  return { results: bouts.flatMap((b, n) => (flown[n] && counts(b) ? [flown[n]] : [])), disqualified: [...out].map((n) => entrants[n].name) };
}
