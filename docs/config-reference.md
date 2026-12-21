# Config reference: ships and abilities

<!-- Generated from src/ship-fields.ts and src/abilities/ by `mise run docs`. Edit those, not this file. -->

Each ship is one file, `config/ships/<id>.json`. Any field a ship leaves out takes its default.
The in-game config editor (Tweak config) shows these notes for the field under the cursor.

## Ship fields

| Field | What it does |
|---|---|
| `id` | The ship's id: lowercase letters, digits, _ and -. Must match the file name and its entry in config/ships/index.json. |
| `name` | The name shown in the picker and on the HUD. |
| `inspiration` | The universe and ship that inspired it (shown on the stat card). |
| `role` | A few words on how it fights (shown on the stat card). |
| `description` | A sentence or two for the stat card. |
| `score` | Balance score: team battles fill a budget with these, so a stronger ship should cost more. |
| `crew` | Crew the ship starts with: its hit points. At 0 it explodes. |
| `crewMax` | Most crew it can hold (crew stealing and docking drones refill up to this). Defaults to crew. |
| `energy` | The battery: { max, regenPerSecond }. Abilities spend energy; it is the only thing limiting them. |
| `mass` | Mass, for collisions and for how hard kinetic shots and pulses shove it. |
| `radius` | Collision size. The model is scaled to it. |
| `thrust` | Acceleration under thrust, in units per second². |
| `maxSpeed` | Top speed under thrust. Gravity (and thrust in the central body's slingshot zone) can take it faster. |
| `turnRate` | Turn rate, in degrees per second. |
| `model` | How it looks: { type (the hull, previewed at /tools/ship-gallery.html), color (hull), accent (trim and glowing details), engine (flames), windows (optional), scale }. |
| `ai` | Settings for the computer pilot: { preferredRange (the distance it tries to fight at) }. |
| `primary` | The first ability: { type, ... }. Its fields depend on its type. |
| `secondary` | The second (special) ability: { type, ... }. Its fields depend on its type. |
| `energy.max` | Battery size. |
| `energy.regenPerSecond` | Energy regained per second. |
| `model.type` | Which hull to build (see /tools/ship-gallery.html for every hull). |
| `model.color` | Hull colour (#hex). |
| `model.accent` | Trim and glowing details (#hex). |
| `model.engine` | Engine flames and glow (#hex). |
| `model.windows` | Lit window colour (#hex), optional. |
| `model.scale` | Extra size multiplier for the model only (not the collision size). |
| `ai.preferredRange` | The distance the computer pilot tries to fight at. |

## Abilities

A ship's `primary` and `secondary` are abilities, each with a `type`. Holding a key repeats an ability at one shared
rate for every ship (`combat.repeatsPerSecond` in `config/game.json`), so energy is what limits it. An ability that lasts
a while (shield, buff, cloak, a grapple) can't be renewed while it is on; a held key fires it again once it runs out.

### `projectile`

Fires shots that fly on their own. Shots are energy bolts unless they have mass and gravity.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `1` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `damage` | `1` | Crew each shot kills on a hit. |
| `count` |  | Shots per use, fanned out over `spread` or side by side `spacing` apart. |
| `speed` | `500` | Launch speed, added to the ship's own velocity when inheritVelocity is on. |
| `lifetime` | `1` | Seconds a shot lasts before it fizzles (or bursts, explodes, opens its well or zone). 0 = it lasts until something destroys it. |
| `homing` |  | Steers toward the enemy (or a decoy): { turnRate (°/s), acceleration, maxSpeed }. |
| `drift` |  | Pulled gently toward the enemy (or a decoy) without losing the speed it has: { acceleration, maxSpeed }. The pull never takes it past maxSpeed. |
| `gravity` | `false` | The central body's and wells' gravity pulls the shot. |
| `pierces` |  | Passes through everything it hits, hitting each thing once. |
| `bounces` |  | Ricochets off the central body and asteroids this many times. |
| `sides` |  | Fire the volley in each of these directions, in degrees off the nose: [90, -90] are broadsides, [180] fires backwards. |
| `burst` |  | Breaks into shards at the end of its life (or on release, with burstOnRelease): { count, damage, speed, lifetime }. |
| `well` |  | Opens a gravity well where it stops: { strength, radius, duration (s), softening }. |
| `tether` |  | Grapples the ship it hits and reels it in: { duration (s), reelSpeed, minLength }. |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `corrode` |  | Keeps eating the hull after a hit: { damage, ticks, interval (s) }. |
| `explode` |  | Blows up on contact, or at the end of its life: { radius, damage, push, hurtsOwner, chain: { radiusPerSize } }. With chain, every asteroid in the blast blows up too. |
| `spawnAt` |  | "enemy" beams the shot in right beside the enemy (if it is within `range`), drifting with it. |
| `zone` |  | Leaves a damaging field where it stops: { radius, damagePerSecond, duration (s) }. |
| `orbit` |  | Circles the ship until an enemy comes close, then homes in: { radius, degPerSecond, strikeRange, strikeTime (s) }. |
| `returns` |  | Flies back after `after` seconds (or a hit) and refunds energy when caught: { after, refund, turnRate }. |
| `holdCharge` |  | Charges while the key is held and fires on release, damage and size scaled by charge: { maxTime (s), drainPerSecond, maxMultiplier }. |
| `inheritVelocity` | `true` | Shots start with the ship's velocity added to their own. |
| `inheritFraction` |  | With inheritVelocity, how much of the ship's velocity: 1 = all of it, 0.8 = 80%. |
| `radius` | `3` | Size of each shot, for hits and drawing. |
| `mass` | `0` | Mass of each shot: how hard it shoves what it hits, and the recoil it gives. |
| `look` | `"bolt"` | How the shot is drawn: bolt, slug, missile, crystal, mine, claw, spit, plasma, singularity, shard, knife, needle, disc, caustic, bomb, nova, storm, disruptor or flame. |
| `spread` |  | Degrees the shots of one volley fan out over (360 fires a ring). |
| `spacing` |  | With count > 1 and no spread, how far apart the side-by-side shots fly. |
| `jitter` |  | Random aim error, in degrees either way. |
| `recoil` |  | 1 = the shots' momentum pushes the ship back (needs mass). |
| `muzzles` |  | Where shots leave the ship, as [{ x, y }] in ship units (x forward, y left). Default: the nose. |
| `alternateMuzzles` |  | Fire from one muzzle at a time, in turn. |
| `spawnOffset` |  | With spawnAt "enemy": how far outside the enemy's hull the shot appears. |
| `range` |  | With spawnAt "enemy": how close the enemy must be. |
| `shootable` |  | Enemy shots can shoot it down. |
| `destroysProjectiles` |  | Destroys the enemy shots it touches (flak). |
| `triggerRadius` |  | A mine: goes off when an enemy comes this close, hurting everything within it. |
| `maxActive` |  | Most of these shots the ship can have out at once; more uses do nothing. |
| `burstOnRelease` |  | With burst: one shot per press, held until the key is let go, then it bursts. |
| `fuse` |  | With explode: goes off only at the end of its life, not on contact. |

### `beam`

An instant beam along the ship's nose that hits the first thing in its way (or everything, if it pierces).

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `2` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `damage` | `1` | Crew it kills on a hit. |
| `range` | `250` | How far it reaches. |
| `chargeTime` | `0` | Seconds it charges after the key press before it fires. |
| `sweepArc` | `0` | Degrees the beam sweeps across over sweepTime, hitting each target once. 0 = a straight shot. |
| `pierces` | `false` | Goes through everything in its path instead of stopping at the first hit. |
| `crewStolen` | `0` | Crew the ship gains for each hit on an enemy ship (up to its maximum). |
| `energyDrain` | `0` | Energy the target ship loses on a hit. |
| `autoAim` |  | Fires at the nearest enemy shot, drone or ship in range, whichever way the ship faces. |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `chain` |  | Arcs on from what it hits to more targets: { jumps, range }. |
| `duration` | `0.1` | Seconds the beam stays on screen (it hits only once). |
| `width` | `3` | How thick the beam is drawn. Most beams hit only along their centre line; a "tendril" look hits anything its whole writhing band touches, which is much wider. |
| `sweepTime` | `0.5` | With sweepArc: seconds the sweep takes. |
| `scalesWithEnergy` | `false` | Pours the whole battery in: damage × (energy spent / energyCost). |
| `look` |  | How it is drawn: laser (default), phaser, pulsar, ion, frost, helix, gauss, tracer, lightning, tendril or slice. |

### `channel`

Works while the key is held, draining energy every second. It locks on to the enemy in range to pull it in (pullForce) and/or slow it (drag); with damagePerSecond it is a beam that burns whatever is in front; with trail it lays a light wall behind the ship.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `0` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#9fe0ff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `drainPerSecond` | `5` | Energy it uses per second while held. |
| `range` | `350` | How far it reaches. |
| `damagePerSecond` | `0` | Makes it a held beam that burns whatever is in front of the ship, this much per second. |
| `pullForce` | `8000` | How hard it pulls the locked-on enemy toward the ship. |
| `drag` | `0` | How much of the locked-on enemy's speed it bleeds off. |
| `trail` |  | Lays a light wall behind the ship instead: { duration (s), damage, spacing }. |
| `width` | `4` | How thick it is drawn. |
| `look` |  | How it is drawn: tractor, web or projector. |

### `shield`

A bubble that stops all damage for a while. Holding the key raises it again once it runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#88bbff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `1.5` | Seconds it lasts. |

### `blink`

Jumps the ship straight ahead in an instant.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `distance` | `300` | How far it jumps. |
| `invulnerableTime` | `0` | Seconds the ship can't be hurt after it lands. |
| `pathDamage` | `0` | Makes it a dive: everything the ship passes through on the way takes this much, and enemy shots in the way are destroyed. |

### `teleport`

Spools up a jump drive, then jumps.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `spoolTime` | `0.5` | Seconds between the key press and the jump. The ship can't use abilities meanwhile. |
| `destination` | `"random"` | "random" (somewhere at least minDistanceFromEnemy from the enemy) or "behindEnemy". |
| `minDistanceFromEnemy` | `500` | With destination "random": the least distance from the enemy it lands. |
| `behindDistance` | `220` | With destination "behindEnemy": how far behind the enemy it lands. |

### `rewind`

Puts the ship back where it was a few seconds ago: place, speed and heading.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `seconds` | `3` | How far back in time it goes. |
| `invulnerableTime` | `0` | Seconds the ship can't be hurt afterwards. |

### `summon`

Launches drones. A "fighter" circles the enemy and shoots, a "leech" latches on and drains energy, a "swarmer" rams and bursts, a "boarder" latches on and kills crew, a "decoy" looks like the ship and lures enemy seekers. Drones can be shot down, die on the central body and bounce off asteroids.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffd27a"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `drone` | `"fighter"` | Which drone: fighter, leech, swarmer, boarder or decoy. |
| `count` | `1` | Drones per launch. |
| `maxActive` | `4` | Most drones out at once; more launches do nothing. |
| `droneCrew` | `2` | Crew on each drone: the hits it takes to destroy. |
| `damage` | `1` | A fighter's shot damage, or a swarmer's ramming damage. |
| `droneLifetime` | `15` | Seconds a drone lasts. |
| `crewFromShip` | `false` | The drones' crew comes off the ship, and comes back if a drone docks again. The ship won't launch its last hands. |
| `crewPerSecond` | `1` | Boarders: crew killed per second while latched on. |
| `droneRadius` | `7` | Size of each drone. |
| `speed` | `260` | Drone flying speed (a decoy's launch speed). |
| `turnRate` | `180` | Drone turn rate, in degrees per second. |
| `fireCooldown` | `0.7` | Fighters: seconds between shots. |
| `drainPerSecond` | `4` | Leeches: energy drained per second while latched on. |
| `drainTime` | `6` | Leeches: seconds they stay latched on. |
| `boardTime` | `4` | Boarders: seconds they stay latched on. |

### `buff`

Changes the ship for a while. Pressing again does not renew it early; holding the key starts it again once it runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `5` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `1.5` | Seconds it lasts. |
| `thrustMultiplier` | `1` | Multiplies the ship's thrust. |
| `maxSpeedMultiplier` | `1` | Multiplies the ship's top speed (under thrust). |
| `ramDamage` | `0` | The next hard collision with a ship deals this much; the rammer takes none, and the buff ends. |
| `evadeChance` | `0` | Chance (0 to 1) that each enemy shot or beam hit passes through harmlessly. |
| `ignoreGravity` | `false` | The central body's gravity doesn't pull the ship. |
| `zeroVelocity` | `false` | Stops the ship dead when it starts. |
| `turnMultiplier` | `1` | Multiplies the ship's turn rate. |
| `damageMultiplier` |  | Multiplies the damage of the ship's abilities. |

### `area`

A pulse around the ship that pushes things away. It can also wipe out enemy energy shots, put a status on enemy ships, or turn enemy shots and drones to its side.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `8` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#9fd0ff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `radius` | `160` | How far the pulse reaches. |
| `push` | `300` | How hard it shoves ships, drones, rocks and shots away. |
| `destroysEnergyProjectiles` | `false` | Wipes out enemy energy shots in range (not mass shots). |
| `subvert` | `false` | Turns enemy shots and drones in range to this ship's side. |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `look` |  | How it is drawn: deflector, emp, glyphs or plain. Unset follows what it does. |

### `cloak`

Invisible until it attacks, gets hit, presses the key again, or runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#88ffcc"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `6` | Seconds it lasts at most. |
| `firstShotMultiplier` | `1` | Damage multiplier for the attack that ends the cloak. |

### `maneuver`

An instant turn, such as a 180° flip, or an instant reversal of course.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `2` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `rotate` | `180` | Degrees it turns the ship (counterclockwise). |
| `velocity` | `"keep"` | "keep" drifts on as before, "rotate" turns the velocity with the ship (a 180 reverses course), "reverse" flies back the way it came whatever the ship's turn (with a turn of 0 the nose stays put), "stop" stops dead. |

### `transform`

Flips between two modes on each press. The second mode multiplies thrust, top speed, turning and the other ability's damage.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `4` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `turnMultiplier` | `1` | Multiplies the ship's turn rate. |
| `thrustMultiplier` | `1` | Multiplies the ship's thrust. |
| `maxSpeedMultiplier` | `1` | Multiplies the ship's top speed (under thrust). |
| `damageMultiplier` | `1` | Multiplies the damage of the ship's abilities. |
| `modes` | `["Fighter","Guardian"]` | The names of the two modes: [first, second]. |

### `improbability`

One random effect per use, picked by weight.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `effects` | `[{"kind":"swap","weight":1},{"kind":"tea","weight":1}]` | The effects it picks from, as [{ kind, weight }]: "swap" swaps places with the enemy, "petunias" turns every enemy shot into flowers (gone), "whale" drops a whale (an asteroid) in the enemy's path, "tea" refills energy, "spin" turns the enemy round and reverses its course, "jump" jumps away. |
| `whaleRadius` | `40` | "whale": how big the whale is. |
| `whaleDistance` | `260` | "whale": how far ahead of the enemy it appears. |
| `jumpDistance` | `600` | "jump": the least distance from the enemy it lands. |
