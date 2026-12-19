// Touch controls (src/touch-ui.tsx): the aiming stick and ability buttons drive the player's ship.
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

test('the stick turns the ship to where it points and thrusts when pushed far; buttons fire', async ({ page }) => {
  await openGame(page);
  // A fixed fight (ships, arena and AI all from the seed), so eight seconds of flying ends the same way every run.
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  await expect(page.locator('#touch-controls')).toBeVisible();
  // Ticks for this ship to turn half a circle, the farthest it ever has to.
  const halfTurn = await page.evaluate(() => { const k = window.kirbyMelee; return Math.ceil(180 / (k.world!.ships[0].cfg.turnRate * k.world!.dt)) + 2; });

  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('#touch-stick').boundingBox())!;
  const o = { x: box.x + 150, y: box.y + box.height - 120 };
  const thumb = (dx: number, dy: number): Point => ({ x: o.x + dx, y: o.y + dy, id: 1 });
  // How far the ship is from the stick's heading (Game.touchAim, unit-tested with steerToward), and the keys it holds.
  const aimed = () => page.evaluate(() => ({ ...window.kirbyMelee.touchAim(0)!, input: window.kirbyMelee.humanInput(0) }));

  await touch(cdp, 'touchStart', [thumb(0, 0)]);
  await touch(cdp, 'touchMove', [thumb(-30, 0)]); // left, inside the inner ring: aim only
  // Wait for the move itself (it lands with the next frame): until then the thumb rests in the dead zone.
  await expect.poll(() => page.evaluate(() => Math.abs(window.kirbyMelee.keys.touch[0]?.aim ?? 0))).toBeCloseTo(Math.PI); // ±π: straight left
  expect(await held(page)).toMatchObject({ thrust: false });
  await tick(page, halfTurn);
  let a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9); // facing it...
  expect(a.input).toMatchObject({ left: false, right: false, thrust: false }); // ...and holding still

  await touch(cdp, 'touchMove', [thumb(0, -70)]); // up, past the inner ring: aim and thrust
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('#touch-stick .knob.thrusting')).toBeVisible();
  await tick(page, halfTurn);
  a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9);

  // A second thumb fires while the first keeps turning.
  const fire = await centre(page, '#touch-primary');
  await touch(cdp, 'touchStart', [thumb(0, -70), { ...fire, id: 2 }]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, primary: true, secondary: false });
  const ship = () => page.evaluate(() => { const s = window.kirbyMelee.world!.ships[0]; return { alive: s.alive, energy: s.energy }; });
  const before = await ship();
  expect(before.alive).toBe(true);
  await tick(page, 5);
  expect((await ship()).energy).toBeLessThan(before.energy); // it fired

  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
  expect(await page.evaluate(() => window.kirbyMelee.keys.touch[0]?.aim ?? null)).toBeNull();

  // The pause button pauses, and the controls get out of the way.
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#pause-keys')).toHaveCount(0); // no keyboard keys to show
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
