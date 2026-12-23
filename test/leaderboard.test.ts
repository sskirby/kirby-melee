// The shared leaderboard: its service (leaderboard/worker.ts), and the job that plays its runs again (tools/leaderboard.ts).
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, * as exported from '../leaderboard/worker.ts';
import { senderOf } from '../leaderboard/sender.ts';
import { nameToShow } from '../leaderboard/names.ts';
import { check, prepare, readVerdicts, releaseProblem, remove, save, waiting, type Checked } from '../tools/leaderboard.ts';
import { leaderboardDatabase } from './fakes/d1.ts';
import { goodRun } from './gauntlet-player.ts';
import { SEASON, type SentRun, type ShownRun } from '../src/sent-run.ts';

const RUN: SentRun = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 7, picks: [0, 2], keys: 'AAAA', points: 120 };
const NOW = Date.UTC(2026, 11, 23), DAY = 24 * 60 * 60 * 1000;

/** The service with an empty database. `limit`: how many runs each address may send, and how often it may delete some. */
function service(limit = Infinity, token?: string) {
  const { db, query } = leaderboardDatabase();
  const limiter = () => { const asked = new Map<string, number>(); return { limit: async ({ key }: { key: string }) => { asked.set(key, (asked.get(key) ?? 0) + 1); return { success: asked.get(key)! <= limit }; } }; };
  const work: Promise<unknown>[] = [];
  let env = { DB: db, GITHUB_TOKEN: token, SENDING: limiter(), DELETING: limiter() };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env, { waitUntil: (w) => { work.push(w); } });
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return { status: res.status, body: await res.json() as { error?: string; deletable?: boolean; runs?: ShownRun[]; deleted?: number[] } };
  };
  const post = (body: unknown, from = '1.2.3.4') => ask('/runs', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'cf-connecting-ip': from } });
  const del = (secrets: unknown) => ask('/runs/delete', { method: 'POST', body: JSON.stringify({ secrets }), headers: { 'cf-connecting-ip': '1.2.3.4' } });
  /** The list as a Worker that has just started gives it out: one remembers its answers for a minute. */
  const list = async () => { env = { ...env, DB: { prepare: (sql) => db.prepare(sql) } }; return (await ask(`/runs?season=${SEASON}`)).body.runs!; };
  /** Cloudflare's timer goes off. */
  const timer = (at = Date.now()) => worker.scheduled({ scheduledTime: at }, env);
  /** All that the service went on doing after its answers is done. */
  const settled = () => Promise.all(work);
  return { query, ask, post, del, list, timer, settled };
}
const passes = (id: number, points = RUN.points, season = SEASON, balance: number | null = 1): Checked => ({ id, played: { season, points, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 }, balance });

test('a run is on the list once its replay came to the same points, the best first', async () => {
  const s = service();
  assert.equal((await s.post({ ...RUN, name: ' Sean ' })).status, 202);
  await s.post({ ...RUN, seed: 8, points: 300, name: 'Ann' });
  assert.deepEqual(await s.list(), [], 'nobody sees a run that is not checked');
  const runs = await waiting(s.query, NOW);
  assert.deepEqual(runs.map(({ sentAt, ...run }) => run), [{ ...RUN, id: 1 }, { ...RUN, seed: 8, points: 300, id: 2 }], 'without the names');
  await save(s.query, [passes(1, RUN.points, SEASON, null), passes(2, 300, SEASON, 3)]);
  assert.deepEqual(await waiting(s.query, NOW), []);
  assert.deepEqual((await s.list()).map(({ at, ...r }) => r), [
    { id: 2, name: 'Ann', ship: RUN.ship, points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, balance: 3 },
    { id: 1, name: 'Sean', ship: RUN.ship, points: 120, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, balance: null },
  ]);
  // A minute goes by before a Worker looks again, and it knows no season that is yet to come.
  await s.query(`UPDATE runs SET season = ${SEASON + 1} WHERE id = 1`);
  assert.equal((await s.ask(`/runs?season=${SEASON}`)).body.runs!.length, 2);
  assert.equal((await s.list()).length, 1, 'each season has a list of its own');
  assert.equal((await s.ask(`/runs?season=${SEASON + 1}`)).status, 400);
});

test('the list has the best runs of all, and the best on the newest balance version even if older ones fill it', async () => {
  const s = service();
  const add = (from: number, count: number, points: number, balance: number, season = SEASON) => s.query(`WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${from + count - 1})
    INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, won, of, upgrades, repairs, balance) SELECT 'shown', 'x', '', 's', i, '[]', '', ${points} + i, 0, ${season}, 1, 8, '[]', 0, ${balance} FROM n`);
  await add(1, 120, 1000, 1);
  await add(201, 110, 100, 2);
  await add(401, 1, 9000, 3, SEASON + 1); // another season's versions don't count
  const runs = await s.list(), of = (balance: number) => runs.filter((r) => r.balance === balance).map((r) => r.points);
  assert.deepEqual([runs.length, of(1).length, of(1).at(-1), of(2).length, of(2)[0], of(2).at(-1)], [200, 100, 1021, 100, 410, 311]);
  assert.deepEqual(runs.map((r) => r.points), runs.map((r) => r.points).sort((a, b) => b - a), 'best first');
  await add(501, 5, 5000, 2);
  assert.equal((await s.list()).length, 195, 'each run once');
});

test('a run whose replay comes to something else is kept off the list, and why is noted', async () => {
  const s = service();
  for (const seed of [1, 2]) await s.post({ ...RUN, seed, name: 'Sean' });
  await save(s.query, [passes(1, 119), { id: 2, problem: 'a choice that was not offered' }]);
  assert.deepEqual(await s.list(), []);
  const failed = () => s.query('SELECT status, problem, keys FROM runs ORDER BY id');
  assert.deepEqual((await failed()).map((r) => ({ ...r })), [{ status: 'failed', problem: 'said 120 points', keys: '' }, { status: 'failed', problem: 'a choice that was not offered', keys: '' }]);
  // A verdict that comes late changes nothing, and failed runs go in the end.
  await save(s.query, [passes(1), { id: 2, problem: 'later' }]);
  assert.deepEqual(await s.list(), []);
  await waiting(s.query, Date.now() + 91 * DAY);
  assert.deepEqual(await failed(), []);
});

test('an entry can be taken off the list, and the same run does not come back', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  assert.equal(await remove(s.query, 'Sean', 120), 0, 'not on it yet');
  await save(s.query, [passes(1)]);
  await save(s.query, [{ id: 1, problem: 'late' }]);
  assert.equal((await s.list()).length, 1);
  assert.equal(await remove(s.query, 'Sean', 121), 0);
  assert.equal(await remove(s.query, 'Sean', 120), 1);
  assert.deepEqual(await s.list(), []);
  assert.deepEqual(await left(s, 1), ERASED);
  assert.deepEqual((await s.post({ ...RUN, name: 'Sean' })).body, { error: 'sent-before', deletable: false });
});

/** All that the database has of a run, but its number and what became of it. */
const left = async (s: ReturnType<typeof service>, id: number) => Object.entries((await s.query('SELECT * FROM runs WHERE id = ?', id))[0]).filter(([column, value]) => value && column !== 'id' && column !== 'status');
const ERASED = [['ship', RUN.ship], ['seed', RUN.seed]];

test('a player can erase the runs whose secrets they have, and no others', async () => {
  const s = service(), secret = (n: number) => `${n}`.repeat(32);
  for (const seed of [7, 8, 9]) await s.post({ ...RUN, seed, name: 'Sean', secret: secret(seed) });
  await s.post({ ...RUN, seed: 10, name: 'Sean' }); // from an older copy of the game
  await save(s.query, [passes(1), { id: 2, problem: 'no' }, passes(4)]);
  assert.ok(!JSON.stringify(await s.query('SELECT * FROM runs')).includes(secret(7)), 'the database does not have the secret itself');
  assert.ok(!JSON.stringify(await waiting(s.query, NOW)).includes('secret'), 'nor does the file that anyone can see have a trace of it');
  await s.ask(`/runs?season=${SEASON}`);
  assert.deepEqual((await s.del([secret(1), secret(7), secret(8)])).body, { deleted: [1, 2] });
  assert.deepEqual((await s.ask(`/runs?season=${SEASON}`)).body.runs!.map((r) => r.id), [4], 'at once');
  assert.deepEqual(await left(s, 1), ERASED);
  assert.deepEqual(await left(s, 2), [['ship', RUN.ship], ['seed', 8]], 'why it failed is gone too');
  for (const [seed, n, deletable] of [[7, 7, false], [9, 5, false], [9, 9, true], [10, 5, false]] as const) assert.deepEqual((await s.post({ ...RUN, seed, name: 'Ann', secret: secret(n) })).body, { error: 'sent-before', deletable });
  assert.deepEqual((await s.post({ ...RUN, seed: 11, name: 'Ann', secret: secret(5) })).body, { taken: true, deletable: true });
  // One that was being checked meanwhile stays erased.
  assert.deepEqual((await s.del([secret(9)])).body, { deleted: [3] });
  await save(s.query, [passes(3)]);
  assert.equal((await s.list()).length, 1);
  assert.deepEqual((await s.del([secret(7)])).body, { deleted: [] });
});

test('runs that the owner removed before removing erased them are erased too', async () => {
  const { query } = leaderboardDatabase({ before: '0004_deleting.sql', sql: `INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, won, of, upgrades, repairs, balance)
    VALUES ('removed', 'Ann', 'r', 's', 1, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1), ('shown', 'Sean', 'r', 's', 2, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1)` });
  const [removed, shown] = await query('SELECT * FROM runs ORDER BY id');
  assert.deepEqual(Object.entries(removed).filter(([, value]) => value), [['id', 1], ['status', 'removed'], ['ship', 's'], ['seed', 1]]);
  assert.deepEqual([shown.name, shown.points, shown.balance], ['Sean', 5, 1]);
});

test('what holds no secrets, or comes too often, deletes nothing', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean', secret: 'short' });
  assert.equal((await s.query('SELECT secret_hash FROM runs'))[0].secret_hash, null);
  for (const secrets of [undefined, 'x', [null], ['short'], Array(201).fill('a'.repeat(32))]) assert.deepEqual([(await s.del(secrets)).status, await left(s, 1).then((l) => l.length > 2)], [400, true]);
  assert.equal((await s.ask('/runs/delete')).status, 405);
  const busy = service(1);
  await busy.post({ ...RUN, name: 'Sean', secret: 'a'.repeat(32) });
  assert.deepEqual((await busy.del(['a'.repeat(32)])).body, { deleted: [1] }, 'sending does not count');
  assert.deepEqual((await busy.del([])).body, { error: 'too-often' });
});

test('what is no run, has no fit name, was sent before, or comes too often or too late is refused', async () => {
  const s = service(), refused = async (body: unknown) => { const { status, body: { error } } = await s.post(body); return [status, error]; };
  for (const body of ['', '{', 'null', { ...RUN, name: 'Sean', seed: -1 }, JSON.stringify({ ...RUN, name: 'Sean' }) + ' '.repeat(110_000)]) assert.deepEqual(await refused(body), [400, 'not-a-run']);
  for (const name of [undefined, 5, '  ', 'fuck you']) assert.deepEqual(await refused({ ...RUN, name }), [400, 'name']);
  await s.post({ ...RUN, name: 'Sean' });
  assert.deepEqual(await refused({ ...RUN, name: 'Thief', points: 5 }), [409, 'sent-before']);
  const busy = service(2);
  for (const [seed, status] of [[1, 202], [2, 202], [3, 429]]) assert.equal((await busy.post({ ...RUN, name: 'Sean', seed })).status, status);
  assert.equal((await busy.post({ ...RUN, name: 'Sean', seed: 3 }, '5.6.7.8')).status, 202, 'another address');
  await s.query(`WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 598) INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at) SELECT 'x', '', 's', i, '[]', '', 0, 0 FROM n`);
  assert.deepEqual(await refused({ ...RUN, name: 'Sean', seed: 9 }), [503, 'full']);
});

/** GitHub, as the service sees it. `asked`: how often it was asked to start a check. */
function gitHub(t: TestContext) {
  const it = { asked: 0, status: 204, latest: 'completed', answers: Promise.resolve() };
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    await it.answers;
    const headers = new Headers(init.headers), at = url.split('https://api.github.com/repos/sskirby/kirby-melee/actions/workflows/leaderboard-check.yml')[1];
    assert.ok(headers.get('user-agent'));
    assert.equal(headers.get('authorization'), 'Bearer secret');
    if (at === '/runs?per_page=1' && !init.method) return it.status === 204 ? Response.json({ workflow_runs: it.latest ? [{ status: it.latest }] : [] }) : new Response(null, { status: it.status });
    assert.deepEqual([at, init.method, init.body], ['/dispatches', 'POST', '{"ref":"main"}']);
    it.asked++;
    return new Response(null, { status: it.status });
  });
  return it;
}

test('the first run to wait has GitHub start the check, and the timer asks again while any wait', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  github.latest = ''; // no check ever ran
  await s.timer();
  assert.equal(github.asked, 0, 'nothing waits');
  await s.post({ ...RUN, name: 'Sean' });
  await s.post({ ...RUN, name: 'Sean' }); // sent before
  await s.post('junk');
  await s.settled();
  assert.equal(github.asked, 1);
  await s.post({ ...RUN, seed: 9, name: 'Ann' });
  await s.settled();
  assert.equal(github.asked, 1, 'a check was asked for already');
  for (const status of ['queued', 'pending', 'in_progress']) {
    github.latest = status;
    await s.timer();
    assert.equal(github.asked, 1, `a check is ${status}`);
  }
  github.latest = 'completed';
  await s.timer();
  assert.equal(github.asked, 2);
  await save(s.query, [passes(1), passes(2)]);
  await s.timer();
  assert.equal(github.asked, 2, 'all are checked');
  const without = service();
  assert.equal((await without.post({ ...RUN, name: 'Sean' })).status, 202);
  await without.settled();
  assert.equal(github.asked, 2, 'no token, no asking');
});

test('runs that are sent at the same moment ask GitHub for one check', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  const answers = await Promise.all(Array.from({ length: 50 }, (_, seed) => s.post({ ...RUN, seed, name: 'Sean' })));
  assert.ok(answers.every((a) => a.status === 202));
  await s.settled();
  assert.equal(github.asked, 1);
});

test('a check that keeps failing is started only once an hour', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret'), MINUTE = 60_000;
  await s.post({ ...RUN, name: 'Sean' });
  await s.settled();
  await s.query('UPDATE runs SET sent_at = ?', NOW);
  github.asked = 0;
  for (let at = NOW + 5 * MINUTE; at < NOW + 60 * MINUTE; at += 5 * MINUTE) await s.timer(at);
  assert.equal(github.asked, 11, 'every time in the first hour');
  for (let at = NOW + 60 * MINUTE; at < NOW + DAY; at += 5 * MINUTE) await s.timer(at + 1500); // (Cloudflare may be a little late)
  assert.equal(github.asked, 11 + 23);
});

test('a run is taken before GitHub answers, and whatever it answers', { timeout: 10_000 }, async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  github.status = 401; // the token has run out
  let answer = () => {};
  github.answers = new Promise((done) => { answer = done; });
  assert.equal((await s.post({ ...RUN, name: 'Sean' })).status, 202);
  answer();
  await s.settled();
  assert.equal(github.asked, 1);
  await save(s.query, [passes(1)]);
  github.answers = Promise.reject(new Error('GitHub is down'));
  github.answers.catch(() => {});
  assert.equal((await s.post({ ...RUN, seed: 8, name: 'Sean' })).status, 202);
  await assert.rejects(s.settled(), /GitHub is down/);
});

test('Cloudflare has a timer that goes off as often as the service expects', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../leaderboard/wrangler.json', import.meta.url), 'utf8')).triggers, { crons: ['*/5 * * * *'] });
});

test('a deploy hands the service its GitHub token and tries it, or takes it away once the secret is gone', () => {
  const step = /check, if there is one[^\n]*\n        run: \|\n((?: {10}.*\n)+)/.exec(readFileSync(new URL('../.github/workflows/leaderboard-deploy.yml', import.meta.url), 'utf8'))![1];
  const deploy = (token: string, has = '', refused = false) => {
    // (Stand-ins that say what they were asked to do. What `wrangler secret put` reads is the token.)
    const standIns = `npx() { if [ "$3" = list ]; then echo '${has}'; else echo "$*" >&2; [ "$3" = put ] && cat >&2; fi; true; }\ngh() { echo "gh $*" >&2; ${refused ? 'false' : 'true'}; }\n`;
    const { status, stderr } = spawnSync('bash', ['-ec', standIns + step], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token, GITHUB_REPOSITORY: 'o/r' } });
    return [status === 0, stderr.trim()];
  };
  const started = 'wrangler secret put GITHUB_TOKEN\nt0kengh api -X POST repos/o/r/actions/workflows/leaderboard-check.yml/dispatches -f ref=main';
  assert.deepEqual(deploy('t0ken'), [true, started]);
  assert.deepEqual(deploy('t0ken', '', true), [false, started], 'red when GitHub refuses it');
  assert.deepEqual(deploy(''), [true, '']);
  assert.deepEqual(deploy('', '[{ "name": "GITHUB_TOKEN" }]'), [true, 'wrangler secret delete GITHUB_TOKEN']);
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
  for (const name of ['Dickens', 'Essex', 'grape', 'Cassandra', 'Hancock', 'shiitake', 'Con', 'Niger', 'Poorna', 'Poornima', 'MC Rapper', 'Annal', 'Pennis', 'Kikelomo', 'Penistone', 'Pornchai', 'Ewan Kerr', 'Orbit Chief',
    'Nikki Kelly', 'Open Issue', 'Ana L', 'Ace 5', 'J. R. R. Tolkien', '李雷', 'Zoë K']) assert.equal(nameToShow(name), name);
  for (const name of ['FUCK', 'fuuuck', 'f.u.c.k', 'f u c k off', 'sh1t', 'big d1ck', 'fück', 'KKK', 'KKKK', 'assshole', 'niggger', 'Dicks', 'Cocks', 'cocksucker', 'Shits', 'Shitface', 'rapists', 'xXcuntXx']) assert.equal(nameToShow(name), null, name);
  assert.equal(nameToShow('  a\u202eb\u200b\n c '), 'ab c');
  for (const nothing of ['', ' ', '\u200b', '\u3164', undefined, 5]) assert.equal(nameToShow(nothing), null);
});

test('the verdicts of the job that replays runs are not taken on trust', () => {
  const good: Checked[] = [passes(1), passes(4, 5, 1, null), { id: 2, problem: 'x' }, { id: 3, problem: 'y', broken: true }];
  assert.deepEqual(readVerdicts(JSON.stringify(good)), good);
  for (const bad of [{ problem: 'x' }, { id: 1, played: { points: 5 } }, { ...passes(1), id: 'x' }, { id: 1, played: { season: 1, points: 1, won: 1, of: 8, repairs: 0, upgrades: [5] }, balance: 1 }, { ...passes(1), balance: 'x' }, { ...passes(1), balance: undefined }]) {
    assert.throws(() => readVerdicts(JSON.stringify([bad])));
  }
});

test('the first deploy claims an address and makes the database, and the next ones leave both as they are', async (t) => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'kirby-wrangler-')), 'wrangler.json'), asked: string[] = [];
  let error = { code: 10001, message: 'busy' };
  after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
  copyFileSync(new URL('../leaderboard/wrangler.json', import.meta.url), file);
  let subdomain = '', databases = [{ uuid: 'other', name: 'kirby-melee-leaderboard-2' }];
  t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: RequestInit) => {
    const at = url.split('/accounts/acc')[1], sent = body ? JSON.parse(body as string) : null;
    if (method !== 'GET') asked.push(`${method} ${at}`);
    if (at === '/workers/subdomain' && method === 'GET' && !subdomain) return Response.json({ success: false, errors: [error] }, { status: 500 });
    if (at === '/workers/subdomain' && method === 'PUT') subdomain = sent.subdomain;
    if (at === '/d1/database') databases = [...databases, { uuid: 'ours', name: sent.name }];
    return Response.json({ success: true, errors: [], result: at === '/workers/subdomain' ? { subdomain } : method === 'POST' ? databases.at(-1) : databases });
  });
  Object.assign(process.env, { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'acc' });
  t.after(() => { delete process.env.CLOUDFLARE_API_TOKEN; delete process.env.CLOUDFLARE_ACCOUNT_ID; });
  await assert.rejects(prepare(file), /busy/, 'which says nothing about the address');
  assert.deepEqual(asked, []);
  error = { code: 10007, message: 'no subdomain' };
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
const FIGHTS = path.join(repo, 'config/gauntlet.json'), rules = readFileSync(FIGHTS, 'utf8');
writeFileSync(FIGHTS, rules.replace('"choices"', '"unused": 1, "choices"'));
const second = commit(3, 'the next balance');
writeFileSync(path.join(repo, 'src/gauntlet-replay.ts'), 'import "nowhere";');
const broken = commit(3, 'a release that does not load');
git('merge', '-q', '--no-ff', '-m', 'merge', 'branch');

test('only releases count, and not long after the next one came', () => {
  const problem = (release: string, day: number) => releaseProblem(repo, release, NOW + day * DAY, 'main');
  assert.equal(problem(first, 9), null);
  assert.match(problem(first, 11)!, /replaced long ago/);
  assert.equal(problem(git('rev-parse', 'main'), 1000), null, 'the newest, however old');
  assert.equal(problem(first, 10), null, 'the next release came on day 3: what was on a branch on day 2 was none');
  assert.match(problem(branch, 3)!, /not on main/);
  assert.match(problem('b'.repeat(40), 3)!, /no such release/);
  assert.match(problem('--output=x', 3)!, /no release/);
});

test('each run is played again with the release it was played on, which needs no packages installed', async () => {
  const { game } = await goodRun(), sent = { ...game.runToSend!, release: first };
  const at = NOW + 4 * DAY;
  const { error } = console;
  console.error = () => {}; // (what broke down, for the job's log)
  const verdicts = check(repo, [
    { ...sent, id: 1, sentAt: at },
    { ...sent, id: 2, sentAt: at, release: broken },
    { ...sent, id: 3, sentAt: at, release: bare },
    { ...sent, id: 4, sentAt: at, release: 'b'.repeat(40) },
    { ...sent, id: 5, sentAt: at, keys: '?' },
    { ...sent, id: 6, sentAt: at, picks: [] },
    { ...sent, id: 7, sentAt: at, release: second },
  ], { main: 'main', first: bare });
  console.error = error;
  const { points, won } = game.gauntlet!;
  assert.ok('played' in verdicts[0] && verdicts[0].played.points === points && verdicts[0].played.won === won && verdicts[0].balance === 1, JSON.stringify(verdicts[0]));
  const { balance } = verdicts.pop() as { balance?: number };
  assert.equal(balance, 2, 'the version of its own release');
  assert.deepEqual(verdicts.slice(1), [
    { id: 2, problem: 'its replay breaks down', broken: true },
    { id: 3, problem: 'a release from before there was a leaderboard' },
    { id: 4, problem: 'no such release' },
    { id: 5, problem: 'not a run' },
    { id: 6, problem: 'a choice that was not offered' },
  ]);
  assert.deepEqual(check(repo, [{ ...sent, id: 1, sentAt: at }], { main: 'main', replaySeconds: 0.01 }), [{ id: 1, problem: 'its replay takes too long' }]);
  assert.deepEqual(check(repo, [{ ...sent, id: 1, sentAt: at }], { main: 'main', minutes: 0 }), [], 'the rest wait for the next job');
  assert.equal(git('worktree', 'list').split('\n').length, 1, 'nothing is left behind');
});

test('a sender is one connection, however many addresses it has', () => {
  assert.equal(senderOf('1.2.3.4'), '1.2.3.4');
  const home = senderOf('2001:db8:0:7:1:2:3:4');
  for (const same of ['2001:db8:0:7::1', '2001:DB8::7:0:0:0:9', '2001:0db8:0000:0007:ffff::']) assert.equal(senderOf(same), home, same);
  assert.notEqual(senderOf('2001:db8:0:8::1'), home);
  assert.notEqual(senderOf('2001:db8::1'), home);
});
