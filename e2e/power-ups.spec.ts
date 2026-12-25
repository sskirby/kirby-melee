// What a player is shown of power-ups: a pointer to one out of view, and what is at work on each ship. The same pointers show the ships of a melee.
import { test, expect, openGame } from './fixtures.ts';

test('a power-up out of view is pointed to, and one at work on a ship is named with its seconds left', async ({ page }) => {
  await openGame(page);
  /** Both ships at rest side by side, `x` along, with a power-up all there at the middle of the arena's top half. */
  const place = (x: number) => page.evaluate((x) => {
    const k = window.kirbyMelee, w = k.world!;
    w.ships.forEach((s, i) => Object.assign(s, { x: x + i * 300, y: 700, vx: 0, vy: 0 }));
    Object.assign(w.powerUps[0], { x: 0, y: 700, vx: 0, vy: 0, presence: undefined });
    k.renderer.updateCamera(w, 0, true);
    k.tick(1 / 60);
  }, x);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.world!.powerUpTimer = 0;
    k.tick(1 / 60);
  });
  const pointer = page.locator('#power-up-pointer');
  const name = await page.evaluate(() => window.kirbyMelee.world!.powerUps[0].what.name);

  await place(1500);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText(name);
  // Not over the pause menu.
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.kirbyMelee.tick(1 / 60); });
  await expect(page.locator('#pause')).toBeVisible();
  await expect(pointer).toBeHidden();
  await page.keyboard.press('Escape');
  await place(1500);
  await expect(pointer).toBeVisible();
  const box = (await pointer.boundingBox())!, { width } = page.viewportSize()!;
  expect(box.x, 'at the left edge, and all on the screen').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThan(width / 2);
  await place(-150 - 200);
  await expect(pointer).toBeHidden();

  const boosts = page.locator('#hud .boost');
  await expect(boosts.nth(0)).toBeHidden();
  await page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!;
    w.ships[1].boost = { what: w.game.powerUps.kinds.find((x) => x.damageMultiplier)!, t: 3.5, duration: 6 };
    k.tick(1 / 60);
  });
  await expect(boosts.nth(1)).toHaveText('Double damage 4');
  await expect(boosts.nth(0)).toBeHidden();
  await page.evaluate(() => { for (let i = 0; i < 4 * 60; i++) window.kirbyMelee.tick(1 / 60); });
  await expect(boosts.nth(1)).toBeHidden();
});

test('in a melee, a player\'s ship out of view is pointed to by name, in their colour, until it is in view', async ({ page }) => {
  await openGame(page);
  /** Four ships, the second `y` up. */
  const place = (y: number) => page.evaluate((y) => {
    const k = window.kirbyMelee, w = k.world!;
    [[0, -850], [0, y], [100, -800], [300, 0]].forEach(([x, y], i) => Object.assign(w.ships[i], { x, y, vx: 0, vy: 0 }));
    k.renderer.updateCamera(w, 0, true);
    k.tick(1 / 60);
  }, y);
  await page.evaluate(() => {
    const k = window.kirbyMelee, { ships } = k.config;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.newWorld(ships.slice(0, 4), [true, false, false, false], 5);
    k.fightCrowd = [0, 1, 2, 3].map(() => ({ ...k.pair[0] }));
    k.beginPlaying();
  });
  const pointer = page.locator('#ship-pointer-1');
  await place(850);
  await expect(pointer).toBeVisible();
  await expect(pointer).toContainText('P2');
  await expect(page.locator('#ship-pointer-0')).toBeHidden();
  await place(-500);
  await expect(pointer).toBeHidden();
});

test.describe('on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 667, height: 375 } });

  test('the pointer to a power-up touches the edge of the screen, all of it in view however long its name', async ({ page }) => {
    await openGame(page);
    const { width, height } = page.viewportSize()!, pointer = page.locator('#power-up-pointer');
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
      k.world!.powerUpTimer = 0;
      k.tick(1 / 60);
    });
    /** The pointer's box with the power-up `x`, `y` off the ships. */
    const box = async (name: string, x: number, y: number) => {
      await page.evaluate(([name, x, y]) => {
        const k = window.kirbyMelee, w = k.world!;
        w.ships.forEach((s, i) => Object.assign(s, { x: i * 300 - 150, y: 700, vx: 0, vy: 0 }));
        Object.assign(w.powerUps[0], { x, y: 700 + y, vx: 0, vy: 0, what: w.game.powerUps.kinds.find((q) => q.name === name) });
        k.renderer.updateCamera(w, 0, true);
        k.tick(0);
      }, [name, x, y] as const);
      await expect(pointer).toContainText(name);
      return (await pointer.boundingBox())!;
    };
    for (const name of ['Shield', 'Double damage']) {
      const left = await box(name, -1800, 0), right = await box(name, 1800, 0), bottom = await box(name, 0, -1000);
      for (const gap of [left.x, width - right.x - right.width]) {
        expect(gap, name).toBeGreaterThan(4);
        expect(gap, name).toBeLessThan(15);
      }
      expect(height - bottom.y - bottom.height).toBeGreaterThan(8);
      expect(height - bottom.y - bottom.height).toBeLessThan(20);
    }
  });
});
