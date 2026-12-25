// The Settings page: what it sets, and that it is remembered. (Its layout, and clicks on it: e2e/settings.spec.ts. What is drawn: test/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { roasts } from '../src/roast.ts';
import { adoptSettings, setSetting, settings } from '../src/settings.ts';

/** The buttons of a setting that are pressed. */
const pressed = (p: BareGame, label: string): string[] => [...p.html(`aria-label="${label}"`).matchAll(/<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g)].map(([, word]) => word);

test('the page opens from the menu and from a pause, and Esc or Enter goes back to where it was', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('settings');
  assert.deepEqual([p.shows('settings'), p.shows('menu'), p.shows('btn-settings')], [true, false, true]);
  assert.match(p.text('announcer'), /Settings\./);
  assert.ok(p.buttons('settings').includes('Back to the menu (Esc)'));
  const { ship } = game.picks[0];
  p.press('KeyS');
  assert.equal(game.picks[0].ship, ship, 'no key reaches the menu behind it');
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('menu')], [false, true]);
  game.startMatch({ seed: 1 });
  game.openSidePage('settings');
  assert.equal(game.sidePage, null, 'not over a fight that goes on');
  p.press('Escape');
  for (const back of ['Escape', 'Enter']) {
    game.openSidePage('settings');
    assert.deepEqual([p.shows('settings'), p.shows('pause')], [true, false]);
    p.press(back);
    assert.deepEqual([p.shows('settings'), p.shows('pause'), game.state], [false, true, 'paused'], back);
  }
  assert.doesNotMatch(p.text('pause'), /Camera shake/, 'which has moved there');
});

test('a switch shows what is set, and the next visit has it', async () => {
  const p = await openGame(), { game } = p;
  game.openSidePage('settings');
  const all = ['Camera shake', 'Detail', 'Show frame rate', 'Crew and energy around ships', 'Rings showing gravity', 'Arrow out of deep gravity', 'Jokes about crashes'];
  assert.deepEqual(all.map((label) => pressed(p, label)), [['On'], ['Auto'], ['Off'], ['On'], ['On'], ['On'], ['On']]);
  assert.equal(p.shows('fps'), false);
  for (const key of ['cameraShake', 'shipGauges', 'gravityRings', 'wayOut', 'roasts'] as const) game.changeSetting(key, false);
  game.changeSetting('frameRate', true);
  game.changeSetting('detail', 'high');
  const now = [['Off'], ['High'], ['On'], ['Off'], ['Off'], ['Off'], ['Off']];
  assert.deepEqual(all.map((label) => pressed(p, label)), now);
  assert.equal(p.shows('fps'), true);
  const next = await openGame({ saved: p.page.localStorage.all(), touch: true });
  next.game.openSidePage('settings');
  assert.deepEqual(all.map((label) => pressed(next, label)), now);
  assert.equal(next.game.renderer.lowPower, false, 'high, on a phone too');
});

test('the camera shake picked before there was a Settings page still counts, and nonsense does not', async () => {
  await openGame({ saved: { 'kirbyMelee.cameraShake': 'off' } });
  assert.equal(settings().cameraShake, false);
  setSetting('cameraShake', true);
  assert.equal(settings().cameraShake, true);
  await openGame({ saved: { 'kirbyMelee.settings': '{"detail":"ultra","roasts":"no","wayOut":false}' } });
  assert.deepEqual([settings().detail, settings().roasts, settings().wayOut], ['auto', true, false]);
  await openGame({ saved: { 'kirbyMelee.settings': '{' } });
  assert.equal(settings().roasts, true);
});

test('the address can ask for a detail and the frame rate for one visit, until the player sets them', async () => {
  const p = await openGame({ query: '?quality=low&fps', saved: { 'kirbyMelee.settings': '{"detail":"high"}' } });
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['low', true, true]);
  p.game.changeSetting('roasts', false);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { detail: 'high', roasts: false }, 'it is not saved');
  p.game.changeSetting('detail', 'high');
  p.game.changeSetting('frameRate', false);
  assert.deepEqual([settings().detail, settings().frameRate, p.game.renderer.lowPower], ['high', false, false]);
});

test('what old tweaks had set is taken over, but for what the player has set since', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"wayOut":true}' } });
  adoptSettings({ wayOut: false, roasts: false });
  assert.deepEqual([settings().wayOut, settings().roasts], [true, false]);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { roasts: false, wayOut: true });
});

test('no joke is told to a player who wants none', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
  const w = game.world!, [s] = w.ships;
  w.damageShip(s, 999, s.x, s.y, { what: 'centralBody', speed: 9999 });
  p.tickUntil(() => game.state === 'over', 300);
  const [joke] = roasts(w, game.config.game.roasts), told = () => p.text('announcer').includes(joke);
  assert.equal(told(), true);
  game.changeSetting('roasts', false);
  assert.equal(told(), false);
});

test('a setting changed here leaves alone what another tab has saved since', async () => {
  const p = await openGame();
  p.page.localStorage.setItem('kirbyMelee.settings', '{"detail":"low","roasts":false}');
  p.game.changeSetting('frameRate', true);
  assert.deepEqual(JSON.parse(p.page.localStorage.getItem('kirbyMelee.settings')!), { detail: 'low', roasts: false, frameRate: true });
  p.page.localStorage.setItem('kirbyMelee.settings', '{"frameRate":false}');
  p.game.changeSetting('wayOut', false);
  assert.equal(settings().frameRate, false, 'nor is an older choice of this one put back');
});

test('what can\'t be saved still counts until the page closes', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.settings': '{"roasts":true}' } });
  p.page.localStorage.setItem = () => { throw new Error('full'); };
  p.game.changeSetting('roasts', false);
  p.game.changeSetting('wayOut', false);
  assert.deepEqual([settings().roasts, settings().wayOut], [false, false]);
});

test('the frame rate shows over a fight and beside its switch, and not over a menu', async () => {
  const p = await openGame({ query: '?fps' }), { game } = p;
  assert.equal(p.shows('fps'), false, 'menu');
  game.openSidePage('settings');
  assert.equal(p.shows('fps'), true, 'settings');
  game.openSidePage(null);
  game.startMatch({ seed: 1 });
  assert.equal(p.shows('fps'), true, 'fight');
  game.togglePause();
  assert.equal(p.shows('fps'), false, 'pause');
});

test('the gear is on every screen but a fight and the config editor', async () => {
  const p = await openGame(), { game } = p, gear = () => p.shows('btn-settings');
  assert.equal(gear(), true, 'menu');
  game.lobby.open();
  assert.equal(gear(), true, 'online dialog');
  game.openSidePage('settings');
  p.press('Escape');
  assert.deepEqual([p.shows('settings'), p.shows('online')], [false, true], 'Esc closes only the page');
  game.leaveOnline();
  game.startMatch({ seed: 1 });
  assert.equal(gear(), false, 'fight');
  p.press('Escape');
  assert.equal(gear(), true, 'pause');
  p.press('Escape');
  p.destroy(0);
  assert.deepEqual([game.overlay, gear()], ['over', true]);
  game.openSidePage('settings');
  p.press('Enter');
  assert.deepEqual([p.shows('settings'), p.shows('over'), game.state], [false, true, 'over'], 'no rematch');
  game.setOverlay('tweaks');
  assert.equal(gear(), false, 'config editor');
});

test('the countdown between two duels waits for someone at the settings', async () => {
  const p = await openGame(), { game } = p, [a, b] = game.config.ships.map((s) => s.id);
  game.startMatch({ teams: [[a, b], [a, b]], humans: [true, true], seed: 1 });
  p.destroy(0);
  assert.equal(game.state, 'between');
  game.openSidePage('settings');
  for (let i = 0; i < 60 * (game.config.teams.intermissionSeconds + 2); i++) game.tick(1 / 60);
  assert.deepEqual([game.state, p.shows('settings')], ['between', true]);
  p.press('Escape');
  p.tickUntil(() => game.state === 'playing', 60 * (game.config.teams.intermissionSeconds + 1));
});

test('a replay stands still behind the settings', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 1 });
  for (let i = 0; i < 120; i++) game.tick(1 / 60);
  p.destroy(0);
  game.watchReplay();
  p.tickUntil(() => game.overlay === 'replay', 600);
  for (let i = 0; i < 10; i++) game.tick(1 / 60);
  assert.equal(p.shows('btn-settings'), true);
  game.openSidePage('settings');
  const at = game.replay!.position;
  for (let i = 0; i < 60; i++) game.tick(1 / 60);
  assert.equal(game.replay!.position, at);
  p.press('Escape');
  for (let i = 0; i < 10; i++) game.tick(1 / 60);
  assert.deepEqual([game.overlay, game.replay!.position > at], ['replay', true], 'Esc does not end it');
});
