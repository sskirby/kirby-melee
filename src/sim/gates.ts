// Gates: how a player's next ship comes into a fight that goes on. For a player who brought several ships
// (WorldOptions.reserves), a gate opens a while after one is lost, somewhere at random but clear, where everyone can
// see it. Then the next ship shoots out of it towards the nearest enemy, and can't be hurt for a moment.
// The wait and the rest are in game.json (match.gate).

import type { World } from '../sim.ts';
import type { Gate, Point, Ship } from '../entities.ts';
import { cos, sin } from '../trig.ts';
import { makeRng, type Rng } from '../util.ts';

/** The room a gate keeps: from the central body's surface, from the edge of any rock, and from every ship and other gate. */
const FROM_BODY = 330, FROM_ROCKS = 90, FROM_SHIPS = 500;
/** How many places to try. If none is clear, the gate opens at the one furthest from the other ships. */
const TRIES = 200;
/** How big a gate is, next to the ship that comes through it. */
const SIZE = 2.2;
/** How long it takes to close behind the ship, in seconds. */
export const CLOSING_SECONDS = 0.6;

/** How many ships its player still has after this one. */
export const shipsToCome = (world: World, s: Ship): number => world.fleets[s.player].length - 1 - s.nth;

/** One step of the gates: open them for the ships that were lost, send the next ones through, and close them. */
export function updateGates(world: World): void {
  const { waitSeconds, openSeconds } = world.game.match.gate;
  for (const g of world.gates) g.t -= world.dt;
  world.gates = world.gates.filter((g) => g.t > -CLOSING_SECONDS);
  world.ships.forEach((s, seat) => {
    if (s.alive) return;
    s.lostFor += world.dt;
    if (world.endTimer !== null || shipsToCome(world, s) <= 0) return;
    let gate = world.gates.find((g) => g.player === s.player && g.t > -world.dt);
    if (!gate && s.lostFor >= waitSeconds - openSeconds) gate = open(world, s, Math.max(0, waitSeconds - s.lostFor));
    if (gate && gate.t <= 0) world.ships[seat] = comeThrough(world, s, gate);
  });
}

/** The fight is over: nobody comes through any more. */
export function closeGates(world: World): void {
  for (const g of world.gates) g.t = Math.min(g.t, 0);
}

function open(world: World, lost: Ship, t: number): Gate {
  const r = world.fleets[lost.player][lost.nth + 1].radius * SIZE;
  const gate: Gate = { id: world.nextId++, kind: 'gate', player: lost.player, ...clearSpot(world, lost), r, t };
  world.add(world.gates, gate);
  return gate;
}

/**
 * Somewhere at random for the gate. The places to try hang only on the match and which ship was lost, not on the world's
 * own random numbers: an online guest, who sees a guess at the fight (src/foresight.ts), then mostly sees the gate where the host will have it.
 */
function clearSpot(world: World, lost: Ship): Point {
  const rng: Rng = makeRng(world.seed + (lost.player + 1) * 7919 + (lost.nth + 1) * 104729);
  let best: Point = { x: 0, y: 0 }, room = -1;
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

/** The player's next ship, on its way out of the gate. */
function comeThrough(world: World, lost: Ship, gate: Gate): Ship {
  const { speed, guardSeconds } = world.game.match.gate, { arena } = world, nth = lost.nth + 1;
  const s = world.makeShip(world.fleets[lost.player][nth], lost.player, undefined, lost.side);
  s.nth = nth;
  arena.place(s, gate.x, gate.y);
  s.angle = arena.bearing(s, world.enemyOf(s) ?? world.centralBody);
  s.vx = cos(s.angle) * speed;
  s.vy = sin(s.angle) * speed;
  s.arriving = guardSeconds;
  return s;
}
