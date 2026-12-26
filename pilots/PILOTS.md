# Writing a pilot

A pilot is a JavaScript file that flies one ship in a duel. Its code decides ten times a second what the ship does. You
win when the enemy ship has no crew left. A fight that nobody has won after `match.seconds` is a draw.

```js
let ship;

// Called once, before the fight. Optional.
function start(match) { ship = match.ship; }

// Called ten times a second. Answers with what to do until the next time.
function think(view) {
  const { me, enemy } = view;
  if (!enemy) return {};
  const aim = Math.atan2(enemy.y - me.y, enemy.x - me.x);
  const turn = Math.atan2(Math.sin(aim - me.angle), Math.cos(aim - me.angle));
  return { turn, thrust: true, primary: Math.abs(turn) < 0.05 };
}
```

`think` returns an object. What it leaves out counts as 0 or false:

| Field | What it does |
|---|---|
| `turn` | How far to turn, in radians: above 0 is counter-clockwise. The ship turns as far as it can until the next decision (`me.turnRate / 10`), and stops turning once it is there |
| `thrust` | Burn the engine, which pushes the ship the way its nose points |
| `primary`, `secondary` | Hold the key of that ability until the next decision |

## The rules of the fight

- x goes right and y goes up. Angles are in radians: 0 is along x, and they grow counter-clockwise. Units of length are the game's own, and times are in seconds.
- There is no friction: a ship keeps its speed and direction until something pushes it. The engine can't push it past `maxSpeed`, but gravity can.
- The arena has no walls. A ship that leaves at one edge comes back at the opposite one. Everything in `view` is given at its copy nearest to your ship, so you can subtract places as if there were no edges.
- The planet, star or black hole in the middle (`view.body`) can't be destroyed. It pulls on ships, rocks and shots with `gravity`: the acceleration at a distance d is `gm * d / (d² + gravitySoftening²)^1.5`. Hitting it costs crew, often all of it.
- Near the body, inside `match.slingshot.radiusMultiplier` times its radius, engines are stronger and may go past top speed. The effect grows from nothing at that distance to `thrustMultiplier` and `maxSpeedMultiplier` at the surface. A ship that dives is also pulled harder there, up to `fallMultiplier` times.
- Ships start in orbit round the body, on opposite sides of it.
- Crew is a ship's health, and doesn't grow back by itself. Energy does. Every use of an ability costs its `energyCost`, and there are no other limits but a short time between two uses.
- Holding an ability's key uses it again and again. Some work only while the key is held (type `channel`). Some charge while it is held and go off when it is let go: a beam with `firesOnRelease`, or a shot with `chargeTime`.
- Some abilities take aim by themselves, but most guns fire where the nose points.
- Rocks hurt ships that run into them, and stop shots. Power-ups help whoever touches them first.
- A star sends out flares, and a black hole jets. Both give a warning first (`view.hazards`).

Both ships of a fight are of the same kind. Your pilot is tried out with some ships and then rated with **others**, so read
what your ship does from `match.ship`. What each field of an ability means is in
[the config reference](../docs/config-reference.md#abilities). Angles in a ship's config are in **degrees**.

## What `start` is told: `match`

| Field | What it is |
|---|---|
| `ship`, `enemyShip` | The config of the two ships, as in `config/ships/`: `crew`, `energy` (`max`, `regenPerSecond`), `mass`, `radius`, `thrust`, `maxSpeed`, `turnRate`, `primary`, `secondary`... |
| `arena` | Its `width` and `height` |
| `step`, `stepsPerDecision` | How many seconds one step of the simulation takes, and how many of them go by between two decisions |
| `seconds` | How long the fight may last |
| `gravitySoftening`, `slingshot` | See the rules above |

## What `think` sees: `view`

| Field | What it is |
|---|---|
| `time` | Seconds since the start |
| `me`, `enemy` | The two ships. `enemy` is `null` while it is cloaked and not close to you, and once it is destroyed |
| `body` | What is in the middle: `kind` (`planet`, `star` or `blackHole`), `x`, `y`, `r`, `gm` |
| `rocks` | The asteroids: place, speed, `r`, and `hp`, the damage they take before they break |
| `shots` | All shots in flight: `id`, `mine`, place, speed, `r`, `damage`, `left` (seconds until it is gone, `null` if it stays until it hits something), `gravity` (does it pull on this shot?), `homing`, `shootable` (can it be shot down?) |
| `drones` | Fighters, leeches, boarders and the like: `id`, `mine`, `type`, place, speed, `r`, `crew`, `left`, `returning` (is it on its way home?), `on` (the ship it is clamped to: `'me'`, `'enemy'` or `null`) |
| `zones` | Fields that hurt whoever is in them: `mine`, `look`, place, speed, `r`, `left` |
| `wells` | Small black holes made by an ability: `mine`, place, speed, `r` (what hits this is crushed), `gm`, `reach` (how far it pulls), `left` |
| `walls` | Pieces of a light wall: `mine`, from `x`, `y` along `dx`, `dy`, `left` |
| `hazards` | A star's flare or a black hole's jets, from the middle of the body: `type` (`flare` or `jets`), `phase` (`calm`, `warning` or `firing`), `left` (seconds of this phase), `angle` (the middle of the flare, or one of the two opposite jets), `front` (how far out the flare has come) |
| `powerUps` | `name`, place, speed, `r`, `left` |

Place is `x` and `y`, speed is `vx` and `vy`, and `r` is the radius. `mine` says whether it belongs to you.

A ship has these besides its place, speed and `r`:

| Field | What it is |
|---|---|
| `angle` | Where its nose points |
| `crew`, `energy` | What it has left |
| `thrust`, `maxSpeed`, `turnRate` | What it can do right now, with everything that changes them. `turnRate` is in radians a second |
| `ready` | `{ primary, secondary }`: has it been long enough since the last use? (It says nothing about energy.) |
| `shield`, `invulnerable`, `cloak`, `buff` | Seconds that each of these still lasts, or 0 |
| `charging` | Seconds until the beam it is charging is ready, or `null` |
| `mode` | For a ship that transforms: 0 or 1 |
| `inverted`, `scrambled`, `frozen`, `shutdown` | Seconds that a weapon's effect still lasts, or 0. Inverted: left and right are swapped. Scrambled: so are the two abilities. Frozen: it can't turn. Shutdown: nothing works |

## What the code may do

It runs in an engine of its own, with plain JavaScript and nothing else: no network, files, timers, modules or page, and
no `Date`, `Promise`, `Proxy` or regular expressions. What it keeps in variables is there at the next decision, and gone
after the fight. `Math.random()` gives the same numbers when the same fight is flown again.

- A decision may take about 250,000 loops and calls, and loading and `start` ten times that. It has 32 MB of memory, the engine's own included, and the code may have 100,000 characters.
- If a decision fails or goes over a limit, the ship does nothing until the next one. The result counts how often that happened.
- `log(...)` (or `console.log`) keeps up to 60 lines a fight, for you to read afterwards.
- A pilot whose code hangs for good is disqualified.
