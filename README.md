# Kirby Melee

**[Play it in your browser: sskirby.github.io/kirby-melee](https://sskirby.github.io/kirby-melee/)**

A browser-based, top-down 3D space duel. Two ships, human or computer controlled,
fight around a planet in a frictionless arena that wraps at the edges.

- **Crew** is health. It never regenerates; at zero the ship explodes.
- **Energy** regenerates at a different rate per ship and powers both abilities.
- Every ship has its own **thrust**, **turn rate**, top speed, mass and two abilities.
- The **planet** is indestructible and pulls on ships, asteroids and kinetic shots
  (inverse-square gravity). Energy weapons ignore gravity. Inside the dashed ring around it,
  thrust can push a ship past its top speed, more the closer it gets: dive in and burn to slingshot out.
- **Asteroids** orbit and collide. Shooting one flashes and darkens it; enough damage breaks it into smaller rocks that can be destroyed too. Set `asteroids.respawn` to `true` to have new rocks drift in.
- **Every match looks different**: a new planet (rocky, ocean, ice, magma or gas giant),
  up to 25% bigger or smaller with gravity to match, a different asteroid field and a
  new sky. It all comes from the match seed, so a replay or an online match shows the
  same arena to both players.
- The camera follows the fight, zooming out as the ships separate.
- Two humans can share one keyboard; either side can be the computer.

## Running it

The game is built with [Vite](https://vite.dev). The tools need Node, pinned in
`mise.toml`; with [mise](https://mise.jdx.dev) installed, `mise install` gets it.
The mise tasks run `npm install` for you whenever `package-lock.json` changes.

```sh
mise run serve      # dev server; or: npm start, or: node tools/serve.ts
# prints: Kirby Melee (<branch>) at http://localhost:8000/
```

`tools/serve.ts` takes the first free port from 8000 up, so each git worktree
can run its own copy at the same time (8000, 8001, 8002, ...). It prints the
branch with the URL so you can tell them apart. Pass a port to pin one
(`node tools/serve.ts 8005`). Caching is off, so a plain reload picks up
new commits after a `git pull`.

`mise run build` writes the finished site to `dist/`: the page, one bundled
script (three.js included; PeerJS in its own file, fetched the first time you go
online), the stylesheet, and a plain copy of `config/`. Any static web server can
serve `dist/`; `mise run preview` (or `node tools/serve.ts --built`) builds and
serves it. Browsers won't load the JSON config from a `file://` page.

three.js and PeerJS come from npm at the exact versions in `package-lock.json`
and are bundled into the build, so the game never loads code from a CDN.

`mise run test` and `mise run simulate` match `npm test` and `npm run simulate`.
`mise run e2e` builds the game and runs the browser UI tests on that build with
Playwright (run `npx playwright install chromium` once first). `mise run
typecheck` (or `npm run typecheck`) checks the TypeScript. GitHub Actions runs
all three on every PR, and deploys `main` to GitHub Pages.

The code is TypeScript. Nothing compiles it to JavaScript files: Node runs the
`.ts` files directly (tests and tools) and Vite bundles them for the browser,
both by stripping the types, so `tsc` only checks them. That is why the code
sticks to syntax that can simply be erased (no `enum` or `namespace`).

### Controls (change them in `config/controls.json`)

| | Turn | Thrust | Primary | Special |
|---|---|---|---|---|
| Player 1 | A / D | W | F | G |
| Player 2 | ← / → | ↑ | . | / |

In the ship picker each player uses their own keys: thrust (W / ↑) or left moves up
the list, down (S / ↓) or right moves down, special toggles human/computer, and primary marks you
ready. Holding an up or down key repeats it, at your system's key-repeat delay and rate.
The match starts when every human player is ready (Enter also starts it).
Tab switches the menu between a single **Duel** and a **Team battle** (`mode` in `controls.json`).
Esc pauses; in the pause menu either player's up / down keys pick Resume or Quit to menu
and Enter confirms. Enter rematches, M toggles sound (remembered between visits; `mute` in `controls.json`). Some keyboards can't register many keys at
once (ghosting); if one player's keys stop responding, try different bindings.

## Modding

Everything about combat lives in JSON under `config/`. Reload the page after editing.
The build copies these files as they are rather than bundling them, so you can also
edit `config/` in a built copy (`dist/config/`) without rebuilding.

### Tweaking config in the browser

**Tweak config** on the main menu edits any of these files as JSON right in the
page, no server access needed (so it also works on the GitHub Pages copy).
**Save & reload** checks that the game can load the result, then restarts with it.

- Tweaks are saved in the browser (`localStorage`), not in the files. Each one is
  stored as a [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7386) of just the
  fields you changed, so updates to the game's own config still come through for
  everything you didn't touch. Arrays are replaced whole.
- Tweaked files are highlighted in the file list with a count of changed values.
  Inside a file, the gutter marks lines that differ from the default (yellow),
  edits not saved yet (blue) and removed lines (red); hover a marker to see the default, and click its ↺ to put just that change back.
  A ruler on the right shows every change in the file; click a mark to jump to it.
- **Copy ship** (on a ship's page) adds a new ship based on that one.
- **Restore default** undoes your changes to one file; **Reset all tweaks** undoes all of them.
- **Export tweaks** downloads them as one JSON file; **Import tweaks** replaces yours with such a file.
- Online, the host's config wins: when you join a game, the host's tweaks are sent
  to you and you play with them until you leave (your own saved tweaks are not
  changed). Your controls and sound settings stay your own.
- Saved and exported tweaks record the config format version. When an update
  renames or moves config fields, old tweaks are carried over automatically
  (`src/migrations.ts`); any that no longer have a place are dropped with a
  message saying which. If you change the format in a mod or a fork, add a
  migration step there.
- If a tweak stops the game from starting, the error screen offers to start without
  tweaks (or add `?notweaks` to the URL) or to delete them.

- `config/game.json`: arena size, physics timestep, gravity, planet, asteroids,
  collision damage, start positions, AI skill, camera zoom and colors.
  `roasts` holds the jokes the result screen makes about a ship that crashed into
  the planet or an asteroid at `topSpeedFraction` of its top speed or faster ({ship}, {planet} and {speed}
  are filled in; add your own lines, or set `enabled` to `false`).
  `render` also sets the look: bloom strength, nebula color palettes, galaxy count,
  star count; `planet.colors` and `planet.seed` shape the procedurally generated planet.
  `planet.slingshot` is the dashed ring around the planet: inside `radius` planet radii,
  thrust may push a ship past its top speed, by 1x at the ring rising in a straight line
  to `maxSpeedMultiplier` times at the planet's surface (elsewhere thrust stops at top
  speed). So a slow ship can dive, burn at the bottom and fling itself out of a heavy
  planet's pull, and the closer it dares to dive, the faster it leaves. Set `radius` to
  0 to turn it off.
  `variety` rolls each match's look from its seed (set `enabled` to `false` to always
  use the configured planet and asteroids): `planetSize` (radius multiplier range),
  `massExponent` (mass = `planet.mass` × size^exponent; 3 = same density, so bigger
  planets pull harder), `asteroidCount` ([min, max]), `nebulaPalettes` (how many of
  `render.nebulaPalettes` one sky uses) and `planetTypes`, each with a `look` (`terran`,
  `water`, `ice`, `magma`, `gas`), `weight`, `names`, `palettes`, `atmosphereColors`,
  `clouds`, `cloudColor`, `land`, `iceCaps`, `glow`, `rotationSpeed` and `asteroidColors`.
  The code is in `src/theme.ts`.
  `render.explosion` tunes ship explosions: `maxPieces`, `extraShards`, `debrisSpeed`,
  `debrisSpin`, `debrisLife` ([min, max] ranges), `fireballPuffs`, `secondaryBlasts`,
  `sparks`, `smoke` (defaults in `src/explosions.ts`).
- `config/controls.json`: key bindings (`KeyboardEvent.code` names), including `pause`, `mute` and `mode`.
- `config/teams.json`: team battle budgets and rules (see [Team battles](#team-battles)).
- `config/sound.json`: sound effects (see [Sound](#sound)).
- `config/ships/index.json`: which ships appear in the picker.
- `config/ships/<id>.json`: one file per ship.

Any field you leave out of a ship falls back to a default (see `src/config.ts`).

### Ship fields

| Field | Meaning |
|---|---|
| `id`, `name`, `inspiration` | Identity; `id` must match the file name in `index.json` |
| `score` | Balance score for forming even teams |
| `crew` | Hit points |
| `energy.max`, `energy.regenPerSecond` | Battery size and recharge rate |
| `mass` | Used for collisions and being pushed by kinetic shots |
| `radius` | Collision size; the model is scaled to it |
| `thrust` | Acceleration in units/s² |
| `maxSpeed` | Thrust can't take you past this, but gravity can |
| `turnRate` | Degrees per second |
| `crewMax` | Cap for crew healing (crew stealing); defaults to `crew` |
| `model` | `type` (`fighter`, `swarm`, `dart`, `cruiser`, `carrier`, `crescent`, `crystal`, `alien`, `organic`, `raptor`, `raider`, `saucer`), `color` (hull), `accent` (trim and glowing details), `engine` (flames and engine glow), optional `windows` (lit window color), `scale`. Preview every hull at `/tools/ship-gallery.html` (`?view=top` for the in-game angle) |
| `primary`, `secondary` | Abilities, see below |
| `ai.preferredRange` | Distance the computer pilot tries to fight at |

### Ability types

Every ability has `name`, `type`, `energyCost` and `color`, plus an optional `cooldown`
(seconds, default 0). Holding a key repeats an ability at one shared rate for every
ship, `combat.repeatsPerSecond` in `config/game.json` (8), so energy capacity and regen
are what limit how long a ship can keep firing. An ability that lasts a while (shield,
buff, cloak, a grapple's hold) can't be renewed while it is still on: pressing or
holding does nothing until it runs out, and a held key fires it again the moment it
does, if there is energy. Defaults for every field are in `src/config.ts`.

| Type | What it does | Fields |
|---|---|---|
| `projectile` | Fires shots | `speed`, `damage`, `lifetime`, `radius`, `mass` (0 = no push), `gravity`, `inheritVelocity`, `count`, `spread` (degrees, 360 = ring), `spacing` (gap between side-by-side shots), `sides` (fire the volley in each of these directions, degrees off the nose: `[90, -90]` = broadsides), `jitter` (random aim error, degrees), `recoil` (1 = the shots' momentum shoves the ship back), `muzzles`, `homing` {`turnRate`, `acceleration`, `maxSpeed`}, `shootable`, `destroysProjectiles` (flak), `triggerRadius` (proximity mine), `maxActive`, `burstOnRelease` + `burst` {`count`, `damage`, `speed`, `lifetime`}, `tether` {`duration`, `reelSpeed`, `minLength`} (grapples the ship it hits and reels it in), `well` {`strength`, `radius`, `duration`, `softening`} (opens a gravity well where it stops; `strength` is like the planet's mass), `look` (`bolt` glowing energy, `slug` kinetic shell, `missile`, `mine` spore pod, `crystal`, `claw`, `spit` bio-plasma, `plasma`, `singularity`; models in `src/props.ts`) |
| `beam` | Instant hit along the heading | `range`, `damage`, `width`, `chargeTime`, `pierces`, `sweepArc` + `sweepTime`, `crewStolen`, `energyDrain` (energy taken from the ship it hits), `scalesWithEnergy` (spends the whole battery; damage times energy spent / `energyCost`) |
| `channel` | Held: drains energy while the key is down. Locks on to the enemy in `range` and pulls it in (tractor beam) and/or bleeds off its speed (`drag`, stasis web); with `damagePerSecond` it is instead a beam burning whatever is in front of the ship | `drainPerSecond`, `range`, `pullForce`, `drag` (per second), `damagePerSecond`, `width` |
| `summon` | Launches drones | `drone` (`fighter` circles and shoots, `leech` latches on, `swarmer` flies into the enemy and bursts for `damage`), `count`, `maxActive`, `droneCrew`, `droneLifetime`, `droneRadius`, `speed`, `turnRate`, `damage`, `fireCooldown`, `drainPerSecond`, `drainTime`, `crewFromShip` (each drone takes `droneCrew` crew from the ship; when its `droneLifetime` ends it flies home and docks, returning whatever crew survived) |
| `shield` | Blocks all damage | `duration` |
| `buff` | Temporary modifiers | `duration`, `thrustMultiplier`, `maxSpeedMultiplier`, `zeroVelocity`, `ignoreGravity`, `ramDamage` (the next hard collision with a ship deals this on top of the bump, the rammer takes none, and the buff ends), `evadeChance` (each enemy shot or beam hit has this chance to pass through) |
| `area` | Radial push around the ship | `radius`, `push`, `destroysEnergyProjectiles` |
| `cloak` | Invisible until it attacks, is hit, presses again or runs out | `duration`, `firstShotMultiplier` |
| `maneuver` | Instant turn | `rotate` (degrees), `velocity`: `keep` (keep drifting the same way), `rotate` (velocity turns with the ship, so a 180 flip reverses course) or `stop` |
| `blink` | Short forward teleport | `distance`, `invulnerableTime` |
| `teleport` | Jump after a delay | `spoolTime`, `destination`: `random` (at least `minDistanceFromEnemy` away) or `behindEnemy` (`behindDistance` behind it, on its course and heading) |
| `rewind` | Jump back to where the ship was `seconds` ago: place, speed and heading (crew and energy stay as they are) | `seconds`, `invulnerableTime` |

New ability types go in `useAbility()` in `src/sim.ts`, their fields in
`src/types.ts`, defaults in `src/config.ts`, and AI use in `want()` in `src/ai.ts`.

### The roster

The 24 ships come from the roster design (`config/roster-source.json`). To re-import
after the roster changes:

```sh
node tools/import-roster.ts config/roster-source.json
```

Visual choices (hull model, colors) live in the importer's `STYLE` table; each
ship file's `model` block survives a re-import.

### Sound

Sounds are synthesized live with the Web Audio API, so there are no audio files:
each sound in `config/sound.json` is a small recipe. Browsers only allow audio after
a key press or click, so the game is silent until then. The AI demo behind the menu
plays at `menuVolume` times the `masterVolume`.

- `events` says which sound plays when something happens:
  - `ability.<type>` when a ship uses an ability, or `ability.projectile.<look>` for a
    particular kind of shot (`ability.projectile.missile`). A ship's ability can override
    this with `"sound": "<name>"`, or `"sound": false` for silence. Abilities whose noise
    comes later than the button press (beams that charge up, jump drives that spool)
    are covered by the world events below instead.
  - World events: `hit`, `deflect`, `beam`, `charge`, `blink`, `cloak`, `spool`, `over`,
    `phase` (a shot passing through a holo-field), `drain`, `tether` / `snap` (grapple
    hooks and lets go), `ram`, `well` / `collapse` (gravity well opens and closes),
    `explosion` (or by what blew up: `explosion.ship`, `explosion.drone`,
    `explosion.mine`, `explosion.asteroid`), `bump` for collisions (louder the faster
    things hit, full volume at `bumpMaxVolumeSpeed`), `unlock` for the blip when sound
    turns on, and so on.
  - Held states, played as loops for as long as they last: `thrust` while a ship's
    engine burns (silent while cloaked), `tractor` while a tractor beam or stasis web
    is held and `channelBeam` while a held beam burns.
- `master` shapes everything: `lowpass` (Hz) tames harsh highs, `bassBoost` (dB below
  200 Hz) adds body, `compressor` keeps stacked explosions from clipping, and `reverb`
  gives every sound a tail in a big, dark space: `seconds` long, `damping` (Hz, lower is
  darker), `volume` of the reverb, and `send`, how much of each sound goes into it unless
  the recipe says otherwise (`false` turns it off).

The speaker button in the bottom-right corner shows whether sound is on, muted, or
waiting for a key press, and toggles mute when clicked.

Preview every recipe at `/tools/sound-board.html` (dev server, `mise run serve`): it plays
each sound, draws its waveform and can play the same sound from `main` to compare.

- `sounds` holds the recipes. Fields:

| Field | Meaning |
|---|---|
| `wave` | `sine`, `square`, `sawtooth`, `triangle`, or noise: `noise` (white, hissy), `pink` (fuller) or `brown` (deep rumble) |
| `freq` | Pitch in Hz, or `[start, end]` for a sweep |
| `duration` | Seconds, or `"time"` to last as long as a charge-up or jump spool |
| `attack`, `hold`, `volume` | Fade-in seconds, seconds held at full volume before the fade-out, and peak volume (0 to 1) |
| `delay` | Seconds after the sound starts before this layer starts |
| `unison`, `spread`, `width` | Play `unison` copies detuned across `spread` cents (default 15) and spread across the stereo field by `width` (0 to 1, default 0.5): thick, chorused tones |
| `fm` | `{ "ratio": 2, "depth": Hz or [start, end] }`: a second oscillator at `ratio` x the pitch (or at `"freq"`) bends the pitch by up to `depth` Hz. Whole ratios sound bright, odd ones (1.41, 2.76) metallic; sweep `depth` to 0 for a bell or clang |
| `filter` | `{ "type": "lowpass"/"highpass"/"bandpass", "freq": Hz or [start, end], "q": 1 }` |
| `drive` | Saturation: 0 is clean, around 0.5 gritty, more is fuzz |
| `vibrato` | `{ "rate": Hz, "depth": Hz }` pitch wobble |
| `tremolo` | `{ "rate": Hz, "depth": 0 to 1 }` volume wobble |
| `pan` | Stereo offset of a layer, -1 (left) to 1 (right) |
| `repeat` | `{ "count": 12, "every": 0.04, "jitter": 0.7, "decay": 0.9, "detune": 600 }`: play the layer `count` times, `every` seconds apart (randomized by `jitter`, 0 to 1), each `decay` x as loud and up to `detune` cents off: crackles, debris, rattles |
| `reverb` | How much of the sound goes into the space reverb, 0 to 1 (default `master.reverb.send`) |
| `layers` | List of recipes played together (e.g. a boom plus a crackle) |
| `sequence`, `step` | List of recipes played one after another, `step` seconds apart |
| `detune` | Random pitch variation in cents, so repeats don't sound identical |
| `minInterval` | Minimum seconds between plays of this sound |
| `loop`, `fade` | Marks a recipe for a held state; `fade` is the seconds it takes to fade in and out. Loops can have `layers` too |
| `sizePitch` | Loops: the pitch follows the ship's size, (30 / radius) ^ `sizePitch`, so small ships' engines whine and big ones rumble |
| `positional` | `false` to keep it centred instead of panned toward its source |

## Team battles

Pick **Team battle** at the top of the menu (or press Tab). Each player sets a
**budget** and gets a random team of ships whose balance scores add up to no more than
it. There is no set team size: it follows from the budget, about one ship per 20 points
(scores run 12 to 27), so 100 points gives 4 to 6 ships. A team can hold the same ship
twice, but never with fewer than 3 other ships between the copies. Budgets are per player, so a stronger player can take a smaller one as a handicap.
In the picker, thrust (W / ↑) raises your budget, down (S / ↓) lowers it, left or right
draws a new team, and primary marks you ready.

The teams fight one duel at a time, in the order shown. The winner stays in with the
crew it has left (crew still out in crewed drones counts as aboard) and faces the other
team's next ship in a fresh arena; if both ships die, both teams send their next one.
The battle ends when a team has no ships left, or as a draw if the last two ships take
each other out. Between duels the standings show for a few seconds, then the next duel
starts (Enter skips the wait). Rematch replays the same teams; Change teams goes back
to the menu. Team battles work online too: each player sets their own budget, and the
host's simulation decides how each duel ended.

`config/teams.json` settings:

| Field | Meaning |
|---|---|
| `defaultBudget`, `minBudget`, `maxBudget`, `budgetStep` | Budget range in balance-score points, and how far one key press moves it |
| `allowDuplicates` | `true` lets a team hold more than one of the same ship |
| `duplicateGap` | With duplicates allowed, at least this many other ships fight between two copies of the same ship |
| `drawAttempts` | Random teams tried per draw; the one that spends the most of the budget is kept |
| `survivorKeepsCrew` | `false` repairs the winner of a duel to full crew before its next one |
| `survivorKeepsEnergy` | `true` carries the winner's energy into its next duel instead of refilling it |
| `intermissionSeconds` | How long the standings show before the next duel starts on its own |

## Online play

Two people on different computers can fight each other. Click **Play online**, then
**Host a game** and send your friend the five-letter room code or the invite link
(`?join=CODE`). They type the code under **join a friend's game**, or just open the link.
The host is Player 1. Each of you picks your own ship (either set of keys works) and
presses ready; the match starts when you both are. Either of you can press Esc to pause
the match for both players, and either of you can resume it (or leave the game).

How it works: the two browsers talk directly over WebRTC. A signalling broker only
introduces them; by default that's the free public [PeerJS](https://peerjs.com) cloud
server, and the PeerJS library loads (from the game's own site) the first time you go online.
Only key presses cross the network. Both browsers run the same simulation from the
same seed, and each key press takes effect `inputDelayMs` later on both screens, so
the fight is identical everywhere and neither player is favoured. Once a second the
two sides compare a fingerprint of the world; if they disagree (different browsers
can round floating-point maths differently) the host's world is copied to the guest.
Both players need the same game version and config files, or the game refuses to start.

`config/net.json` settings:

| Field | Meaning |
|---|---|
| `peerjs` | Options for `new Peer()`. Empty uses the PeerJS cloud broker and its STUN/TURN servers. Set `host`, `port`, `path`, `secure` to use your own [PeerServer](https://github.com/peers/peerjs-server), and `config.iceServers` for your own STUN/TURN servers |
| `roomPrefix` | Prepended to the room code to make the broker id (keeps us apart from other PeerJS apps) |
| `roomCodeLength`, `roomCodeAlphabet` | Shape of room codes (no 0/O or 1/I/L by default) |
| `inputDelayMs` | How long after a key press it takes effect. Higher hides more lag but feels softer; if a player's ping is over about twice this, the game stutters while it waits |
| `hashCheckSeconds` | How often the two sides compare worlds |
| `waitingNoticeSeconds` | Show "Waiting for opponent..." after stalling this long |
| `connectTimeoutSeconds` | Give up connecting after this long |
| `pingSeconds` | How often to measure the round trip shown at the bottom of the screen |

Some networks (strict corporate firewalls, some mobile carriers) block direct
connections; the PeerJS defaults include a TURN relay that usually gets around that.

## Balancing

`npm run simulate` (or `node tools/simulate.ts 100 lancer bastion`) runs headless
AI-vs-AI matches with the real simulation and prints win rates per pairing.

`node tools/record-reel.ts reel.mp4` records real AI-vs-AI matches from the game
page into a video (needs Playwright and ffmpeg).

## Code layout

| File | Role |
|---|---|
| `src/sim.ts` | Simulation: physics, gravity, abilities, collisions. No DOM, runs in Node |
| `src/theme.ts` | Each match's look (planet type, size and gravity, asteroids, sky), rolled from the match seed |
| `src/ai.ts` | Computer pilot; produces the same input as a keyboard |
| `src/render.ts`, `src/models.ts` + `src/hulls2.ts`, `src/hulls3.ts`, `src/props.ts`, `src/explosions.ts`, `src/textures.ts` | three.js view (bloom, camera, effects), procedural ship meshes (more hulls in `hulls2.ts` and `hulls3.ts`), asteroid/drone/projectile meshes, ship explosions and debris, procedural planet/nebula/galaxy textures |
| `src/main.ts`, `src/ui.tsx`, `src/input.ts` | Game state and loop; menus, overlays and HUD (React); keyboard |
| `src/types.ts`, `src/entities.ts` | TypeScript types for the config files, and for the simulation's ships, shots, drones and events |
| `src/teams.ts` | Team battles: random teams within a budget, and the duel-by-duel standings. No DOM, runs in Node |
| `src/audio.ts` | Synthesized sound effects from `config/sound.json` |
| `src/net.ts`, `src/netstate.ts` | Online play: PeerJS connection, lockstep inputs, world fingerprint and save/restore |
| `vite.config.ts`, `tools/serve.ts` | Build (`dist/`) and dev server |
| `tools/simulate.ts` | Balance simulator |
| `tools/import-roster.ts` | Roster to ship config converter |
| `tools/record-reel.ts` | Demo reel recorder |
| `tools/ship-gallery.html` | Every ship model side by side, lit like the game (dev server only); `?props` shows asteroids, drones and projectiles |
| `tools/sound-board.html` | Every sound recipe with a play button and waveform, and the same sound from `main` to compare (dev server only) |
| `test/` | `npm test` |
