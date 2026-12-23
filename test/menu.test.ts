// The menu: what it shows, what the browser remembers of it, and what a screen reader is told. (How it is
// laid out: e2e/menu.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type TestPage } from './page.ts';
import type { NetLink } from '../src/net.ts';

const column = (i: number) => `#players .player[data-player="${i}"]`;
/** Play online with someone who never says a word: enough to see this side's screens. */
const goOnline = (p: TestPage) => p.game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
/** What the menu is set to. */
const shown = ({ game }: TestPage) => ({ mode: game.mode, picks: game.picks.map(({ ship, human, budget }) => ({ ship, human, budget })) });
/** What each player's team is worth. */
const worth = ({ game }: TestPage) => game.picks.map((pick) => pick.team.reduce((n, id) => n + game.ship(id).score, 0));
const PICKS = 'kirbyMelee.picks';
/** What the browser remembers, for the next page. */
const remembered = (): Record<string, string> => Object.fromEntries(Object.entries(localStorage));

test('the team battle tab shows teams', async () => {
  const p = await openGame();
  p.click('#mode-tabs', 'Team battle');
  const { team } = p.game.picks[0];
  assert.ok(team.length > 0);
  assert.equal(p.all(`${column(0)} .team-list li`).length, team.length);
  assert.equal(p.all('#players .ships').length, 0);
});

test('the hazards switch sets the arena\'s hazards for the next match, and the browser remembers it', async () => {
  let p = await openGame();
  const pressed = () => p.text('#hazard-level button[aria-pressed="true"]');
  const respawnDelay = () => {
    p.game.startMatch({ ships: p.game.config.ships.slice(0, 2).map((s) => s.id), seed: 1 });
    return p.game.world!.game.asteroids.respawnDelay;
  };
  assert.equal(pressed(), 'Normal');
  const normal = respawnDelay();
  assert.equal(normal, p.game.config.game.asteroids.respawnDelay);
  p.game.showMenu();
  p.click('#hazard-level button[data-level="high"]');
  assert.equal(pressed(), 'High');
  assert.equal(respawnDelay(), normal / 2);
  p = await openGame({ saved: remembered() });
  assert.equal(pressed(), 'High');
});

test('the next visit starts with the mode, ships, opponents and budgets of the last', async () => {
  let p = await openGame();
  const again = async (picks?: string) => { p = await openGame({ saved: { ...remembered(), ...(picks && { [PICKS]: picks }) } }); return shown(p); };
  const start = shown(p), { ships, teams } = p.game.config;

  p.click(`${column(0)} li[data-id="red_marlin"]`); // by mouse
  p.press('ArrowUp'); // by key
  p.click(column(1), 'Human');
  p.press('KeyT');
  p.click(column(1), 'Smaller budget');
  const set = shown(p);
  assert.deepEqual(set, { mode: 'team', picks: [
    { ship: 'red_marlin', human: true, budget: start.picks[0].budget },
    { ship: ships[0].id, human: true, budget: start.picks[1].budget - teams.budgetStep },
  ] });
  assert.deepEqual(await again(), set);
  assert.ok(worth(p)[1] <= set.picks[1].budget, 'the team drawn fits the budget');

  // Random is remembered; a ship that is gone and a budget out of range are not.
  assert.deepEqual(await again(JSON.stringify({ mode: 'duel', players: [{ ship: 'random', budget: 1e9 }, { ship: 'scrapped', human: false }] })), { mode: 'duel', picks: [
    { ship: 'random', human: true, budget: teams.maxBudget },
    start.picks[1],
  ] });
  assert.deepEqual(await again('[broken'), start);
});

test('a bigger budget comes back with a team worth it, and one left alone follows the default', async () => {
  let p = await openGame();
  p.game.setMode('team');
  for (let i = 0; i < 40; i++) p.game.stepBudget(0, 1);
  p = await openGame({ saved: remembered(), tweaks: { 'config/teams.json': { defaultBudget: 60 } } });
  assert.deepEqual(shown(p).picks.map((c) => c.budget), [300, 60]);
  const [big, small] = worth(p);
  assert.ok(big > 200, `${big}`);
  assert.ok(small <= 60, `${small}`);
});

test('online there is no computer player, so no skill to choose', async () => {
  const p = await openGame();
  assert.equal(p.all('.skill').length, 2);
  goOnline(p);
  assert.equal(p.all('#players .player').length, 2);
  assert.equal(p.all('.skill').length, 0);
  p.game.setSkill(1, 'hard');
  assert.equal(p.game.picks[1].skill, 'normal');
});

test('what is picked online is neither kept nor remembered', async () => {
  const p = await openGame(), { game } = p;
  const playOnline = () => {
    goOnline(p);
    game.setMode('team');
    game.stepBudget(0, -1);
    game.choose(0, 'red_marlin');
    Object.assign(game.picks[1], { ship: 'hex_bloom', budget: 30 });
    p.press('KeyS');
    game.leaveOnline();
  };
  const first = shown(p);
  playOnline();
  assert.deepEqual(shown(p), first, 'with nothing chosen before');
  assert.equal(localStorage.getItem(PICKS), null);
  game.choose(1, 'talon_interceptor');
  game.setHuman(1, true);
  const mine = shown(p), before = localStorage.getItem(PICKS);
  playOnline();
  assert.deepEqual(shown(p), mine);
  assert.equal(localStorage.getItem(PICKS), before);
});

test('Cancel in Play online leaves the picks as they were', async () => {
  const p = await openGame(), { game } = p;
  game.choose(1, 'red_marlin');
  game.setHuman(1, true);
  game.lobby.open();
  game.leaveOnline();
  const { ship, human } = game.picks[1];
  assert.deepEqual({ ship, human }, { ship: 'red_marlin', human: true });
});

test('the mute key works on the Play online screen, but not while typing a room code', async () => {
  const p = await openGame(), { game } = p, key = game.config.controls.mute!;
  game.sound.muted = true; // (the first key press lets sound start, and does only that)
  p.click('#menu', 'Play online');
  const box = p.one('#join-code');
  box.focus();
  p.press(key);
  assert.equal(game.sound.muted, true);
  box.blur();
  p.press(key);
  assert.equal(game.sound.muted, false);
  p.one('#join-code'); // the dialog stays open
});

test('on the menu a screen reader is told each player\'s ship and who is ready', async () => {
  const p = await openGame(), { game } = p, { id, name } = game.config.ships[3];
  const hears = (words: string, why?: string) => assert.ok(p.text('#announcer').includes(words), `${why ?? 'heard'}: ${words}\nin: ${p.text('#announcer')}`);
  const readyShown = () => p.all('.ready-tag').map((tag) => tag.getAttribute('aria-hidden') === 'false');
  p.click(`${column(1)} .ships li[data-id="${id}"]`);
  assert.equal(p.one(`${column(1)} li[aria-current="true"]`).dataset.id, id);
  hears(`Player 2: ${name}, computer (Normal).`);
  p.press('Slash');
  hears(`Player 2: ${name}, human.`, 'who flies it, too');

  assert.deepEqual(readyShown(), [false, false]);
  p.press('Period');
  assert.deepEqual(readyShown(), [false, true]);
  hears(`Player 2: ${name}, human, ready.`);

  // A team battle: the budget and the team.
  const team = () => `Player 1: ${game.picks[0].budget} points, ${game.picks[0].team.map((id) => game.ship(id).name).join(', ')}, human`;
  game.setMode('team');
  const { budget } = game.picks[0];
  hears(`${team()}.`);
  p.click(column(0), 'Bigger budget');
  assert.ok(game.picks[0].budget > budget);
  hears(`${team()}.`);
  p.press('KeyF');
  hears(`${team()}, ready.`);
});
