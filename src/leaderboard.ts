// The shared gauntlet leaderboard, as the game sees it: the list, and how sending a run to it goes. The service
// it asks is leaderboard/worker.ts. The game goes on as ever if that can't be reached: a run that was sent is
// kept (src/unsent-runs.ts) and tried again, on later visits too, until it has arrived.

import { SEASON, type Refusal, type SentRun, type ShownRun } from './sent-run.ts';
import { BALANCE, RELEASE } from './release.ts';
import { countEvent, reportError } from './telemetry.ts';
import { sameRun, UnsentRuns, type UnsentRun } from './unsent-runs.ts';

/** Where the service is: its name in leaderboard/wrangler.json, at the account's address. */
export const LEADERBOARD_URL = 'https://kirby-melee-leaderboard.sskirby-melee.workers.dev/runs';
/** How long to wait for an answer. */
const GIVE_UP_MS = 15_000;
/** How long to wait before trying the unsent runs again, by how often that has failed. (The service takes two runs a minute.) */
const RETRY_MS = [10_000, 60_000, 60_000, 300_000];
/** The same once the page has opened, or the connection is back. */
const RESUME_MS = 3_000;
/** After this many failed tries, the player gets a button. */
const TRIES_ALONE = 3;
/** The leaderboard refuses runs of a release that was replaced longer ago than this (OLD_RELEASE_DAYS, tools/leaderboard.ts). */
const TOO_OLD_MS = 7 * 24 * 60 * 60_000;

/** How sending the run on screen goes: not sent, on its way, taken, or why it wasn't ('down': no answer that makes sense; 'nameless': there was no name to send it under). */
export type Sending = null | 'sending' | Outcome | 'nameless';
type Outcome = 'taken' | Refusal | 'down';
/** After these, sending the same run once more changes nothing. */
export const SETTLED: readonly Sending[] = ['taken', 'sent-before', 'not-a-run'];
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
  /** The run that `sending` is about: an answer about an earlier one says nothing about the one on screen. */
  private onScreen: SentRun | null = null;
  readonly unsent = new UnsentRuns();
  /** The unsent runs are being sent because the player pressed the button for it. */
  resending = false;
  /** The button got them all sent. */
  resent = false;
  /** How many runs this page gave up on, as the leaderboard doesn't take them any more. */
  lapsed = 0;
  /** Which release this page runs. */
  release = RELEASE;
  /** The runs on their way. */
  private readonly underWay = new Set<SentRun>();
  /** The unsent runs are being gone through. */
  private round: Promise<void> | null = null;
  private timer?: ReturnType<typeof setTimeout>;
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
    this.onScreen = this.sending = null;
    this.resent = false;
  }

  /** Send the run on screen, unless it is on its way or has been taken. Without a name, only say so. */
  async send(run: SentRun, name: string): Promise<void> {
    if (this.sending === 'sending' || this.sending === 'taken') return;
    this.onScreen = run;
    this.sending = name ? 'sending' : 'nameless';
    const unsent = name && this.unsent.add(run, name); // (first of all: the page may close at any time)
    this.changed();
    if (!unsent) return;
    await this.deliver(unsent, false);
    this.retryIn();
  }

  /** Runs that trying alone doesn't get sent: the player gets a button for all of them. */
  get stuck(): boolean { return this.unsent.all.some((u) => u.badName || u.tries >= TRIES_ALONE); }

  /** The page has opened, or the connection is back: try what is unsent soon. */
  resume(): void { this.retryIn(RESUME_MS); }

  /** Stop trying. */
  stop(): void { clearTimeout(this.timer); }

  /** The player asks for every unsent run to be sent now, those with a refused name under this one. */
  async resend(name: string): Promise<void> {
    if (this.resending) return;
    this.resending = true;
    this.resent = false;
    this.changed();
    await this.sendAll(name);
    this.resending = false;
    this.resent = !this.unsent.read().length && !this.lapsed;
    this.changed();
  }

  /** Try the unsent runs again later, if there are any that this may help. */
  private retryIn(ms?: number): void {
    clearTimeout(this.timer);
    const waiting = this.unsent.all.filter((u) => !u.badName);
    if (!waiting.length || this.round) return; // (a round sees to the next one itself)
    const tries = Math.min(...waiting.map((u) => u.tries));
    this.timer = setTimeout(() => { if (!this.round) void this.sendAll(); }, ms ?? RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
  }

  /** Go through the unsent runs. `name`: the player asked for it, and is called this. */
  private async sendAll(name?: string): Promise<void> {
    while (this.round) await this.round;
    this.round = this.goThrough(name);
    await this.round;
    this.round = null;
    this.retryIn();
  }

  private async goThrough(name?: string): Promise<void> {
    for (const unsent of this.unsent.read()) {
      if (this.tooOld(unsent)) { this.unsent.remove(unsent.run); this.lapsed++; this.changed(); continue; }
      if (unsent.badName && !name) continue;
      const outcome = await this.deliver(unsent.badName ? this.unsent.add(unsent.run, name!) : unsent, name === undefined);
      if (outcome === 'too-often' || outcome === 'full') break; // so would the others be
    }
  }

  /** Was this run's release replaced so long ago that the leaderboard would refuse it? (If it was sent before this one was built, then it was replaced by that time, at the latest. Otherwise only the leaderboard knows: this page may be the old one.) */
  private tooOld({ run, at: sentAt }: UnsentRun): boolean {
    const { id, at } = this.release;
    return id !== 'dev' && id !== run.release && sentAt < at && Date.now() - at > TOO_OLD_MS;
  }

  /** Send an unsent run, and see what became of it. `alone`: nobody asked for it. */
  private async deliver({ run, name, tries }: UnsentRun, alone: boolean): Promise<Outcome | null> {
    if ([...this.underWay].some((r) => sameRun(r, run))) return null;
    this.underWay.add(run);
    const outcome = await post(run, name);
    this.underWay.delete(run);
    if (outcome === 'taken') countEvent('leaderboard/sent');
    if (outcome === 'not-a-run') reportError(new Error('The leaderboard refused a run of this game'));
    else if (alone && !SETTLED.includes(outcome) && outcome !== 'name' && tries + 1 === TRIES_ALONE) reportError(new Error('A run can\'t be sent to the leaderboard'), { why: outcome });
    if (SETTLED.includes(outcome)) this.unsent.remove(run);
    else this.unsent.change(run, ({ badName, ...u }) => (outcome === 'name' ? { ...u, badName: true } : { ...u, tries: u.tries + (alone ? 1 : 0) }));
    if (this.onScreen && sameRun(this.onScreen, run)) this.sending = outcome;
    this.changed();
    return outcome;
  }
}

async function post(run: SentRun, name: string): Promise<Outcome> {
  try {
    // (As plain text, which a browser sends to another site without asking it first.)
    const res = await fetch(LEADERBOARD_URL, { method: 'POST', body: JSON.stringify({ name, ...run }), signal: AbortSignal.timeout(GIVE_UP_MS) });
    const { taken, error } = await res.json() as { taken?: unknown; error?: unknown };
    return taken === true ? 'taken' : REFUSALS.find((r) => r === error) ?? 'down';
  } catch { return 'down'; }
}
