// The menu choices this browser remembers between visits: the hazard level, and for local play the
// mode and each player's ship, budget, how their ship list is sorted, whether a person or the computer flies it, and how well the computer does. Read and written
// here; the Game (main.ts) says when, and checks them against the config. Nothing of
// that is remembered from the menu of an online game, and neither is a hazard level the other player picks there.
// Also whether an iPhone player has closed the hint about the home screen.
//
// localStorage may be blocked or hold anything (private mode, an older version of the game), so
// everything read is checked, and whatever doesn't fit is left out.

import { isHazardLevel, type HazardLevel } from './hazard-level.ts';
import { isSkill } from './skill.ts';
import { isShipSort } from './picks.ts';
import type { Mode, PlayerPick } from './main.ts';

const HAZARD_KEY = 'kirbyMelee.hazards';
const LOCAL_KEY = 'kirbyMelee.picks';
const HOME_HINT_KEY = 'kirbyMelee.homeScreenHint';

/** What is remembered of one player's column of the menu. */
export type PlayerChoice = Pick<PlayerPick, 'ship' | 'human' | 'skill' | 'budget' | 'sort'>;
/** The local choices: all of them as the menu has them, but perhaps only some as read back. */
export interface LocalChoices { mode?: Mode; players: Partial<PlayerChoice>[] }

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* blocked or full: they last until the page closes */ }
}

/** The hazard level this browser last picked (normal the first time). */
export function loadHazardLevel(): HazardLevel {
  const saved = read(HAZARD_KEY);
  return isHazardLevel(saved) ? saved : 'normal';
}

export function saveHazardLevel(level: HazardLevel): void { write(HAZARD_KEY, level); }

/** Has this browser's player closed the "Add to Home Screen" hint? */
export const homeHintClosed = (): boolean => read(HOME_HINT_KEY) === 'closed';

export function saveHomeHintClosed(): void { write(HOME_HINT_KEY, 'closed'); }

/** The local choices as this browser last had them; whatever is missing or makes no sense is left out. */
export const loadLocalChoices = (): LocalChoices => parseLocalChoices(read(LOCAL_KEY));

export function saveLocalChoices(choices: LocalChoices): void { write(LOCAL_KEY, JSON.stringify(choices)); }

export function parseLocalChoices(text: string | null): LocalChoices {
  let saved: any;
  try { saved = JSON.parse(text ?? 'null'); } catch { saved = null; }
  const players: unknown[] = Array.isArray(saved?.players) ? saved.players : [];
  return {
    ...(saved?.mode === 'duel' || saved?.mode === 'team' ? { mode: saved.mode } : {}),
    players: players.map((p: any) => ({
      ...(typeof p?.ship === 'string' ? { ship: p.ship } : {}),
      ...(typeof p?.human === 'boolean' ? { human: p.human } : {}),
      ...(isSkill(p?.skill) ? { skill: p.skill } : {}),
      ...(Number.isFinite(p?.budget) ? { budget: p.budget } : {}),
      ...(isShipSort(p?.sort) ? { sort: p.sort } : {}),
    })),
  };
}
