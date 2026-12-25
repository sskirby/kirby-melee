// The shared gauntlet leaderboard's service, a Cloudflare Worker with a D1 database (README.md says how it all fits together).
//
//   GET  /runs?season=1   the best runs of a season that have been checked, and the best on its newest balance version
//   GET  /runs/daily      what everyone flies today, and the best run of each player who has. ?day=20811 for one of the days before
//   GET  /runs/health     whether runs get through and old ones are deleted, in numbers (Health below), for whoever looks after the game
//   POST /runs            a finished run ({ name, secret, ...SentRun }), which nobody sees until its replay came to the same points
//   POST /runs/delete     { secrets }: erases the runs that were sent with these, and says which those were ({ deleted: ids })
//
// Cloudflare refuses a Worker that exports anything but its default (types are fine).
//
// It never plays a run: the free plan gives a request 10 ms. A GitHub job does (tools/leaderboard.ts), which this starts
// when a run comes in and no other new one was waiting. That job reads and writes the database itself, so there is nothing here that anyone could use to get a run on the list unchecked.

import { asSentRun, hashOf, isSecret, LISTED, MAX_DELETED, MAX_KEYS_LENGTH, MARK_LENGTH, SEASON, type Refusal, type ShownRun } from '../src/sent-run.ts';
import { dayAt, endOf, firstKept, type DayRun } from '../src/day.ts';
import { drawOpponents } from '../src/opponents.ts';
import { isKeyLog } from '../src/run-keys.ts';
import { makeRng } from '../src/util.ts';
import { ERASE } from './erase.ts';
import { nameToShow } from './names.ts';
import { report } from './report.ts';
import { FIGHTS, SHIPS } from './roster.ts';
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
/** What was asked for lately, for as long as Cloudflare keeps this Worker running. */
const lately = new WeakMap<Database, Map<string, { at: number; said: unknown }>>();

async function known<T>(env: Env, key: string, ask: () => Promise<T>): Promise<T> {
  let all = lately.get(env.DB);
  if (!all) lately.set(env.DB, all = new Map());
  let latest = all.get(key);
  if (!latest || Date.now() - latest.at >= LIST_MS) all.set(key, latest = { at: Date.now(), said: await ask() });
  return latest.said as T;
}

const list = async (env: Env, season: number): Promise<Response> => answer(200, { runs: await known(env, `season ${season}`, () => best(env, season)) }, 'public, max-age=60');

/** The columns of a list. */
const SHOWN = `id, name, ship, points, won, of, upgrades, repairs, sent_at AS at, balance, substr(secret_hash, 1, ${MARK_LENGTH}) AS mark`;
type ShownRow = Omit<ShownRun, 'upgrades'> & { upgrades: string };
const asShown = (r: ShownRow): ShownRun => ({ ...r, upgrades: JSON.parse(r.upgrades) as string[] });

async function best(env: Env, season: number): Promise<ShownRun[]> {
  const shown = `FROM runs WHERE status = 'shown' AND season = ? AND day IS NULL`;
  const top = async (which: string, ...values: number[]) => (await env.DB.prepare(
    `SELECT ${SHOWN} ${shown} ${which} ORDER BY points DESC, id LIMIT ${LISTED}`,
  ).bind(season, ...values).all<ShownRow>()).results;
  // (Two lists: runs flown on older versions may fill the first, and the game can show the newest version's alone.)
  const rows = [...await top(''), ...await top(`AND balance = (SELECT MAX(balance) ${shown})`, season)];
  return [...new Map(rows.map((r) => [r.id, asShown(r)])).values()]
    .sort((a, b) => b.points - a.points || a.id - b.id);
}

/** What everyone flies on a day, if there is anything. */
async function dayRun(env: Env, day: number): Promise<DayRun | null> {
  const row = await env.DB.prepare('SELECT day, seed, ship, opponents FROM days WHERE day = ?').bind(day).first<Omit<DayRun, 'opponents'> & { opponents: string }>();
  return row && { ...row, opponents: JSON.parse(row.opponents) as string[] };
}

/** Today's, drawn by whoever asks first. Its ship is none of the last few days'. (Nobody can know it, or practise, before the day.) */
async function todaysRun(env: Env, today: number): Promise<DayRun> {
  const drawn = await dayRun(env, today);
  if (drawn) return drawn;
  const flown = (await env.DB.prepare('SELECT ship FROM days WHERE day >= ?').bind(firstKept(today)).all<{ ship: string }>()).results.map((r) => r.ship);
  const [seed] = crypto.getRandomValues(new Uint32Array(1)), rng = makeRng(seed), fresh = SHIPS.filter((s) => !flown.includes(s.id));
  const ship = fresh[Math.floor(rng() * fresh.length)];
  const opponents = drawOpponents(ship, SHIPS, FIGHTS, rng).map((s) => s.id);
  // (Two may ask at the same moment: the first one's counts.)
  await env.DB.prepare('INSERT INTO days (day, seed, ship, opponents) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING day').bind(today, seed, ship.id, JSON.stringify(opponents)).first();
  return (await dayRun(env, today))!;
}

/** The list of a day: each name's best run. `left`: how long today still lasts, in ms, as the player's clock may be wrong. */
async function daily(env: Env, asked: string | null): Promise<Response> {
  const now = Date.now(), today = dayAt(now), day = asked === null ? today : Number(asked);
  if (!Number.isInteger(day) || day < firstKept(today) || day > today) return answer(400, { error: 'day' });
  const run = day === today ? await todaysRun(env, today) : await dayRun(env, day);
  const runs = run ? await known(env, `day ${day}`, async () => (await env.DB.prepare(
    `SELECT * FROM (SELECT ${SHOWN}, ROW_NUMBER() OVER (PARTITION BY lower(name) ORDER BY points DESC, id) AS place FROM runs WHERE day = ? AND status = 'shown') WHERE place = 1 ORDER BY points DESC, id LIMIT ${LISTED}`,
  ).bind(day).all<ShownRow & { place?: number }>()).results.map(({ place, ...r }) => asShown(r))) : [];
  const left = endOf(today) - now;
  return answer(200, { today, left, run, runs }, `public, max-age=${Math.min(60, Math.floor(left / 1000))}`);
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

const HOUR_MS = 60 * 60_000, DAY_MS = 24 * HOUR_MS;
/** How far apart the timer's ticks are. */
const TICK_MS = 5 * 60_000;

/** So many of a season's best runs are kept, and as many of the best on its newest balance version: more than are listed, to take the place of those that players delete. */
const KEPT = 500;
/** The others go so many days after they were sent. */
const KEPT_DAYS = 30;

/** The runs sent before a moment (its one value) that no list has any more. (Runs that wait, failed or were erased are none of this one's business.) */
const UNLISTED = `SELECT id FROM (
     SELECT id, sent_at, balance, MAX(balance) OVER (PARTITION BY season) AS newest,
       ROW_NUMBER() OVER (PARTITION BY season ORDER BY points DESC, id) AS place,
       ROW_NUMBER() OVER (PARTITION BY season, balance ORDER BY points DESC, id) AS place_on_version
     FROM runs WHERE status = 'shown' AND day IS NULL
   ) WHERE sent_at < ? AND place > ${KEPT} AND NOT (balance IS newest AND place_on_version <= ${KEPT})`;

const tidy = async (env: Env, now: number) => env.DB.prepare(`DELETE FROM runs WHERE id IN (${UNLISTED})`).bind(now - KEPT_DAYS * DAY_MS).all();

/** What `GET /runs/health` says. Times are in seconds. */
export interface Health {
  /** The runs not checked yet. `oldest`: how long that one has waited. `broken`: how many had a replay that broke down, and wait to be tried again. */
  waiting: { runs: number; oldest: number | null; broken: number };
  /** The runs that went live in the last 24 hours, and how long after they were sent. */
  live: { runs: number; median: number | null; slowest: number | null };
  /** The runs that failed their check in the last 24 hours, by why. */
  failed: { problem: string; runs: number }[];
  /** All that is stored, by status (leaderboard/migrations/0001_runs.sql), how many of those are daily runs, and the size of their keys. */
  stored: { status: string; runs: number; daily: number; bytes: number }[];
  /** What should have been deleted by now: all 0, unless the deleting has stopped. */
  overdue: { daily: number; days: number; unlisted: number };
}

async function healthOf(env: Env): Promise<Health> {
  const now = Date.now(), since = now - DAY_MS, seconds = (ms: number) => Math.round(ms / 1000);
  const all = async <T>(sql: string, ...values: number[]) => (await env.DB.prepare(sql).bind(...values).all<T>()).results;
  const [waiting] = await all<{ runs: number; first: number | null; broken: number }>(`SELECT COUNT(*) AS runs, MIN(sent_at) AS first, COUNT(CASE WHEN breakdowns > 0 THEN 1 END) AS broken FROM runs WHERE status = 'unchecked'`);
  const took = (await all<{ ms: number }>(`SELECT checked_at - sent_at AS ms FROM runs WHERE status = 'shown' AND checked_at >= ? ORDER BY ms`, since)).map((r) => seconds(r.ms));
  // (Later than the deleting itself, which goes by the hour for days and once a day for the others.)
  const kept = firstKept(dayAt(now - 2 * HOUR_MS));
  const [overdue] = await all<{ daily: number; days: number }>('SELECT (SELECT COUNT(*) FROM runs WHERE day < ?1) AS daily, (SELECT COUNT(*) FROM days WHERE day < ?1) AS days', kept);
  const unlisted = await all(UNLISTED, now - (KEPT_DAYS + 2) * DAY_MS);
  return {
    waiting: { runs: waiting.runs, oldest: waiting.first === null ? null : seconds(now - waiting.first), broken: waiting.broken },
    live: { runs: took.length, median: took[took.length >> 1] ?? null, slowest: took.at(-1) ?? null },
    failed: await all<Health['failed'][number]>(`SELECT CASE WHEN problem LIKE 'said %' THEN 'other points' ELSE substr(problem, 1, 100) END AS problem, COUNT(*) AS runs FROM runs WHERE status = 'failed' AND checked_at >= ? GROUP BY 1 ORDER BY runs DESC, 1 LIMIT 20`, since),
    stored: await all<Health['stored'][number]>('SELECT status, COUNT(*) AS runs, COUNT(day) AS daily, SUM(LENGTH(keys)) AS bytes FROM runs GROUP BY status ORDER BY status'),
    overdue: { ...overdue, unlisted: unlisted.length },
  };
}

/** The workflow that checks runs. */
const CHECK = 'https://api.github.com/repos/sskirby/star-melee/actions/workflows/leaderboard-check.yml';

/**
 * Have the waiting runs checked now, unless a check is on its way or at work. Not after one that failed either, until
 * it is `time` to try again, or each run sent would start another while something is wrong. (If two ask at the same moment, GitHub
 * still runs one at a time: `concurrency` in the workflow.)
 */
async function startCheck({ GITHUB_TOKEN }: Env, time: boolean): Promise<void> {
  if (!GITHUB_TOKEN) return;
  // (GitHub answers nobody who doesn't say who they are.)
  const headers = { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'star-melee-leaderboard' };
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
  const day = run.day ?? null;
  if (day !== null) {
    const today = dayAt(Date.now()), of = day >= firstKept(today) && day <= today ? await dayRun(env, day) : null;
    if (!of) return refuse(410, 'day-over');
    if (of.ship !== run.ship || !isKeyLog(run.keys)) return refuse(400, 'not-a-run');
  }
  const picks = JSON.stringify(run.picks);
  const hash = isSecret(secret) ? await hashOf(secret) : null, fingerprint = day === null ? null : await hashOf(run.keys);
  // (`deletable`: the player can delete it with this secret. Not a run that somebody else sent, or that came without one.)
  const stored = await env.DB.prepare(
    `INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at, secret_hash, day, fingerprint) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM runs WHERE status = 'unchecked') < ${MAX_WAITING} ON CONFLICT DO NOTHING RETURNING id`,
  ).bind(name, run.release, run.ship, run.seed, picks, run.keys, run.points, Date.now(), hash, day, fingerprint).first<{ id: number }>();
  if (!stored) {
    const before = await env.DB.prepare(
      `SELECT status IN ('unchecked', 'shown') AND seed = ?1 AND name = ?3 AND release = ?4 AND picks = ?5 AND keys = ?6 AND points = ?7 AND day IS ?9 AS same, secret_hash = ?8 AS theirs FROM runs WHERE (seed = ?1 AND ship = ?2) OR (day = ?9 AND fingerprint = ?10) ORDER BY seed = ?1 DESC`,
    ).bind(run.seed, run.ship, name, run.release, picks, run.keys, run.points, hash, day, fingerprint).first<{ same: number; theirs: number | null }>();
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
  lately.delete(env.DB); // (Other copies of this Worker may give them out for up to a minute more.)
  return answer(200, { deleted: results.map((r) => r.id) });
}

export default {
  async fetch(request: Request, env: Env, context: Context): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/runs/delete') return request.method === 'POST' ? erase(request, env) : answer(405, { error: 'method' });
    if (url.pathname === '/runs/daily') return request.method === 'GET' ? daily(env, url.searchParams.get('day')) : answer(405, { error: 'method' });
    if (url.pathname === '/runs/health') return request.method === 'GET' ? answer(200, await known(env, 'health', () => healthOf(env)), 'public, max-age=60') : answer(405, { error: 'method' });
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
   * If the last check failed, the next is started on the hour. The runs of days that are no longer kept go then too, and
   * once a day the runs that no list has.
   */
  async scheduled({ scheduledTime }: { scheduledTime: number }, env: Env): Promise<void> {
    const onTheHour = scheduledTime % HOUR_MS < TICK_MS;
    if (onTheHour) for (const table of ['runs', 'days']) await env.DB.prepare(`DELETE FROM ${table} WHERE day < ?`).bind(firstKept(dayAt(scheduledTime))).all();
    if (scheduledTime % DAY_MS < TICK_MS) await tidy(env, scheduledTime); // (once a day, as it reads every run)
    if ((await waiting(env, scheduledTime)).ready) await startCheck(env, onTheHour);
  },
};
