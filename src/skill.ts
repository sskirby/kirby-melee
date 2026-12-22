// How well a computer player flies: easy, normal or hard, picked on the menu for each one. A level
// scales the pilot's settings (game.json `ai`) by its entry in `ai.skillLevels`, so tweaks to those
// settings carry over to every level. Normal is those settings as they are: a normal pilot flies
// exactly as one with no level at all, or the saved fights (test/golden/replays.json) would change.
//
// Pure data: no three.js, so the headless simulator can use it too.

import type { GameConfig, SkillLevel } from './types.ts';

export type Skill = 'easy' | 'normal' | 'hard';

/** The levels, as the menu lists them. */
export const SKILLS: readonly Skill[] = ['easy', 'normal', 'hard'];

/** What the menu and the HUD call them. */
export const SKILL_NAMES: Readonly<Record<Skill, string>> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export const isSkill = (v: unknown): v is Skill => (SKILLS as readonly unknown[]).includes(v);

/** Used for whatever game.json's `ai.skillLevels` leaves out. */
export const DEFAULT_SKILL_LEVELS: Readonly<Record<Exclude<Skill, 'normal'>, Required<SkillLevel>>> = {
  easy: { reactionTimeMultiplier: 1.5, aimErrorMultiplier: 1.5, energyShare: 0.6 },
  hard: { reactionTimeMultiplier: 0.25, aimErrorMultiplier: 0, energyShare: 1 },
};

const NORMAL: Required<SkillLevel> = { reactionTimeMultiplier: 1, aimErrorMultiplier: 1, energyShare: 1 };

/** What a level does to the pilot in this config. */
export function skillLevel(game: GameConfig, skill: Skill): Required<SkillLevel> {
  return skill === 'normal' ? NORMAL : { ...DEFAULT_SKILL_LEVELS[skill], ...game.ai.skillLevels?.[skill] };
}
