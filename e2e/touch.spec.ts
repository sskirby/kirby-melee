// Touch controls (src/touch-ui.tsx): the flight pad and ability buttons hold the player's keys.
import { test, expect, openGame } from './fixtures.ts';
import type { CDPSession, Page } from '@playwright/test';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);

// Touch moves reach the page with the next animation frame, so poll.
const held = (page: Page) => page.evaluate(() => window.kirbyMelee.keys.player(0));

type Point = { x: number; y: number; id: number };
/** Real touches (pointerType "touch"), several at once: Playwright's touchscreen only taps. */
const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

async function centre(page: Page, sel: string) {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test('the pad and buttons fly the ship with the keyboard\'s inputs, no finer', async ({ page }) => {
  await openGame(page);
  await page.locator('#btn-fight').tap();
  await tick(page);
  await expect(page.locator('#touch-controls')).toBeVisible();

  const cdp = await page.context().newCDPSession(page);
  const pad = await centre(page, '#touch-pad > div');
  const thumb = (dx: number, dy: number): Point => ({ x: pad.x + dx, y: pad.y + dy, id: 1 });

  await touch(cdp, 'touchStart', [thumb(0, -60)]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, left: false, right: false });
  await touch(cdp, 'touchMove', [thumb(45, -45)]); // slide to the upper right: thrust and turn together
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, left: false, right: true });
  await expect(page.locator('#touch-pad .pad-arrow.lit')).toHaveText('↗');
  await touch(cdp, 'touchMove', [thumb(-60, 5)]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: false, left: true, right: false });

  // A second thumb fires while the first keeps turning.
  const fire = await centre(page, '#touch-primary');
  await touch(cdp, 'touchStart', [thumb(-60, 5), { ...fire, id: 2 }]);
  await expect.poll(() => held(page)).toMatchObject({ left: true, primary: true, secondary: false });
  await tick(page, 5);
  expect(await page.evaluate(() => window.kirbyMelee.world!.ships[0].energy)).toBeLessThan(
    await page.evaluate(() => window.kirbyMelee.world!.ships[0].cfg.energy.max));

  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });

  // The pause button pauses, and the controls get out of the way.
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#touch-controls')).toBeHidden();
  await page.locator('#btn-resume').tap();
  await expect(page.locator('#touch-controls')).toBeVisible();

  // Pressing a key goes back to the keyboard.
  await page.keyboard.press('KeyW');
  await expect(page.locator('#touch-controls')).toBeHidden();
});

test('a phone held upright is asked to turn sideways', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#rotate-note')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
});

test('phones draw lighter unless asked not to, and ?fps shows the frame rate', async ({ page }) => {
  await openGame(page, { query: '?fps' });
  expect(await page.evaluate(() => [window.kirbyMelee.renderer.lowPower, window.kirbyMelee.renderer.gl.getPixelRatio() <= 2])).toEqual([true, true]);
  await page.evaluate(() => { window.kirbyMelee.setManual(false); });
  await expect(page.locator('#fps')).toHaveText(/^\d+ fps$/);
  await page.evaluate(() => window.kirbyMelee.setManual(true));
  await openGame(page, { query: '?quality=high' });
  expect(await page.evaluate(() => window.kirbyMelee.renderer.lowPower)).toBe(false);
});

test('by touch the menus show no keys, and a tapped ship\'s stat card closes with another tap', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText('(Enter)');
  await expect(menu).not.toContainText('Esc pauses');
  await expect(page.locator('.keys.fly')).toHaveCount(0);

  const p1 = page.locator('#players .player').first();
  const id = await page.evaluate(() => window.kirbyMelee.config.ships[2].id);
  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe(id); // the tap still picks it
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.tap(); // closes, and doesn't pick whatever is under the card
  await expect(tip).toHaveCount(0);
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe(id);

  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  await expect(tip).toBeVisible();
  await page.locator('#menu h1').tap(); // anywhere else closes it too
  await expect(tip).toHaveCount(0);
});
