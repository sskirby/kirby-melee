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

for (const [where, phone, viewport] of [['a computer', false, { width: 1280, height: 720 }], ['a phone', true, { width: 667, height: 375 }]] as const) test.describe(`on ${where}`, () => {
  test.use({ hasTouch: phone, isMobile: phone, viewport });

  test('the pointer to a power-up is at the edge of the screen, or up against what is there, all the way round', async ({ page }) => {
    await openGame(page);
    const found = await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
      k.world!.powerUpTimer = 0;
      for (let i = 0; i < 3; i++) k.tick(1 / 60);
      const w = k.world!, r = k.renderer, [p] = w.powerUps, pointer = document.getElementById('power-up-pointer')!;
      pointer.style.transition = 'none';
      const wrong: string[] = [], sides = new Set<string>(), panels = ['.p0', '.p1', '#touch-pause', '#sound-toggle'].flatMap((s) => document.querySelector(s) ?? []);
      for (const name of ['Shield', 'Double damage']) for (let turn = 0; turn < 360; turn += 5) {
        const a = turn / 180 * Math.PI;
        p.what = w.game.powerUps.kinds.find((q) => q.name === name)!;
        Object.assign(r.view, { x: 0, y: 0, h: 700 });
        Object.assign(p, { x: 1340 * Math.cos(a), y: 1340 * Math.sin(a) });
        k.updateEdgePointers();
        const b = pointer.getBoundingClientRect(), gaps = { left: b.left, right: innerWidth - b.right, top: b.top, bottom: innerHeight - b.bottom };
        const toPanel = panels.map((el) => { const q = el.getBoundingClientRect(); return Math.max(q.left - b.right, b.left - q.right, q.top - b.bottom, b.top - q.bottom); });
        const edge = Math.min(...Object.values(gaps)), nearest = Math.min(...toPanel);
        if (edge < 11) for (const [side, gap] of Object.entries(gaps)) if (gap < 11) sides.add(side);
        if (pointer.hidden || pointer.textContent !== `${name}➤` || edge < 9 || nearest < 3 || (edge > 11 && nearest > 6)) wrong.push(`${name} at ${turn}: ${edge} from the edge, ${nearest} from a panel`);
      }
      return { wrong, sides: [...sides].sort(), panels: panels.length };
    });
    expect(found).toEqual({ wrong: [], sides: ['bottom', 'left', 'right', 'top'], panels: phone ? 4 : 3 });
  });
});
