// What each field of config/gauntlet.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

export const GAUNTLET_DOCS: FileDocs = {
  about: 'The gauntlet: one player flies one ship against a line of ever stronger computer ships. Crew carries over from fight to fight, and after each win the player picks a repair or an upgrade.',
  fields: {
    fights: 'The fights of a run, first to last. Winning them all clears the gauntlet.',
    'fights[].score': '[min, max] balance score of the ship that comes. One is drawn at random from those that have not come yet in this run. If none is left in this range, the nearest score comes.',
    'fights[].skill': 'How well the computer flies it: "easy", "normal" or "hard" (game.json ai.skillLevels).',
    'fights[].hazards': 'How many hazards the arena has: "low", "normal" or "high" (game.json hazardMultipliers). The menu\'s Hazards switch does not apply to a gauntlet.',
    crewBackPerWin: 'Share of the ship\'s full crew that comes back after every win, whatever is picked (0 to 1).',
    repair: 'Share of the ship\'s full crew that picking the repair brings back, on top of crewBackPerWin (0 to 1).',
    choices: 'How many choices there are after a win: the repair and upgrades drawn at random. A ship with all its crew is offered an upgrade in place of the repair.',
    points: 'What a win is worth: win × skill × (the opponent\'s balance score / your ship\'s) × (1 + crewLeft × the share of your crew left).',
    'points.win': 'Points for beating an easy pilot in a ship as strong as yours, before the bonus for crew.',
    'points.crewLeft': 'Bonus for a win with all your crew, as a share of its points. 0.5 is half as many again.',
    'points.skill': 'What the points are multiplied by for each skill of pilot.',
    'points.skill.easy': 'For an easy pilot.',
    'points.skill.normal': 'For a normal pilot.',
    'points.skill.hard': 'For a hard pilot.',
    upgrades: 'The upgrades a win can offer. Each lasts until the run ends.',
    'upgrades[].id': 'A name for the game to tell it by: every upgrade needs its own.',
    'upgrades[].name': 'What the player sees it called.',
    'upgrades[].icon': 'Its picture, as an SVG path (what goes in d="...") in a square 24 wide. It is filled, and a shape inside another cuts a hole.',
    'upgrades[].description': 'What it does, for the player.',
    'upgrades[].limit': 'How many times it can be picked in one run.',
    'upgrades[].multiply': 'What it multiplies. A stat left out stays as it is.',
    'upgrades[].multiply.crew': 'The ship\'s full crew. Those added come aboard at once.',
    'upgrades[].multiply.energy': 'The most energy the ship holds.',
    'upgrades[].multiply.regen': 'How fast energy comes back.',
    'upgrades[].multiply.thrust': 'Engine thrust.',
    'upgrades[].multiply.maxSpeed': 'Top speed.',
    'upgrades[].multiply.turnRate': 'How fast the ship turns.',
    'upgrades[].multiply.abilityCost': 'The energy both abilities take, for a use and while held, and what a caught disc gives back. Below 1 is cheaper. A cannon that pours in the whole battery (scalesWithEnergy) still does, and does more damage for it.',
  },
};
