// The shared gauntlet leaderboard's service, a Cloudflare Worker with a D1 database (README.md says how it all fits together).
//
//   GET  /runs?season=1   the best runs of a season that have been checked, and the best on its newest balance version
//   POST /runs            a finished run ({ name, ...SentRun }), which nobody sees until its replay came to the same points
//
// Cloudflare refuses a Worker that exports anything but its default (types are fine).
//
// It never plays a run: the free plan gives a request 10 ms. A GitHub job does (tools/leaderboard.ts), and reads and
// writes the database itself, so there is nothing here that anyone could use to get a run on the list unchecked.

import { asSentRun, LISTED, MAX_KEYS_LENGTH, SEASON, type Refusal, type ShownRun } from '../src/sent-run.ts';
import { nameToShow } from './names.ts';
import { senderOf } from './sender.ts';

/** The parts of Cloudflare's D1 that this uses. */
export interface Database {
  prepare(sql: string): Statement;
}
interface Statement {
  bind(...values: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Env {
  DB: Database;
  /** Counts what each address sent in the last minute (wrangler.json). */
  SENDING: { limit(by: { key: string }): Promise<{ success: boolean }> };
}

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

async function take(request: Request, env: Env): Promise<Response> {
  // (Cloudflare sets this header. The address is only counted, never kept.)
  const { success } = await env.SENDING.limit({ key: senderOf(request.headers.get('cf-connecting-ip') ?? '') });
  if (!success) return refuse(429, 'too-often');
  const text = await bodyOf(request);
  let sent: unknown = null;
  try { sent = JSON.parse(text ?? 'null'); } catch { /* no run, then */ }
  const run = asSentRun(sent);
  if (!run) return refuse(400, 'not-a-run');
  const name = nameToShow((sent as { name?: unknown }).name);
  if (!name) return refuse(400, 'name');
  const waiting = await env.DB.prepare(`SELECT COUNT(*) AS n FROM runs WHERE status = 'unchecked'`).first<{ n: number }>();
  if (waiting!.n >= MAX_WAITING) return refuse(503, 'full');
  const { meta } = await env.DB.prepare(
    'INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
  ).bind(name, run.release, run.ship, run.seed, JSON.stringify(run.picks), run.keys, run.points, Date.now()).run();
  return meta.changes ? answer(202, { taken: true }) : refuse(409, 'sent-before');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== '/runs') return answer(404, { error: 'not-found' });
    if (request.method === 'GET') {
      const season = Number(url.searchParams.get('season'));
      return Number.isInteger(season) && season > 0 && season <= SEASON ? list(env, season) : answer(400, { error: 'season' });
    }
    // The game sends its run as plain text: a browser asks for leave first (OPTIONS) before it sends JSON to another site.
    if (request.method === 'POST') return take(request, env);
    return answer(405, { error: 'method' });
  },
};
