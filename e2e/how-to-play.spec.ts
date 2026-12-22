// The How to play screen, and the button on the menu that opens it.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
const screen = (page: Page) => page.locator('#how-to-play');

test.use({ viewport: { width: 1366, height: 650 } });

test('the button is pointed out on the first visit only, until it is pressed', async ({ page }) => {
  await openGame(page);
  const button = page.locator('#btn-how');
  await expect(button).toContainText('New here?');
  await button.click();
  await page.locator('#btn-how-close').click();
  await expect(button).not.toContainText('New here?');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await waitForGame(page);
  await expect(button).toContainText('New here?');
  await page.reload();
  await waitForGame(page);
  await expect(button, 'the second visit').not.toContainText('New here?');
  // Someone who played before the game kept track of visits.
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('kirbyMelee.hazards', 'low'); });
  await page.reload();
  await waitForGame(page);
  await expect(button).not.toContainText('New here?');
});

test('it says which keys fly, and no key reaches the menu behind it', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP', players: [
    { thrust: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', primary: 'KeyF', secondary: 'KeyG' },
    { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' }] } } });
  const menu = () => page.evaluate(() => { const { state, mode, picks } = window.kirbyMelee; return { state, mode, picks: picks.map(({ ship, human, ready }) => ({ ship, human, ready })) }; });
  const before = await menu();
  await page.locator('#btn-how').click();
  await expect(page.locator('#menu')).toHaveCount(0);
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await expect(screen(page).locator('tbody tr').nth(0)).toHaveText('Player 1J / LIFG');
  await expect(screen(page).locator('tbody tr').nth(1)).toHaveText('Player 2← / →↑./');
  await expect(screen(page)).toContainText('Esc or P pauses.');
  await expect(page.locator('#announcer')).toContainText('How to play.');
  for (const key of ['KeyI', 'KeyK', 'KeyF', 'KeyG', 'KeyT', 'Slash']) await page.keyboard.press(key);
  await tick(page);
  expect(await menu()).toEqual(before);
  await expect(screen(page)).toBeVisible();

  // Esc and Enter go back, and Enter starts no fight, wherever the focus is.
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#menu')).toBeVisible();
  for (const focused of [true, false]) {
    await page.locator('#btn-how').click();
    await expect(page.locator('#btn-how-close')).toBeFocused();
    if (!focused) await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Enter');
    await tick(page);
    await expect(page.locator('#menu')).toBeVisible();
    expect(await menu()).toEqual(before);
  }
});

test('it fits a laptop\'s window, and in a small one opens at its top with the way back in view', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-how').click();
  for (const [width, height] of [[1366, 650], [1280, 720], [1024, 768], [800, 600], [640, 400]]) {
    await page.setViewportSize({ width, height });
    const over = await screen(page).evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
    if (width >= 1024) expect(over[0], `${width}x${height}: scrolls`).toBe(0);
    expect(over[1], `${width}x${height}: scrolls sideways`).toBe(0);
    await expect(page.locator('#btn-how-close')).toBeInViewport({ ratio: 1 });
  }
  await page.locator('#btn-how-close').click();
  await page.locator('#menu').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.locator('#btn-how').click();
  expect(await screen(page).evaluate((el) => el.scrollTop)).toBe(0);
});

test('online, someone who opens it is not ready any more, and it closes as a match starts', async ({ page }) => {
  await openGame(page);
  const sent = await page.evaluate(() => {
    const k = window.kirbyMelee, sent: { type?: string; pick?: { ready?: boolean } }[] = [];
    k.setRendering(false);
    k.connectOnline({ send: (m: object) => { sent.push(m); }, close() {} } as unknown as NetLink, 0, 'TEST');
    k.picks[0].ready = true;
    k.render();
    sent.length = 0;
    k.showHowToPlay(true);
    return { ready: k.picks[0].ready, told: sent.length };
  });
  expect(sent.ready).toBe(false);
  expect(sent.told, 'the other player is told').toBeGreaterThan(0);
  await expect(screen(page)).toContainText('either set');
  await page.evaluate(() => { const k = window.kirbyMelee; k.setOverlay(null); k.setOverlay('menu'); });
  await expect(screen(page)).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('it tells about the touch controls, and its button leaves the menu\'s buttons in one row', async ({ page }) => {
    await openGame(page);
    for (const [width, height] of [[844, 390], [667, 331], [568, 320]]) {
      await page.setViewportSize({ width, height });
      const boxes = await Promise.all(['#btn-fight', '#btn-online', '#btn-how'].map(async (sel) => (await page.locator(sel).boundingBox())!));
      const [fight, online, how] = boxes;
      expect(online.x, `${width}x${height}`).toBeGreaterThan(fight.x + fight.width);
      expect(how.x, `${width}x${height}`).toBeGreaterThan(online.x + online.width);
      expect(how.height, `${width}x${height}: on one line`).toBeLessThan(45);
      const sound = (await page.locator('#sound-toggle').boundingBox())!;
      expect(how.x + how.width, `${width}x${height}: clear of the sound button`).toBeLessThanOrEqual(sound.x);
    }
    await page.locator('#btn-how').tap();
    await expect(screen(page)).toContainText('Touch the lower left');
    expect(await screen(page).evaluate((el) => el.scrollTop), 'opens at its top').toBe(0);
    await expect(screen(page).locator('table')).toHaveCount(0);
    await expect(page.locator('#btn-how-close')).toBeInViewport({ ratio: 1 });
    await page.locator('#btn-how-close').tap();
    await expect(page.locator('#menu')).toBeVisible();
  });
});
