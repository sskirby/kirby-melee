// The shared gauntlet leaderboard, as the game sees it: the list, and how sending a run to it goes. The service
// it asks is leaderboard/worker.ts. The game goes on as ever if that can't be reached.

import { SEASON, type Refusal, type SentRun, type ShownRun } from './sent-run.ts';
import { BALANCE } from './release.ts';
import { countEvent } from './telemetry.ts';

/** Where the service is: its name in leaderboard/wrangler.json, at the account's address. */
export const LEADERBOARD_URL = 'https://kirby-melee-leaderboard.sskirby-melee.workers.dev/runs';
/** How long to wait for an answer. */
const GIVE_UP_MS = 15_000;

/** How sending the run on screen goes: not sent, on its way, taken, or why it wasn't ('down': no answer that makes sense; 'nameless': there was no name to send it under). */
export type Sending = null | 'sending' | 'taken' | Refusal | 'down' | 'nameless';
const REFUSALS: readonly Refusal[] = ['too-often', 'not-a-run', 'name', 'sent-before', 'full'];

const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** The runs in the service's answer that this copy of the game can show (a newer service may say things differently). Throws if it holds no list. */
export function shownRuns(answer: unknown): ShownRun[] {
  const runs = (answer as { runs?: unknown } | null)?.runs;
  if (!Array.isArray(runs)) throw new Error('No list of runs');
  return runs.filter((r: Partial<ShownRun> | null) => r && typeof r.name === 'string' && typeof r.ship === 'string'
    && [r.id, r.points, r.won, r.of, r.repairs].every(whole) && Array.isArray(r.upgrades) && r.upgrades.every((id) => typeof id === 'string'))
    .map((r) => ({ ...r, balance: whole(r.balance) ? r.balance : null })) as ShownRun[];
}

export class Leaderboard {
  /** The best runs, best first. Null until they have been loaded once. */
  runs: readonly ShownRun[] | null = null;
  /** The balance version this copy of the game has: a run flown on an older one was another challenge. */
  balance = BALANCE;
  loading = false;
  /** The list couldn't be loaded the last time. (An older one may still be in `runs`.) */
  down = false;
  sending: Sending = null;
  /** Counts the runs flown: an answer about an earlier one says nothing about the one on screen. */
  private run = 0;
  /** Something here has changed. */
  private readonly changed: () => void;

  constructor(changed: () => void) { this.changed = changed; }

  /** Load the list, again if it is there already. */
  async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    await null; // the screen that asks is still being drawn
    this.changed();
    try {
      const res = await fetch(`${LEADERBOARD_URL}?season=${SEASON}`, { signal: AbortSignal.timeout(GIVE_UP_MS) });
      this.runs = shownRuns(await res.json());
      this.down = false;
    } catch { this.down = true; }
    this.loading = false;
    this.changed();
  }

  /** Another run begins, which has not been sent. */
  nextRun(): void {
    this.run++;
    this.sending = null;
  }

  /** Send a run, unless it is on its way or has been taken. Without a name, only say so. */
  async send(run: SentRun, name: string): Promise<void> {
    if (this.sending === 'sending' || this.sending === 'taken') return;
    const { run: which } = this;
    this.sending = name ? 'sending' : 'nameless';
    this.changed();
    if (!name) return;
    const outcome = await post(run, name);
    if (outcome === 'taken') countEvent('leaderboard/sent');
    if (which !== this.run) return;
    this.sending = outcome;
    this.changed();
  }
}

async function post(run: SentRun, name: string): Promise<Sending> {
  try {
    // (As plain text, which a browser sends to another site without asking it first.)
    const res = await fetch(LEADERBOARD_URL, { method: 'POST', body: JSON.stringify({ name, ...run }), signal: AbortSignal.timeout(GIVE_UP_MS) });
    const { taken, error } = await res.json() as { taken?: unknown; error?: unknown };
    return taken === true ? 'taken' : REFUSALS.find((r) => r === error) ?? 'down';
  } catch { return 'down'; }
}
