// The most the game takes of anything that decides how much work it does: rocks,
// shots at once, stars in the sky... Config and saved worlds can come from someone
// else (an imported tweaks file, an online host), and a number far beyond what any
// match needs would freeze the page before the player could leave. schema.ts refuses
// config over these limits by name, and netstate.ts a saved world.
//
// Each is several times what the game ships with, and past what runs smoothly.

/** The most asteroids a match starts with. */
export const MAX_ASTEROIDS = 500;
/** The most things in the world at once, counting every list, in a match played online. */
export const MAX_BODIES = 1500;
/** The longest list anywhere in a saved world (a ship's trail, say). */
export const MAX_SAVED_LIST = 5000;
/** The most ships in config/ships/index.json. */
export const MAX_SHIPS = 200;

/** The highest number a field may have, by its name or by its name and what it is in. */
const MOST = new Map(Object.entries({
  'asteroids.count': MAX_ASTEROIDS,
  count: 100, // shots or drones at once, or shards in a burst
  fragments: 20,
  jumps: 100,
  drawAttempts: 1000,
  starCount: 50_000,
  galaxyCount: 100,
  distantGalaxyCount: 200,
  'explosion.maxPieces': 500,
  'explosion.extraShards': 500,
  'explosion.fireballPuffs': 200,
  'explosion.secondaryBlasts': 50,
  'explosion.sparks': 2000,
}));

/** The longest a field's list may be, by its name. Each shot fires from every muzzle, to every side. */
const LONGEST = new Map(Object.entries({ sides: 12, muzzles: 12 }));

/** What is wrong with this much in the field `key` of `parent`, or null if it is fine. */
export function overLimit(parent: string, key: string, value: unknown): string | null {
  const longest = LONGEST.get(key);
  if (longest !== undefined && Array.isArray(value) && value.length > longest) return `has ${value.length} entries, more than the ${longest} it may have`;
  const most = MOST.get(`${parent}.${key}`) ?? MOST.get(key);
  if (most === undefined) return null;
  const highest = Array.isArray(value) ? value.find((v) => v > most) : value; // a [min, max] range
  return typeof highest === 'number' && highest > most ? `is ${highest}, more than the ${most} it may be` : null;
}
