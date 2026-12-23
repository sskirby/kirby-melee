// A gauntlet run, moved through as a player does. Its rules are tested in test/gauntlet.test.ts.
import { test, expect, noPixels, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });
test.beforeEach(({ page }) => noPixels(page));

const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await tick(page); };
const state = (page: Page) => page.evaluate(() => window.kirbyMelee.state);
/** End the fight: player i's ship is destroyed, or both, the other left with this much crew. */
const destroy = async (page: Page, i: number, left = 5, both = false) => {
  await page.evaluate(([i, left, both]) => {
    const w = window.kirbyMelee.world!;
    w.ships[1 - i].crew = left;
    w.ships[1 - i].invuln = both ? 0 : 99; // (from whatever is flying about)
    for (const ship of both ? w.ships : [w.ships[i]]) w.damageShip(ship, 999);
  }, [i, left, both] as const);
  await tick(page, 200);
};
const openGauntlet = async (page: Page) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await page.locator('#players .ships [data-id="talon_interceptor"]').click();
};
const offers = (page: Page) => page.locator('#gauntlet-between .offers button');
const ship = (page: Page) => page.evaluate(() => { const { cfg, crew } = window.kirbyMelee.world!.ships[0]; return { id: cfg.id, crew, regen: cfg.energy.regenPerSecond }; });

test('a run: pick a ship, win, choose with the keys, lose, and find the run on the list', async ({ page }) => {
  await openGauntlet(page);
  await expect(page.locator('#gauntlet .none')).toContainText('None yet');
  await expect(page.locator('#players .player')).toHaveCount(1);
  await expect(page.locator('#hazard-level')).not.toBeVisible();
  await press(page, 'KeyG'); // switches a duel's player to the computer: nothing here
  expect(await state(page)).toBe('menu');
  await press(page, 'KeyF');
  expect(await state(page)).toBe('playing');
  await expect(page.locator('#run-line')).toHaveText('Fight 1 of 8 · 0 points');
  expect(await page.evaluate(() => window.kirbyMelee.controllers.map((c) => 'human' in c))).toEqual([true, false]);

  await destroy(page, 1, 5);
  await expect(page.locator('#gauntlet-between h1')).toHaveText('Fight 1 of 8 won');
  await expect(offers(page)).toHaveCount(3);
  await expect(offers(page).first()).toContainText('Repair');
  await expect(offers(page).first()).toHaveClass(/sel/);
  // No fire key takes a choice, nor does time.
  await press(page, 'KeyF');
  await tick(page, 1200);
  expect(await state(page)).toBe('between');
  const [next, points] = await page.evaluate(() => { const { fight, points } = window.kirbyMelee.gauntlet!; return [fight.ship.id, points]; });
  await press(page, 'KeyD');
  await expect(offers(page).nth(1)).toHaveClass(/sel/);
  await press(page, 'KeyA');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await page.evaluate(() => window.kirbyMelee.world!.ships[1].cfg.id)).toBe(next);
  // 5 left, 3 back with the win and 4 with the repair, as no more fit.
  expect(await ship(page)).toMatchObject({ id: 'talon_interceptor', crew: 12 });
  await expect(page.locator('#run-line')).toContainText(`Fight 2 of 8 · ${points} points`);

  await destroy(page, 0);
  await expect(page.locator('#over h1')).toHaveText('Run over');
  await expect(page.locator('#run-points')).toHaveText(`${points} points`);
  await expect(page.locator('#over')).toContainText('Your best run yet!');
  await expect(page.locator('#tally')).toHaveCount(0);
  await expect(page.locator('#btn-replay')).toBeVisible();
  await press(page, 'Escape');
  await expect(page.locator('#gauntlet .best-runs li')).toHaveText([new RegExp(`Talon Interceptor.*1 of 8.*${points}`)]);
  // The menu and the list are still there after a reload.
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#gauntlet .best-runs li')).toHaveCount(1);
});

test('an upgrade clicked is on the ship in the next fight, and a new run starts without it', async ({ page }) => {
  await openGauntlet(page);
  await page.evaluate(() => { const g = window.kirbyMelee.config.gauntlet; g.upgrades = g.upgrades.filter((u) => u.id === 'reactor'); });
  await page.locator('#btn-fight').click();
  await destroy(page, 1);
  await offers(page).filter({ hasText: 'Tuned reactor' }).click();
  expect((await ship(page)).regen).toBeCloseTo(3 * 1.25);
  await destroy(page, 0, 5, true);
  await expect(page.locator('#over')).toContainText('took each other out in fight 2 of 8');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await ship(page)).toMatchObject({ regen: 3, crew: 12 });
  await expect(page.locator('#run-line')).toHaveText('Fight 1 of 8 · 0 points');
});

test('leaving halfway keeps what was won, and holding Esc is what leaves', async ({ page }) => {
  await openGauntlet(page);
  await press(page, 'Enter');
  await destroy(page, 1);
  await press(page, 'Escape'); // a tap
  await tick(page, 90);
  expect(await state(page)).toBe('between');
  await page.keyboard.down('Escape');
  await tick(page, 70);
  await page.keyboard.up('Escape');
  expect(await state(page)).toBe('menu');
  await expect(page.locator('#gauntlet .best-runs li')).toHaveCount(1);
  // In a duel afterwards nothing of the run is left.
  await press(page, 'KeyT');
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('duel');
  await press(page, 'Enter');
  await destroy(page, 1);
  await expect(page.locator('#over h1')).toHaveText('You win!');
  await expect(page.locator('#run-points')).toHaveCount(0);
});

test('runs with tweaked ships are not kept', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/ships/talon_interceptor.json': { crew: 90 } } });
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await expect(page.locator('#gauntlet .none')).toContainText('not kept');
  await press(page, 'Enter');
  await destroy(page, 1);
  await press(page, 'Enter');
  await destroy(page, 0);
  await expect(page.locator('#over')).toContainText('Runs with tweaked ships or rules are not kept.');
  expect(await page.evaluate(() => localStorage.getItem('kirbyMelee.gauntlet'))).toBeNull();
});

test('clearing the last fight wins the gauntlet', async ({ page }) => {
  await openGauntlet(page);
  await page.evaluate(() => { window.kirbyMelee.config.gauntlet.fights.length = 1; });
  await press(page, 'Enter');
  await destroy(page, 1);
  await expect(page.locator('#over h1')).toHaveText('Gauntlet cleared!');
  await expect(page.locator('#over')).toContainText('Cleared');
});
