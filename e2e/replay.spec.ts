// Watching the last fight again from the result screen (src/replay.ts).
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

/** Plays frames of 1/60 s, undrawn, until `done` (a function of the game, in the page) or as many as `most`. Returns how many. */
const play = (page: Page, most: number, done = 'false') => page.evaluate(([most, done]) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  const stop = new Function('k', `return ${done}`) as (g: typeof k) => boolean;
  let n = 0;
  while (n < most && !stop(k)) { k.tick(1 / 60); n++; }
  return n;
}, [most, done] as const);
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await play(page, 1); };
const time = (page: Page) => page.evaluate(() => window.kirbyMelee.world!.time);
const crews = (page: Page) => page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.crew));
const result = (page: Page) => page.locator('#over');
const bar = (page: Page) => page.locator('#replay');

/** Two people fight, player 1 with keys held, until the result shows. Returns how long it took. */
async function fight(page: Page): Promise<number> {
  await page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], seed: 5 }));
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyA');
  await play(page, 40);
  await page.keyboard.up('KeyA');
  await play(page, 60 * 300, "k.state === 'over'");
  await page.keyboard.up('KeyF');
  await expect(result(page)).toBeVisible();
  return time(page);
}

test('the result screen plays the last seconds again, and comes back as it was', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  const shown = await result(page).innerText(), before = await crews(page);
  const { replaySeconds, endDelay } = await page.evaluate(() => window.kirbyMelee.config.game.match) as { replaySeconds: number; endDelay: number };
  expect(length).toBeGreaterThan(replaySeconds + endDelay + 1);

  await page.getByRole('button', { name: 'Watch replay' }).click();
  await play(page, 200, 'k.world === k.replay?.world');
  await expect(bar(page)).toBeVisible();
  await expect(result(page)).toBeHidden();
  expect(Math.abs(length - (await time(page)) - replaySeconds - endDelay)).toBeLessThan(0.05);

  // Enter is no rematch here. Space stops it, and H halves its speed.
  await press(page, 'Enter');
  await press(page, 'Space');
  const at = await time(page);
  await play(page, 30);
  expect(await time(page)).toBe(at);
  await press(page, 'KeyH');
  await expect(page.locator('#btn-replay-slow')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Space');
  await play(page, 60);
  expect((await time(page)) - at).toBeCloseTo(0.5, 1);

  // A clicked button leaves Space to pause.
  await page.locator('#btn-replay-slow').click();
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Space');

  // The replay's own ending has the crew of the real one. Then the result screen is back.
  await page.evaluate(() => { const k = window.kirbyMelee, { world } = k.replay!; world.onEvent = (ev, w) => { if (ev.type === 'over') document.title = JSON.stringify([w.winner, w.ships.map((s) => s.crew)]); }; });
  await play(page, 60 * 20, '!k.replay');
  expect(JSON.parse(await page.title())).toEqual([await page.evaluate(() => window.kirbyMelee.world!.winner), before]);
  await expect(bar(page)).toBeHidden();
  expect(await result(page).innerText()).toBe(shown);
  expect(await crews(page)).toEqual(before);
});

test('a replay can show the whole fight, and Esc and a rematch leave it', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await page.locator('#btn-replay-slow').click();
  await page.locator('#btn-replay-whole').click();
  await play(page, 200, 'k.world === k.replay?.world');
  expect(await time(page)).toBeLessThan(0.1);
  await expect(page.locator('#btn-replay-whole')).toBeHidden();
  await expect(page.locator('#btn-replay-slow')).toHaveAttribute('aria-pressed', 'true');
  // Looking away pauses it.
  await page.evaluate(() => { for (let i = 0; i < 2; i++) window.dispatchEvent(new Event('blur')); });
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Escape');
  await expect(result(page)).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.world!.over)).toBe(true);

  await page.locator('#btn-replay').click();
  await press(page, 'Escape'); // (it may still be getting ready)
  await expect(result(page)).toBeVisible();
  await press(page, 'Enter');
  expect(await page.evaluate(() => [window.kirbyMelee.state, window.kirbyMelee.replay])).toEqual(['playing', null]);
});

test('a team battle\'s result replays its last duel', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], seed: 5 }));
  await play(page, 60 * 900, "k.state === 'over'");
  const ships = () => page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => [s.cfg.id, s.crew]));
  const before = await ships();
  await page.getByRole('button', { name: 'Watch replay of the last duel' }).click();
  await play(page, 200, 'k.world === k.replay?.world');
  await page.evaluate(() => { const { replay } = window.kirbyMelee; while (!replay!.over) replay!.advance(); });
  expect(await ships()).toEqual(before);
  await play(page, 2);
  await expect(result(page)).toBeVisible();
  expect(await ships()).toEqual(before);
});
