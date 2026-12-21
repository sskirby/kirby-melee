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

All code is strict TypeScript (`tsconfig.json`), checked by `mise run
typecheck` (`tsc`, which emits nothing) and by CI. Node runs the `.ts` files
directly and Vite bundles them, both by stripping types, so use only erasable
syntax: no `enum`, `namespace` or constructor parameter properties, and import
with the `.ts`/`.tsx` extension. Config file shapes are in `src/types.ts` (add
a field there when you add one to `config/`, and describe it in `src/config-fields/<file>.ts`; a test fails on any field in the shipped file without a description, so give an optional field its default there too), except abilities: each ability type's
shape, defaults, field descriptions and stat-card wording live together in
`src/abilities/<type>.ts` (every field needs a description; run `mise run docs`
after changing one, and describe new ship fields in `src/ship-fields.ts`); the simulation's ships, shots,
drones and events are in `src/entities.ts`. Angles carry their unit in their type (`src/angles.ts`): `Radians` in the
simulation, `Degrees` in config fields, and the checker refuses one for the
other or a bare number. Convert with `toRadians`, and do angle arithmetic with
the helpers there (`turned`, `times`, `turnIn`, `normAngle`, `angleOf`) rather than `as Radians`; the moving-body maths (`speedOf`, `courseOf`,
`turnToward`, `limitSpeed`...) is in `src/motion.ts`. Keep the order of
floating-point operations when you move simulation maths into a helper, or the saved fights change. The arena's wraparound belongs to the `Arena` class (`src/arena.ts`, `world.arena`): ask it for the short way between two points (`dx`, `dy`, `distance`, `bearing`, `touching`) and to move or place one (`shift`, `place`, `pointFrom`), rather than doing sums with the arena's width and height. The computer pilot (`src/ai.ts`) works down its priorities in named steps (`avoidCentralBody`, `avoidHazards`, `avoidAsteroids`, `fight`, `cruise`) that fill in a `Situation`, which `want` then asks about each ability (`aimedWithin`, `hitTolerance`...); give a new threshold in a step a named constant at the top of that file (how far off it may aim and still fire is a setting, `ai.minimumAimToleranceDegrees` in `config/game.json`). How things change over time for the eye and ear is in `src/curves.ts` (`wave` for a pulse or flicker, `rampUp`/`rampDown` for fades, `lerp`, `clamp01`, `approach` for smooth following, `drain`): use those rather than a bare `Math.sin(t * ...)` or `Math.min(1, ...)`, and `FULL_TURN` rather than `Math.PI * 2`. The renderer (`src/render.ts`) keeps one view per thing in the world, and each kind of thing has its view class in `src/views/` (`ShipView`, `AsteroidView`, `WellView`, `PropView`...), which builds the meshes, poses them each frame in `update` and frees them in `dispose` (with `freeTree` from `src/dispose.ts`, which skips whatever was marked with `markShared`: mark any shape or material that more than one thing uses; free a lone material with `freeMaterial` rather than `dispose()`, which keeps its compiled shader for the next match); a new kind of entity gets a class there and a line in `src/views/index.ts`. Many small short-lived things drawn as one batch (sparks, exhaust, smoke) go through a `ParticlePool` (`src/particle-pool.ts`), which draws and uploads only the live ones; the arena is drawn once per wraparound copy in view each frame (`drawScenes`), so give anything new a true bounding shape rather than `frustumCulled = false`, or every copy pays for it (`e2e/draw-cost.spec.ts` counts). Whatever the arena and the sky (`drawScenes`) draw with a new material is built by the `ShaderGate` (`src/shader-gate.ts`) before the frame and kept out of sight until the browser has built it in the background, so a new effect needs no warming up by hand (without `KHR_parallel_shader_compile` the frame still waits for the build). The composer's own passes and the sky bake are built on the menu's first frames, outside the gate. A beam or any other straight path is a `Ray` (`src/ray.ts`): ask it how far `along` or `aside` something is and where it makes its `entry`. The `World` class (`src/sim.ts`)
holds the state and the order of a step; what happens in a step is in
`src/sim/<topic>.ts` as plain functions taking the world first
(`updateProjectile(world, p)`), so add simulation code to the file for its topic. A ship's
mesh is built by its hull type's file in `src/hulls/` (register a new one in
`src/hulls/index.ts`), using the toolkit from `models.ts`, the detail parts in `src/hulls/parts.ts` (pipes, vents,
plates, masts...) and the curved shapes in `src/hulls/shapes.ts`. `buildShipModel` joins every part
that keeps still into one mesh per material (`src/hull-merge.ts`), so another part costs next to nothing but another
material costs a draw call; wrap whatever the hull's `update` moves, scales or hides in `k.moving(...)` and any
material it changes in `k.live(...)` (`test/ship-models.test.ts` checks that, and each hull's triangles, draw calls
and reach). The
ships of the next match are built while a menu is up (`src/ship-yard.ts`, ordered by `Game.orderShips`). Hull plating textures are in `src/plating.ts`, organic and alien skins in `src/surfacegen.ts`. Look at a
hull in `/tools/ship-gallery.html?only=<ship id>` (dev server). Simulation tests are
grouped by feature (`test/weapons.test.ts`, `beams`, `fields`, `drones`,
`movement`, `firing`, `world`); set up worlds with `duel`, `run` and `hold` from
`test/arena.ts`, and use `ability(cfg, slot, type)` from `test/helpers.ts` to get
an ability as its exact type.

## Tests

- `mise run test`: unit tests (`test/*.test.ts`, plain `node --test`).
- `mise run e2e`: browser UI tests (`e2e/*.spec.ts`, Playwright Test). First
  time: `npx playwright install chromium`. They build the game and serve
  `dist/` on port 8790 (`node tools/serve.ts --built 8790`), so they test
  what ships. No network access is needed.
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
