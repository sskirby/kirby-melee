// The game's balance version: 1 when the shared leaderboard opened, and one more for each commit on main since then that
// changed how the gauntlet's fights go or what they are worth. The leaderboard shows which one each run was flown on.
// It is counted from git's history, so nobody has to raise it, and two pull requests can't take the same number.

import { execFileSync } from 'node:child_process';

/** The commit that opened the leaderboard to players (PR 287). */
const FIRST = 'e6b0ffb';
/** What decides a gauntlet's fights and points. The recorded fights change with the rules and the computer pilots. */
const DECIDES = ['test/golden/replays.json', 'src/gauntlet.ts', 'config/gauntlet.json', 'config/game.json', 'config/ships'];
/** Settings that only change what is seen or read, wherever they are in those config files. */
const LOOKS = new Set(['$schema', 'name', 'inspiration', 'role', 'description', 'icon', 'model', 'color', 'render', 'roasts']);

/** A file's settings without the looks. */
const rules = (json: string): string => JSON.stringify(JSON.parse(json), (key, value: unknown) => (LOOKS.has(key) ? undefined : value));

/** The balance version of a commit in the repository at `repo`. Null if its history isn't all there to count in, as in a shallow clone. */
export function balanceOf(repo: string, commit = 'HEAD', first = FIRST): number | null {
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const at = (c: string, file: string): string | null => { try { return git('show', `${c}:${file}`); } catch { return null; } };
  const changedBy = (c: string): boolean => git('diff', '--name-only', `${c}^1`, c, '--', ...DECIDES).split('\n').filter(Boolean).some((file) => {
    if (!file.startsWith('config/')) return true;
    const before = at(`${c}^1`, file), after = at(c, file);
    return before === null || after === null || rules(before) !== rules(after);
  });
  try {
    if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') return null;
    return 1 + git('rev-list', '--first-parent', `${first}..${commit}`, '--', ...DECIDES).split('\n').filter(Boolean).filter(changedBy).length;
  } catch { return null; } // (no git, or a copy with another history)
}
