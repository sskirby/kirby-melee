// What the camera shows: the box it frames round the live ships. The renderer
// eases toward it every frame; the simulation asks it whether a shower rock is
// out of everyone's sight, so rocks are only ever removed where nobody sees
// them go. The simulation can't know a player's window, so it asks about every
// window shape the game is played in (phones are held landscape), and gives the
// camera some room for lagging behind the ships.

import type { Arena } from './arena.ts';
import type { Point } from './entities.ts';
import type { CameraConfig, GameConfig } from './types.ts';

/** The camera's settings, with defaults for any missing from config/game.json. */
export function cameraConfig(game: GameConfig): CameraConfig {
  return { minViewHeight: 800, margin: 260, followSpeed: 3, ...(game.render?.camera ?? {}) };
}

/** A box on the arena: its centre and full width and height. */
export interface Frame { x: number; y: number; width: number; height: number }

/** The tallest view that still fits inside the arena both ways, for a window this shape (width / height). */
export function maxViewHeight(arena: Arena, aspect: number): number {
  return Math.min(arena.height, arena.width / aspect);
}

/**
 * The view the camera aims for on a window of this shape: both ships (taking
 * the short way across the wrap) with the configured margin round them, no
 * nearer than minViewHeight and no wider than the arena. Null when there are no
 * ships to frame (the camera then shows the whole arena).
 */
export function frameShips(arena: Arena, ships: readonly (Point & { r: number })[], cam: CameraConfig, aspect: number): Frame | null {
  if (!ships.length) return null;
  const a = ships[0];
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  for (const s of ships) {
    const dx = arena.dx(a, s), dy = arena.dy(a, s);
    minX = Math.min(minX, dx - s.r); maxX = Math.max(maxX, dx + s.r);
    minY = Math.min(minY, dy - s.r); maxY = Math.max(maxY, dy + s.r);
  }
  const needH = Math.max(maxY - minY + 2 * cam.margin, (maxX - minX + 2 * cam.margin) / aspect);
  const height = Math.min(maxViewHeight(arena, aspect), Math.max(cam.minViewHeight, needH));
  return { x: a.x + (minX + maxX) / 2, y: a.y + (minY + maxY) / 2, width: height * aspect, height };
}

/** The squarest window the game is played on (an iPad). */
const SQUAREST = 4 / 3;
/** The widest window the game is played on (an ultrawide monitor). */
const WIDEST = 21 / 9;
/**
 * How far past the framed box the camera may still be showing, since it eases
 * toward the box rather than jumping: a ship at top speed is about this far
 * ahead of the camera.
 */
const CAMERA_LAG = 300;

/**
 * Whether something of radius r at p is out of sight on every screen: outside
 * the widest view any window shape would frame round these ships (wide windows
 * see furthest sideways, square ones furthest up and down), plus the camera's
 * lag. Never true with no ships to frame, since the camera then shows it all.
 */
export function outOfSight(arena: Arena, ships: readonly (Point & { r: number })[], cam: CameraConfig, p: Point & { r: number }): boolean {
  const wide = frameShips(arena, ships, cam, WIDEST), square = frameShips(arena, ships, cam, SQUAREST);
  if (!wide || !square) return false;
  return Math.abs(arena.dx(wide, p)) > wide.width / 2 + CAMERA_LAG + p.r
    || Math.abs(arena.dy(square, p)) > square.height / 2 + CAMERA_LAG + p.r;
}
