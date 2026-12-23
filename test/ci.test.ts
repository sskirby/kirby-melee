import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { checkFound, deal } from '../tools/e2e-part.ts';
import { STAMPS } from '../tools/stamp.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const workflow = read('.github/workflows/test.yml');

test('CI checks every TLA+ model, each on one machine', () => {
  const files = readdirSync(new URL('tla/', root));
  const models = files.filter((f) => f.endsWith('.cfg')).map((f) => f.slice(0, -4)).sort();
  const machines = /models: \[(.*?)\]/.exec(workflow)![1].split(', ').map((names) => names.split(' '));
  // A name is one model or all of a module's, as in tools/tla.ts.
  const checked = machines.flatMap((names) => models.filter((m) => names.some((n) => m === n || m.startsWith(`${n}.`))));
  assert.deepEqual(checked.sort(), models);
  const modules = files.filter((f) => f.endsWith('.tla')).map((f) => f.slice(0, -4));
  assert.deepEqual(modules.filter((m) => !models.some((model) => model.startsWith(`${m}.`))), [], 'modules with no model to check');
});

test('CI checks the TLA+ models again whenever something they are checked with changes', () => {
  assert.deepEqual(/git diff --quiet "\$BEFORE" -- (.*?) \|\|/.exec(workflow)![1].split(' '), ['tla', 'tools/tla.ts', 'mise.toml', '.github/workflows/test.yml']);
  // The tool stands alone: a file of ours it imported would have to be on the list too.
  const imports = [...read('tools/tla.ts').matchAll(/\bfrom\s+['"](.+?)['"]|\bimport\s*\(?\s*['"](.+?)['"]/g)].map((m) => m[1] ?? m[2]);
  assert.ok(imports.length > 3);
  assert.deepEqual(imports.filter((i) => !i.startsWith('node:')), []);
});

const LISTING = `Listing tests:
  [chromium] › a.spec.ts:1:1 › one
  [chromium] › a.spec.ts:2:1 › two
  [chromium] › b.spec.ts:1:1 › group › three
Total: 3 tests in 2 files
`;

test('the browser tests are dealt out to the machines, each test to one', () => {
  assert.deepEqual(deal(LISTING, 1, 2), ['[chromium] › a.spec.ts:1:1 › one', '[chromium] › b.spec.ts:1:1 › group › three']);
  assert.deepEqual(deal(LISTING, 2, 2), ['[chromium] › a.spec.ts:2:1 › two']);
});

test('a list of browser tests that cannot be read, or tests playwright does not find again, stop CI', () => {
  assert.throws(() => deal(LISTING.replaceAll('›', '>'), 1, 2), /Read 0 tests from a list of 3/);
  assert.throws(() => deal(LISTING.replace('chromium] › ', 'chromium] ').replace('ts:1:1 › one', 'ts:1:1 one'), 1, 2), /Read 2 tests from a list of 3/);
  assert.throws(() => deal('Listing tests:\nTotal: 0 tests in 0 files\n', 1, 2), /Read 0 tests/);
  assert.doesNotThrow(() => checkFound(deal(LISTING, 2, 2), 'Total: 1 test in 1 file\n'));
  assert.throws(() => checkFound(deal(LISTING, 1, 2), 'Total: 1 test in 1 file\n'), /found 1 of these 2 tests/);
});

const jobs = workflow.split(/^jobs:\n/m)[1];
const passed = jobs.slice(jobs.search(/^  passed:/m));

test('the "CI passed" job waits for every other job of the tests', () => {
  const names = [...jobs.matchAll(/^  ([\w-]+):\s*(#.*)?$/gm)].map((m) => m[1]).filter((n) => n !== 'passed');
  assert.deepEqual(/^    needs: \[(.*?)\]/m.exec(passed)?.[1].split(', ').sort(), names.sort());
});

test('the "CI passed" job always runs, and passes only if all the others did', () => {
  assert.match(passed, /^    if: always\(\)/m); // GitHub counts a skipped check as passed
  const script = /^        run: \|\n((?:          .*\n)+)/m.exec(passed)![1];
  const exit = (results: Record<string, string>, models?: string) => {
    const needs = Object.fromEntries(Object.entries({ unit: 'success', changes: 'success', tla: 'success', ui: 'success', ...results }).map(([job, result]) => [job, { result, outputs: job === 'changes' ? { models } : {} }]));
    return spawnSync('bash', ['-e', '-c', script], { env: { ...process.env, NEEDS: JSON.stringify(needs) } }).status;
  };
  assert.equal(exit({}), 0);
  assert.equal(exit({ tla: 'skipped' }), 0, 'no model changed');
  assert.notEqual(exit({ tla: 'skipped' }, 'true'), 0, 'a model changed');
  assert.notEqual(exit({ changes: 'failure', tla: 'skipped' }), 0, 'nobody knows whether a model changed');
  for (const job of ['unit', 'changes', 'tla', 'ui']) for (const bad of ['failure', 'cancelled']) assert.notEqual(exit({ [job]: bad }), 0, `${job} ${bad}`);
  for (const job of ['unit', 'changes', 'ui']) assert.notEqual(exit({ [job]: 'skipped' }), 0, `${job} skipped`);
});

/** A workflow without its comments. */
const code = (file: string) => read(`.github/workflows/${file}`).replace(/(^|\s)#.*$/gm, '');

test('no workflow uses pull_request_target, which GitHub blocks in public repositories by default', () => {
  for (const f of readdirSync(new URL('.github/workflows/', root))) assert.doesNotMatch(code(f), /pull_request_target/, f);
});

test('a PR is judged by main\'s copy of the stamps tool', () => {
  assert.match(code('stamps.yml'), /uses: actions\/checkout@\S+\s+with:\s+ref: main\s/);
});

test('the job that looks for the stamps shows what it finds as their check, and may do so', () => {
  assert.match(code('stamps.yml'), /^permissions:\n(  .*\n)*  statuses: write\s/m);
  assert.match(code('stamps.yml'), /run: node tools\/stamp\.ts check .* --report\s/);
});

test('the job that looks for the stamps has the name that tools/pr.ts knows, which is not their check\'s', () => {
  const name = /^    name: (.*?)\s*$/m.exec(code('stamps.yml'))![1];
  assert.equal(name, /STAMPS_JOB = '(.*?)'/.exec(read('tools/pr.ts'))![1]);
  assert.notEqual(name, STAMPS); // or the job, which passes without the stamps, would pass for the check
});

test('a deploy that is run again finds the site it uploaded, not the first try\'s too', () => {
  const names = [...read('.github/workflows/pages.yml').matchAll(/^          (?:artifact_)?name: ([^#\n]*[^#\n ])/gm)].map((m) => m[1]);
  assert.deepEqual(names, Array(3).fill('github-pages-${{ github.run_attempt }}')); // the upload, and both tries at deploying it
});

test('the job that plays strangers\' leaderboard runs never has a secret, and the ones with the token never play a run', () => {
  const workflow = code('leaderboard-check.yml'), jobs = workflow.split(/^  (?=\w+:$)/m).filter((j) => /^(fetch|replay|save):/.test(j));
  assert.equal(jobs.length, 3);
  for (const job of jobs) {
    const plays = /leaderboard\.ts replay/.test(job);
    assert.equal(/secrets\.|github\.token/.test(job), !plays, job.split('\n')[0]);
  }
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  const [fetch, replay] = jobs;
  assert.match(replay, /ref: main\n\s+fetch-depth: 0/, 'or a release newer than the job would be unknown to it');
  assert.match(replay, /if: needs\.fetch\.outputs\.runs != '0'/);
  // Nothing happens before the account is set up.
  for (const job of [fetch, code('leaderboard-remove.yml'), code('leaderboard-deploy.yml')]) assert.match(job, /^    if: vars\.CLOUDFLARE_ACCOUNT_ID && github\.ref == 'refs\/heads\/main'$/m);
  // What a person or a stranger typed goes in through the environment, not into a command.
  for (const f of ['leaderboard-check.yml', 'leaderboard-remove.yml', 'leaderboard-deploy.yml']) for (const [line] of code(f).matchAll(/run: .*/g)) assert.doesNotMatch(line, /\$\{\{/, f);
});
