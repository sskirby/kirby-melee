// The pause screen leaves each ship clear, so players who lost track of theirs can find it (Pause in src/ui.tsx).
import { test, expect, openGame } from './fixtures.ts';
import { plainPictures } from './fakes/painter.ts';
import type { Page } from '@playwright/test';

// Small: this test reads the screen's pixels, and software GL pays per pixel.
test.use({ viewport: { width: 640, height: 400 } });

/** A screenshot's RGBA pixels. Decoded in a page of its own, as decoding in the game's page would change its next frame. */
async function pixels(page: Page, png: Buffer): Promise<Buffer> {
  const scratch = await page.context().newPage();
  const data = await scratch.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    // (As base64: a million numbers in a list take seconds to pass from the page to the test.)
    return (new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer) as Uint8Array & { toBase64(): string }).toBase64();
  }, png.toString('base64'));
  await scratch.close();
  return Buffer.from(data, 'base64');
}

test('pausing leaves both ships clear of the dimming, under the pause menu\'s buttons and words', async ({ page }) => {
  await plainPictures(page);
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
  // (A second passes for the sky's clouds, which fade in even while the game stands still, but not for the fight.)
  await page.evaluate(() => window.kirbyMelee.renderer.render(window.kirbyMelee.world, 0, 1));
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

  // What the pause screen draws (its words, buttons and cards), as boxes: those stay on top of the ships.
  const drawn = await page.evaluate(() => [...document.querySelectorAll('#pause *:not(.veil)')].flatMap((el) => {
    const css = getComputedStyle(el);
    const paints = el instanceof HTMLInputElement || css.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(css.borderTopWidth) > 0
      || [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
    const r = el.getBoundingClientRect();
    return paints ? [{ x: r.x, y: r.y, width: r.width, height: r.height }] : [];
  }));
  const quit = (await page.locator('#btn-quit').boundingBox())!;
  // The Quit button is over a ship.
  expect(spots.some((s) => s.x + s.r > quit.x && s.x - s.r < quit.x + quit.width && s.y + s.r > quit.y && s.y - s.r < quit.y + quit.height)).toBe(true);

  const width = 640;
  const inside = (x: number, y: number) => spots.some((s) => Math.hypot(x - s.x, y - s.y) < s.r * 0.9);
  const under = (x: number, y: number, b: { x: number; y: number; width: number; height: number }) =>
    x >= b.x - 1 && x <= b.x + b.width + 1 && y >= b.y - 1 && y <= b.y + b.height + 1;
  const sum = { clear: [0, 0], covered: [0, 0], quit: [0, 0], rest: [0, 0] };
  // Every pixel round the ships; every fourth row and column elsewhere is plenty.
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < width; x++) {
      const ship = inside(x, y);
      if (!ship && (x % 4 || y % 4)) continue;
      const i = (y * width + x) * 4;
      const d = Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]);
      const part = !ship ? sum.rest : under(x, y, quit) ? sum.quit : drawn.some((b) => under(x, y, b)) ? sum.covered : sum.clear;
      part[0] += d; part[1]++;
    }
  }
  const mean = ([d, n]: number[]) => d / n;
  // Round each ship (hull, ring and gauges) the picture is just as it was, except where the pause screen's
  // words and buttons are: the Quit button is drawn over the ship. Elsewhere the dimming is over everything.
  expect(sum.clear[1]).toBeGreaterThan(1000);
  expect(mean(sum.clear)).toBeLessThan(1);
  expect(mean(sum.quit)).toBeGreaterThan(20);
  expect(mean(sum.rest)).toBeGreaterThan(5);

  // The holes follow the window when it changes size.
  await page.setViewportSize({ width: 800, height: 400 });
  const moved = await page.evaluate(() => window.kirbyMelee.renderer.shipSpots(window.kirbyMelee.world!));
  expect(moved[0].x).toBeGreaterThan(spots[0].x + 50);
  await expect.poll(() => page.locator('#pause .veil').evaluate((el) => (el as HTMLElement).style.maskImage)).toContain(`at ${Math.round(moved[0].x)}px ${Math.round(moved[0].y)}px`);

  // A cloaked ship of one of the players is drawn in full while a local match is paused, with its hole, so its
  // player can find it. (Online, and for the computer's ships, cloaked stays cloaked: see the next test and online.spec.ts.)
  const cloaked = await page.evaluate(() => {
    const k = window.kirbyMelee, s = k.world!.ships[1];
    const view = k.renderer.shipView(s.id)!;
    const haze = () => (k.renderer.abilityFx.auras.get(s.id)?.layers.get('cloak')?.obj.visible ?? false);
    const look = () => ({ spots: k.renderer.shipSpots(k.world!).length, hull: view.model.body.visible, haze: haze() });
    k.togglePause();
    s.cloak = 99;
    for (let i = 0; i < 30; i++) k.tick(1 / 60);
    const playing = look();
    k.togglePause();
    k.tick(1 / 60);
    return { playing, paused: look() };
  });
  expect(cloaked).toEqual({ playing: { spots: 1, hull: false, haze: true }, paused: { spots: 2, hull: true, haze: false } });
});

test('a local pause shows only the players\' own ships when cloaked, not the computer\'s', async ({ page }) => {
  await openGame(page);
  const shown = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
    return [...k.playersShips()].map((id) => k.world!.ships.findIndex((s) => s.id === id));
  });
  expect(shown).toEqual([0]);
});
