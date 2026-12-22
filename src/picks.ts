// What the duel picker lists: Random and every ship, in the order and with the filter a player chose
// for their list. It has a file of its own because online.ts needs it as well as the menu, and that
// also runs in Node, for its unit tests, where the menu (ui.tsx) can't. No DOM in here.
//
// Only a list on screen is sorted, never `config.ships`: online play, replays and mods go by that order.

import type { ShipConfig } from './types.ts';

/** Used in place of a ship id: a different ship is drawn at the start of every fight. */
export const RANDOM_SHIP = 'random';

/** What a ship list can be sorted by. */
export const SHIP_SORTS = ['score', 'name', 'role'] as const;
export type ShipSort = (typeof SHIP_SORTS)[number];
export const isShipSort = (v: unknown): v is ShipSort => SHIP_SORTS.includes(v as ShipSort);

const byName = (a: ShipConfig, b: ShipConfig) => a.name.localeCompare(b.name);
/** Each falls back on the next best thing, so that ships that tie are in an order too. */
const ORDER: Record<ShipSort, (a: ShipConfig, b: ShipConfig) => number> = {
  score: (a, b) => a.score - b.score || byName(a, b),
  name: byName,
  role: (a, b) => (a.role ?? '').localeCompare(b.role ?? '') || a.score - b.score || byName(a, b),
};

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Does every word typed begin a word of this text? ("dom" finds a Dominion, but not a kingdom.) */
function matches(text: string, filter: string): boolean {
  const words = wordsOf(text);
  return wordsOf(filter).every((typed) => words.some((w) => w.startsWith(typed)));
}

/** The ids a duel list shows, top to bottom: Random, then the ships, as sorted. A filter looks at names, roles and abilities. */
export function listShips(ships: readonly ShipConfig[], { sort, filter }: { sort: ShipSort; filter: string }): string[] {
  return [
    ...(matches('Random', filter) ? [RANDOM_SHIP] : []),
    ...ships.filter((s) => matches([s.name, s.role, s.primary?.name, s.secondary?.name].join(' '), filter)).sort(ORDER[sort]).map((s) => s.id),
  ];
}

/** The pick one step down the list (`dir` 1) or up it (-1), round the ends. From a pick that the filter hides, down goes to the top and up to the bottom. */
export function stepPick(ids: readonly string[], from: string, dir: 1 | -1): string {
  if (!ids.length) return from;
  const at = ids.indexOf(from);
  if (at < 0) return dir > 0 ? ids[0] : ids[ids.length - 1];
  return ids[(at + dir + ids.length) % ids.length];
}
