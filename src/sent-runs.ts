// The secrets of the gauntlet runs that were sent to the shared leaderboard from this browser, kept in it
// (localStorage). There are no accounts: whoever has a run's secret can delete it. The service only has a hash of it
// (leaderboard/worker.ts), and each run has a secret of its own, so none says that two runs are the same player's.

import { parseList, SavedList } from './saved-list.ts';
import { isSecret, type SentRun } from './sent-run.ts';

/** What tells a run apart from others, as the service does (sameRun, src/unsent-runs.ts), and its secret. */
export interface SecretOfRun { ship: string; seed: number; secret: string }

export const parseSecrets = (text: string | null): SecretOfRun[] =>
  (parseList(text) as (Partial<SecretOfRun> | null)[]).flatMap((s) => (typeof s?.ship === 'string' && Number.isSafeInteger(s.seed) && isSecret(s.secret) ? [{ ship: s.ship, seed: s.seed!, secret: s.secret }] : []));

const newSecret = (): string => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export class SentRuns extends SavedList<SecretOfRun> {
  constructor() { super('kirbyMelee.sentRuns', parseSecrets, (a, b) => a.secret === b.secret); }

  /** The secret to send a run with, kept from then on. The same each time: an earlier try may have arrived without our hearing of it. */
  secretOf({ ship, seed }: SentRun): SecretOfRun {
    const known = this.read().find((s) => s.ship === ship && s.seed === seed);
    if (known) return known;
    const made = { ship, seed, secret: newSecret() };
    this.write([...this.all, made]);
    return made;
  }

  /** Is this run's secret still kept? Not if another tab deleted the runs meanwhile. */
  has({ ship, seed }: Pick<SentRun, 'ship' | 'seed'>): boolean { return this.read().some((s) => s.ship === ship && s.seed === seed); }

  /** Nothing can be deleted with these, or not any more. */
  forget(secrets: readonly string[]): void {
    const gone = new Set(secrets);
    this.write(this.read().filter((s) => !gone.has(s.secret)));
  }
}
