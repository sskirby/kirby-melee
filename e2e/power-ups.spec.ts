// What a player is shown of power-ups: a pointer to one out of view, and what is at work on each ship.
import { test, expect, openGame, noPixels } from './fixtures.ts';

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

test('a power-up is drawn, and so is the ring round a ship it works for, faintly if the ship is cloaked', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'kharr_raptor'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    const w = k.world!, [, s] = w.ships;
    w.powerUpTimer = 0;
    k.tick(1 / 60);
    const draw = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) k.renderer.render(w, 0.05); };
    draw(0.1);
    const medallion = k.renderer.views.has(w.powerUps[0].id);
    const view = k.renderer.shipView(s.id)!, ring = view.boost.mesh;
    const before = ring.visible;
    s.boost = { what: w.game.powerUps.kinds.find((x) => x.shieldSeconds)!, t: 5, duration: 5 };
    s.shield = 5;
    /** How strongly the shield's bubble is drawn (src/fx/auras.ts). */
    const bubble = () => {
      let alpha = 0;
      view.model.root.traverse((o) => { const u = (o as unknown as { material?: { uniforms?: Record<string, { value: number }> } }).material?.uniforms; if (o.visible && u?.uHit) alpha = u.uAlpha.value; });
      return alpha;
    };
    draw(1);
    const open = { ring: ring.visible && ring.material.uniforms.opacity.value, bubble: bubble() };
    s.cloak = 5;
    draw(1);
    const cloaked = { ring: ring.material.uniforms.opacity.value, bubble: bubble(), playerRing: view.model.ring!.material.opacity };
    return { medallion, before, open, cloaked };
  });
  expect(seen.medallion).toBe(true);
  expect(seen.before).toBe(false);
  expect(seen.open.ring).toBe(1);
  expect(seen.open.bubble).toBeGreaterThan(0.9);
  expect(seen.cloaked.ring * 1.4 /* (as bright as its colour is made) */).toBeLessThanOrEqual(seen.cloaked.playerRing + 0.01);
  expect(seen.cloaked.bubble).toBeGreaterThan(0);
  expect(seen.cloaked.bubble).toBeLessThan(0.3);
});
