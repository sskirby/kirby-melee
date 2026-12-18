# Notes for Claude

## Tools

Node is pinned in `mise.toml` and managed with mise. Run Node tools through it
(`mise run <task>` or `mise exec -- node ...`) so you get the pinned version;
if Node is missing, `mise install` fetches it. Tasks: `serve`, `test`,
`simulate`. There are no npm dependencies.

## Trying the game in a browser

Several branches are often being tested at once, each in its own git worktree,
each with its own server. To serve yours:

1. From the root of your own worktree, run `mise run serve` in the background.
   Don't pass a port: it takes the first free one from 8000 up.
2. Read the URL from its output line
   (`Kirby Melee (<branch>) at http://localhost:<port>/`) and give that URL to the
   person. Never assume 8000.
3. Leave it running while the person tests. The server reads files from disk
   with caching off, so after new commits a reload is enough; no restart.
4. Only stop a server you started yourself, by its own process id. Other
   servers on nearby ports belong to other branches.

Worktrees made by Claude Code's worktree isolation live in `.claude/worktrees/`,
which is git-ignored.

## Changing the config format

Players save config tweaks in their browser (Tweak config on the menu), stored
as patches against the files in `config/`. If you rename, move or remove a
config field or file, add a step to the end of `MIGRATIONS` in
`src/migrations.js` (helpers: `rename`, `move`, `transform`, `drop`,
`renameFile`; see the comment at its top) and a case for it in
`test/tweaks.test.mjs`. Never edit or reorder a migration that has shipped.
Adding a new field with a default needs no migration.
