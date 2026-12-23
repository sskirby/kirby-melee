// The shared leaderboard: its service (leaderboard/worker.ts), and the job that plays its runs again (tools/leaderboard.ts).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, * as exported from '../leaderboard/worker.ts';
import type { ShownRun } from '../leaderboard/worker.ts';
import { nameToShow } from '../leaderboard/names.ts';
import { check, prepare, readVerdicts, releaseProblem, remove, save, waiting, type Checked } from '../tools/leaderboard.ts';
import { leaderboardDatabase } from './fakes/d1.ts';
import { goodRun } from './gauntlet-player.ts';
import type { SentRun } from '../src/sent-run.ts';

const RUN: SentRun = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 7, picks: [0, 2], keys: 'AAAA', points: 120 };
const NOW = Date.UTC(2026, 11, 23), DAY = 24 * 60 * 60 * 1000;

/** The service with an empty database. `limit`: how many runs each address may send. */
function service(limit = Infinity) {
  const { db, query } = leaderboardDatabase(), sent = new Map<string, number>();
  const env = { DB: db, SENDING: { limit: async ({ key }: { key: string }) => { sent.set(key, (sent.get(key) ?? 0) + 1); return { success: sent.get(key)! <= limit }; } } };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return { status: res.status, body: await res.json() as { error?: string; runs?: ShownRun[] } };
  };
  const post = (body: unknown, from = '1.2.3.4') => ask('/runs', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'cf-connecting-ip': from } });
  const list = async (season = 1) => (await ask(`/runs?season=${season}`)).body.runs!;
  return { query, ask, post, list };
}
const passes = (id: number, points = RUN.points, season = 1): Checked => ({ id, played: { season, points, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 } });

test('a run is on the list once its replay came to the same points, the best first', async () => {
  const s = service();
  assert.equal((await s.post({ ...RUN, name: ' Sean ' })).status, 202);
  await s.post({ ...RUN, seed: 8, points: 300, name: 'Ann' });
  assert.deepEqual(await s.list(), [], 'nobody sees a run that is not checked');
  const runs = await waiting(s.query);
  assert.deepEqual(runs.map(({ sentAt, ...run }) => run), [{ ...RUN, id: 1 }, { ...RUN, seed: 8, points: 300, id: 2 }], 'without the names');
  await save(s.query, [passes(1), passes(2, 300)], NOW);
  assert.deepEqual(await waiting(s.query), []);
  assert.deepEqual((await s.list()).map(({ at, ...r }) => r), [
    { id: 2, name: 'Ann', ship: RUN.ship, points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 },
    { id: 1, name: 'Sean', ship: RUN.ship, points: 120, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 },
  ]);
  assert.deepEqual(await s.list(2), [], 'each season has a list of its own');
});

test('a run whose replay comes to something else is kept off the list, and why is noted', async () => {
  const s = service();
  for (const seed of [1, 2]) await s.post({ ...RUN, seed, name: 'Sean' });
  await save(s.query, [passes(1, 119), { id: 2, problem: 'a choice that was not offered' }], Date.now());
  assert.deepEqual(await s.list(), []);
  const failed = () => s.query('SELECT status, problem FROM runs ORDER BY id');
  assert.deepEqual((await failed()).map((r) => ({ ...r })), [{ status: 'failed', problem: 'said 120 points' }, { status: 'failed', problem: 'a choice that was not offered' }]);
  // A verdict that comes late changes nothing, and failed runs go in the end.
  await save(s.query, [passes(1)], Date.now());
  assert.deepEqual(await s.list(), []);
  await save(s.query, [], Date.now() + 91 * DAY);
  assert.deepEqual(await failed(), []);
});

test('an entry can be taken off the list, and the same run does not come back', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  await save(s.query, [passes(1)], NOW);
  assert.equal(await remove(s.query, 'Sean', 121), 0);
  assert.equal(await remove(s.query, 'Sean', 120), 1);
  assert.deepEqual(await s.list(), []);
  assert.deepEqual((await s.post({ ...RUN, name: 'Sean' })).body, { error: 'sent-before' });
});

test('what is no run, has no fit name, was sent before, or comes too often or too late is refused', async () => {
  const s = service(), refused = async (body: unknown) => { const { status, body: { error } } = await s.post(body); return [status, error]; };
  for (const body of ['', '{', 'null', { ...RUN, name: 'Sean', seed: -1 }, JSON.stringify({ ...RUN, name: 'Sean' }) + ' '.repeat(60_000)]) assert.deepEqual(await refused(body), [400, 'not-a-run']);
  for (const name of [undefined, 5, '  ', 'fuck you']) assert.deepEqual(await refused({ ...RUN, name }), [400, 'name']);
  await s.post({ ...RUN, name: 'Sean' });
  assert.deepEqual(await refused({ ...RUN, name: 'Thief', points: 5 }), [409, 'sent-before']);
  const busy = service(2);
  for (const [seed, status] of [[1, 202], [2, 202], [3, 429]]) assert.equal((await busy.post({ ...RUN, name: 'Sean', seed })).status, status);
  assert.equal((await busy.post({ ...RUN, name: 'Sean', seed: 3 }, '5.6.7.8')).status, 202, 'another address');
  await s.query(`WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 598) INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at) SELECT 'x', '', 's', i, '[]', '', 0, 0 FROM n`);
  assert.deepEqual(await refused({ ...RUN, name: 'Sean', seed: 9 }), [503, 'full']);
});

test('the service answers nothing else, and exports nothing else, or Cloudflare would not start it', async () => {
  assert.deepEqual(Object.keys(exported), ['default']);
  const { ask } = service();
  assert.equal((await ask('/')).status, 404);
  assert.equal((await ask('/runs')).status, 400);
  assert.equal((await ask('/runs?season=1.5')).status, 400);
  assert.equal((await ask('/runs', { method: 'DELETE' })).status, 405);
});

test('names are made fit to show, and rude ones are refused', () => {
  const shown: [string, string | null][] = [
    ['Sean', 'Sean'], ['  Zoë   K ', 'Zoë K'], ['a\u202eb\u200b\n c', 'ab c'], ['x'.repeat(30), 'x'.repeat(16)], ['Ace 5', 'Ace 5'], ['李雷', '李雷'],
    ['Scunthorpe', null], // (the one well-known price of looking inside words)
    ['Dickens', 'Dickens'], ['Essex', 'Essex'], ['grape', 'grape'], ['Cassandra', 'Cassandra'], ['Hancock', 'Hancock'], ['Moby D', 'Moby D'], ['shiitake', 'shiitake'], ['Con', 'Con'], ['Niger', 'Niger'],
    ['', null], ['...', null], ['\u200b', null], ['FUCK', null], ['fuuuck', null], ['KKKK', null], ['f.u.c.k', null], ['sh1t', null], ['big d1ck', null], ['fück', null],
  ];
  for (const [name, as] of shown) assert.equal(nameToShow(name), as, JSON.stringify(name));
});

test('the verdicts of the job that replays runs are not taken on trust', () => {
  const good: Checked[] = [passes(1), { id: 2, problem: 'x' }];
  assert.deepEqual(readVerdicts(JSON.stringify(good)), good);
  for (const bad of [{ problem: 'x' }, { id: 1, played: { points: 5 } }, { ...passes(1), id: 'x' }, { id: 1, played: { season: 1, points: 1, won: 1, of: 8, repairs: 0, upgrades: [5] } }]) {
    assert.throws(() => readVerdicts(JSON.stringify([bad])));
  }
});

test('the first deploy claims an address and makes the database, and the next ones leave both as they are', async (t) => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'kirby-wrangler-')), 'wrangler.json'), asked: string[] = [];
  after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
  copyFileSync(new URL('../leaderboard/wrangler.json', import.meta.url), file);
  let subdomain = '', databases = [{ uuid: 'other', name: 'kirby-melee-leaderboard-2' }];
  t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: RequestInit) => {
    const at = url.split('/accounts/acc')[1], sent = body ? JSON.parse(body as string) : null;
    if (method !== 'GET') asked.push(`${method} ${at}`);
    if (at === '/workers/subdomain' && method === 'GET' && !subdomain) return Response.json({ success: false, errors: [{ message: 'no subdomain' }] }, { status: 404 });
    if (at === '/workers/subdomain' && method === 'PUT') subdomain = sent.subdomain;
    if (at === '/d1/database') databases = [...databases, { uuid: 'ours', name: sent.name }];
    return Response.json({ success: true, errors: [], result: at === '/workers/subdomain' ? { subdomain } : method === 'POST' ? databases.at(-1) : databases });
  });
  Object.assign(process.env, { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'acc' });
  t.after(() => { delete process.env.CLOUDFLARE_API_TOKEN; delete process.env.CLOUDFLARE_ACCOUNT_ID; });
  for (const round of ['first', 'second']) {
    await prepare(file);
    assert.deepEqual(asked, ['PUT /workers/subdomain', 'POST /d1/database'], round);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).d1_databases[0].database_id, 'ours');
  }
});

/** A repository to stand in for ours, with a commit each day from `NOW` on. */
const repo = mkdtempSync(path.join(os.tmpdir(), 'kirby-releases-'));
after(() => rmSync(repo, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(day: number, message: string): string {
  git('add', '-A');
  const date = new Date(NOW + day * DAY).toISOString();
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', message, '--allow-empty'], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  return git('rev-parse', 'HEAD');
}
git('init', '-q', '-b', 'main');
const bare = commit(0, 'before the leaderboard');
for (const folder of ['src', 'config', 'schemas']) cpSync(new URL(`../${folder}`, import.meta.url), path.join(repo, folder), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), '{ "type": "module" }');
const first = commit(1, 'first release');
git('switch', '-qc', 'branch');
const branch = commit(2, 'on a branch');
git('switch', '-q', 'main');
const second = commit(3, 'second release');
git('merge', '-q', '--no-ff', '-m', 'merge', 'branch');

test('only releases count, and not long after the next one came', () => {
  const problem = (release: string, day: number) => releaseProblem(repo, release, NOW + day * DAY, 'main');
  assert.equal(problem(first, 9), null);
  assert.match(problem(first, 11)!, /replaced long ago/);
  assert.equal(problem(git('rev-parse', 'main'), 1000), null, 'the newest, however old');
  assert.match(problem(branch, 3)!, /not on main/);
  assert.match(problem('b'.repeat(40), 3)!, /no such release/);
  assert.match(problem('--output=x', 3)!, /no release/);
});

test('each run is played again with the release it was played on, which needs no packages installed', async () => {
  const { game } = await goodRun(), sent = { ...game.runToSend!, release: first };
  const at = NOW + 4 * DAY;
  const verdicts = check(repo, [
    { ...sent, id: 1, sentAt: at },
    { ...sent, id: 2, sentAt: at, release: second, picks: [] },
    { ...sent, id: 3, sentAt: at, release: bare },
    { ...sent, id: 4, sentAt: at, release: 'b'.repeat(40) },
    { ...sent, id: 5, sentAt: at, keys: '?' },
  ], 'main');
  const { points, won } = game.gauntlet!;
  assert.ok('played' in verdicts[0] && verdicts[0].played.points === points && verdicts[0].played.won === won, JSON.stringify(verdicts[0]));
  assert.deepEqual(verdicts.slice(1), [
    { id: 2, problem: 'a choice that was not offered' },
    { id: 3, problem: 'a release from before there was a leaderboard' },
    { id: 4, problem: 'no such release' },
    { id: 5, problem: 'not a run' },
  ]);
  assert.equal(git('worktree', 'list').split('\n').length, 1, 'nothing is left behind');
});
