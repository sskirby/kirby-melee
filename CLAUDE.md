# Notes for Claude

## Trying the game in a browser

Several branches are often being tested at once, each in its own git worktree,
each with its own server. To serve yours:

1. From the root of your own worktree, run `python3 tools/serve.py` in the
   background. Don't pass a port: it takes the first free one from 8000 up.
2. Read the URL from its first line of output
   (`Kirby Melee (<branch>) at http://localhost:<port>/`) and give that URL to the
   person. Never assume 8000.
3. Leave it running while the person tests. The server reads files from disk
   with caching off, so after new commits a reload is enough; no restart.
4. Only stop a server you started yourself, by its own process id. Other
   servers on nearby ports belong to other branches.

`npm` and `node` may not be installed on the person's Mac; `tools/serve.py`
needs only Python 3. `npm start` runs the same script.

Worktrees made by Claude Code's worktree isolation live in `.claude/worktrees/`,
which is git-ignored.
