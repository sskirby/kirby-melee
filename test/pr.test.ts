import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanUp, deployOf, standing, whatFailed } from '../tools/pr.ts';
import type { Check, Run } from '../tools/pr.ts';

const check = (id: number, name: string, conclusion: string | null): Check => ({ id, name, status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: '' });

test('a PR\'s checks are over when all have finished and the needed ones are there, and the newer run of a check counts', () => {
  const names = (checks: Check[], needed = ['CI passed']) => {
    const { failed, waiting } = standing(checks, needed);
    return { failed: failed.map((c) => c.name), waiting };
  };
  assert.deepEqual(names([]), { failed: [], waiting: ['CI passed'] });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'tla', 'skipped'), check(3, 'ui (1)', null)]), { failed: [], waiting: ['ui (1)', 'CI passed'] });
  assert.deepEqual(names([check(1, 'unit', 'success'), check(2, 'CI passed', 'success')]), { failed: [], waiting: [] });
  assert.deepEqual(names([check(9, 'unit', 'success'), check(1, 'unit', 'failure'), check(10, 'CI passed', 'success')]), { failed: [], waiting: [] });
  for (const bad of ['failure', 'cancelled', 'timed_out']) assert.deepEqual(names([check(1, 'CI passed', 'success'), check(2, 'CI passed', bad)]), { failed: ['CI passed'], waiting: [] });
});

/** A job's log as GitHub gives it: a time before each line. */
const log = (text: string) => text.split('\n').map((l) => `2026-12-22T07:00:00.1234567Z ${l}`).join('\n');

const BROWSER = `Running 2 tests using 1 worker
  \u001b[32m✓\u001b[39m  1 [chromium] › e2e/menu.spec.ts:5:1 › the menu opens (1.0s)
##[error]  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena

  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena

    \u001b[31mError: expected 1, got 30\u001b[39m
        at e2e/pause.spec.ts:87:27

    Error Context: test-results/pause/error-context.md

  1 failed
    [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena
  1 passed (2.0m)
##[error]Process completed with exit code 1.
##[group]Run the failed tests again
`;

test('a failed browser test is shown with its error and none of the rest of the log', () => {
  const failed = '  1) [chromium] › e2e/pause.spec.ts:26:1 › pausing dims the arena\n    Error: expected 1, got 30\n        at e2e/pause.spec.ts:87:27';
  assert.equal(whatFailed(log(`${BROWSER}  1 failed\n`)), failed);
  assert.equal(whatFailed(log(`${BROWSER}  1 passed (6.1s)\n`)), `${failed}\nRun again on the same commit, it passed: a flaky test.`);
});

test('failed unit tests are shown with their errors, up to five', () => {
  const failing = (n: number) => `✖ rule ${n} (1.3ms)\n  AssertionError: numbers\n\n  1 !== 2\n\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)\n      at Test.run (node:internal/test_runner/test:1447:25)\n      at more (node:internal/x:1:1)\n`;
  const whole = (n: number) => log(`✔ good (2ms)\n✖ rule 1 (1.3ms)\nℹ fail ${n}\n\n✖ failing tests:\n\n${Array.from({ length: n }, (_, i) => `test at a.test.ts:${i}:1\n${failing(i + 1)}`).join('\n')}\n##[error]Process completed with exit code 1.\nPost job cleanup.\n`);
  assert.equal(whatFailed(whole(1)), '✖ rule 1 (1.3ms)\n  AssertionError: numbers\n  1 !== 2\n      at TestContext.<anonymous> (file:///a.test.ts:2:49)');
  assert.match(whatFailed(whole(7)), /rule 5 .*\n\.\.\.and 2 more$/s);
});

test('a job that failed some other way is shown by its type errors, or by its last lines before it stopped', () => {
  assert.equal(whatFailed(log('Run npx tsc\nsrc/a.ts(1,2): error TS2551: No such thing.\n##[error]Process completed with exit code 2.\nPost job cleanup.\n')), 'src/a.ts(1,2): error TS2551: No such thing.');
  const steps = Array.from({ length: 40 }, (_, i) => `step ${i}`).join('\n');
  const shown = whatFailed(log(`${steps}\n##[error]Error: two artifacts\nPost job cleanup.\ngit version 2\n`));
  assert.ok(shown.endsWith('step 39\n##[error]Error: two artifacts'));
  assert.equal(shown.split('\n').length, 14);
});

test('a commit whose deploy came to nothing is live once a later one is', () => {
  const deploy = (id: number, conclusion: string | null): Run => ({ id, head_sha: `c${id}`, status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: '' });
  assert.equal(deployOf('c5', [deploy(4, 'success')]), undefined, 'not started');
  assert.equal(deployOf('c4', [deploy(5, null), deploy(4, 'success')])?.id, 4);
  assert.equal(deployOf('c4', [deploy(5, 'success'), deploy(4, null)])?.id, 4, 'still running');
  assert.equal(deployOf('c4', [deploy(6, null), deploy(5, 'success'), deploy(4, 'cancelled')])?.id, 6);
  assert.equal(deployOf('c4', [deploy(4, 'failure')])?.id, 4);
});

test('cleaning up after a merged branch stops its server and removes it, but never loses work', async () => {
  const temporary = realpathSync(mkdtempSync(path.join(tmpdir(), 'kirby-clean-')));
  const root = path.join(temporary, 'main'), tree = path.join(temporary, 'flak');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let server;
  try {
    mkdirSync(path.join(root, 'tools'), { recursive: true });
    writeFileSync(path.join(root, 'tools/serve.ts'), 'console.log("up"); setInterval(() => {}, 1000);');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'one');
    git(root, 'worktree', 'add', '-q', '-b', 'flak', tree);
    git(tree, 'commit', '-q', '--allow-empty', '-m', 'two');
    const merged = git(tree, 'rev-parse', 'HEAD');

    writeFileSync(path.join(tree, 'notes.txt'), 'unsaved');
    assert.throws(() => cleanUp(root, 'flak', merged), /uncommitted changes/);
    rmSync(path.join(tree, 'notes.txt'));
    assert.throws(() => cleanUp(root, 'flak', git(root, 'rev-parse', 'main')), /has commits here/);
    assert.throws(() => cleanUp(root, 'main', merged), /main checkout/);
    assert.ok(existsSync(tree));

    server = spawn(process.execPath, ['tools/serve.ts'], { cwd: tree, stdio: ['ignore', 'pipe', 'inherit'] });
    await once(server.stdout, 'data');
    const stopped = once(server, 'exit');
    const did = cleanUp(root, 'flak', merged).join();
    // (lsof finds the server. Not every machine has it.)
    if (did.includes('stopped')) assert.deepEqual(await stopped, [null, 'SIGTERM']);
    else assert.notEqual(process.platform, 'darwin', 'a Mac has lsof');
    assert.ok(!existsSync(tree));
    assert.equal(git(root, 'branch', '--list', 'flak'), '');
    assert.deepEqual(cleanUp(root, 'flak', merged), [], 'nothing is left to do');
  } finally {
    server?.kill();
    rmSync(temporary, { recursive: true, force: true });
  }
});
