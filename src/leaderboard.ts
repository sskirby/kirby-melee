// The shared gauntlet leaderboard, as the game sees it: the list, and how sending a run to it goes. The service
// it asks is leaderboard/worker.ts. The game goes on as ever if that can't be reached: a run that was sent is
// kept (src/unsent-runs.ts) and tried again, on later visits too, until it has arrived.

import { SEASON, type Refusal, type SentRun, type ShownRun } from './sent-run.ts';
import { BALANCE, RELEASE } from './release.ts';
import { countEvent, reportError } from './telemetry.ts';
import { sameRun, UnsentRuns, type Over, type UnsentRun } from './unsent-runs.ts';

/** Where the service is: its name in leaderboard/wrangler.json, at the account's address. */
export const LEADERBOARD_URL = 'https://kirby-melee-leaderboard.sskirby-melee.workers.dev/runs';
/** How long to wait for an answer. */
const GIVE_UP_MS = 15_000;
/** How long to wait before going through the unsent runs again, by how often that was done since the last run was sent. */
const RETRY_MS = [10_000, 60_000, 60_000, 300_000];
/** The same after a refusal for sending too often: the service takes two runs a minute. */
const TOO_OFTEN_MS = 60_000;
/** The same once the page has opened, or the connection is back. */
const RESUME_MS = 3_000;
/** How long the player is told that runs are no longer stuck, in ms. */
const TOLD_MS = 6_000;
/** After this many failed tries, the player gets a button. */
export const TRIES_ALONE = 3;
/** The leaderboard refuses runs of a release that was replaced longer ago than this (OLD_RELEASE_DAYS, tools/leaderboard.ts). */
const TOO_OLD_MS = 7 * 24 * 60 * 60_000;

/** How sending the run on screen goes: not sent, on its way, taken, or why it wasn't ('down': no answer that makes sense; 'nameless': there was no name to send it under). */
export type Sending = null | 'sending' | Outcome | 'nameless';
type Outcome = 'taken' | Refusal | 'down';
/** After these, sending the same run once more changes nothing. */
const SETTLED: readonly Sending[] = ['taken', 'sent-before', 'not-a-run'];
/** After these, the run goes by itself later. */
export const goesLater = (sending: Sending): boolean => sending === 'down' || sending === 'full' || sending === 'too-often';
/** Is it the player's to send the run on screen? */
export const mayPress = (sending: Sending): boolean => !SETTLED.includes(sending) && !goesLater(sending);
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
  /** Runs were stuck and are no more, so the player is told how all of them stand, for a moment (`tell`). */
  unstuck = false;
  /** The player pressed that button, but the runs wait for a name and there was none. */
  nameless = false;
  /** Which release this page runs. */
  release = RELEASE;
  /** The runs on their way. */
  private readonly underWay = new Set<SentRun>();
  /** The unsent runs are being gone through. */
  private round: Promise<void> | null = null;
  /** Runs were stuck as that began: the button stays until it is done. */
  private wereStuck = false;
  /** How often that was done since the last run was sent. */
  private rounds = 0;
  /** The connection came back while they were. */
  private hurry = false;
  private timer?: ReturnType<typeof setTimeout>;
  private toldTimer?: ReturnType<typeof setTimeout>;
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
    this.nameless = false;
    this.tell(false);
  }

  /** Send the run on screen, unless it is on its way or has been taken. Without a name, only say so. */
  async send(run: SentRun, name: string): Promise<void> {
    if (this.sending === 'sending' || this.sending === 'taken') return;
    this.onScreen = run;
    this.sending = name ? 'sending' : 'nameless';
    const unsent = name && this.unsent.add(run, name); // (first of all: the page may close at any time)
    this.changed();
    if (!unsent) return;
    this.rounds = 0;
    const outcome = await this.deliver(unsent, false);
    this.retryIn(outcome === 'too-often' ? TOO_OFTEN_MS : undefined);
  }

  /** Runs that trying alone doesn't get sent: the player gets a button for all of them. */
  get stuck(): boolean { return this.wereStuck || this.unsent.waiting.some((u) => u.badName || u.tries >= TRIES_ALONE); }

  /** The page has opened, or the connection is back: try what is unsent soon. */
  resume(): void {
    this.unsent.read(); // (another tab may have left some)
    if (this.round) this.hurry = true;
    else this.retryIn(RESUME_MS);
  }

  /** Stop trying. */
  stop(): void { clearTimeout(this.timer); clearTimeout(this.toldTimer); }

  /** Say that runs are no longer stuck, for a moment, or no more. */
  private tell(unstuck: boolean): void {
    clearTimeout(this.toldTimer);
    this.unstuck = unstuck;
    if (unstuck) this.toldTimer = setTimeout(() => { this.unstuck = false; this.changed(); }, TOLD_MS);
  }

  /** The player asks for every unsent run to be sent now, those with a refused name under this one. */
  async resend(name: string): Promise<void> {
    if (this.resending) return;
    this.tell(false);
    this.nameless = !name && this.unsent.read().every((u) => u.over || u.badName);
    this.resending = !this.nameless;
    this.changed();
    if (this.nameless) return;
    await this.sendAll(name);
  }

  /** The player has read what became of the runs that are done with. */
  forgetOver(): void {
    this.unsent.forgetOver();
    this.tell(false);
    this.changed();
  }

  /** Go through the unsent runs again later, if there are any that this may help. */
  private retryIn(ms = RETRY_MS[Math.min(this.rounds, RETRY_MS.length - 1)]): void {
    clearTimeout(this.timer);
    if (this.round || !this.unsent.waiting.some((u) => !u.badName)) return; // (a round sees to the next one itself)
    this.timer = setTimeout(() => void this.sendAll(), ms);
  }

  /** Go through the unsent runs. `name`: the player asked for it, and is called this. */
  private async sendAll(name?: string): Promise<void> {
    while (this.round) await this.round;
    clearTimeout(this.timer);
    this.wereStuck = this.stuck;
    this.round = this.goThrough(name).then((tooOften) => {
      this.round = null;
      const { wereStuck } = this;
      this.wereStuck = false;
      if (wereStuck && !this.stuck) this.tell(true);
      if (name !== undefined) this.resending = false;
      this.changed();
      this.rounds++;
      this.retryIn(this.hurry ? RESUME_MS : tooOften ? TOO_OFTEN_MS : undefined);
      this.hurry = false;
    });
    await this.round;
  }

  /** One round. Was it cut short for sending too often? */
  private async goThrough(name?: string): Promise<boolean> {
    let sent = false;
    for (const { run } of this.unsent.read()) {
      const unsent = this.unsent.find(run); // (much may have happened to it while the others were sent)
      if (!unsent || unsent.over) continue;
      if (this.tooOld(unsent)) { this.end(run, 'old'); continue; }
      if (unsent.badName && !name) continue;
      // (Too often is no failure while others get through.)
      const outcome = await this.deliver(unsent.badName ? this.unsent.add(run, name!) : unsent, name === undefined, sent);
      if (outcome === 'taken') sent = true;
      if (outcome === 'too-often' || outcome === 'full') return outcome === 'too-often'; // so would the others be
    }
    // Another tab may have sent the one on screen.
    if (this.onScreen && goesLater(this.sending) && !this.unsent.find(this.onScreen)) { this.sending = 'sent-before'; this.changed(); }
    return false;
  }

  /** Was this run's release replaced so long ago that the leaderboard would refuse it? (If it was sent before this one was built, then it was replaced by that time, at the latest. Otherwise only the leaderboard knows: this page may be the old one.) */
  private tooOld({ run, at: sentAt }: UnsentRun): boolean {
    const { id, at } = this.release;
    return id !== 'dev' && id !== run.release && sentAt < at && Date.now() - at > TOO_OLD_MS;
  }

  /** Nothing more comes of a run, which the player has to be told, on another visit if need be. */
  private end(run: SentRun, over: Over): void {
    this.unsent.change(run, { over });
    this.changed();
  }

  /** Send an unsent run, and see what became of it. `alone`: nobody asked for it. `othersSent`: some have just been taken. */
  private async deliver({ run, name }: UnsentRun, alone: boolean, othersSent = false): Promise<Outcome | null> {
    if ([...this.underWay].some((r) => sameRun(r, run))) return null;
    this.underWay.add(run);
    let outcome = await post(run, name);
    this.underWay.delete(run);
    const now = this.unsent.find(run), onScreen = !!this.onScreen && sameRun(this.onScreen, run);
    if (outcome === 'name' && now && now.name !== name) outcome = 'down'; // it has another by now, which nobody refused
    if (outcome === 'taken') countEvent('leaderboard/sent');
    if (outcome === 'not-a-run') reportError(new Error('The leaderboard refused a run of this game'));
    // (The leaderboard counts from when the run's release was replaced, which this page doesn't know.)
    const late = !!now && now.run.release !== this.release.id && Date.now() - now.at > TOO_OLD_MS;
    if (outcome === 'not-a-run') this.end(run, 'refused');
    else if (outcome === 'taken' && late) this.end(run, 'late');
    else if (SETTLED.includes(outcome)) this.unsent.remove(run);
    else if (outcome === 'name') this.unsent.change(run, { badName: true });
    else if (now && alone && !(outcome === 'too-often' && othersSent)) {
      const tries = now.tries + 1;
      if (tries === TRIES_ALONE) reportError(new Error('A run can\'t be sent to the leaderboard'), { why: outcome });
      this.unsent.change(run, { tries });
    }
    if (onScreen) this.sending = outcome;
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
