// Visitor counts (GoatCounter), error reports and speed (Sentry) from the live
// site. Neither sets cookies or collects names or addresses: GoatCounter counts
// a page view or an event by path, and Sentry gets the error, the browser and
// the stack trace.
//
// Only the copy at sskirby.github.io reports, so local servers, branch
// previews and the browser tests stay out of the numbers. ?telemetry in the
// address turns reporting on anywhere (to try it), ?notelemetry turns it off.
//
// The build stamps the commit it was made from (GITHUB_SHA in CI, see
// vite.config.ts) as Sentry's release, so an error names the version it came
// from. Source maps ship with the site, which Sentry reads to show the
// TypeScript lines in a stack trace.
//
// Sentry's library is loaded after the menu is up, in its own file, so it
// costs the first paint nothing; errors thrown before it arrives are kept and
// sent once it has.

/** GoatCounter's counting address for this site (https://<code>.goatcounter.com/count). */
const GOATCOUNTER = 'https://kirby-melee.goatcounter.com/count';
/** Where Sentry sends reports. Public by design: it only lets a page send events, not read them. */
const SENTRY_DSN = 'https://1d350dc6dd422f2d404684c8e31017c0@o4512629913550848.ingest.us.sentry.io/4512629979807744';
declare const __RELEASE__: string;

/** The live site: the only host that reports unless ?telemetry says otherwise. */
const LIVE_HOST = 'sskirby.github.io';

/** Whether this page reports at all. */
export function telemetryOn(loc: { hostname: string; search: string } = location, automated = navigator.webdriver): boolean {
  const q = new URLSearchParams(loc.search);
  if (q.has('notelemetry')) return false;
  if (q.has('telemetry')) return true;
  return loc.hostname === LIVE_HOST && !automated;
}

const on = typeof location !== 'undefined' && telemetryOn();

type Sentry = typeof import('@sentry/browser');
let sentry: Sentry | null = null;
/** Errors thrown before Sentry loaded, sent once it has. */
const early: { err: unknown; tags?: Record<string, string> }[] = [];

// An error before Sentry has loaded is kept, and loads it at once: the game
// may never reach the point where it would load it otherwise.
function keepEarly(e: ErrorEvent) { keep(e.error ?? e.message); }
function keepEarlyRejection(e: PromiseRejectionEvent) { keep(e.reason); }
function keep(err: unknown, tags?: Record<string, string>) { early.push({ err, tags }); void loadErrorReporting(); }

/** Start reporting: count the page view now; Sentry loads when the menu is up (loadErrorReporting) or at the first error. */
export function startTelemetry(): void {
  if (!on) return;
  pageView();
  if (!SENTRY_DSN) return;
  window.addEventListener('error', keepEarly);
  window.addEventListener('unhandledrejection', keepEarlyRejection);
}

/** The draw quality this device gets: the same rule as drawSettings in render.ts. */
function deviceQuality(): string {
  return new URLSearchParams(location.search).get('quality') ?? (matchMedia('(pointer: coarse)').matches ? 'low' : 'high');
}

let loading: Promise<void> | null = null;

/** Load Sentry (call once the menu is showing; an early error calls it sooner). Its own handlers take over from ours. */
export function loadErrorReporting(): Promise<void> {
  if (!on || !SENTRY_DSN) return Promise.resolve();
  loading ??= loadSentry();
  return loading;
}

async function loadSentry(): Promise<void> {
  try {
    const s = await import('@sentry/browser');
    s.init({
      dsn: SENTRY_DSN,
      release: typeof __RELEASE__ === 'string' ? __RELEASE__ : undefined,
      environment: location.hostname === LIVE_HOST ? 'production' : 'dev',
      integrations: [s.browserTracingIntegration()],
      tracesSampleRate: 1, // a small game: keep every page load and match
      dataCollection: { userInfo: false }, // no IP addresses: reports say what broke, not who hit it
      // Nor which game: an invite link's room code (?join=) stays out of reports.
      beforeSend: (event) => withoutInviteCodes(event),
      beforeSendTransaction: (event) => withoutInviteCodes(event),
      beforeBreadcrumb: (crumb) => withoutInviteCodes(crumb),
    });
    s.setTag('quality', deviceQuality());
    s.setTag('touch', matchMedia('(pointer: coarse)').matches ? 'yes' : 'no');
    sentry = s;
  } catch (err) {
    console.warn('Error reporting did not load', err);
    return;
  } finally {
    window.removeEventListener('error', keepEarly);
    window.removeEventListener('unhandledrejection', keepEarlyRejection);
  }
  for (const { err, tags } of early.splice(0)) sentry.captureException(err, { tags });
}

/** An address with any invite code (?join=CODE) taken out. */
export function withoutInviteCode(url: string): string {
  return url.replace(/([?&])join=[^&#]*&?/g, '$1').replace(/[?&](#|$)/, '$1');
}

/** A Sentry event or breadcrumb with invite codes taken out of every address in it (page address, navigation, requests). */
function withoutInviteCodes<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value), (_k, v: unknown) => (typeof v === 'string' && v.includes('join=') ? withoutInviteCode(v) : v)) as T;
  } catch {
    return value; // not plain data (nothing Sentry builds itself): leave it
  }
}

/** Report an error the game caught itself (and so the global handlers never see). */
export function reportError(err: unknown, context: Record<string, string> = {}): void {
  if (!on) return;
  if (sentry) sentry.captureException(err, { tags: context });
  else if (SENTRY_DSN) keep(err, context);
}

/** Count a page view (GoatCounter). */
function pageView(): void {
  send({ p: location.pathname, t: document.title, r: document.referrer });
}

/** Count something that happened, by name: shows up as an event in GoatCounter ("match/duel", "match/online"...). */
export function countEvent(name: string): void {
  if (!on) return;
  send({ p: name, t: name, e: 'true' });
}

function send(params: Record<string, string>): void {
  const q = new URLSearchParams({
    ...params,
    s: `${screen.width},${screen.height},${devicePixelRatio}`,
    rnd: Math.random().toString(36).slice(2),
  });
  // An image request, as GoatCounter's own script makes: no script to load, works with any CORS setup.
  const img = new Image();
  img.referrerPolicy = 'no-referrer-when-downgrade';
  img.src = `${GOATCOUNTER}?${q}`;
}

/**
 * How smoothly one match drew: frames, playing time and the frames that took
 * too long. Time with the tab hidden or the game paused is left out (the
 * browser stops drawing a hidden tab, which would look like one huge stall).
 */
export class MatchStats {
  readonly started = Date.now();
  frames = 0;
  /** Seconds of play that were drawn. */
  seconds = 0;
  /** Frames that took over 1/30 s: what a player sees as stutter. */
  slow = 0;
  /** The longest frame, in milliseconds. */
  worst = 0;

  /** What was played: mode, ships, online or not, draw quality. */
  readonly info: Record<string, string>;

  constructor(info: Record<string, string>) { this.info = info; }

  /** One drawn frame of play that took `ms` milliseconds. */
  frame(ms: number): void {
    if (ms <= 0 || ms > 1000) return; // a hidden tab or a pause, not a frame
    this.frames++;
    this.seconds += ms / 1000;
    if (ms > 1000 / 30) this.slow++;
    this.worst = Math.max(this.worst, ms);
  }

  get fps(): number { return this.seconds ? this.frames / this.seconds : 0; }
  get slowShare(): number { return this.frames ? this.slow / this.frames : 0; }
}

/** One duel that was fought to the end (a team battle has one per ship lost). Player order: ships[0] is player 1's. */
export interface DuelReport {
  ships: string[];
  /** Crew at the start and at the end, as a percentage of the ship's normal crew (0 = destroyed; a ship that steals crew can pass 100). */
  crewStart: number[];
  crewEnd: number[];
  /** The winning player (0 or 1), or -1 when both died. */
  winner: number;
  seconds: number;
  /** Who flew each ship: human or ai. */
  pilots: string[];
  /** What was played: mode, players, quality (as MatchStats.info). */
  info: Record<string, string>;
}

/**
 * A duel ended: send it to Sentry as a log line ("duel <ship> vs <ship>")
 * whose attributes hold the ships, their crew at start and end and the
 * winner. Explore -> Logs can count wins per ship or average the crew left.
 */
export function reportDuel(d: DuelReport): void {
  if (!on || !sentry) return;
  const [a, b] = d.ships;
  sentry.logger.info(`duel ${a} vs ${b}`, {
    ...d.info,
    ship_1: a,
    ship_2: b,
    crew_start_1: d.crewStart[0],
    crew_start_2: d.crewStart[1],
    crew_end_1: d.crewEnd[0],
    crew_end_2: d.crewEnd[1],
    pilot_1: d.pilots[0],
    pilot_2: d.pilots[1],
    winner: d.winner < 0 ? 'draw' : d.ships[d.winner],
    loser: d.winner < 0 ? 'draw' : d.ships[1 - d.winner],
    winner_player: d.winner < 0 ? 'draw' : String(d.winner + 1),
    winner_crew_left: d.winner < 0 ? 0 : d.crewEnd[d.winner],
    winner_pilot: d.winner < 0 ? 'draw' : d.pilots[d.winner],
    duel_seconds: Math.round(d.seconds),
  });
}

/**
 * A match ended (`how`: finished or quit): send how well it drew to Sentry,
 * as metrics (match.fps, match.slow_frame_share, match.worst_frame_ms: chart
 * them by quality, mode or players) and as a "match" span in the traces.
 */
export function reportMatch(stats: MatchStats, how: 'finished' | 'quit'): void {
  if (!on || !sentry || stats.frames < 30) return;
  const attributes = { ...stats.info, how };
  sentry.metrics.distribution('match.fps', stats.fps, { attributes });
  sentry.metrics.distribution('match.slow_frame_share', stats.slowShare, { unit: 'ratio', attributes });
  sentry.metrics.distribution('match.worst_frame_ms', stats.worst, { unit: 'millisecond', attributes });
  sentry.metrics.distribution('match.play_seconds', stats.seconds, { unit: 'second', attributes });
  const span = sentry.startInactiveSpan({
    name: `match ${stats.info.mode ?? ''}`.trim(),
    op: 'game.match',
    startTime: stats.started / 1000,
    forceTransaction: true,
    attributes: {
      ...attributes,
      fps: Math.round(stats.fps * 10) / 10,
      slow_frame_share: Math.round(stats.slowShare * 1000) / 1000,
      worst_frame_ms: Math.round(stats.worst),
      play_seconds: Math.round(stats.seconds),
    },
  });
  span.end();
}
