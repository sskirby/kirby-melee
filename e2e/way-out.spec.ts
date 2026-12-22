// The arrow by a ship too deep in the central body's well to climb out (src/fx/way-out.ts).
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 640, height: 400 } });

type ArrowView = { arrow?: { mesh: { visible: boolean; material: { uniforms: { uColor: { value: { getHexString(): string } } } } } } };

/** Both ships at rest just above the central body, pointing straight out, the second flown by the computer. */
async function sink(page: Page): Promise<void> {
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['dominion_wedge', 'dominion_wedge'], humans: [true, false], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    k.world!.ships.forEach((s, i) => { s.x = i ? -250 : 250; s.y = 0; s.vx = s.vy = 0; s.angle = (i ? Math.PI : 0) as typeof s.angle; });
  });
}

/** Draw for a second without time passing in the world, and say what each ship's arrow shows. */
const arrows = (page: Page) => page.evaluate(() => {
  const k = window.kirbyMelee;
  for (let i = 0; i < 60; i++) k.renderer.render(k.world, 1 / 60);
  return k.world!.ships.map((s) => {
    const mesh = (k.renderer.views.get(s.id) as unknown as ArrowView).arrow?.mesh;
    return mesh?.visible ? mesh.material.uniforms.uColor.value.getHexString() : null;
  });
});

test('a player\'s ship stuck in the well gets an arrow, which turns green once it points that way', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await sink(page);
  const [turn, computer] = await arrows(page);
  expect(turn).not.toBeNull();
  expect(computer).toBeNull(); // only for people
  await page.evaluate(() => { const s = window.kirbyMelee.world!.ships[0]; s.angle = (75 * Math.PI / 180) as typeof s.angle; });
  const [burn] = await arrows(page);
  expect(burn).toBe('4dff88');
  // Climbing out fast, it keeps its colour while it fades.
  const fading = await page.evaluate(() => {
    const k = window.kirbyMelee, s = k.world!.ships[0], vx = s.vx;
    s.vx = 900;
    k.renderer.render(k.world, 1 / 60);
    s.vx = vx;
    const mesh = (k.renderer.views.get(s.id) as unknown as ArrowView).arrow!.mesh;
    return mesh.visible && mesh.material.uniforms.uColor.value.getHexString();
  });
  expect(fading).toBe('4dff88');
  await page.evaluate(() => { window.kirbyMelee.world!.ships[0].cloak = 1; });
  expect((await arrows(page))[0]).toBeNull(); // it would give a cloaked ship away
  await page.evaluate(() => { const s = window.kirbyMelee.world!.ships[0]; s.cloak = 0; s.x = 1200; });
  expect((await arrows(page))[0]).toBeNull();
});

test('the arrow goes when nobody steers the ship any more, and at once when the picture jumps', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await sink(page);
  expect((await arrows(page))[0]).not.toBeNull();
  const afterJump = await page.evaluate(() => {
    const k = window.kirbyMelee, view = k.renderer.views.get(k.world!.ships[0].id) as unknown as ArrowView & { cut(): void };
    view.cut();
    return view.arrow!.mesh.visible;
  });
  expect(afterJump).toBe(false);
  expect((await arrows(page))[0]).not.toBeNull();
  // At once, since time stands still on some screens. (A replay, too, plays while the match is over.)
  const once = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.state = 'over';
    k.tick(0);
    return (k.renderer.views.get(k.world!.ships[0].id) as unknown as ArrowView).arrow!.mesh.visible;
  });
  expect(once).toBe(false);
});

test('the arrow can be turned off', async ({ page }) => {
  await noPixels(page);
  await openGame(page, { tweaks: { 'config/game.json': { render: { showWayOut: false } } } });
  await sink(page);
  expect(await arrows(page)).toEqual([null, null]);
});
