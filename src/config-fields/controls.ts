// What each field of config/controls.json is for (see game.ts for how these are used).

import type { FileDocs } from './index.ts';

const KEY = 'Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values).';

export const CONTROLS_DOCS: FileDocs = {
  about: `The keyboard keys. ${KEY}`,
  fields: {
    players: 'Each player\'s keys, Player 1 first. Online, either set flies your ship.',
    'players[].thrust': 'Fire the engine. In the menu: pick the previous ship (in a team battle, raise your budget).',
    'players[].down': 'Only used in the menu: pick the next ship (in a team battle, lower your budget). Optional: right also picks the next ship.',
    'players[].left': 'Turn left (counter-clockwise). In the menu: pick the previous ship (in a team battle, draw a new team).',
    'players[].right': 'Turn right (clockwise). In the menu: pick the next ship (in a team battle, draw a new team).',
    'players[].primary': 'Use the ship\'s first ability.',
    'players[].secondary': 'Use the ship\'s second (special) ability. In the menu: switch the player between human and computer, or in the gauntlet between today\'s run and picking a ship.',
    pause: `Pause and resume the match (online, for both players); after a match, back to the menu. Between duels of a team battle, a tap pauses the countdown (not online) and holding it for a second quits the battle (online: leaves the game). Also closes the config editor and the online dialog. ${KEY}`,
    mute: `Turn sound off and on. ${KEY}`,
    mode: `In the menu: switch between a single duel and a team battle. ${KEY}`,
    replay: `On the result screen: watch the end of the fight again. ${KEY}`,
  },
};
