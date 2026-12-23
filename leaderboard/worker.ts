// The shared gauntlet leaderboard's service, a Cloudflare Worker with a D1 database (README.md says how it all fits together).
//
//   GET  /runs?season=1   the best runs of a season that have been checked, and the best on its newest balance version
//   POST /runs            a finished run ({ name, secret, ...SentRun }), which nobody sees until its replay came to the same points
//   POST /runs/delete     { secrets }: erases the runs that were sent with these, and says which those were ({ deleted: ids })
//
// Cloudflare refuses a Worker that exports anything but its default (types are fine).
//
// It never plays a run: the free plan gives a request 10 ms. A GitHub job does (tools/leaderboard.ts), which this starts
// when a run comes in and no other new one was waiting. That job reads and writes the database itself, so there is nothing here that anyone could use to get a run on the list unchecked.

import { asSentRun, isSecret, LISTED, MAX_DELETED, MAX_KEYS_LENGTH, SEASON, type Refusal, type ShownRun } from '../src/sent-run.ts';
import { ERASE } from './erase.ts';
import { nameToShow } from './names.ts';
import { report } from './report.ts';
import { senderOf } from './sender.ts';

/** The parts of Cloudflare's D1 that this uses. */
export interface Database {
  prepare(sql: string): Statement;
}
interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}
export interface Env {
  DB: Database;
  /** Counts what each address sent in the last minute (wrangler.json). */
  SENDING: { limit(by: { key: string }): Promise<{ success: boolean }> };
  /** The same for who asks to delete runs, so that someone who just sent two can delete them at once. */
  DELETING: Env['SENDING'];
  /** A token of GitHub's that may start the repository's workflows. Without one, runs wait for GitHub's own timer, which can be hours late. */
  GITHUB_TOKEN?: string;
}
/** What Cloudflare lets a Worker do besides answering: work on after the answer has gone. */
interface Context { waitUntil(work: Promise<unknown>): void }

/** How many runs may wait to be checked, so that nobody can fill the database, or keep the job busy for days. */
const MAX_WAITING = 500;
/** More than any run takes with its name around it. */
const MAX_BODY = MAX_KEYS_LENGTH + 2000;

const answer = (status: number, body: unknown, cache = 'no-store') => new Response(JSON.stringify(body), {
  status,
  // (Any page may ask: there is nothing here that only some may see.)
  headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': cache },
});
const refuse = (status: number, error: Refusal) => answer(status, { error });

/** How long a list is given out again without asking the database, which may read only so many rows a day. */
const LIST_MS = 60_000;
/** The lists asked for lately, for as long as Cloudflare keeps this Worker running. */
const lists = new WeakMap<Database, Map<number, { at: number; runs: ShownRun[] }>>();

async function list(env: Env, season: number): Promise<Response> {
  let known = lists.get(env.DB);
  if (!known) lists.set(env.DB, known = new Map());
  let latest = known.get(season);
  if (!latest || Date.now() - latest.at >= LIST_MS) known.set(season, latest = { at: Date.now(), runs: await best(env, season) });
  return answer(200, { runs: latest.runs }, 'public, max-age=60');
}

async function best(env: Env, season: number): Promise<ShownRun[]> {
  const shown = `FROM runs WHERE status = 'shown' AND season = ?`;
  const top = async (which: string, ...values: number[]) => (await env.DB.prepare(
    `SELECT id, name, ship, points, won, of, upgrades, repairs, sent_at AS at, balance ${shown} ${which} ORDER BY points DESC, id LIMIT ${LISTED}`,
  ).bind(season, ...values).all<Omit<ShownRun, 'upgrades'> & { upgrades: string }>()).results;
  // (Two lists: runs flown on older versions may fill the first, and the game can show the newest version's alone.)
  const rows = [...await top(''), ...await top(`AND balance = (SELECT MAX(balance) ${shown})`, season)];
  return [...new Map(rows.map((r) => [r.id, { ...r, upgrades: JSON.parse(r.upgrades) as string[] }])).values()]
    .sort((a, b) => b.points - a.points || a.id - b.id);
}

/** The body as text, or null if it is longer than any run. (Its length may be missing or a lie, so it is counted on the way.) */
async function bodyOf(request: Request): Promise<string | null> {
  const decoder = new TextDecoder();
  let text = '', size = 0;
  if (!request.body) return text;
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text;
}

/** What was sent, or null if that is too long or no JSON. */
async function jsonOf(request: Request): Promise<unknown> {
  try { return JSON.parse(await bodyOf(request) ?? 'null'); } catch { return null; }
}

const HOUR_MS = 60 * 60_000;
/** How far apart the timer's ticks are. */
const TICK_MS = 5 * 60_000;

/** The workflow that checks runs. */
const CHECK = 'https://api.github.com/repos/sskirby/kirby-melee/actions/workflows/leaderboard-check.yml';

/**
 * Have the waiting runs checked now, unless a check is on its way or at work. Not after one that failed either, until
 * it is `time` to try again, or each run sent would start another while something is wrong. (If two ask at the same moment, GitHub
 * still runs one at a time: `concurrency` in the workflow.)
 */
async function startCheck({ GITHUB_TOKEN }: Env, time: boolean): Promise<void> {
  if (!GITHUB_TOKEN) return;
  // (GitHub answers nobody who doesn't say who they are.)
  const headers = { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'kirby-melee-leaderboard' };
  const latest = await fetch(`${CHECK}/runs?per_page=1`, { headers });
  if (latest.ok) {
    const { workflow_runs: [run] } = await latest.json() as { workflow_runs: { status: string; conclusion: string | null }[] };
    if (run && (run.status !== 'completed' || (run.conclusion !== 'success' && !time))) return;
  }
  const res = await fetch(`${CHECK}/dispatches`, { method: 'POST', headers, body: JSON.stringify({ ref: 'main' }) });
  if (res.ok) return;
  console.error(`GitHub did not start the check: ${res.status}`); // (in the Worker's log; the timer below asks again)
  if (time) await report('check-not-started', `GitHub does not start the leaderboard's check: ${res.status}`);
}

/** How many runs wait, how many of them may be checked now, and the first of those that no check has taken yet. */
const waiting = async (env: Env, now: number) => (await env.DB.prepare(`SELECT COUNT(*) AS n, COUNT(CASE WHEN retry_at <= ?1 THEN 1 END) AS ready, MIN(CASE WHEN taken = 0 AND retry_at <= ?1 THEN id END) AS first FROM runs WHERE status = 'unchecked'`)
  .bind(now).first<{ n: number; ready: number; first: number | null }>())!;

/** What is kept of a run's secret: enough to know it again, and no help to anyone who sees the database. */
async function hashOf(secret: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const senderIn = (request: Request) => ({ key: senderOf(request.headers.get('cf-connecting-ip') ?? '') });

async function take(request: Request, env: Env, context: Context): Promise<Response> {
  // (Cloudflare sets this header. The address is only counted, never kept.)
  const { success } = await env.SENDING.limit(senderIn(request));
  if (!success) return refuse(429, 'too-often');
  const sent = await jsonOf(request);
  const run = asSentRun(sent);
  if (!run) return refuse(400, 'not-a-run');
  const { name: typed, secret } = sent as { name?: unknown; secret?: unknown }, name = nameToShow(typed);
  if (!name) return refuse(400, 'name');
  const picks = JSON.stringify(run.picks);
  const hash = isSecret(secret) ? await hashOf(secret) : null;
  // (`deletable`: the player can delete it with this secret. Not a run that somebody else sent, or that came without one.)
  const stored = await env.DB.prepare(
    `INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at, secret_hash) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM runs WHERE status = 'unchecked') < ${MAX_WAITING} ON CONFLICT DO NOTHING RETURNING id`,
  ).bind(name, run.release, run.ship, run.seed, picks, run.keys, run.points, Date.now(), hash).first<{ id: number }>();
  if (!stored) {
    const before = await env.DB.prepare(
      `SELECT status IN ('unchecked', 'shown') AND name = ? AND release = ? AND picks = ? AND keys = ? AND points = ? AS same, secret_hash = ? AS theirs FROM runs WHERE seed = ? AND ship = ?`,
    ).bind(name, run.release, picks, run.keys, run.points, hash, run.seed, run.ship).first<{ same: number; theirs: number | null }>();
    if (!before) return refuse(503, 'full');
    // The answer to the first time may have got lost, so the same run once more gets the same answer.
    const deletable = !!before.theirs;
    return before.same ? answer(202, { taken: true, deletable }) : answer(409, { error: 'sent-before' satisfies Refusal, deletable });
  }
  // (Only the first in line asks, so a flood of runs asks once. The timer below sees to any that its check doesn't take.)
  if ((await waiting(env, Date.now())).first === stored.id) context.waitUntil(startCheck(env, false));
  return answer(202, { taken: true, deletable: !!hash });
}

/** Erase the runs that were sent with these secrets, whatever came of them. Those that no run has don't matter. */
async function erase(request: Request, env: Env): Promise<Response> {
  if (!(await env.DELETING.limit(senderIn(request))).success) return refuse(429, 'too-often');
  const secrets = ((await jsonOf(request)) as { secrets?: unknown } | null)?.secrets;
  if (!Array.isArray(secrets) || secrets.length > MAX_DELETED || !secrets.every(isSecret)) return answer(400, { error: 'secrets' });
  const { results } = await env.DB.prepare(`UPDATE runs SET status = 'deleted', ${ERASE} WHERE secret_hash IN (SELECT value FROM json_each(?)) RETURNING id`)
    .bind(JSON.stringify(await Promise.all(secrets.map(hashOf)))).all<{ id: number }>();
  lists.delete(env.DB); // (Other copies of this Worker may give them out for up to a minute more.)
  return answer(200, { deleted: results.map((r) => r.id) });
}

export default {
  async fetch(request: Request, env: Env, context: Context): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/runs/delete') return request.method === 'POST' ? erase(request, env) : answer(405, { error: 'method' });
    if (url.pathname !== '/runs') return answer(404, { error: 'not-found' });
    if (request.method === 'GET') {
      const season = Number(url.searchParams.get('season'));
      return Number.isInteger(season) && season > 0 && season <= SEASON ? list(env, season) : answer(400, { error: 'season' });
    }
    // The game sends its run as plain text: a browser asks for leave first (OPTIONS) before it sends JSON to another site.
    if (request.method === 'POST') return take(request, env, context);
    return answer(405, { error: 'method' });
  },
  /**
   * Every five minutes (wrangler.json): runs still waiting had their check fail to start, or came too late for the last one.
   * If the last check failed, the next is started on the hour.
   */
  async scheduled({ scheduledTime }: { scheduledTime: number }, env: Env): Promise<void> {
    if ((await waiting(env, scheduledTime)).ready) await startCheck(env, scheduledTime % HOUR_MS < TICK_MS);
  },
};
