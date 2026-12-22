// What the camera shows: the box it frames round the ships, and how it
// eases toward that box. The renderer's camera follows the ships this way, and
// the simulation follows them the same way (World.sight) to tell whether a
// shower rock is out of everyone's sight, so rocks are only ever removed where
// nobody sees them go. The simulation can't know a player's window, so it
// follows the ships for the widest and the squarest windows the game is played
// in, which between them see all that any other window does.

import type { Arena } from './arena.ts';
import type { Point, Ship } from './entities.ts';
import type { CameraConfig, GameConfig } from './types.ts';
import { shareClosed } from './curves.ts';
import { clamp } from './util.ts';

/** The camera's settings, with defaults for any missing from config/game.json. */
export function cameraConfig(game: GameConfig): CameraConfig {
  return { minViewHeight: 800, margin: 260, followSpeed: 3, ...(game.render?.camera ?? {}) };
}

/**
 * A box on the arena: the middle of the ships in it, its full height, and how far off that middle its centre
 * is (nowhere, unless the box is too small for all of them).
 */
interface Frame { x: number; y: number; height: number; shiftX: number; shiftY: number }

/** The tallest view that still fits inside the arena both ways, for a window this shape (width / height). */
export function maxViewHeight(arena: Arena, aspect: number): number {
  return Math.min(arena.height, arena.width / aspect);
}

/**
 * The ships the camera keeps in view: a ship that explodes too, where it died, so the explosion stays on
 * screen until the result shows. From then on, only those still alive.
 */
export function framedShips(world: { ships: readonly Ship[]; over: boolean }): Ship[] {
  return world.ships.filter((s) => s.alive || !world.over);
}

/** A ship to frame: `alive` is false for a wreck. */
type Framed = Point & { r: number; alive: boolean };

/**
 * The view the camera aims for on a window of this shape: both ships (taking
 * the short way across the wrap) with the configured margin round them, no
 * nearer than minViewHeight and no wider than the arena. Null when there are no
 * ships to frame (the camera then shows the whole arena).
 *
 * A survivor flies on from a wreck, and the camera must not lose it for that: with a wreck among them,
 * the ships are taken on the side the camera is already following them (from `middle`, the middle of the ships
 * as it follows them), even once the other way round gets shorter, and where a window can't hold both, the ship still alive stays in it.
 */
function frameShips(arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, middle?: Point): Frame | null {
  if (!ships.length) return null;
  const living = ships.filter((s) => s.alive), wreck = living.length < ships.length;
  const from = wreck && middle ? middle : ships[0];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of ships) {
    const dx = arena.dx(from, s), dy = arena.dy(from, s);
    minX = Math.min(minX, dx - s.r); maxX = Math.max(maxX, dx + s.r);
    minY = Math.min(minY, dy - s.r); maxY = Math.max(maxY, dy + s.r);
  }
  const needH = Math.max(maxY - minY + 2 * cam.margin, (maxX - minX + 2 * cam.margin) / aspect);
  const height = Math.min(maxViewHeight(arena, aspect), Math.max(cam.minViewHeight, needH));
  const width = height * aspect;
  const x = (minX + maxX) / 2, y = (minY + maxY) / 2;
  let shiftX = 0, shiftY = 0;
  if (wreck) for (const s of living) {
    const dx = arena.dx(from, s), dy = arena.dy(from, s);
    const roomX = Math.max(0, width / 2 - cam.margin - s.r), roomY = Math.max(0, height / 2 - cam.margin - s.r);
    shiftX = clamp(x, dx - roomX, dx + roomX) - x;
    shiftY = clamp(y, dy - roomY, dy + roomY) - y;
  }
  return { x: from.x + x, y: from.y + y, height, shiftX, shiftY };
}

/**
 * Where a camera is looking: its centre and the height of arena it shows. The centre is the middle of the
 * ships as the camera follows them, moved by `shiftX`, `shiftY` on a window too small to hold them all.
 * That middle is the same for every window shape, so all of them take a wreck on the same side.
 */
export interface View { x: number; y: number; h: number; shiftX?: number; shiftY?: number }

/**
 * Ease a camera's view `dt` seconds toward these ships (framedShips), or, with
 * none, toward the whole arena where it is: all the way at once when `snap`.
 * The view's centre is kept inside the arena.
 */
export function follow(view: View, arena: Arena, ships: readonly Framed[], cam: CameraConfig, aspect: number, dt: number, snap = false): void {
  if (Number.isNaN(aspect)) return; // a window of no size has nothing to show, and the view could never ease back from it
  let { shiftX = 0, shiftY = 0 } = view;
  const middle = { x: view.x - shiftX, y: view.y - shiftY };
  const frame = frameShips(arena, ships, cam, aspect, snap ? undefined : middle)
    ?? { ...middle, height: maxViewHeight(arena, aspect), shiftX: 0, shiftY: 0 };
  const k = snap ? 1 : shareClosed(cam.followSpeed, dt);
  middle.x += arena.shortX(frame.x - middle.x) * k;
  middle.y += arena.shortY(frame.y - middle.y) * k;
  shiftX += (frame.shiftX - shiftX) * k;
  shiftY += (frame.shiftY - shiftY) * k;
  view.h += (frame.height - view.h) * k;
  // Keep the camera centre inside the arena so the nine copies always cover the view.
  view.x = arena.shortX(middle.x + shiftX);
  view.y = arena.shortY(middle.y + shiftY);
  view.shiftX = shiftX;
  view.shiftY = shiftY;
}

/** The squarest window the game is played in (a desktop window snapped to half a screen); phones held upright are asked to turn sideways. */
export const SQUAREST = 3 / 4;
/** The widest window the game is played in (a 32:9 monitor). */
export const WIDEST = 32 / 9;
/** Room for what the camera shows past its view: shake, and the gap between the simulation's step and the screen's frame. */
const SLACK = 100;

/**
 * Where every player's camera might be looking, followed in the simulation:
 * the camera on the widest window, which sees furthest sideways, and on the
 * squarest, which sees furthest up and down. Every other window shape's view
 * lies inside the two (its width and height are between theirs, and all of
 * them have the same centre, but for one too narrow or too low for a survivor
 * and a wreck, which shifts toward the survivor and so sees no further on that
 * side than a window that holds both).
 */
export interface Sight { wide: View; square: View }

/** Views for a match that is just starting, snapped onto the ships as the camera is. */
export function newSight(arena: Arena, ships: readonly Framed[], cam: CameraConfig): Sight {
  const sight = { wide: { x: 0, y: 0, h: 0 }, square: { x: 0, y: 0, h: 0 } };
  followSight(sight, arena, ships, cam, 0, true);
  return sight;
}

/** Ease the views `dt` seconds toward these ships (framedShips), as the players' cameras do. */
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
