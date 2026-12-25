// The Keys page: picking a layout, changing one key, and what keys are called. (Clicks on it, and that it fits: e2e/keys.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { readJson } from './helpers.ts';
import { checkKeys } from '../src/key-layouts.ts';
import { findLetters, keyLabel } from '../src/key-letters.ts';
import { migrateTweaks, MIGRATIONS } from '../src/migrations.ts';
import { exportTweaks, parseTweaks } from '../src/tweaks.ts';
import { adoptSettings, setSetting, settings } from '../src/settings.ts';
import type { ControlsConfig } from '../src/types.ts';

const controls = await readJson('config/controls.json') as ControlsConfig;
const [one, two] = controls.players;

/** The game with its Keys page up. */
async function keysPage(options: Parameters<typeof openGame>[0] = {}): Promise<BareGame> {
  const p = await openGame(options);
  p.game.openSidePage('settings');
  p.game.openSidePage('keys');
  return p;
}
const keys = (p: BareGame) => p.game.config.controls;
/** Ask for a new key for this use, and press it. */
function give(p: BareGame, slot: Parameters<BareGame['game']['askForKey']>[0], code: string): string {
  p.game.askForKey(slot);
  p.press(code);
  return p.text('key-note');
}

test('both players fly with the left hand and fire with the right, with keys in the same places', () => {
  const rows = ['QWERTYUIOP', 'ASDFGHJKL;\'', 'ZXCVBNM,./'], sign: Record<string, string> = { Semicolon: ';', Quote: '\'' };
  const place = (code: string) => { const c = sign[code] ?? code.slice(3), y = rows.findIndex((r) => r.includes(c)); return [rows[y].indexOf(c), y]; };
  for (const use of ['thrust', 'down', 'left', 'right', 'primary', 'secondary'] as const) {
    const [x, y] = place(one[use]!);
    assert.deepEqual(place(two[use]!), [x + 6, y], use);
  }
});

test('a layout counts at once, in the picker and in a fight, and the next visit has it', async () => {
  const p = await keysPage(), { game } = p;
  game.pickKeyLayout('numpad');
  assert.deepEqual(keys(p).players, [one, { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Numpad1', secondary: 'Numpad2' }]);
  game.leaveSidePage();
  assert.equal(game.sidePage, 'settings');
  game.leaveSidePage();
  assert.match(p.text('players'), /↑ up, ↓ down · pad 2 human/);
  const { ship } = game.picks[1];
  p.press('KeyK');
  assert.equal(game.picks[1].ship, ship);
  p.press('ArrowDown');
  assert.notEqual(game.picks[1].ship, ship);
  game.startMatch({ ships: ['red_marlin', 'iron_swarm'], humans: [true, true], seed: 1 });
  for (const code of ['ArrowLeft', 'Numpad1']) p.down(code);
  assert.deepEqual(game.keys.player(1), { thrust: false, left: true, right: false, primary: true, secondary: false });
  const next = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(keys(next).players[1].primary, 'Numpad1');
  next.game.pickKeyLayout('classic');
  assert.deepEqual([keys(next).players[1].primary, keys(next).players[1].secondary], ['Period', 'Slash']);
  next.game.pickKeyLayout('any');
  assert.deepEqual(keys(next), controls);
});

test('a key pressed while the page waits for one is the new key, and does nothing else', async () => {
  const p = await keysPage(), { game } = p, { muted } = game.sound;
  assert.equal(give(p, { player: 0, use: 'primary' }, 'KeyQ'), 'Player 1, primary: now Q.');
  assert.deepEqual([keys(p).players[0].primary, settings().keyLayout], ['KeyQ', 'custom']);
  give(p, { player: 0, use: 'primary' }, 'Enter');
  assert.deepEqual([keys(p).players[0].primary, game.sidePage], ['Enter', 'keys'], 'Enter does not leave the page');
  give(p, { use: 'pause' }, 'KeyP');
  assert.equal(give(p, { use: 'pause' }, 'Escape'), 'Pause: now Esc.');
  assert.equal(game.sidePage, 'keys');
  give(p, { player: 1, use: 'thrust' }, 'KeyM');
  assert.equal(game.sound.muted, muted);
  // The keys it had are back with the layout, and the custom ones are kept.
  game.pickKeyLayout('any');
  assert.deepEqual(keys(p), controls);
  game.pickKeyLayout('custom');
  assert.deepEqual([keys(p).players[0].primary, keys(p).players[1].thrust], ['Enter', 'KeyM']);
});

test('a key that is taken swaps with the one it replaces', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: 1, use: 'primary' }, 'KeyF'), 'Player 2, primary: now F. Player 1, primary: now ;.');
  assert.deepEqual(keys(p).players.map((k) => k.primary), ['Semicolon', 'KeyF']);
  give(p, { player: 0, use: 'left' }, 'KeyM');
  assert.deepEqual([keys(p).players[0].left, keys(p).mute], ['KeyM', 'KeyA']);
  p.game.changeSetting('letters', 'azerty');
  assert.equal(p.text('key-note'), '', 'it would name keys as they were');
});

test('Esc cancels, and a key that would break something is refused', async () => {
  const p = await keysPage();
  assert.equal(give(p, { player: 0, use: 'left' }, 'Escape'), '');
  assert.equal(p.game.sidePage, 'keys', 'Esc only cancels');
  assert.match(give(p, { player: 0, use: 'left' }, 'Tab'), /Nothing changed/);
  assert.match(give(p, { player: 0, use: 'left' }, 'MetaLeft'), /Nothing changed/);
  assert.match(give(p, { use: 'mute' }, 'Enter'), /Nothing changed/);
  assert.match(give(p, { use: 'pause' }, 'KeyW'), /W is taken \(Player 1, thrust\)/, 'or the ship would thrust with Esc');
  assert.deepEqual(keys(p), controls);
  assert.equal(settings().keyLayout, 'any');
  // A page that is left waits for nothing.
  p.game.askForKey({ player: 0, use: 'left' });
  p.game.openSidePage(null);
  p.press('KeyQ');
  assert.deepEqual(keys(p), controls);
});

test('the arrows move the highlight of a screen that has one, whoever flies with which keys, unless they are bound', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 1 });
  p.press('Escape');
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 1);
  p.press('KeyI');
  assert.equal(game.pauseChoice, 0);
  game.openSidePage('keys');
  give(p, { player: 0, use: 'primary' }, 'ArrowDown');
  game.openSidePage(null);
  p.press('ArrowDown');
  assert.equal(game.pauseChoice, 0);
});

test('keys saved as a tweak are carried over as custom ones, but not from someone else\'s file', async () => {
  const players = [{ ...one, thrust: 'KeyE', _old: 'KeyW' }, two];
  const m = migrateTweaks({ 'config/controls.json': { players, mute: 'KeyN', pause: 'Esc', mode: null }, 'config/teams.json': { budgetStep: 10 } }, MIGRATIONS.length);
  assert.deepEqual(m.files, { 'config/teams.json': { budgetStep: 10 } });
  assert.deepEqual(m.settings, { keyLayout: 'custom', customKeys: { players: [{ ...one, thrust: 'KeyE' }, two], mute: 'KeyN' } });
  await openGame();
  adoptSettings(m.settings);
  const p = await openGame({ saved: { 'kirbyMelee.settings': JSON.stringify(m.settings) } });
  assert.deepEqual([keys(p).players[0].thrust, keys(p).mute, keys(p).pause], ['KeyE', 'KeyN', 'Escape']);
  // Without any that can be used, there is nothing to carry over.
  assert.deepEqual(migrateTweaks({ 'config/controls.json': { pause: 'Esc' } }, MIGRATIONS.length).settings, {});
  const theirs = parseTweaks(JSON.stringify(exportTweaks({ 'config/controls.json': { mute: 'KeyN' } }, MIGRATIONS.length)));
  assert.deepEqual(theirs.files, {});
  assert.match(theirs.warnings.join(), /^The keys are picked on the Settings page now/);
});

test('saved keys that make no sense are left out', async () => {
  for (const bad of [null, 7, {}, { players: [one] }, { players: [one, { ...two, thrust: 'Up' }] }, { players: [one, null] }, { mute: 7 }]) assert.equal(checkKeys(bad), null, JSON.stringify(bad));
  const { down: _, ...noDown } = one;
  assert.deepEqual(checkKeys({ players: [noDown, two], junk: 1 }), { players: [noDown, two] });
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"keyLayout":"custom","letters":"dvorak"}' } });
  assert.deepEqual([settings().keyLayout, settings().letters], ['any', 'auto']);
  assert.deepEqual(keys(p), controls);
});

test('keys are called what is printed on them', async () => {
  await openGame();
  const names = () => ['KeyW', 'KeyA', 'Semicolon', 'Quote', 'Digit1', 'ArrowUp', 'Numpad1', 'NumpadAdd', 'ShiftLeft', 'PageUp', 'Escape'].map(keyLabel);
  const others = ['1', '↑', 'pad 1', 'pad +', 'left Shift', 'Page Up', 'Esc'];
  assert.deepEqual(names(), ['W', 'A', ';', '\'', ...others]);
  setSetting('letters', 'azerty');
  assert.deepEqual(names(), ['Z', 'Q', 'M', 'Ù', ...others]);
  setSetting('letters', 'qwertz');
  assert.deepEqual([...names().slice(0, 4), keyLabel('KeyY'), keyLabel('Minus')], ['W', 'A', 'Ö', 'Ä', 'Z', 'ß']);
  // Chrome and Edge say it themselves.
  const p = await openGame();
  Object.assign(navigator, { keyboard: { getLayoutMap: async () => new Map([['KeyW', 'z'], ['Semicolon', 'm'], ['Digit1', '&']]) } });
  await new Promise<void>((done) => findLetters(() => { p.game.render(); done(); }));
  assert.deepEqual([keyLabel('KeyW'), keyLabel('KeyA'), keyLabel('Semicolon'), keyLabel('Digit1')], ['Z', 'A', 'M', '1']);
  assert.match(p.text('players'), /Pick: Z up/);
  setSetting('letters', 'qwerty');
  assert.equal(keyLabel('KeyW'), 'W', 'the player knows better');
});
