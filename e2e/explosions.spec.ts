import { test, expect, openGame } from './fixtures.ts';

test.use({ viewport: { width: 480, height: 300 } });

test('a big bomb\'s flash fades away to nothing at its edge', async ({ page }) => {
  await openGame(page);
  const line = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.setRendering(true);
    r.reset();
    // Nothing but the flash, in the middle of the picture, part-way through its life.
    const alone = () => { r.bgScene.visible = false; for (const o of r.root.children) if (!r.effects.some((fx) => fx.obj === o)) o.visible = false; };
    r.flash(0, 0, 300, '#ffb060', 0.25);
    const draw = (dt: number) => { Object.assign(r.view, { x: 0, y: 0, h: 1000 }); r.render(null, dt); };
    draw(0);
    alone();
    for (let i = 0; i < 4; i++) draw(0.03);
    Object.assign(r.view, { x: 0, y: 0, h: 1000 });
    alone();
    draw(0);
    const { width, height } = r.canvas, copy = new OffscreenCanvas(width, height).getContext('2d')!;
    copy.drawImage(r.canvas, 0, 0);
    const px = copy.getImageData(0, Math.round(height / 2), width, 1).data;
    return Array.from({ length: width }, (_, x) => px[x * 4]);
  });
  const middle = Math.max(...line), step = Math.max(...line.slice(1).map((v, i) => Math.abs(v - line[i])));
  expect(middle, line.join()).toBeGreaterThan(150);
  // (The hard-edged ball it was before went up by over 100 from one pixel to the next.)
  expect(step, line.join()).toBeLessThan(40);
});
