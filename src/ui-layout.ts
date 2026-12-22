// Where floating pieces of the UI go: plain geometry, kept out of the React
// components so it can be read and tested on its own. No DOM in here, so it
// also runs under Node for the tests.

/** A box on screen in px, as getBoundingClientRect gives it. */
export interface Box { left: number; top: number; width: number; height: number }

/** Does a circle (centre and radius in px) reach into the box? */
export function circleMeetsBox({ x, y, r }: { x: number; y: number; r: number }, { left, top, width, height }: Box): boolean {
  const dx = Math.max(left - x, 0, x - (left + width)), dy = Math.max(top - y, 0, y - (top + height));
  return Math.hypot(dx, dy) < r;
}

/** How far to scroll a list (added to its scrollTop) to just show `row`: 0 if it shows in full already. */
export function scrollToShow(row: Pick<Box, 'top' | 'height'>, list: Pick<Box, 'top' | 'height'>): number {
  const above = row.top - list.top, below = row.top + row.height - (list.top + list.height);
  return above < 0 ? above : Math.max(0, Math.min(below, above)); // a row taller than the list shows from its top
}

/**
 * Where a ship's stat card goes: beside the player's column, on its outer
 * side (left of Player 1's, right of Player 2's) so it never covers the other
 * team, level with the hovered row. Kept `gap` px inside the screen, so on a
 * narrow screen it slides over its own column instead.
 */
export function placeShipTip({ card, row, column, screen, gap = 12 }: {
  card: { width: number; height: number }; row: Box; column: Box; screen: { width: number; height: number }; gap?: number;
}): { left: number; top: number } {
  const outerIsLeft = column.left + column.width / 2 < screen.width / 2;
  const left = outerIsLeft
    ? Math.max(gap, column.left - gap - card.width)
    : Math.min(column.left + column.width + gap, screen.width - gap - card.width);
  const top = Math.min(Math.max(gap, row.top + row.height / 2 - card.height / 2), screen.height - card.height - gap);
  return { left, top };
}
