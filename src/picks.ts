// The duel picker's "Random" choice. It has a file of its own because online.ts needs it as well
// as the menu, and that also runs in Node, for its unit tests, where the menu (ui.tsx) can't.

/** Used in place of a ship id: a different ship is drawn at the start of every fight. */
export const RANDOM_SHIP = 'random';
