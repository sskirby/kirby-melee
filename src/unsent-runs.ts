// The gauntlet runs that the player sent to the shared leaderboard and that haven't arrived yet, kept in this browser
// (localStorage) so that closing the page loses none. Leaderboard (src/leaderboard.ts) sends them.
//
// Another tab may send them too, so the list is read afresh before every change. If two tabs send the same
// run, the service takes it once.

import { cleanName } from './player-name.ts';
import { asSentRun, type SentRun } from './sent-run.ts';

const KEY = 'kirbyMelee.unsentRuns';

export interface UnsentRun {
  run: SentRun;
  /** What to send it under. */
  name: string;
  /** When the player sent it. */
  at: number;
  /** How often sending it without being asked has failed. */
  tries: number;
  /** The leaderboard refuses the name: it waits for another. */
  badName?: true;
}

/** Are these the same run? (As the service tells them apart.) */
export const sameRun = (a: SentRun, b: SentRun): boolean => a.seed === b.seed && a.ship === b.ship;

/** The runs in what was saved, without anything that makes no sense. */
export function parseUnsent(text: string | null): UnsentRun[] {
  let saved: unknown;
  try { saved = JSON.parse(text ?? '[]'); } catch { saved = null; }
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((s: Partial<Record<keyof UnsentRun, unknown>> | null) => {
    const run = asSentRun(s?.run), name = cleanName(s?.name), tries = Number.isSafeInteger(s?.tries) ? Math.max(0, s!.tries as number) : 0;
    return run && name && Number.isFinite(s!.at) ? [{ run, name, at: s!.at as number, tries, ...(s!.badName === true && { badName: true as const }) }] : [];
  });
}

export class UnsentRuns {
  /** The list as this page last knew it, longest waiting first. */
  all: readonly UnsentRun[] = [];
  /** It is in the browser's storage. If that is blocked or full, it lasts until the page closes. */
  private stored = true;

  constructor() { this.read(); }

  /** The list as it is now, with what other tabs did to it. */
  read(): readonly UnsentRun[] {
    if (this.stored) {
      try { this.all = parseUnsent(localStorage.getItem(KEY)); } catch { this.stored = false; }
    }
    return this.all;
  }

  /** Keep a run until it arrives. One that is there already gets this name. */
  add(run: SentRun, name: string): UnsentRun {
    const before = this.read().find((u) => sameRun(u.run, run));
    const unsent = { run, name, at: before?.at ?? Date.now(), tries: before?.tries ?? 0 };
    this.write(before ? this.all.map((u) => (u === before ? unsent : u)) : [...this.all, unsent]);
    return unsent;
  }

  /** Something about a run changed, if it is still there. */
  change(run: SentRun, to: (unsent: UnsentRun) => UnsentRun): void { this.write(this.read().map((u) => (sameRun(u.run, run) ? to(u) : u))); }

  remove(run: SentRun): void { this.write(this.read().filter((u) => !sameRun(u.run, run))); }

  private write(all: readonly UnsentRun[]): void {
    this.all = all;
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
      this.stored = true;
    } catch { this.stored = false; }
  }
}
