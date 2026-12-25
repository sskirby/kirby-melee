// The ark's help in a battle of the campaign, once in each: a repair crate, a volley across the arena, or a ship of the
// reserve that comes in early. A call is no key of a ship's, so a recording keeps it by itself (Recording.call, src/replay.ts).

import { HALF_TURN, normAngle, QUARTER_TURN, turned } from './angles.ts';
import { spawnProjectile } from './sim/projectiles.ts';
import { shipAfter } from './sim/gates.ts';
import { cos, sin } from './trig.ts';
import type { World } from './sim.ts';
import type { Point, Ship } from './entities.ts';
import type { CampaignHelp, ShipConfig } from './types.ts';

/** What the ark can do, in the order of its keys. */
export const HELP_KINDS = ['crate', 'volley', 'reserve'] as const;
export type HelpKind = (typeof HELP_KINDS)[number];

/** The side that the ark is on. */
const ARKS = 0;
/** Where a crate appears, from the middle of the ship it is for: near enough to be drawn in, far enough to be seen coming. */
const CRATE_AWAY = 150;
/** The room a crate keeps from the central body. */
const CRATE_ROOM = 60;

/** The ship that help is for: the player's, or while that is lost the next one of its side. */
const helped = (world: World): Ship | undefined => world.ships.find((s) => s.side === ARKS && s.alive);
/** The seat that a ship called early takes, while nobody has it. */
const spareSeat = (world: World): Ship | undefined => world.ships.find((s) => s.onCall);

/** The ship that would come in early, if there is one left in reserve. */
export function nextInReserve(world: World): ShipConfig | undefined {
  const seat = spareSeat(world);
  return seat && shipAfter(world, seat);
}

/** Can the ark do this now? Not once the battle is decided, nor without anyone there to help. */
export function canHelp(world: World, kind: HelpKind): boolean {
  if (world.endTimer !== null || !helped(world)) return false;
  return kind === 'reserve' ? !!nextInReserve(world) : kind === 'crate' || !!world.enemyOf(helped(world)!);
}

/** The ark does it. Returns whether it could. */
export function sendHelp(world: World, kind: HelpKind, help: CampaignHelp): boolean {
  if (!canHelp(world, kind)) return false;
  const ship = helped(world)!;
  if (kind === 'crate') sendCrate(world, ship, help.crate);
  else if (kind === 'volley') sendVolley(world, ship, help.volley);
  else {
    const seat = spareSeat(world)!, { waitSeconds, openSeconds } = world.game.match.gate;
    seat.onCall = false;
    seat.lostFor = Math.max(0, waitSeconds - openSeconds); // (so its gate opens at once)
  }
  return true;
}

/** What a crew that flies by itself calls for now: a crate, once the ship in front has lost half its people. */
export function crewCallsFor(world: World): HelpKind | null {
  const [ship] = world.ships;
  return ship.alive && ship.crew <= ship.crewMax / 2 && canHelp(world, 'crate') ? 'crate' : null;
}

/** A repair crate drifts in ahead of the ship, or to a side of it if the central body is there. */
function sendCrate(world: World, s: Ship, { name, crewShare, color, seconds }: CampaignHelp['crate']): void {
  const { arena, centralBody } = world, { radius } = world.game.powerUps;
  const clear = (at: Point) => arena.distance(at, centralBody) > centralBody.r + radius + CRATE_ROOM;
  const spots = [s.angle, turned(s.angle, QUARTER_TURN), turned(s.angle, HALF_TURN), normAngle(s.angle - QUARTER_TURN)].map((way) => arena.pointFrom(s, way, s.r + CRATE_AWAY));
  const { x, y } = spots.find(clear) ?? arena.pointFrom(s, arena.bearing(centralBody, s), s.r + CRATE_AWAY);
  const what = { name, weight: 1, color, crewShare };
  world.add(world.powerUps, { id: world.nextId++, kind: 'powerUp', what, x, y, vx: s.vx, vy: s.vy, r: radius, presence: 0, t: seconds, duration: seconds, alive: true });
  world.emit({ type: 'powerUp', phase: 'arriving', x, y, color });
}

/** Rows of shells from behind the ship, side by side, all headed the way of its nearest enemy. */
function sendVolley(world: World, s: Ship, { rows, shells, spacing, behind, damage, speed, seconds, radius, color }: CampaignHelp['volley']): void {
  const { arena } = world, foe = world.enemyOf(s)!, way = arena.bearing(s, foe), ahead = { x: cos(way), y: sin(way) };
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < shells; i++) {
      // (Each row fills the gaps of the one before.)
      const back = behind + row * spacing, aside = (i - (shells - 1) / 2 + (row % 2) / 2) * spacing;
      spawnProjectile(world, s, {
        x: s.x - ahead.x * back - ahead.y * aside, y: s.y - ahead.y * back + ahead.x * aside, angle: way, speed, noFriendly: true,
        ab: { damage, radius, lifetime: seconds, color, look: 'bolt', mass: 0.5, gravity: false },
      });
    }
  }
  world.emit({ type: 'launch', id: s.id, x: s.x, y: s.y, color });
}
