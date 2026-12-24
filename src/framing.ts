// What the camera shows: the box it frames round the ships, and how it
// eases toward that box. The renderer's camera follows the ships this way, and
// the simulation follows them the same way (World.sight) to tell whether a
// shower rock is out of everyone's sight, so rocks are only ever removed where
// nobody sees them go. The simulation can't know a player's window, so it
// follows the ships for the widest and the squarest windows the game is played
// in, which between them see all that any other window does.

import { angleOf, type Radians } from './angles.ts';
import type { Arena } from './arena.ts';
import type { Point } from './entities.ts';
import type { World } from './sim.ts';
import type { CameraConfig } from './types.ts';
import { shareClosed } from './curves.ts';
import { exp } from './trig.ts';
import { clamp } from './util.ts';

/** How much faster than it follows the ships the camera zooms out. */
const ZOOM_OUT = 5 / 3;
/** The most it grows by that, as a rate: at 1.5 the view takes just under half a second to double. */
const MAX_ZOOM_OUT = 1.5;

/**
 * A box on the arena: the middle of the ships in it, its full height, how far off that middle its centre is
 * (nowhere, unless the box is too small for all of them), and the way from the first ship in it to each.
 */
interface Frame { x: number; y: number; height: number; shiftX: number; shiftY: number; ways: Way[] }

/** The tallest view that still fits inside the arena both ways, for a window this shape (width / height). */
export function maxViewHeight(arena: Arena, aspect: number): number {
  return Math.min(arena.height, arena.width / aspect);
}

/**
 * What the camera keeps in view: the ships, and a gate that one is about to come through. A ship that explodes too, where it died,
 * so that the explosion stays on screen: until the result shows if that ended the fight, or else for WRECK_SECONDS.
 */
export function framed(world: FramedWorld): Framed[] {
  const { over, endTimer, game } = world, ending = endTimer === null ? 0 : game.match.endDelay - endTimer;
  const things: Framed[] = world.ships.filter((s) => s.alive || (!over && s.lostFor - ending < WRECK_SECONDS));
  for (const g of world.gates) if (g.t > 0 && endTimer === null) things.push({ id: g.id, x: g.x, y: g.y, r: g.r, alive: true });
  return things;
}
type FramedWorld = Pick<World, 'ships' | 'gates' | 'over' | 'endTimer' | 'game'>;

/** How long a wreck stays in view while the fight goes on. */
const WRECK_SECONDS = 1.5;

/** A ship or a gate to frame: `alive` is false for a wreck. */
type Framed = Point & { id: number; r: number; alive: boolean };
/** The way from the first thing framed to the one with this id. */
type Way = Point & { id: number };

/**
 * The view the camera aims for on a window of this shape: both ships (taking
 * the short way across the wrap) with the configured margin round them, no
 * nearer than minViewHeight and no wider than the arena. Null when there are no
 * ships to frame (the camera then shows the whole arena).
 *
 * A survivor flies on from a wreck, and the camera must not lose it for that: with a wreck among them,
 * the way between them stays the one it was (`before`, View.ways), even once the other way round gets
 * shorter, and where a window can't hold both, the ship still alive stays in it.
 */
function frameShips(arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, before?: readonly Way[]): Frame | null {
  if (!ships.length) return null;
  const a = ships[0], wreck = ships.some((s) => !s.alive), was = wreck && before?.[0]?.id === a.id ? before : null;
  const ways = ships.map((s) => {
    const x = arena.dx(a, s), y = arena.dy(a, s), old = was?.find((w) => w.id === s.id);
    return { id: s.id, x: old ? old.x + arena.shortX(x - old.x) : x, y: old ? old.y + arena.shortY(y - old.y) : y };
  });
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  ships.forEach(({ r }, i) => {
    const { x, y } = ways[i];
    minX = Math.min(minX, x - r); maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r); maxY = Math.max(maxY, y + r);
  });
  const needH = Math.max(maxY - minY + 2 * cam.margin, (maxX - minX + 2 * cam.margin) / aspect);
  const height = Math.min(maxViewHeight(arena, aspect), Math.max(cam.minViewHeight, needH));
  const x = (minX + maxX) / 2, y = (minY + maxY) / 2;
  let shiftX = 0, shiftY = 0;
  if (wreck) {
    let left = -Infinity, right = Infinity, low = -Infinity, high = Infinity; // where the centre has all that is alive in view
    ships.forEach((s, i) => {
      if (!s.alive) return;
      const roomX = Math.max(0, height * aspect / 2 - cam.margin - s.r), roomY = Math.max(0, height / 2 - cam.margin - s.r);
      left = Math.max(left, ways[i].x - roomX); right = Math.min(right, ways[i].x + roomX);
      low = Math.max(low, ways[i].y - roomY); high = Math.min(high, ways[i].y + roomY);
    });
    shiftX = (left > right ? (left + right) / 2 : clamp(x, left, right)) - x;
    shiftY = (low > high ? (low + high) / 2 : clamp(y, low, high)) - y;
  }
  return { x: a.x + x, y: a.y + y, height, shiftX, shiftY, ways };
}

/**
 * Where a camera is looking: its centre and the height of arena it shows. `ways` is the way it takes from
 * the first ship it follows to each of them. The centre is the middle of the ships as the camera follows
 * them, moved by `shiftX`, `shiftY` on a window too small for a wreck and the survivor. The ways and that
 * middle are the same for every window shape, so all of them swing the same way round the arena
 * (but for a dead heat between the two ways, which a camera drawn less often can call differently: issue 174).
 */
export interface View { x: number; y: number; h: number; ways?: Way[]; shiftX?: number; shiftY?: number }

/** The height a view centred here needs to hold all of these ships, with half the usual margin round them, as far as the arena allows. */
function heightToHold(arena: Arena, centre: Point, ships: readonly Framed[], cam: CameraConfig, aspect: number): number {
  let height = 0;
  for (const s of ships) {
    const reach = s.r + cam.margin / 2;
    height = Math.max(height, 2 * (Math.abs(arena.dy(centre, s)) + reach), 2 * (Math.abs(arena.dx(centre, s)) + reach) / aspect);
  }
  return Math.min(height, maxViewHeight(arena, aspect));
}

/**
 * Ease a camera's view `dt` seconds toward these ships (framed), or, with
 * none, toward the whole arena where it is: all the way at once when `snap`.
 * The view's centre is kept inside the arena.
 *
 * The centre trails the ships, most of all when the short way between them flips and it has half the arena to
 * swing across. The camera zooms out meanwhile to hold them both, then settles.
 */
export function follow(view: View, arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, dt: number, snap = false): void {
  if (Number.isNaN(aspect)) return; // a window of no size has nothing to show, and the view could never ease back from it
  let { shiftX = 0, shiftY = 0 } = view;
  const middle = { x: view.x - shiftX, y: view.y - shiftY };
  const frame = frameShips(arena, ships, cam, aspect, view.ways)
    ?? { ...middle, height: maxViewHeight(arena, aspect), shiftX: 0, shiftY: 0, ways: undefined };
  const k = snap ? 1 : shareClosed(cam.followSpeed, dt);
  middle.x += arena.shortX(frame.x - middle.x) * k;
  middle.y += arena.shortY(frame.y - middle.y) * k;
  shiftX += (frame.shiftX - shiftX) * k;
  shiftY += (frame.shiftY - shiftY) * k;
  // Keep the camera centre inside the arena so the nine copies always cover the view.
  view.x = arena.shortX(middle.x + shiftX);
  view.y = arena.shortY(middle.y + shiftY);
  // (The same rule for every window shape, or one could see past the views of Sight.)
  const height = snap ? frame.height : Math.max(frame.height, heightToHold(arena, view, ships, cam, aspect));
  if (height <= view.h || snap) view.h += (height - view.h) * k;
  else view.h = Math.max(view.h + (frame.height - view.h) * k, Math.min(view.h + (height - view.h) * shareClosed(cam.followSpeed * ZOOM_OUT, dt), view.h * exp(MAX_ZOOM_OUT * dt)));
  view.shiftX = shiftX;
  view.shiftY = shiftY;
  view.ways = frame.ways;
}

/** Ease a player's camera toward the ships of a world: round the arena the same way as the simulation's own cameras (World.sight). */
export function followWorld(view: View, world: FramedWorld & Pick<World, 'arena' | 'sight'>, cam: CameraConfig, aspect: number, dt: number, snap = false): void {
  view.ways = world.sight.wide.ways;
  follow(view, world.arena, framed(world), cam, aspect, dt, snap);
}

/** The squarest window the game is played in (a desktop window snapped to half a screen); phones held upright are asked to turn sideways. */
export const SQUAREST = 3 / 4;
/** The widest window the game is played in (a 32:9 monitor). */
export const WIDEST = 32 / 9;
/** Room for what a camera shows past these views: shake, a slow screen's longer steps, and what it zooms out over while a rock shrinks away. */
const SLACK = 250;

/**
 * Where every player's camera might be looking, followed in the simulation:
 * the camera on the widest window, which sees furthest sideways, and on the
 * squarest, which sees furthest up and down. Every other window shape's view
 * lies inside the two (its width and height are between theirs, and all of
 * them have the same centre, but for one too narrow or too low for a survivor
 * and a wreck, which shifts toward the survivor and so sees no further on that
 * side than a window that holds both; its zoom can
 * differ from theirs for a moment after a death, well within SLACK).
 */
export interface Sight { wide: View; square: View }

/** Views for a match that is just starting, snapped onto the ships as the camera is. */
export function newSight(arena: Arena, ships: readonly Framed[], cam: CameraConfig): Sight {
  const sight = { wide: { x: 0, y: 0, h: 0 }, square: { x: 0, y: 0, h: 0 } };
  followSight(sight, arena, ships, cam, 0, true);
  return sight;
}

/** Ease the views `dt` seconds toward these ships (framed), as the players' cameras do. */
export function followSight(sight: Sight, arena: Arena, ships: readonly Framed[], cam: CameraConfig, dt: number, snap = false): void {
  follow(sight.wide, arena, ships, cam, WIDEST, dt, snap);
  follow(sight.square, arena, ships, cam, SQUAREST, dt, snap);
}

/** Whether something of radius r at p is out of sight on every player's screen. */
export function outOfSight(arena: Arena, sight: Sight, p: Point & { r: number }): boolean {
  const { wide, square } = sight;
  return Math.abs(arena.dx(wide, p)) > wide.h * WIDEST / 2 + SLACK + p.r
    || Math.abs(arena.dy(square, p)) > square.h / 2 + SLACK + p.r;
}

/** A circle on the screen: its centre and radius in CSS pixels, from the window's top left. */
export interface Spot { x: number; y: number; r: number }

/**
 * Where things of radius r show on a window `width` by `height` pixels whose
 * camera has this view: one spot for each copy of each thing in sight (a thing
 * near an edge of the arena can show at both sides of the screen). The camera
 * looks straight down, so the arena's y goes up the screen.
 */
export function screenSpots(arena: Arena, view: View, width: number, height: number, things: readonly (Point & { r: number })[]): Spot[] {
  const scale = height / view.h, halfW = width / 2 / scale, halfH = view.h / 2;
  const spots: Spot[] = [];
  for (const p of things) {
    const dx = arena.dx(view, p), dy = arena.dy(view, p);
    for (const x of [dx, dx - arena.width, dx + arena.width]) {
      if (Math.abs(x) > halfW + p.r) continue;
      for (const y of [dy, dy - arena.height, dy + arena.height]) {
        if (Math.abs(y) > halfH + p.r) continue;
        spots.push({ x: width / 2 + x * scale, y: height / 2 - y * scale, r: p.r * scale });
      }
    }
  }
  return spots;
}

/** Room to keep between a pointer at the edge of the window and that edge, in CSS pixels: enough to clear the players' panels at the top, and the sound button at the bottom. */
const EDGE_ROOM = { side: 80, top: 165, bottom: 75 };
/** In a low window (a phone's, whose panels are smaller) the room at the top and bottom is no more than this share of its height. */
const EDGE_ROOM_SHARE = 0.3;

/**
 * Where to put a pointer to a thing that is out of view: at the edge of the window, on the straight line from the middle of
 * it, the short way round the arena. `angle` is the way it points, clockwise from right as CSS turns things. Null while the thing is in view.
 */
export function edgeSpot(arena: Arena, view: View, width: number, height: number, p: Point & { r: number }): { x: number; y: number; angle: Radians } | null {
  if (screenSpots(arena, view, width, height, [p]).length) return null;
  const dx = arena.dx(view, p), dy = -arena.dy(view, p); // down the screen
  const roomX = Math.max(1, width / 2 - EDGE_ROOM.side), roomY = height / 2 - Math.min(dy < 0 ? EDGE_ROOM.top : EDGE_ROOM.bottom, height * EDGE_ROOM_SHARE);
  const k = Math.min(roomX / Math.abs(dx), roomY / Math.abs(dy));
  return { x: width / 2 + dx * k, y: height / 2 + dy * k, angle: angleOf(dx, dy) };
}
