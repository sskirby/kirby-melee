// The Settings page: that its controls are connected, and that it fits. (What each setting does: test/settings.test.ts and test/scene.test.ts.)
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const screen = (page: Page) => page.locator('#settings');
const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
/** How far the page scrolls down and sideways. */
const over = (page: Page) => screen(page).evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);

test('a player sets their name, the volume and a switch, by mouse and by keys, and none of it reaches the menu', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  const ship = await page.evaluate(() => window.kirbyMelee.picks[0].ship);
  await page.locator('#btn-settings').click();
  await expect(page.locator('#btn-settings-close')).toBeFocused();
  const name = screen(page).getByLabel('Your name').getByRole('textbox');
  await name.fill('Swift');
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(screen(page), 'Esc leaves the box first').toBeVisible();
  await screen(page).getByRole('slider', { name: 'Volume' }).focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  const jokes = screen(page).getByRole('group', { name: 'Jokes about crashes' });
  await jokes.getByRole('button', { name: 'Off' }).focus();
  await page.keyboard.press('Enter');
  await tick(page);
  await expect(jokes.getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  await expect(screen(page), 'Enter only presses the button').toBeVisible();
  await screen(page).getByRole('group', { name: 'Detail' }).getByRole('button', { name: 'Low' }).click();
  await screen(page).getByRole('group', { name: 'Show frame rate' }).getByRole('button', { name: 'On' }).click();
  await expect(page.locator('#fps')).toBeAttached();
  expect(await page.evaluate(() => { const k = window.kirbyMelee; return [k.myName, k.sound.volume, k.renderer.lowPower, k.picks[0].ship]; })).toEqual(['Swift', 0.05, true, ship]);
  await page.locator('#btn-settings-close').click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('what a player had set in the tweaks is taken over, and stays after a reload', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { showWayOut: false }, roasts: { enabled: false } } } });
  const off = async (label: string) => expect(screen(page).getByRole('group', { name: label }).getByRole('button', { name: 'Off' })).toHaveAttribute('aria-pressed', 'true');
  for (const again of [false, true]) {
    if (again) { await page.reload(); await waitForGame(page); }
    await page.evaluate(() => window.kirbyMelee.openSidePage('settings'));
    await off('Arrow out of deep gravity');
    await off('Jokes about crashes');
  }
});

test('the frame rate is clear of the menu, the Settings page and the pause screen', async ({ page }) => {
  await openGame(page, { query: '?fps' });
  const over = () => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.tick(1 / 60);
    const f = document.getElementById('fps')!;
    if (!f.textContent) f.textContent = '120 fps';
    const a = f.getBoundingClientRect();
    if (!a.width || a.left < 0 || a.right > innerWidth || a.bottom > innerHeight) return ['off the screen'];
    return [...document.querySelectorAll('#ui button, #ui h1, #ui h2, #ui section, #ui input')].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width && getComputedStyle(el).visibility !== 'hidden' && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    }).map((el) => el.id || el.textContent);
  });
  await page.keyboard.press('Shift'); // (the sound button is wider before the first key)
  for (const [width, height] of [[1920, 1000], [1280, 720], [900, 700], [640, 600]]) {
    await page.setViewportSize({ width, height });
    for (const to of ['settings', null] as const) {
      await page.evaluate((p) => window.kirbyMelee.openSidePage(p), to);
      expect(await over(), `${width}x${height}, ${to ?? 'menu'}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => { const k = window.kirbyMelee; k.startMatch({ seed: 1 }); k.togglePause(); });
  expect(await over(), 'paused').toEqual([]);
});

test('it fits a laptop\'s window, and in a small one the way back stays in view', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-settings').click();
  for (const [width, height] of [[1920, 1000], [1280, 600], [900, 600], [800, 600], [640, 400], [500, 700]]) {
    await page.setViewportSize({ width, height });
    const [down, sideways] = await over(page), at = `${width}x${height}`;
    if (width >= 800) expect(down, `${at}: scrolls`).toBe(0);
    expect(sideways, `${at}: scrolls sideways`).toBe(0);
    await expect(page.locator('#btn-settings-close')).toBeInViewport({ ratio: 1 });
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('a gear beside the speaker opens it, clear of the other buttons, and all of it fits', async ({ page }) => {
    await openGame(page);
    await expect(page.locator('#btn-settings')).toBeHidden();
    const gear = page.locator('#btn-settings-gear');
    for (const online of [false, true]) {
      if (online) await page.evaluate(() => { const k = window.kirbyMelee; k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'); });
      for (const [width, height] of [[844, 390], [734, 343], [667, 331], [600, 320], [568, 320]]) {
        await page.setViewportSize({ width, height });
        const g = (await gear.boundingBox())!, at = `${width}x${height}, ${online ? 'online' : 'offline'}`;
        for (const sel of ['#sound-toggle', '#btn-fight', '#btn-online', '#net-info', '#players']) {
          const b = await page.locator(sel).count() ? await page.locator(sel).boundingBox() : null;
          expect(!b || g.x + g.width <= b.x || b.x + b.width <= g.x || g.y + g.height <= b.y || b.y + b.height <= g.y, `${at}: ${sel}`).toBe(true);
        }
      }
    }
    await page.evaluate(() => window.kirbyMelee.leaveOnline());
    await page.setViewportSize({ width: 844, height: 390 });
    // The first touch turns "Tap for sound" into just the speaker. The gear must not slide out from under the finger.
    await expect(page.locator('#sound-toggle')).toContainText('Tap for sound');
    const before = await gear.boundingBox();
    await page.touchscreen.tap(130, 22);
    await expect(page.locator('#sound-toggle')).not.toContainText('Tap for sound');
    expect(await gear.boundingBox()).toEqual(before);
    await gear.tap();
    await expect(gear).toHaveCount(0);
    expect(await over(page)).toEqual([0, 0]);
    await page.locator('#btn-settings-close').tap();

    // From a pause, too.
    await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.startMatch({ seed: 1 }); k.togglePause(); });
    await page.locator('#btn-pause-settings').tap();
    await expect(screen(page)).toBeVisible();
    await page.locator('#btn-settings-close').tap();
    await expect(page.locator('#pause')).toBeVisible();
    // The smallest phones hide what the speaker says only where the gear needs the room. (The taps made the page full screen, which can't be resized.)
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen());
    await page.setViewportSize({ width: 568, height: 320 });
    const words = page.locator('#sound-toggle span').first(), width = async () => (await words.boundingBox())!.width;
    await page.evaluate(() => { const k = window.kirbyMelee; if (!k.sound.muted) k.sound.toggleMute(); });
    expect(await width()).toBeGreaterThan(20);
    await page.evaluate(() => window.kirbyMelee.quitMatch());
    await expect(gear).toBeVisible();
    expect(await width()).toBeLessThan(2);
  });
});
