// Starting a local match and moving through it as players do: by the picker's keys and buttons. (What
// needs a browser's own focus, or the look of the page, is in e2e/match-flow.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readJson } from './helpers.ts';
import { openGame, words, type BareGame } from './bare-game.ts';

const ready = (p: BareGame) => p.game.picks.map((pick) => !!pick.ready);
const humans = (p: BareGame) => p.game.picks.map((pick) => pick.human);
const clickPilot = (p: BareGame, i: number, name: 'Human' | 'Computer') => { p.game.setHuman(i, name === 'Human'); p.tick(); };
const clickShip = (p: BareGame, i: number, id: string) => p.game.choose(i, id);

test('clicking a ship takes back that player\'s ready, and only theirs', async () => {
  const p = await openGame(), { ships } = p.game.config;
  clickPilot(p, 1, 'Human');
  for (const [i, key] of [[0, 'KeyF'], [1, 'Period']] as const) {
    p.press(key);
    assert.equal(ready(p)[i], true);
    clickShip(p, 1 - i, ships[5].id);
    assert.equal(ready(p)[i], true, 'the other player clicked a ship');
    clickShip(p, i, ships[6].id);
    assert.deepEqual(ready(p), [false, false]);
    p.tick();
    assert.equal(p.game.state, 'menu');
  }
});

for (const mode of ['duel', 'team'] as const) test(`${mode}: with one player ready, clicking the other over to Computer starts the match`, async () => {
  const p = await openGame();
  p.game.setMode(mode);
  clickPilot(p, 1, 'Human');
  clickPilot(p, 0, 'Computer');
  clickPilot(p, 0, 'Human');
  assert.equal(p.game.state, 'menu', 'nobody has pressed ready');
  p.press('KeyF');
  clickPilot(p, 0, 'Human'); // it already is
  assert.deepEqual(ready(p), [true, false]);
  clickPilot(p, 0, 'Computer'); // the one who was ready: now nobody is
  clickPilot(p, 0, 'Human');
  assert.deepEqual(ready(p), [false, false]);
  assert.equal(p.game.state, 'menu');

  p.press('KeyF');
  clickPilot(p, 1, 'Computer');
  assert.equal(p.game.state, 'playing');
  assert.deepEqual(p.game.controllers.map((c) => 'human' in c), [true, false]);
});

test('switching both players to Computer starts nothing', async () => {
  const p = await openGame();
  clickPilot(p, 0, 'Computer');
  assert.deepEqual(humans(p), [false, false]);
  assert.equal(p.game.state, 'menu');
});

test('a key pressed just before the click on Computer still counts', async () => {
  const p = await openGame();
  clickPilot(p, 1, 'Human');
  for (const key of ['KeyF', 'KeyG', 'KeyW', 'KeyT']) { // not ready after all, computer, another ship, team battle
    p.press('KeyF');
    assert.deepEqual(ready(p), [true, false], key);
    p.down(key);
    p.up(key);
    clickPilot(p, 1, 'Computer');
    assert.equal(p.game.state, 'menu', key);
    assert.equal(ready(p)[0], false, key);
    clickPilot(p, 0, 'Human');
    clickPilot(p, 1, 'Human');
  }
  assert.equal(p.game.mode, 'team');
});

test('a budget already at its limit leaves READY alone', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  clickPilot(p, 1, 'Human');
  for (const [limit, step, key] of [['maxBudget', 1, 'KeyW'], ['minBudget', -1, 'KeyS']] as const) {
    Object.assign(game.picks[0], { budget: game.config.teams[limit], ready: false });
    p.press('KeyF');
    game.stepBudget(0, step);
    assert.deepEqual(ready(p), [true, false], limit);
    p.press(key);
    assert.deepEqual(ready(p), [true, false], key);
  }
  p.press('KeyW'); // a real change
  assert.deepEqual(ready(p), [false, false]);
});

test('the ready keys start a match once every human is ready', async () => {
  const p = await openGame();
  p.press('Slash');
  assert.deepEqual(humans(p), [true, true]);
  p.press('KeyF');
  assert.deepEqual(ready(p), [true, false]);
  p.press('KeyF'); // changed their mind
  p.press('KeyF');
  p.press('KeyG'); // over to the computer and back: not ready any more
  p.press('KeyG');
  assert.deepEqual(ready(p), [false, false]);
  p.press('Period');
  assert.deepEqual(ready(p), [false, true]);
  assert.equal(p.game.state, 'menu');
  p.press('KeyF');
  assert.equal(p.game.state, 'playing');

  // With player 1 ready, the key that makes player 2 the computer starts it too.
  p.game.showMenu();
  assert.deepEqual(ready(p), [false, false]);
  p.press('KeyF');
  assert.equal(p.game.state, 'menu');
  p.press('Slash');
  assert.equal(p.game.state, 'playing');
  assert.deepEqual(humans(p), [true, false]);
});

test('browser shortcuts with a game key in them are left to the browser, unless a player flies with Ctrl', async () => {
  const p = await openGame();
  /** Hold a modifier and press a key: whether the game kept that key from the browser, and what it did with it. */
  const shortcut = (p: BareGame, modifier: string, key: string) => {
    p.down(modifier);
    const { defaultPrevented } = p.down(key), { right } = p.game.keys.player(0);
    p.tick();
    p.up(key);
    p.up(modifier);
    return { defaultPrevented, right };
  };
  const { ship } = p.game.picks[0];
  for (const [modifier, key] of [['ControlLeft', 'KeyD'], ['MetaLeft', 'KeyD'], ['ControlLeft', 'KeyF']]) {
    assert.deepEqual(shortcut(p, modifier, key), { defaultPrevented: false, right: false }, `${modifier} ${key}`);
    assert.deepEqual([p.game.state, p.game.picks[0].ship], ['menu', ship], `${modifier} ${key}`);
  }

  // A flight key still down when Ctrl comes up flies from then on. On a Mac nobody says that a key came up while Cmd was down.
  const right = () => p.game.keys.player(0).right;
  p.down('ControlLeft');
  p.down('KeyD');
  assert.equal(right(), false);
  p.up('ControlLeft');
  assert.equal(right(), true, 'Ctrl let go');
  p.down('MetaLeft');
  p.up('MetaLeft');
  assert.equal(right(), false, 'Cmd let go');
  p.up('KeyD');

  // Player 1 has moved thrust to Ctrl, or Cmd: it must not switch their other keys off.
  const { players: [one, two] } = await readJson('config/controls.json');
  for (const thrust of ['ControlLeft', 'MetaLeft']) {
    const own = await openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, thrust }, two] } } });
    assert.deepEqual(shortcut(own, thrust, 'KeyD'), { defaultPrevented: true, right: true }, thrust);
  }
});

test('the camera keeps a ship that explodes in view until the result shows', async () => {
  const p = await openGame(), { game } = p;
  p.press('Enter');
  const world = game.world!, r = game.renderer, [survivor, wreck] = world.ships;
  Object.assign(survivor, { x: -1500, y: 900, vx: -500, vy: 0 }); // flying away from where the other dies
  Object.assign(wreck, { x: -1300, y: 900 });
  r.updateCamera(world, 0, true);
  world.damageShip(wreck, 999);
  for (let s = 0.25; s <= 2; s += 0.25) {
    p.tick(15);
    r.updateCamera(world, 0.25); // drawing is off, so the camera is moved by hand
    assert.ok(Math.abs(world.arena.dx(r.view, wreck)) < r.view.h * r.aspect / 2 && Math.abs(world.arena.dy(r.view, wreck)) < r.view.h / 2, `${s} s after the death`);
  }
  assert.equal(game.state, 'playing');
});

/** The mode whose tab is pressed. */
const modeShown = (p: BareGame) => words(p.html('id="mode-tabs"').match(/<button[^>]* aria-pressed="true".*?<\/button>/)![0]);

test('T switches between duel, team battle and gauntlet', async () => {
  const p = await openGame();
  p.press('KeyT');
  assert.equal(modeShown(p), 'Team battle');
  assert.equal(p.text('players').match(/pts spent/g)?.length, 2, 'both teams');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Gauntlet');
  p.press('KeyT');
  assert.equal(modeShown(p), 'Duel');
  assert.doesNotMatch(p.text('players'), /pts spent/);
});

test('a player who flies with T uses it on the menu, where it no longer switches modes', async () => {
  const { players: [one, two] } = await readJson('config/controls.json');
  const p = await openGame({ tweaks: { 'config/controls.json': { players: [{ ...one, primary: 'KeyT' }, two] } } });
  clickPilot(p, 1, 'Human');
  assert.doesNotMatch(p.text('mode-tabs'), /switches/);
  p.press('KeyT');
  assert.deepEqual(ready(p), [true, false]);
  assert.equal(p.game.mode, 'duel');
});

test('holding a picker key repeats it, as the system repeats the key', async () => {
  const p = await openGame(), { game } = p;
  const list = game.duelChoices(game.picks[0]), index = () => list.indexOf(game.picks[0].ship), before = index();
  for (let i = 0; i < 4; i++) { p.down('KeyS'); p.tick(); }
  p.up('KeyS');
  p.tick();
  assert.equal(index(), (before + 4) % list.length);

  // The team budget repeats too.
  game.setMode('team');
  const { budget } = game.picks[1], { budgetStep, minBudget } = game.config.teams;
  for (let i = 0; i < 2; i++) { p.down('ArrowDown'); p.tick(); }
  p.up('ArrowDown');
  assert.equal(game.picks[1].budget, Math.max(minBudget, budget - 2 * budgetStep));
});

test('Random draws different ships from match to match, and stays the pick', async () => {
  const p = await openGame(), { game } = p, seen: string[][] = [[], []];
  for (const i of [0, 1]) clickShip(p, i, 'random');
  for (let n = 0; n < 12; n++) { game.startMatch(); game.world!.ships.forEach((s, i) => seen[i].push(s.cfg.id)); }
  // 12 draws out of 36 ships: all the same by chance once in 10^17.
  for (const ids of seen) assert.ok(new Set(ids).size > 1);
  assert.deepEqual(game.picks.map((pick) => pick.ship), ['random', 'random']);
  game.world!.ships.forEach((s, i) => assert.ok(p.text('hud').includes(`P${i + 1} ${s.cfg.name}`)));
});

test('a team\'s points are shown without rounding noise when scores have decimals', async () => {
  const p = await openGame(), { game } = p, three = game.config.ships.slice(0, 3);
  [20.1, 21.2, 19.3].forEach((score, i) => { three[i].score = score; });
  game.picks[0].team = three.map((s) => s.id);
  game.setMode('team');
  assert.match(p.text('players'), /60\.6 pts spent/);
});

/** Start a team battle of two ships a side and play to the standings after its first duel. */
function toBetween(p: BareGame, humans = [true, true]): void {
  const [a, b, c, d] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a, b], [c, d]], humans, seed: 1 });
  p.destroy(1); // (and only just until the duel is called: the countdown has all its time left)
  assert.equal(p.game.state, 'between');
}

test('between duels the next one starts by itself, by Enter or by button, and holding Esc or Quit leaves', async () => {
  const p = await openGame(), { game } = p;
  const nextDuel = (how: string) => {
    assert.equal(game.state, 'playing', how);
    assert.equal(game.world!.ships[1].cfg.id, game.config.ships[3].id, how);
  };
  toBetween(p);
  const seconds = game.config.teams.intermissionSeconds;
  assert.match(p.text('btn-next'), new RegExp(`\\b${seconds}s`));
  p.tick((seconds - 1) * 60 + 5);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /\b1s/);
  p.tick(60);
  nextDuel('the countdown');

  toBetween(p);
  p.press('Enter');
  nextDuel('Enter');
  toBetween(p);
  game.nextDuelPressed();
  nextDuel('the button');

  toBetween(p);
  assert.match(p.text('btn-between-quit'), /\(hold Esc\)/);
  p.down('Escape');
  p.tick(30);
  assert.equal(game.state, 'between', 'held for half a second');
  assert.match(p.html('id="btn-between-quit"'), / (49|50|51)[.\d]*%/); // fills up
  p.tick(32);
  assert.equal(game.state, 'menu');
  p.up('Escape');
  toBetween(p);
  game.quitMatch();
  assert.equal(game.state, 'menu');
});

test('leaving between two duels goes back to the menu while the next ships are being built', async () => {
  const p = await openGame(), { game } = p;
  toBetween(p);
  game.manual = false; // or no ships are built ahead
  game.rendering = true;
  try {
    game.quitMatch();
    assert.deepEqual([game.state, game.overlay], ['menu', 'menu']);
    assert.deepEqual(game.nextShips().map((s) => s.id), game.picks.map((pick) => pick.team[0]));
  } finally { game.renderer.shipYard.stop(); }
});

test('between duels a tap of Esc pauses the countdown, and another lets it go on', async () => {
  const p = await openGame(), { game } = p, paused = /paused/;
  toBetween(p);
  p.press('Escape');
  p.tick(600);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), paused);
  assert.match(p.text('between'), /Tap Esc to go on/);
  p.press('Escape');
  assert.doesNotMatch(p.text('btn-next'), paused);
  p.tick(300);
  assert.equal(game.state, 'playing');

  // The next duel doesn't start under a finger on its way to leave, and Enter starts a paused one.
  toBetween(p);
  assert.doesNotMatch(p.text('btn-next'), paused, 'the pause was for that countdown only');
  game.betweenTimer = 0.1;
  p.down('Escape');
  p.tick(30);
  p.up('Escape');
  p.tick();
  assert.equal(game.state, 'between');
  p.press('Enter');
  assert.equal(game.state, 'playing');

  // Cmd empties the keys that are down: Esc is still held, so that is no tap. Nor is one let go in the next duel.
  toBetween(p);
  p.down('Escape');
  p.tick();
  p.press('MetaLeft');
  p.up('Escape');
  p.tick();
  assert.doesNotMatch(p.text('btn-next'), paused);
  p.down('Escape');
  p.tick();
  p.press('Enter');
  assert.equal(game.state, 'playing');
  p.up('Escape');
  p.tick();
  toBetween(p);
  p.tick();
  assert.doesNotMatch(p.text('btn-next'), paused);
});

for (const how of ['blur', 'hidden'] as const) test(`a local fight pauses when its ${how === 'blur' ? 'window loses the focus' : 'page is hidden'}, and waits to be resumed`, async () => {
  const p = await openGame(), { game } = p;
  const lookAway = () => {
    if (how === 'blur') { p.blur(); return; }
    for (const value of ['hidden', 'visible']) {
      p.page.document.visibilityState = value;
      p.page.document.send('visibilitychange');
    }
  };
  const start = (humans: boolean[]) => game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });
  start([false, true]);
  p.tick(5);
  p.down('Escape'); // not seen by the game yet: it must not end the pause that comes first
  p.up('Escape');
  lookAway();
  assert.ok(p.shows('pause'));
  const at = game.world!.time;
  p.down('Escape');
  p.up('Escape');
  lookAway(); // once more, already paused
  p.page.window.send('focus');
  p.tick(30);
  assert.equal(game.state, 'paused');
  assert.equal(game.world!.time, at);
  game.togglePause();
  p.tick(5);
  assert.ok(game.world!.time > at);

  // Two computers fight on, and the menu stays the menu.
  start([false, false]);
  lookAway();
  assert.equal(game.state, 'playing');
  game.showMenu();
  lookAway();
  assert.equal(game.state, 'menu');

  // Between duels the countdown waits instead, even with Esc on its way down.
  toBetween(p);
  lookAway();
  p.tick(300);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /paused/);
  toBetween(p);
  p.down('Escape');
  p.tick();
  lookAway();
  p.up('Escape');
  p.tick(600);
  assert.equal(game.state, 'between');
  assert.match(p.text('btn-next'), /paused/);
  toBetween(p, [false, false]);
  p.down('Escape');
  p.tick();
  p.blur();
  lookAway();
  p.tick(300);
  p.up('Escape');
  assert.equal(game.state, 'playing');
});

test('keys held as the window loses focus are let go', async () => {
  const p = await openGame(), { game } = p;
  p.press('KeyF');
  assert.equal(game.state, 'playing');
  p.down('KeyW');
  p.down('KeyF');
  const { thrust, primary } = game.humanInput(0);
  assert.deepEqual({ thrust, primary }, { thrust: true, primary: true });
  p.blur();
  assert.deepEqual(game.humanInput(0), { thrust: false, left: false, right: false, primary: false, secondary: false });
});

const shots = (p: BareGame) => p.game.world!.projectiles.filter((shot) => shot.owner === p.game.world!.ships[0]).length;

test('the key press that says ready does not fire when it starts the match, but the next one does', async () => {
  const p = await openGame(), { game } = p;
  game.picks[0].ship = 'talon_interceptor';
  p.down('KeyF');
  p.tick(20);
  assert.equal(game.state, 'playing');
  const [ship] = game.world!.ships;
  assert.deepEqual([shots(p), ship.energy], [0, ship.cfg.energy.max], 'still held from the picker');
  p.up('KeyF');
  p.tick();
  p.down('KeyF');
  p.tick(2);
  assert.ok(shots(p) > 0, 'pressed again');
});

test('a ready key still held after switching to another window and back does not fire, and one let go meanwhile fires at the next press', async () => {
  const p = await openGame(), { game } = p;
  game.picks[0].ship = 'talon_interceptor';
  p.down('KeyF');
  p.tick(5);
  assert.equal(game.state, 'playing');
  p.blur(); // which pauses
  game.togglePause();
  p.down('KeyF'); // (already down, so the browser sends what a held key repeats)
  p.tick(20);
  assert.equal(shots(p), 0, 'held all along');
  // Let go in the other window: this page never hears of it.
  p.blur();
  p.held.delete('KeyF');
  game.togglePause();
  p.down('KeyF');
  p.tick(2);
  assert.ok(shots(p) > 0, 'pressed again');
});

test('fire held through the countdown between duels still fires as the next one starts', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], humans: [true, false], seed: 1 });
  p.tick(2);
  p.destroy(1);
  assert.equal(game.state, 'between');
  p.down('KeyF');
  p.tick();
  game.betweenTimer = 0;
  p.tick(3);
  assert.equal(game.state, 'playing');
  assert.ok(shots(p) > 0);
});

test('either player quits a paused duel from the keyboard', async () => {
  const p = await openGame(), { game } = p;
  const pause = () => {
    game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
    p.tick(2);
    p.press('Escape');
  };
  const chosen = () => p.html('id="pause"').match(/<button id="([\w-]+)"[^>]* class="[^"]*\bsel\b/)?.[1];
  for (const [down, up] of [['KeyS', 'KeyW'], ['ArrowDown', 'ArrowUp']]) {
    pause();
    assert.equal(chosen(), 'btn-resume');
    assert.match(p.text('pause-keys'), /← →Turn/);
    p.press(down);
    assert.equal(chosen(), 'btn-quit');
    p.press(up);
    assert.equal(chosen(), 'btn-resume');
    p.press(down);
    p.press('Enter');
    assert.ok(p.shows('menu'));
    assert.equal(game.state, 'menu');
  }

  // Enter on Resume carries on with the match.
  pause();
  p.press('Enter');
  assert.ok(!p.shows('pause'));
  assert.equal(game.state, 'playing');
});

test('the buttons that say Esc answer to it when the pause key is another one', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'KeyP' } } }), { game } = p;
  const start = () => { const [a, b, c] = game.config.ships.map((s) => s.id); game.startMatch({ teams: [[a, b], [c]], humans: [true, true], seed: 1 }); };
  start();
  p.press('KeyP');
  assert.match(p.text('btn-resume'), /\(Esc\)/);
  p.press('Escape');
  assert.equal(game.state, 'playing');
  for (const key of ['KeyP', 'Escape']) {
    start();
    p.destroy(0);
    assert.match(p.text('btn-between-quit'), /\(hold Esc\)/);
    p.down(key);
    p.tick(65);
    p.up(key);
    assert.equal(game.state, 'menu', key);
  }
  start();
  p.destroy(1);
  assert.match(p.text('btn-menu'), /\(Esc\)/);
  p.press('Escape');
  assert.equal(game.state, 'menu');
});
