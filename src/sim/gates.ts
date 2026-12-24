// Gates: how a player's next ship comes into a fight that goes on. For a player who brought several ships
// (WorldOptions.reserves), a gate opens a while after one is lost, somewhere at random but clear, where everyone can
// see it. Then the next ship shoots out of it towards the nearest enemy in sight, and can't be hurt for a moment.
// The wait and the rest are in game.json (match.gate).

import { normAngle, QUARTER_TURN, turned } from '../angles.ts';
import type { World } from '../sim.ts';
import type { Gate, Point, Ship } from '../entities.ts';
import { cos, sin } from '../trig.ts';
import { makeRng, type Rng } from '../util.ts';

/** The room a gate keeps: from the central body's surface, from the edge of any rock, and from every ship and other gate. */
const FROM_BODY = 330, FROM_ROCKS = 90, FROM_SHIPS = 500;
/** How many places to try. If none is clear, the gate opens at the one furthest from the other ships, or in an arena too small for that in its corner. */
const TRIES = 200;
/** How big a gate is, next to the ship that comes through it. */
const SIZE = 2.2;
/** How long it takes to close behind the ship, in seconds. */
export const CLOSING_SECONDS = 0.6;

/** How many ships its player still has after this one. */
export const shipsToCome = (world: World, s: Ship): number => world.fleets[s.player].length - 1 - s.nth;

/** One step of the gates: open them for the ships that were lost, send the next ones through, and close them. */
export function updateGates(world: World): void {
  const { waitSeconds, openSeconds } = world.game.match.gate, over = world.endTimer !== null;
  // (Once the fight is decided nobody comes through any more: a gate that was opening goes back to closed.)
  for (const g of world.gates) g.t += over && g.t > 0 ? world.dt : -world.dt;
  world.gates = world.gates.filter((g) => g.t > -CLOSING_SECONDS && !(over && g.t >= openSeconds));
  const arrived: Ship[] = [];
  world.ships.forEach((s, seat) => {
    if (s.alive) return;
    s.lostFor += world.dt;
    if (over || shipsToCome(world, s) <= 0) return;
    const gate = gateOf(world, s);
    if (gate && gate.t <= 0) arrived.push(world.ships[seat] = nextShip(world, s, gate));
  });
  // (Only once all are there, so that of two that arrive together both have the other to aim at.)
  for (const s of arrived) shootOut(world, s);
  // (Last, as a new gate keeps away from where the ships are going. It takes a step at least, or its ship would never find it.)
  for (const s of world.ships) {
    if (s.alive || over || shipsToCome(world, s) <= 0 || gateOf(world, s) || s.lostFor < waitSeconds - openSeconds) continue;
    open(world, s, Math.max(world.dt / 2, waitSeconds - s.lostFor));
  }
}

/** The gate that a player's next ship is on its way through. */
const gateOf = (world: World, lost: Ship): Gate | undefined => world.gates.find((g) => g.player === lost.player && g.t > -world.dt);

function open(world: World, lost: Ship, t: number): void {
  const r = world.fleets[lost.player][lost.nth + 1].radius * SIZE;
  world.add(world.gates, { id: world.nextId++, kind: 'gate', player: lost.player, ...clearSpot(world, lost), r, t });
}

/**
 * Somewhere at random for the gate. The places to try hang only on the match and which ship was lost, not on the world's
 * own random numbers: an online guest, who sees a guess at the fight (src/foresight.ts), then mostly sees the gate where the host will have it.
 */
function clearSpot(world: World, lost: Ship): Point {
  const rng: Rng = makeRng(world.seed + (lost.player + 1) * 7919 + (lost.nth + 1) * 104729);
  let best = world.arena.pointAt(0, 0), room = -1;
  for (let i = 0; i < TRIES; i++) {
    const at = world.arena.pointAt(rng(), rng());
    if (world.arena.distance(at, world.centralBody) < world.centralBody.r + FROM_BODY) continue;
    const alone = nearestShip(world, at);
    if (alone > FROM_SHIPS && world.asteroids.every((a) => world.arena.distance(at, a) > a.r + FROM_ROCKS)) return at;
    if (alone > room) { room = alone; best = at; }
  }
  return best;
}

/** How far it is to the nearest ship, as they will be in a second, or gate. */
function nearestShip(world: World, at: Point): number {
  let nearest = Infinity;
  for (const s of world.ships) if (s.alive) nearest = Math.min(nearest, world.arena.distance(at, { x: s.x + s.vx, y: s.y + s.vy }));
  for (const g of world.gates) nearest = Math.min(nearest, world.arena.distance(at, g));
  return nearest;
}

/** The player's next ship, at the gate. */
function nextShip(world: World, lost: Ship, gate: Gate): Ship {
  const nth = lost.nth + 1;
  const s = world.makeShip(world.fleets[lost.player][nth], lost.player, undefined, lost.side);
  s.nth = nth;
  world.arena.place(s, gate.x, gate.y);
  s.arriving = world.game.match.gate.guardSeconds;
  s.heldOver = { primary: true, secondary: true }; // keys that are down already have not been pressed for this ship
  return s;
}

/** Send a new ship on its way: towards the nearest enemy in sight, or else round the central body, the way that ships start. */
function shootOut(world: World, s: Ship): void {
  const { speed } = world.game.match.gate, { arena } = world, enemy = world.enemyOf(s);
  s.angle = enemy && enemy.cloak <= 0 ? arena.bearing(s, enemy) : normAngle(turned(arena.bearing(world.centralBody, s), QUARTER_TURN));
  s.vx = cos(s.angle) * speed;
  s.vy = sin(s.angle) * speed;
}
