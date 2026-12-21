// The pause screen leaves each ship clear, so players who lost track of theirs can find it (Pause in src/ui.tsx).
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Small: this test reads the screen's pixels, and software GL pays per pixel.
test.use({ viewport: { width: 640, height: 400 } });

/** A screenshot's RGBA pixels. Decoded in a page of its own, as decoding in the game's page would change its next frame. */
async function pixels(page: Page, png: Buffer): Promise<number[]> {
  const scratch = await page.context().newPage();
  const data = await scratch.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    return Array.from(g.getImageData(0, 0, c.width, c.height).data);
  }, png.toString('base64'));
  await scratch.close();
  return data;
}

test('pausing leaves both ships fully visible, even under the pause menu', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    // Close together in the middle of the screen, where the pause menu goes.
    k.world!.ships.forEach((s, i) => { s.x = i ? 70 : -70; s.y = i ? 320 : 290; s.vx = s.vy = 0; });
    k.renderer.shake = 0;
    k.renderer.updateCamera(k.world, 0, true);
    k.renderer.render(k.world, 0);
  });
  // The ships' and central body's textures are made in workers, and each changes the picture when it arrives.
  await page.waitForFunction(() => window.kirbyMelee.renderer.texturesPending === 0);
  await page.evaluate(() => window.kirbyMelee.renderer.render(window.kirbyMelee.world, 0));
  const beforeShot = await page.screenshot();

  // A hit just before the pause shakes the camera: pausing stills the picture, so the ships stay in their holes.
  await page.evaluate(() => window.kirbyMelee.renderer.shake = 12);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  await expect(page.locator('#pause h1')).toHaveText('Paused');
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  const before = await pixels(page, beforeShot), after = await pixels(page, await page.screenshot());
  const spots = await page.evaluate(() => window.kirbyMelee.renderer.shipSpots(window.kirbyMelee.world!));
  expect(spots).toHaveLength(2);

  // The menu is over the ships, so without the holes they would be hidden or dimmed.
  const quit = (await page.locator('#btn-quit').boundingBox())!;
  expect(spots.some((s) => s.x + s.r > quit.x && s.x - s.r < quit.x + quit.width && s.y + s.r > quit.y && s.y - s.r < quit.y + quit.height)).toBe(true);

  const width = 640;
  const inside = (x: number, y: number) => spots.some((s) => Math.hypot(x - s.x, y - s.y) < s.r * 0.9);
  let shipDiff = 0, shipPixels = 0, restDiff = 0, restPixels = 0;
  // Every pixel round the ships; every fourth row and column elsewhere is plenty.
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < width; x++) {
      const ship = inside(x, y);
      if (!ship && (x % 4 || y % 4)) continue;
      const i = (y * width + x) * 4;
      const d = Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]);
      if (ship) { shipDiff += d; shipPixels++; } else { restDiff += d; restPixels++; }
    }
  }
  // Round each ship (hull, ring and gauges) the picture is just as it was; elsewhere the pause screen is over it.
  expect(shipDiff / shipPixels).toBeLessThan(1);
  expect(restDiff / restPixels).toBeGreaterThan(5);

  // The holes follow the window when it changes size.
  await page.setViewportSize({ width: 800, height: 400 });
  const moved = await page.evaluate(() => window.kirbyMelee.renderer.shipSpots(window.kirbyMelee.world!));
  expect(moved[0].x).toBeGreaterThan(spots[0].x + 50);
  await expect.poll(() => page.locator('#pause').evaluate((el) => el.style.maskImage)).toContain(`at ${Math.round(moved[0].x)}px ${Math.round(moved[0].y)}px`);

  // A cloaked ship gets no hole: its hull isn't drawn, and a clear circle would show where it hides.
  const cloaked = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.world!.ships[1].cloak = 1;
    return k.renderer.shipSpots(k.world!).length;
  });
  expect(cloaked).toBe(1);
});
