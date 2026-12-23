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
  /**
   * Done with, and only here until the player has read what became of it: too old to be sent, refused for good, or sent
   * so late that it may not count any more.
   */
  over?: Over;
}
const OVER = ['old', 'refused', 'late'] as const;
export type Over = typeof OVER[number];

/** Are these the same run? (As the service tells them apart.) */
export const sameRun = (a: SentRun, b: SentRun): boolean => a.seed === b.seed && a.ship === b.ship;

/** The runs in what was saved, without anything that makes no sense. */
export function parseUnsent(text: string | null): UnsentRun[] {
  let saved: unknown;
  try { saved = JSON.parse(text ?? '[]'); } catch { saved = null; }
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((s: Partial<Record<keyof UnsentRun, unknown>> | null) => {
    const run = asSentRun(s?.run), name = cleanName(s?.name), tries = Number.isSafeInteger(s?.tries) ? Math.max(0, s!.tries as number) : 0;
    return run && name && Number.isFinite(s!.at) ? [{ run, name, at: s!.at as number, tries, ...(s!.badName === true && { badName: true as const }), ...(OVER.includes(s!.over as Over) && { over: s!.over as Over }) }] : [];
  });
}

export class UnsentRuns {
  /** The list as this page last knew it. */
  all: readonly UnsentRun[] = [];
  /** What the browser's storage, blocked or full, didn't take: it lasts until the page closes. */
  private loose: readonly UnsentRun[] = [];

  constructor() { this.read(); }

  /** Are they all kept for the next visit? */
  get kept(): boolean { return !this.loose.length; }

  /** Those that are still to be sent. */
  get waiting(): readonly UnsentRun[] { return this.all.filter((u) => !u.over); }

  /** The list as it is now, with what other tabs did to it. */
  read(): readonly UnsentRun[] {
    let stored: UnsentRun[] = [];
    try { stored = parseUnsent(localStorage.getItem(KEY)); } catch { /* blocked */ }
    return this.all = [...stored.filter((s) => !this.loose.some((l) => sameRun(l.run, s.run))), ...this.loose];
  }

  /** This run as it is now, unless it is gone. */
  find(run: SentRun): UnsentRun | undefined { return this.read().find((u) => sameRun(u.run, run)); }

  /** Keep a run until it arrives. One that is there already gets this name. */
  add(run: SentRun, name: string): UnsentRun {
    const before = this.find(run), unsent = { run, name, at: before?.at ?? Date.now(), tries: before?.tries ?? 0 };
    this.write(before ? this.all.map((u) => (u === before ? unsent : u)) : [...this.all, unsent]);
    return unsent;
  }

  /** Something about a run changed, if it is still there. */
  change(run: SentRun, to: Partial<UnsentRun>): void { this.write(this.read().map((u) => (sameRun(u.run, run) ? { ...u, ...to } : u))); }

  remove(run: SentRun): void { this.write(this.read().filter((u) => !sameRun(u.run, run))); }

  /** The player has read what became of the runs that are done with. */
  forgetOver(): void { this.write(this.read().filter((u) => !u.over)); }

  private write(all: readonly UnsentRun[]): void {
    this.all = all;
    try {
      if (all.length) localStorage.setItem(KEY, JSON.stringify(all));
      else localStorage.removeItem(KEY); // (which even a full storage does)
      this.loose = [];
    } catch { this.loose = all; }
  }
}
