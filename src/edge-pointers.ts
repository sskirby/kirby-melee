// Where the pointers to what is out of view go: a power-up's, and in a melee each ship's. One rule for every screen:
// a pointer is at the edge of the window, and further in only where it would lie over something that is there on the
// page (`taken`: whatever is marked `data-keep-clear`), as it measures right now. Plain geometry, without a page.
// Game.updateEdgePointers does the measuring, and wayOut (src/framing.ts) says what is out of view, and which way.

import type { Point } from './entities.ts';
import type { Box } from './ui-layout.ts';

/** Kept between a pointer and the edge of the window, in CSS pixels: as much as the players' panels keep. */
export const EDGE_GAP = 10;
/** ...and between a pointer and anything else there. */
const CLEAR = 4;

/** One to place: its size in CSS pixels, and the way it points, down the screen. */
export interface Pointer { width: number; height: number; way: Point }
type Size = Pick<Box, 'width' | 'height'>;

/** How far along `way`, starting from the middle of the window, something this big gets before it meets the box: a share of `way`, or Infinity if it passes by (or starts on it). */
function shareToBox(way: Point, size: Size, window: Size, box: Box): number {
  let enter = -Infinity, leave = Infinity;
  for (const [step, from, low, high] of [
    [way.x, window.width / 2, box.left - size.width / 2 - CLEAR, box.left + box.width + size.width / 2 + CLEAR],
    [way.y, window.height / 2, box.top - size.height / 2 - CLEAR, box.top + box.height + size.height / 2 + CLEAR],
  ]) {
    if (!step) { if (from <= low || from >= high) return Infinity; continue; }
    const a = (low - from) / step, b = (high - from) / step;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter >= 0 && enter < leave ? enter : Infinity;
}

/** Whether something this big, with its middle at `at`, lies over the box. */
const liesOver = (at: Point, size: Size, box: Box): boolean =>
  Math.abs(at.x - box.left - box.width / 2) < (size.width + box.width) / 2 && Math.abs(at.y - box.top - box.height / 2) < (size.height + box.height) / 2;

/**
 * Where the middle of each pointer goes: on the straight line from the middle of the window the way it points, as far out as there is room.
 * One that would lie over an earlier one goes down until it is clear of everything, or up where there is no room below.
 */
export function placePointers(pointers: readonly Pointer[], window: Size, taken: readonly Box[]): Point[] {
  const earlier: Box[] = [];
  return pointers.map((p) => {
    const { way } = p, roomX = Math.max(0, (window.width - p.width) / 2 - EDGE_GAP), roomY = Math.max(0, (window.height - p.height) / 2 - EDGE_GAP);
    const share = Math.min(roomX / Math.abs(way.x), roomY / Math.abs(way.y), ...taken.map((box) => shareToBox(way, p, window, box)));
    const spot = { x: window.width / 2 + way.x * share, y: window.height / 2 + way.y * share };
    if (earlier.some((box) => liesOver(spot, p, box))) {
      const all = [...taken, ...earlier], clear = (y: number) => !all.some((box) => liesOver({ x: spot.x, y }, p, box));
      const low = window.height / 2 + roomY, high = window.height / 2 - roomY;
      let down = spot.y, up = spot.y;
      while (down <= low && !clear(down)) down++;
      while (up >= high && !clear(up)) up--;
      if (down <= low) spot.y = down;
      else if (up >= high) spot.y = up;
    }
    earlier.push({ left: spot.x - p.width / 2, top: spot.y - p.height / 2 - 1, width: p.width, height: p.height + 2 }); // (a pixel between them)
    return spot;
  });
}
