// The balance version that the leaderboard shows (tools/balance.ts), counted in a repository made for it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { balanceOf } from '../tools/balance.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'kirby-balance-')), repo = path.join(root, 'repo');
after(() => rmSync(root, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(files: Record<string, unknown>): string {
  for (const [file, holds] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), typeof holds === 'string' ? holds : JSON.stringify(holds));
  }
  git('add', '-A');
  git('commit', '-qm', 'x');
  return git('rev-parse', 'HEAD');
}
const SHIP = 'config/ships/a.json', ship = { name: 'A', crew: 5, primary: { damage: 1, color: '#fff' } };
mkdirSync(repo);
git('init', '-q', '-b', 'main');
const first = commit({ [SHIP]: ship, 'test/golden/replays.json': '1', 'src/gauntlet.ts': '1' });
const version = (at = 'HEAD') => balanceOf(repo, at, first);

test('the balance version goes up with each commit that changes the fights or the points, and with no other', () => {
  assert.equal(version(), 1);
  commit({ 'src/ui.tsx': 'x' });
  commit({ [SHIP]: { ...ship, name: 'B', description: 'new', primary: { damage: 1, color: '#000' } } });
  assert.equal(version(), 1, 'looks');
  const stat = commit({ [SHIP]: { ...ship, primary: { damage: 2, color: '#000' } }, 'test/golden/replays.json': '2' });
  assert.equal(version(), 2, 'one commit, one version');
  commit({ 'test/golden/replays.json': '3' });
  commit({ 'src/gauntlet.ts': '2' });
  commit({ 'config/ships/b.json': ship });
  assert.equal(version(), 5);
  assert.equal(version(stat), 2, 'an older release keeps its own');
  assert.equal(version(first), 1);
});

test('without the whole history there is no version, rather than a wrong one', () => {
  const shallow = path.join(root, 'shallow');
  execFileSync('git', ['clone', '-q', '--depth', '1', pathToFileURL(repo).href, shallow], { stdio: 'ignore' });
  assert.equal(balanceOf(shallow, 'HEAD', first), null);
  assert.equal(balanceOf(repo, 'HEAD', 'f'.repeat(40)), null, 'another repository');
  assert.equal(balanceOf(root, 'HEAD', first), null, 'no repository');
});
