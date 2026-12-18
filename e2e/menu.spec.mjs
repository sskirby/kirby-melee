// Smoke tests: the game boots, a match starts, and the modes switch.
import { test, expect, openGame } from './fixtures.mjs';

test.use({ viewport: { width: 640, height: 400 } });

test('boots to the menu with every ship listed, plus Random', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  const count = await page.evaluate(() => window.kirbyMelee.config.ships.length);
  await expect(page.locator('#players .player').first().locator('.ships li')).toHaveCount(count + 1);
  await expect(page.locator('#menu .hint.main')).not.toContainText('config/');
});

test('a computer-vs-computer duel runs', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [false, false], seed: 1 });
    for (let i = 0; i < 30; i++) k.tick(1 / 60);
  });
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await expect(page.locator('#hud')).toBeVisible();
});

test('the team battle tab shows teams', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('team')); // the tab itself is off-screen at this size; overlays.spec clicks it
  const team = await page.evaluate(() => window.kirbyMelee.picks[0].team);
  expect(team.length).toBeGreaterThan(0);
  await expect(page.locator('#players .player').first().locator('.team-list li')).toHaveCount(team.length);
  await expect(page.locator('#players .ships')).toHaveCount(0);
});

test('scrollbars are dark', async ({ page }) => {
  await openGame(page);
  for (const [mode, sel] of [['duel', '#players .ships'], ['team', '#players .team-list']]) {
    await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
    const color = await page.locator(sel).first().evaluate((el) => getComputedStyle(el).scrollbarColor);
    expect(color).toMatch(/rgb\(46, 58, 87\)/);
  }
});
