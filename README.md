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
- **Asteroids** orbit and collide. Shooting one flashes and darkens it; enough damage breaks it into smaller rocks that can be destroyed too. Destroyed rocks come back `asteroids.respawnDelay` seconds later (set `asteroids.respawn` to `false` to keep them gone).
  Each match has 10 to 20 of them, laid out one of two ways: a **belt** (a ring round the
  planet at a distance rolled per match, all orbiting the same way; ships that would start
  in it start just inside or outside it instead) or a
  **meteor shower** (rocks streaking across the arena, all roughly the same way, with a new
  one coming in at the edge as each leaves; shot ones come back there too).
- Some matches are fought round a **star** or a **black hole** instead: denser than a planet,
  so they pull harder without being bigger, and each has a hazard you can see coming a few
  seconds ahead. A star's solar flare swells on its surface and marks the wedge it will sweep,
  then erupts and disables every ship its front catches (a shield keeps it out). A black hole's
  ion jets point both ways along a slowly turning axis; they glow before they fire, then push
  ships, asteroids and kinetic shots away along them.
- **Every match looks different**: a new planet (rocky, ocean, ice, magma or gas giant), star or black hole,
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
new commits after a `git pull`. To try it on a phone on the same Wi-Fi,
`mise run serve --lan` also listens on the local network and prints the
address to open (anyone on that network can reach it while it runs).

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
typecheck` (or `npm run typecheck`) checks the TypeScript. `mise run tla`
model-checks the online protocol (see `tla/README.md`). GitHub Actions runs
all four on every PR, and deploys `main` to GitHub Pages.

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

### Touch screens

On a phone or tablet, your left thumb flies with an aiming stick and your
right thumb has the two ability buttons; the II button at the top pauses.
Touch anywhere in the lower left and drag: the ship turns toward where you
point, at its own turn rate, and stops when it faces that way. Push past the
dashed inner ring to thrust as well; lift your thumb to coast. The stick only
ever presses the same turn and thrust keys a keyboard player has (one tick at
a time, like the computer pilot), so it can't turn a ship faster, and online
play and replays are unchanged; what it adds is exact aim, to make up for a
small screen and thumbs covering it. Holding an ability button repeats it like
holding its key. The stick flies the first human player (online: your ship),
so one phone is one player.

Play with the phone held sideways. The first tap asks for full screen where
the browser allows it (Android); on an iPhone, Share → Add to Home Screen opens
it full screen. The controls show after a touch and hide again when a key is
pressed, so a laptop with a touch screen keeps the keyboard.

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
  changed). Your controls and sound settings stay your own. Only the host has
  **Tweak config** online: there it reads **Save & apply**, which keeps the game
  going and sends the new tweaks to the other player and anyone watching, in time
  for the next match.
- Saved and exported tweaks record the config format version. When an update
  renames or moves config fields, old tweaks are carried over automatically
  (`src/migrations.ts`); any that no longer have a place are dropped with a
  message saying which. If you change the format in a mod or a fork, add a
  migration step there.
- If a tweak stops the game from starting, the error screen offers to start without
  tweaks (or add `?notweaks` to the URL) or to delete them.

- `config/game.json`: arena size, physics timestep, gravity, the central body (the planet in the middle), asteroids,
  collision damage, start positions, AI skill, camera zoom and colors.
  `roasts` holds the jokes the result screen makes about a ship that crashed into
  the central body or an asteroid at `topSpeedFraction` of its top speed or faster ({ship}, {body} and {speed}
  are filled in; add your own lines, or set `enabled` to `false`).
  `render` also sets the look: bloom strength, nebula color palettes, galaxy count,
  star count; `render.quality` sets how desktops (`high`) and phones and tablets
  (`low`) draw: pixel ratio, bloom, multisampling (`?quality=high` / `?quality=low`
  forces either, `?fps` shows the frame rate); `centralBody.colors` and `centralBody.seed`
  shape the procedurally generated planet.
  `centralBody.slingshot` is the dashed ring around it: inside `radius` of its radii,
  thrust may push a ship past its top speed, by 1x at the ring rising in a straight line
  to `maxSpeedMultiplier` times at its surface (elsewhere thrust stops at top
  speed). So a slow ship can dive, burn at the bottom and fling itself out of a heavy
  body's pull, and the closer it dares to dive, the faster it leaves. Set `radius` to
  0 to turn it off.
  `asteroids.count` is a [min, max] range rolled per match (`[n, n]` for exactly n), and
  `asteroids.layout` is `belt`, `shower` or `random` (one of `asteroids.layouts`
  per match, by `weight`); each layout's settings are in `asteroids.layouts` (see its `_doc`).
  The code is in `src/sim/asteroids.ts`.
  `variety` rolls each match's look from its seed (set `enabled` to `false` to always
  use the configured central body; the asteroids' count and layout are rolled either way): `centralBodySize` (radius multiplier range),
  `massExponent` (mass = `centralBody.mass` × size^exponent; 3 = same density, so bigger
  bodies pull harder), `nebulaPalettes` (how many of
  `render.nebulaPalettes` one sky uses) and `centralBodyTypes`, each with a `look` (`terran`,
  `water`, `ice`, `magma`, `gas`), `weight`, `names`, `palettes`, `atmosphereColors`,
  `clouds`, `cloudColor`, `land`, `iceCaps`, `glow`, `rotationSpeed` and `asteroidColors`;
  `kind` (`planet`, `star` or `blackHole`) and `density` (mass multiplier) make a type a star
  or a black hole. `centralBody.kind` does the same with `variety` off.
  `centralBody.solarFlares` and `centralBody.ionJets` set the stars' and black holes' hazards:
  how long the calm spell (`interval`, [min, max]) and the warning last, how far they reach,
  how wide they are, how long a flare disables a ship (`disableSeconds`) and how hard a jet
  pushes (`push`, falling to nothing at its far end). The code is in `src/sim/hazards.ts`.
  The code is in `src/theme.ts`.
  `hazardLevels` are the Hazards switch's low, normal and high multipliers: more or
  fewer stars and black holes, flares and jets more or less often, more or fewer asteroids
  coming back sooner or later, and a bigger or smaller largest central body (see its `_doc`;
  the code is in `src/hazard-level.ts`).
  `render.explosion` tunes ship explosions: `maxPieces`, `extraShards`, `debrisSpeed`,
  `debrisSpin`, `debrisLife` ([min, max] ranges), `fireballPuffs`, `secondaryBlasts`,
  `sparks`, `smoke` (defaults in `src/explosions.ts`).
- `config/controls.json`: key bindings (`KeyboardEvent.code` names), including `pause`, `mute` and `mode`.
- `config/teams.json`: team battle budgets and rules (see [Team battles](#team-battles)).
- `config/sound.json`: sound effects (see [Sound](#sound)).
- `config/ships/index.json`: which ships appear in the picker.
- `config/ships/<id>.json`: one file per ship.

Any field you leave out of a ship falls back to a default.

### Ships and abilities

**[docs/config-reference.md](docs/config-reference.md)** lists every ship field and,
for each of the 14 ability types, every field with its default and what it does. The
config editor shows the same notes for the field under the cursor.

Holding a key repeats an ability at one shared rate for every ship
(`combat.repeatsPerSecond` in `config/game.json`), so energy capacity and regen are
what limit how long a ship can keep firing; there are no per-ability cooldowns. An
ability that lasts a while (shield, buff, cloak, a grapple's hold) can't be renewed
while it is still on: pressing or holding does nothing until it runs out, and a held
key fires it again the moment it does, if there is energy.

Everything about one ability type is in `src/abilities/<type>.ts`: its config shape,
defaults, a description of each field (the type checker insists every field has one)
and how the stat card words it. The reference is generated from those files
(`mise run docs`; a test fails while it is out of date). The simulation in
`useAbility()` in `src/sim/abilities.ts` carries them out, and `want()` in `src/ai.ts` decides when the
computer pilot uses them.

### The roster

Each ship is one file in `config/ships/`, and that file is the whole ship: stats,
abilities, AI hints and its model (hull type and colours). To add a ship, copy a
file, name the file and its `id` the same, and add the id to
`config/ships/index.json`. `docs/config-reference.md` explains every field.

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
  - Being struck: `hit` (crew lost), `deflect` (a shield or invulnerability took it) and
    `impact` (a shot hitting a rock, a drone or another shot) can each be split by weapon.
    The most specific one listed plays: `hit.<look>` for a kind of shot (`hit.claw`),
    `hit.beam` or `hit.blast` (explosions), then `hit.kinetic` for shots with mass or
    `hit.energy` for massless ones, then plain `hit`. A shot's hit is louder the more damage
    it does: full volume at `hitMaxVolumeDamage`, `hitMinVolume` for a scratch.
  - Other world events: `beam`, `charge`, `blink`, `cloak`, `spool`, `over`,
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
| `freq` | Pitch in Hz, or `[start, end]` for a sweep (exponential, like the filter's) |
| `sweep` | Seconds the `freq` sweep takes, then it holds (default: the whole layer). A fast drop (0.03 to 0.08) makes a "pew" |
| `duration` | Seconds, or `"time"` to last as long as a charge-up or jump spool |
| `attack`, `hold`, `volume` | Fade-in seconds, seconds held at full volume before the fade-out, and peak volume (0 to 1) |
| `delay` | Seconds after the sound starts before this layer starts |
| `unison`, `spread`, `width` | Play `unison` copies detuned across `spread` cents (default 15) and spread across the stereo field by `width` (0 to 1, default 0.5): thick, chorused tones |
| `fm` | `{ "ratio": 2, "depth": Hz or [start, end] }`: a second oscillator at `ratio` x the pitch (or at `"freq"`) bends the pitch by up to `depth` Hz. Whole ratios sound bright, odd ones (1.41, 2.76) metallic; sweep `depth` to 0 for a bell or clang |
| `filter` | `{ "type": "lowpass"/"highpass"/"bandpass", "freq": Hz or [start, end], "q": 1 }`, plus `sweep` (seconds the cutoff sweep takes) and `lfo: { "rate": Hz, "depth": cents }` to wobble the cutoff (wah, pulsing force fields) |
| `resonate` | `{ "freqs": [Hz, ...], "q": 40 }`: narrow filters that ring at those frequencies. Run a short noise layer through odd-spaced ones (420, 1130, 1870) for struck metal, glass or stone |
| `ring` | `{ "freq": Hz or [start, end], "ratio": 1.5, "mix": 1 }`: ring modulation, multiplying the layer by an oscillator at `freq` (or `ratio` x the pitch). Metallic, robotic, bell-like; a few Hz gives a throb |
| `crush` | Bitcrush: round the wave to this many bits (2 harsh, 4 retro, 6 light grit) |
| `drive` | Saturation: 0 is clean, around 0.5 gritty, more is fuzz |
| `vibrato` | `{ "rate": Hz, "depth": Hz }` pitch wobble |
| `tremolo` | `{ "rate": Hz, "depth": 0 to 1 }` volume wobble |
| `pan` | Stereo offset of a layer, -1 (left) to 1 (right) |
| `repeat` | `{ "count": 12, "every": 0.04, "jitter": 0.7, "decay": 0.9, "detune": 600 }`: play the layer `count` times, `every` seconds apart (randomized by `jitter`, 0 to 1), each `decay` x as loud and up to `detune` cents off: crackles, debris, rattles |
| `reverb` | How much of the sound goes into the space reverb, 0 to 1 (default `master.reverb.send`) |
| `layers` | List of recipes played together (e.g. a boom plus a crackle) |
| `sequence`, `step` | List of recipes played one after another, `step` seconds apart |
| `detune` | Random pitch variation in cents, so repeats don't sound identical |
| `vary` | `{ "pitch": 0.06, "filter": 0.1, "volume": 0.08 }`: each play picks a factor within ± these fractions, so rapid fire doesn't sound robotic. The top-level `vary` is the default for every one-shot; a recipe's own replaces it, and `false` turns it off (chimes, jingles) |
| `minInterval` | Minimum seconds between plays of this sound |
| `loop`, `fade` | Marks a recipe for a held state; `fade` is the seconds it takes to fade in and out. Loops can have `layers` too |
| `holdFor`, `start` | A loop can be an ability's sound (the Ravager's flamethrower, `flameRoar`): it then runs while the trigger keeps firing and stops `holdFor` seconds (default 0.3) after the last shot. `start` names a one-shot to play as any loop starts (`flameIgnite`) |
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

Anyone else who opens the same code or link after your opponent has joined watches as a
spectator, up to `maxSpectators`. They see the ship picker and every match and team-battle
duel live, can join in the middle of one, and stay through rematches, but they can't pick,
pause or play. The players see how many people are watching. When either player leaves,
the game ends for the spectators too.

How it works: the two browsers talk directly over WebRTC. A signalling broker only
introduces them; by default that's the free public [PeerJS](https://peerjs.com) cloud
server, and the PeerJS library loads (from the game's own site) the first time you go online.
Only key presses cross the network. Both browsers run the same simulation from the
same seed, and each key press takes effect a moment later on both screens (the input
delay), so the fight is identical everywhere and neither player is favoured. The delay
follows the lag: each player's is half the slowest round trip of the last ten seconds
(but one, which is more often a long frame than the network), plus a margin, so a game on a laggy link plays on smoothly with softer controls rather
than stuttering, and one on a quick link feels snappier. The bottom of the screen shows
the ping and the delay. Once a second the
two sides compare a fingerprint of the world; if they disagree (different browsers
can round floating-point maths differently) the host's world is copied to the guest.
Both players need the same game version and config files, or the game refuses to start.

`config/net.json` settings:

| Field | Meaning |
|---|---|
| `peerjs` | Options for `new Peer()`. Empty uses the PeerJS cloud broker and its STUN/TURN servers. Set `host`, `port`, `path`, `secure` to use your own [PeerServer](https://github.com/peers/peerjs-server), and `config.iceServers` for your own STUN/TURN servers |
| `roomPrefix` | Prepended to the room code to make the broker id (keeps us apart from other PeerJS apps) |
| `roomCodeLength`, `roomCodeAlphabet` | Shape of room codes (no 0/O or 1/I/L by default) |
| `inputDelayMs` | How long after a key press it takes effect, at the start of a match before the ping is known (and always, with `adaptiveDelay` off). Higher hides more lag but feels softer; if a player's ping is over about twice this, the game stutters while it waits |
| `adaptiveDelay` | Each player's delay follows the lag: half the slowest round trip but one in the last `delayWindowSeconds`, plus `delayMarginMs`. It grows at once and shrinks smoothly. Online, the host's settings for this and the four below apply to both players |
| `minInputDelayMs`, `maxInputDelayMs` | The range the delay stays within. Past about twice the most, the game stutters again |
| `delayMarginMs` | Added to half the round trip, for the frame a message waits to be sent and read, and for jitter |
| `delayWindowSeconds` | How far back the slowest round trip counts |
| `hashCheckSeconds` | How often the two sides compare worlds |
| `waitingNoticeSeconds` | Show "Waiting for opponent..." after stalling this long |
| `connectTimeoutSeconds` | Give up connecting after this long |
| `pingSeconds` | How often to measure the round trip (shown at the bottom of the screen, and setting the delay) |
| `maxSpectators` | How many people can watch a game. Each one costs the host a little upload |

Some networks (strict corporate firewalls, some mobile carriers) block direct
connections; the PeerJS defaults include a TURN relay that usually gets around that.

If joining doesn't work, the Play online dialog says which step failed and what to try:
a mistyped or expired code, the matchmaking server out of reach, or a network that
blocks direct connections. The host's dialog says when someone tried to join but couldn't
get through, and when its own link to the matchmaking server drops (nobody can join until
it is back; if it doesn't come back, the code stops working and the host hosts again). If
you loaded the page at different times and the site was updated in between, the one with
the older copy is told so and offered a reload. The live site reports each failure, without
the room code, to the error reports (see `src/telemetry.ts`).

## Balancing

`npm run simulate` (or `node tools/simulate.ts 100 lancer bastion`) runs headless
AI-vs-AI matches with the real simulation and prints win rates per pairing.

`node tools/record-reel.ts reel.mp4` records real AI-vs-AI matches from the game
page into a video (needs Playwright and ffmpeg).

## Code layout

| File | Role |
|---|---|
| `src/sim.ts`, `src/sim/` | Simulation, no DOM, runs in Node. `sim.ts` is the World (state, gravity, the order of a step); `src/sim/` holds what happens in a step, one file per topic: `ships`, `abilities`, `projectiles`, `beams`, `drones`, `fields`, `damage`, `collisions`, `hazards` (stars' flares, black holes' jets) |
| `src/theme.ts` | Each match's look (central body type, size and gravity, asteroids, sky), rolled from the match seed |
| `src/ai.ts` | Computer pilot; produces the same input as a keyboard |
| `src/render.ts`, `src/models.ts`, `src/hulls/`, `src/props.ts`, `src/explosions.ts`, `src/textures.ts` | three.js view (bloom, camera, effects); ship meshes: the shared toolkit in `models.ts` and one file per hull in `src/hulls/` (registered in `src/hulls/index.ts`); asteroid/drone/projectile meshes, ship explosions and debris, procedural planet/nebula/galaxy textures |
| `src/main.ts`, `src/ui.tsx`, `src/input.ts` | Game state and loop; menus, overlays and HUD (React); keyboard |
| `src/touch.ts`, `src/touch-ui.tsx` | Touch controls: the aiming stick's geometry and steering (no DOM); the on-screen stick and buttons |
| `src/ui-layout.ts` | Where floating UI goes (the ship stat card), as plain geometry with no DOM |
| `src/abilities/` | One file per ability type: config shape, defaults, what each field does, stat-card wording |
| `src/ship-fields.ts`, `src/config-docs.ts`, `src/jsonpath.ts` | What each ship field does; the field help in the config editor and `docs/config-reference.md` |
| `src/types.ts`, `src/entities.ts` | TypeScript types for the config files, and for the simulation's ships, shots, drones and events |
| `src/teams.ts` | Team battles: random teams within a budget, and the duel-by-duel standings. No DOM, runs in Node |
| `src/audio.ts` | Synthesized sound effects from `config/sound.json` |
| `src/online.ts`, `src/protocol.ts`, `src/net.ts`, `src/netstate.ts` | Online play: the host / join dialog and the session around matches; the messages (typed; received ones stay `unknown` until checked); PeerJS connection and lockstep inputs; world fingerprint and save/restore |
| `vite.config.ts`, `tools/serve.ts` | Build (`dist/`) and dev server |
| `tla/`, `tools/tla.ts` | TLA+ models of online play (the lockstep; how matches end and start), checked by TLC (`mise run tla`) |
| `tools/simulate.ts` | Balance simulator |
| `tools/write-docs.ts` | Writes `docs/config-reference.md` (`mise run docs`) |
| `tools/record-reel.ts` | Demo reel recorder |
| `tools/ship-gallery.html` | Every ship model side by side, lit like the game (dev server only); `?props` shows asteroids, drones and projectiles |
| `tools/sound-board.html` | Every sound recipe with a play button and waveform, and the same sound from `main` to compare (dev server only) |
| `test/` | `npm test`. Simulation tests are grouped by what they test (`world`, `firing`, `weapons`, `beams`, `fields`, `drones`, `movement`); `test/arena.ts` sets up their worlds |
