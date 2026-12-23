// What the screens say when a duel, a team battle or one of its duels has ended, and watching the fight
// again from there. (How they look, and the replay's timeline: e2e/overlays.spec.ts and e2e/replay.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type TestPage } from './page.ts';

const announced = (p: TestPage) => p.text('#announcer');
/** Start a duel between the first two ships. */
const duel = ({ game }: TestPage, humans: boolean[]) => game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans, seed: 1 });

test('crashing to death at speed gets roasted on the result screen', async () => {
  const p = await openGame(), { game } = p;
  duel(p, [true, false]);
  // Fling player 2's ship, down to its last crew member, into the planet.
  const world = game.world!, [, s] = world.ships, { centralBody } = world;
  Object.assign(s, { crew: 1, invuln: 0, shield: 0, x: centralBody.x - centralBody.r - s.r - 2, y: centralBody.y, vx: 500, vy: 0 });
  p.tickUntil(() => game.state === 'over', 200);
  assert.equal(p.text('#over h1'), 'You win!');
  const roast = p.text('#over .roast');
  assert.ok(announced(p).includes(roast));
  assert.doesNotMatch(roast, /[{}]/);
  assert.ok(roast.includes(s.cfg.name) || roast.includes(world.theme.centralBody.name), roast);

  // Shot down: no roast.
  p.click('#btn-rematch');
  p.destroy(1);
  assert.equal(p.text('#over h1'), 'You win!');
  assert.equal(p.all('#over .roast').length, 0);
});

test('the result screen keeps score over rematches, and speaks to the only human as "you"', async () => {
  const p = await openGame(), { game } = p;
  const title = () => p.text('#over h1'), tally = () => p.text('#tally');
  duel(p, [true, false]);
  p.destroy(0);
  assert.deepEqual([title(), tally()], ['You lose', 'You 0 – 1 The computer']);
  p.click('#btn-rematch');
  p.destroy(1);
  assert.deepEqual([title(), tally()], ['You win!', 'You 1 – 1 The computer']);
  p.click('#btn-rematch');
  p.destroy(0, 1);
  assert.equal(tally(), 'You 1 – 1 The computer, 1 draw');
  assert.ok(announced(p).includes('Score: You 1, The computer 1, 1 draw.'));

  // Another ship keeps the count.
  p.click('#btn-menu');
  p.click(`#players .player[data-player="1"] .ships li[data-id="${game.config.ships[5].id}"]`);
  p.click('#btn-fight');
  p.destroy(1);
  assert.equal(tally(), 'You 2 – 1 The computer, 1 draw');

  // Watching the replay is no reason to read the score out again.
  let again = false;
  const watching = new MutationObserver((all) => { again ||= all.some((m) => !!m.target.textContent?.includes('Score:')); });
  watching.observe(p.one('#announcer'), { subtree: true, childList: true, characterData: true });
  game.watchReplay();
  p.tickUntil(() => game.overlay === 'replay', 500);
  game.endReplay();
  assert.equal(tally(), 'You 2 – 1 The computer, 1 draw');
  await new Promise((r) => setTimeout(r)); // (the observer hears of it a moment later)
  assert.equal(again, false);
  watching.disconnect();

  // A friend in the computer's seat is someone else to play.
  p.click('#btn-menu');
  p.click('#players .player[data-player="1"]', 'Human');
  p.click('#btn-fight');
  p.destroy(0);
  assert.deepEqual([title(), tally()], ['Player 2 wins!', 'Player 1 0 – 1 Player 2']);
});

test('a team battle against the computer speaks to the only human as "you" too', async () => {
  const p = await openGame(), [a, b, c] = p.game.config.ships.map((s) => s.id);
  p.game.startMatch({ teams: [[a], [b, c]], humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.equal(p.text('#between h1'), 'You won the duel');
  assert.deepEqual(p.all('#between .teams h3').map((h) => h.textContent), ['Your team · 1 left', 'The computer\'s team · 1 left']);
  p.click('#btn-next');
  p.destroy(0);
  assert.equal(p.text('#over h1'), 'Your team lost');
  assert.equal(p.text('#tally'), 'You 0 – 1 The computer');
});

test('the result screen counts boarders still on their way home', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ ships: ['ravager_hulk', 'dominion_wedge'], humans: [true, true], seed: 1 });
  const world = game.world!, [s] = world.ships;
  s.energy = s.cfg.energy.max;
  world.useAbility(s, 'secondary');
  // Too far away to be back before the result.
  for (const d of world.drones) Object.assign(d, { x: s.x, y: s.y + 1300, returning: true });
  p.destroy(1);
  const all = new RegExp(`with ${s.cfg.crew} crew left`);
  assert.match(p.text('#over'), all);
  assert.ok(world.drones.length > 0);
  // The fight goes on behind the screen, but what happens there doesn't change the result.
  for (const d of world.drones) world.damage(d, 99);
  game.render();
  p.tick(2);
  assert.equal(world.drones.length, 0);
  assert.match(p.text('#over'), all);
});

test('ships that destroy each other end a duel, and a team battle on its last ships, in a draw', async () => {
  const p = await openGame(), [a, b] = p.game.config.ships.map((s) => s.id);
  duel(p, [false, false]);
  p.destroy(0, 1);
  assert.equal(p.text('#over h1'), 'Mutual destruction');
  assert.match(p.text('#over'), /Nobody made it home\./);
  p.game.startMatch({ teams: [[a], [b]], seed: 1 });
  p.destroy(0, 1);
  assert.equal(p.text('#over h1'), 'Both teams destroyed');
  assert.match(p.text('#over'), /The last two ships took each other out\./);
});

test('a team battle shows the standings between duels', async () => {
  const p = await openGame(), { game } = p, [a, b, c, d] = game.config.ships.map((s) => s.id);
  game.startMatch({ teams: [[a, b], [c, d]], seed: 1 });
  p.destroy(1);
  assert.equal(p.text('#between h1'), 'Player 1 won the duel');
  assert.deepEqual(p.all('#between .teams .side').map((side) => side.querySelectorAll('li.lost').length), [0, 1]);
  assert.match(p.text('#btn-next'), /\d+s\)/);
  p.click('#btn-next');
  assert.equal(game.state, 'playing');
  // That screen has the teams: the fight's panels name only the ships in it.
  game.world!.ships.forEach((s, i) => assert.match(p.text(`#hud .p${i}`), new RegExp(`^P${i + 1} ${s.cfg.name} \\(CPU\\)Crew \\d+Energy \\d+$`)));
});

test('messages and results reach a screen reader through a live region that is always there', async () => {
  const p = await openGame(), { game } = p, region = p.one('#announcer');
  assert.equal(region.getAttribute('role'), 'status');
  assert.equal(region.getAttribute('aria-atomic'), 'false', 'only the line that changed is read');
  game.toast('Something to know.');
  assert.match(announced(p), /Something to know\./);

  // A duel, from its pause to its result.
  duel(p, [true, true]);
  p.tick();
  game.togglePause();
  assert.match(announced(p), /Paused\./);
  game.togglePause();
  p.destroy(1);
  assert.equal(p.text('#over h1'), 'Player 1 wins!');
  assert.ok(announced(p).includes(`Player 1 wins! ${p.text('#over h1 + div > p:first-child')}`), announced(p));
  assert.equal(p.one('#announcer'), region, 'a region made anew with its text would go unread');
});

test('between the duels of a team battle a screen reader hears who won, but not the countdown', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  game.startMatch({ humans: [true, true], seed: 1 });
  p.destroy(1);
  const said = announced(p), button = p.text('#btn-next');
  assert.ok(said.includes(p.text('#between h1')), said);
  assert.match(said, /is lost\./);
  assert.ok(said.includes(`Next: ${game.teamMatch!.nextDuel().ids.map((id) => game.ship(id).name).join(' vs ')}.`), said);
  p.tick(90);
  assert.notEqual(p.text('#btn-next'), button);
  assert.equal(announced(p), said);
  p.press('Escape');
  assert.match(announced(p), /Countdown paused\. Tap Esc to go on\./);
});

/** A person fights the computer, with keys held, until the result shows. */
function fight(p: TestPage): void {
  p.game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], skills: ['normal', 'hard'], seed: 5 });
  p.down('KeyF');
  p.down('KeyA');
  p.tick(40);
  p.up('KeyA');
  p.tickUntil(() => p.game.state === 'over', 60 * 300);
  p.up('KeyF');
  p.one('#over');
}

/** Press the result screen's replay button and play on until the replay shows. */
function watch(p: TestPage): void {
  p.click('#btn-replay');
  p.tickUntil(() => p.game.world === p.game.replay?.world, 200);
}

test('looking away, Esc and a rematch stop a replay', async () => {
  const p = await openGame(), { game } = p;
  fight(p);
  watch(p);
  // Looking away pauses it.
  for (let i = 0; i < 2; i++) p.blur();
  assert.match(p.text('#btn-replay-pause'), /Play/);
  p.press('Escape');
  p.one('#over');
  assert.equal(game.world!.over, true);

  p.click('#btn-replay');
  p.press('Escape'); // (it may still be getting ready)
  p.one('#over');
  p.press('Enter');
  assert.deepEqual([game.state, game.replay], ['playing', null]);
});

test('when the opponent leaves during a replay it plays on, and Esc still goes back to the result first', async () => {
  const p = await openGame(), { game } = p, left = /Your opponent left the game\./;
  fight(p);
  watch(p);
  game.stayBehind('Your opponent left the game.'); // as online play does
  p.tick(90); // past the moment in which keys do nothing
  assert.match(p.text('#replay'), left);
  p.press('Escape');
  assert.match(p.text('#over'), left);
  p.one('#btn-replay');
  p.tick(90);
  p.press('Escape');
  assert.equal(game.state, 'menu');
});

test('a team battle\'s result replays its last duel', async () => {
  const p = await openGame(), { game } = p, crews = () => game.world!.ships.map((s) => [s.cfg.id, s.crew]);
  game.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], seed: 5 });
  p.tickUntil(() => game.state === 'over', 60 * 900);
  const before = crews();
  assert.match(p.text('#btn-replay'), /Watch replay of the last duel/);
  watch(p);
  assert.deepEqual(game.world!.ships.map((s) => s.alive), [true, true]);
  while (!game.replay!.over) game.replay!.advance();
  assert.deepEqual(crews(), before);
  p.tick(2);
  p.one('#over');
  assert.deepEqual(crews(), before);
});

test('R on the result screen watches the replay, unless it has another use', async () => {
  const p = await openGame(), { game } = p, { controls } = game.config;
  p.press('KeyR'); // nothing to watch yet
  fight(p);
  assert.equal(p.text('#btn-replay'), 'Watch replay (R)');
  p.press('KeyR');
  p.tickUntil(() => game.world === game.replay?.world, 200);
  p.one('#replay');
  const started = game.replay;
  p.press('KeyR'); // it is on already
  assert.equal(game.replay, started);
  p.press('Escape');
  p.one('#over');
  // (Also where tweaks saved before this key was one give R to something else.)
  for (const [use, change] of [['mute', () => { controls.mute = 'KeyR'; }], ['primary', () => { controls.mute = 'KeyM'; controls.players[1].primary = 'KeyR'; }]] as const) {
    change();
    game.render();
    assert.equal(p.text('#btn-replay'), 'Watch replay', use);
    p.press('KeyR');
    assert.equal(game.replay, null, use);
  }
});

test('until it shows, a replay is not started over by another click, nor paused by its keys', async () => {
  const p = await openGame(), { game } = p;
  fight(p);
  game.watchReplay();
  const replay = game.replay!;
  replay.catchUp = () => {}; // as on a slow machine
  p.click('#btn-replay');
  p.press('Space');
  p.press('KeyH');
  assert.equal(game.replay, replay);
  assert.deepEqual([replay.paused, replay.slow], [false, false]);
});

test('a match that starts, or rules that change, during a replay end it', async () => {
  const p = await openGame(), { game } = p;
  // Online, the other player's "ready" or the host's tweaks do these.
  const ends = {
    match: () => game.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], seed: 5 }),
    rules: () => game.useGameConfig({ ...game.config, game: { ...game.config.game } }),
  };
  for (const [what, end] of Object.entries(ends)) {
    fight(p);
    watch(p);
    const old = game.world;
    end();
    assert.deepEqual([game.replay, game.resultWorld, !!game.recording?.complete], [null, null, false], what);
    assert.notEqual(game.world, old, what);
    if (what === 'match') assert.equal(p.all('#replay').length, 0);
  }
});

test('the replay keys do as its buttons say, whatever pauses a fight', async () => {
  const p = await openGame({ tweaks: { 'config/controls.json': { pause: 'Space' } } });
  fight(p);
  watch(p);
  p.press('Space');
  assert.match(p.text('#btn-replay-pause'), /Play/);
  p.press('Escape');
  p.one('#over');
});
