# Notes for Claude

## Tools

Node is pinned in `mise.toml` and managed with mise. Run Node tools through it
(`mise run <task>` or `mise exec -- node ...`) so you get the pinned version;
if Node is missing, `mise install` fetches it. Tasks: `serve`, `build`,
`preview`, `test`, `typecheck`, `simulate`, `bench`, `e2e`, `tla`, `record-replays`, `docs` (the ones that need packages run `npm ci`
first when the lockfile changed).

The game is built with Vite (`vite.config.ts`) into `dist/`, which GitHub
Actions deploys to GitHub Pages on every push to `main`. Libraries (three.js,
PeerJS) come from npm, pinned exactly in `package.json` and the lockfile, and
are bundled; nothing loads from a CDN. Add a library with
`npm install --save-exact`. The JSON in `config/` is never imported: the game
fetches it at run time and the build copies the folder unchanged, so mods and
saved tweaks keep working on a built copy.

## TypeScript

All code is strict TypeScript that Node and Vite run by stripping the types.
Use only erasable syntax (no `enum`, `namespace` or constructor parameter
properties) and import with the `.ts`/`.tsx` extension.

The comment at the top of each file in `src/` says what it is for. Read it before
adding to that file or writing a helper of your own.

### Where new code goes

- **Simulation step:** a plain function taking the world first
  (`updateProjectile(world, p)`), in `src/sim/<topic>.ts`. The `World` class
  (`src/sim.ts`) holds the state, the order of a step and what every body shares
  (gravity, movement). Types of ships, shots, drones and events:
  `src/entities.ts`.
- **Computer pilot:** `src/ai.ts`. Give a new threshold a named constant at the
  top of the file.
- **New kind of thing in the world:** a view class in `src/views/`, added to
  `Drawable`, `drawables` and `build` in `src/views/index.ts`. A new list on
  `World` also goes in `STATE_KEYS` and `hashWorld` (`src/netstate.ts`). Nothing
  fails if you forget: it isn't drawn, or online play loses it.
- **Ability type:** the steps at the top of `src/abilities/index.ts`, and a case
  in `want` (`src/ai.ts`), or the computer pilot never uses it.
- **Hull type:** a file in `src/hulls/`, registered in `src/hulls/index.ts`,
  using the toolkit from `src/models.ts`, the parts in `src/hulls/parts.ts` and
  the curved shapes in `src/hulls/shapes.ts`. Look at it in
  `/tools/ship-gallery.html?only=<ship id>` (dev server).
- **Simulation test:** the `test/<feature>.test.ts` it belongs to. Set up worlds
  with `duel`, `run` and `hold` from `test/arena.ts`, and get an ability as its
  exact type with `ability(cfg, slot, type)` from `test/helpers.ts`.

### Config fields

Every field needs a type and a description. Run `mise run docs` after changing
either: it also makes the JSON schemas in `schemas/`, which every config file is
checked against, so the type is the check. Never edit a schema by hand.

- **Numbers:** use `Positive`, `NonNegative` or `Count` (`src/types.ts`), or
  `@minimum`/`@maximum` in a comment on the field, where others break the game.
- **Optional:** `?` if the code has a fallback, or a default in
  `src/config-defaults.ts` or the ability's file.
- **Two fields that depend on each other:** `contradictions` in `src/config.ts`.

- **Ships:** type in `src/types.ts`, description in `src/ship-fields.ts`.
- **Abilities:** all in `src/abilities/<type>.ts`, with defaults and stat-card
  wording.
- **Other files:** type in `src/types.ts`, description in
  `src/config-fields/<file>.ts`. Put an optional field in the shipped JSON too,
  set to its default: a test compares the descriptions with that file.

### Use these instead of writing the maths out

- **Angles** (`src/angles.ts`): `Radians` in the simulation, `Degrees` in config.
  Convert with `toRadians`, and do arithmetic with the helpers (`turned`,
  `times`, `turnIn`...), never `as Radians`. `FULL_TURN`, not `Math.PI * 2`.
- **Moving bodies** (`src/motion.ts`): `speedOf`, `courseOf`, `turnToward`,
  `kick`...
- **Distances and positions** (`world.arena`, `src/arena.ts`): the arena wraps
  around, so never subtract coordinates or use its width and height yourself.
- **Beams and other straight paths:** `Ray` (`src/ray.ts`).
- **Fades, pulses and smooth following** (`src/curves.ts`): `wave`, `rampUp`,
  `approach`..., not a bare `Math.sin(t * ...)` or `Math.min(1, ...)`.

When you move simulation maths into a helper, keep the order of its
floating-point operations, or the saved fights change.

### Drawing (three.js)

- Free meshes with `freeTree` and a lone material with `freeMaterial`
  (`src/dispose.ts`), never `material.dispose()`, which can throw away a compiled
  shader the next match needs. Mark any shape or material that several things
  share with `markShared`.
- A hull's still parts are joined into one mesh per material, so another part is
  nearly free and another material costs a draw call. Wrap whatever its `update`
  moves, scales or hides in `k.moving(...)`, and any material it changes in
  `k.live(...)`.
- Draw many small short-lived things as one batch with a `ParticlePool`
  (`src/particle-pool.ts`).
- Give anything new a true bounding shape, not `frustumCulled = false`: the arena
  is drawn once per wraparound copy in view, and each copy would pay for it.
- Don't warm up shaders by hand. `src/shader-gate.ts` does it for whatever
  `drawScenes` draws. The composer's passes and the sky bake are outside it, and
  are built on the menu's first frames: add a new pass there, not mid-match.

## Tests

- Every bug you fix, whoever found it, needs a test that fails without the fix. Changing an
  existing test is fine as long as it still covers what it did.
- `mise run test`: unit tests (`test/*.test.ts`, plain `node --test`).
- `mise run e2e`: browser UI tests (`e2e/*.spec.ts`, Playwright Test). First
  time: `npx playwright install chromium`. They build the game and serve
  `dist/` on port 8790 (`node tools/serve.ts --built 8790`), so they test
  what ships. No network access is needed. Set `E2E_PORT` to run them in two
  checkouts at once; on the same port, one tests the other's build.
- `mise run typecheck`: `tsc` over everything (no output files).
- Every matchup is replayed and its end state compared with the fingerprints
  in `test/golden/replays.json` (`test/net.test.ts`), so a refactor that
  changes any fight fails. When a change is meant to change how fights go (a
  rule, the AI, a ship's stats), run `mise run record-replays` and commit the
  new file with it.
- `mise run tla`: model-checks the online protocol. `tla/Lockstep.tla` is a
  TLA+ model of the lockstep in `src/net.ts` and the spectator feed in
  `src/online.ts`; `tla/Match.tla` of how a match ends and the next starts
  (`OnlineSession` in `src/online.ts`). Each `tla/<Module>.<name>.cfg` is one
  model to check (under a minute in all). When you change how those messages are sent, received or acted on,
  change the model to match and run it; a failure prints the steps that lead
  there. The task installs Java through mise.
- GitHub Actions runs all four on every PR (`.github/workflows/test.yml`). When you
  change UI behaviour, add or update a spec in `e2e/` rather than checking by
  hand. Tests stop the real-time loop (`setManual`) and step with `tick()`.
  `openGame` stops it before the first frame, so nothing is drawn (no
  textures or ship models built) until a test ticks with rendering on; turn
  rendering off (`setRendering(false)`) when a test only checks state.
- Stand-ins for what tests can't use for real (PeerJS, a GPU that builds shaders in the
  background, the link between two pages) each live in a file of their own: `e2e/fakes/` for
  the browser tests, `test/fakes/` for the unit tests. A fake that runs in the page goes there
  as its classes' source text (see `e2e/fakes/peerjs.ts`), so it imports nothing but
  `e2e/fakes/emitter.ts` and has no static fields.
- Keep the whole wait short (the goal is under two minutes). The saved-world
  test in `test/net.test.ts` spreads its matchups over one worker per core
  (`test/replay-worker.ts`); CI runs the unit and UI jobs side by side, and splits the UI tests over
  four machines that each run one test at a time. Its log lists how long each test took: keep one that draws
  under about 30 seconds there, half the limit, so that a slow machine can't run it out of time.

## Reviewing a change

Run the `/adversarial-review` skill (`.claude/skills/adversarial-review/SKILL.md`)
on every PR before reporting it ready, whatever it changes: independent reviewers
look for problems, other agents try to disprove each one, and the survivors are
posted on the PR and fixed.
Bugs that were already on `main` and aren't worth fixing in the PR go on the
backlog (GitHub issues labelled `backlog`) and are listed in the report.
Then run `/verify`, on the code as fixed.

## Verifying a change

Run the `/verify` skill (`.claude/skills/verify/SKILL.md`) on every PR before
reporting it ready: play the change in a real browser, look at it, and attach
stills or a short clip to the report. It runs on `tools/verify-kit.ts`, with
throwaway scripts and pictures in `.verify/` (git-ignored; never commit them).
A PR that changes nothing the page loads (docs, tests, CI) only says so.

## Trying the game in a browser

Several branches are often being tested at once, each in its own git worktree,
each with its own server. To serve yours:

1. From the root of your own worktree, run `mise run serve` in the background.
   Don't pass a port: it takes the first free one from 8000 up.
2. Read the URL from its output line
   (`Kirby Melee (<branch>) at http://localhost:<port>/`) and give that URL to the
   person. Never assume 8000.
3. Leave it running while the person tests. It's the Vite dev server: it
   reads files from disk with caching off, so after new commits a reload is
   enough; no restart (unless `package.json` changed: then restart it).
4. Only stop a server you started yourself, by its own process id. Other
   servers on nearby ports belong to other branches.

Worktrees made by Claude Code's worktree isolation live in `.claude/worktrees/`,
which is git-ignored.

## UI code

Menus, overlays and the HUD frame are React components in `src/ui.tsx`. `Game`
in `src/main.ts` owns the state and calls `this.render()` after changing
anything visible; the UI reads `game` and calls its methods. Don't write to the
DOM from `main.ts`, except the per-frame HUD bars in `updateHud`. The config
editor (`editor.ts`) is still plain DOM.

They are styled with Tailwind utility classes in the markup (Tailwind 4 through
its Vite plugin). Shared pieces (`Overlay`, `Title`, `Button`, `Panel`, `Card`,
`Badge`...) live in `src/ui-kit.tsx` and own their classes: use them, and add
one there when a look repeats, rather than copying class lists between screens. The colours, font sizes and base element styles are in
`styles.css` (`@theme`, `@layer base`): use those names (`text-gold`,
`border-line`, `bg-panel/85`...) rather than new hex values. Plain class names
next to the utilities (`ship-card`, `sel`, `lost`, `p0`...) are hooks for the
tests and `updateHud`; keep them. The config editor keeps ordinary CSS in
`styles.css`, since it builds its DOM from HTML strings.

## Changing the config format

Players save config tweaks in their browser (Tweak config on the menu), stored
as patches against the files in `config/`. If you rename, move or remove a
config field or file, add a step to the end of `MIGRATIONS` in
`src/migrations.ts` (helpers: `rename`, `move`, `transform`, `drop`,
`renameFile`; see the comment at its top) and a case for it in
`test/tweaks.test.ts`. Never edit or reorder a migration that has shipped.
Adding a new field with a default needs no migration.

## Usage and error reports

`src/telemetry.ts` counts visits and matches (GoatCounter) and reports errors,
load times and per-match frame rate (Sentry, project `kirby-melee`). Only the
live site reports, never under a test browser (`navigator.webdriver`); add
`?telemetry` to the address to try it elsewhere. The UI tests' `context`
fixture (`e2e/fixtures.ts`) answers every GoatCounter and Sentry request, so
no test sends a real report even with `?telemetry`. Count a new kind of event with `countEvent(name)`.
