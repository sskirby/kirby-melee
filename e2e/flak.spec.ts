// Flak clouds (Bastion Carrier's Flak Screen): each shell that bursts gets a
// cloud drawn where it went off, its shaders compile, and the cloud's picture
// goes away with it.
import { test, expect, openGame } from './fixtures.ts';

// Tiny: this checks what is drawn when, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

test('a flak shell bursts into a cloud that is drawn where it hangs and cleared when it goes', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    const [s, t] = k.world!.ships;
    t.x = s.x + 1500; // well clear, so every shell lasts its whole life
    k.world!.useAbility(s, 'primary');
    const flak = s.cfg.primary!.type === 'projectile' ? s.cfg.primary!.flak! : null;
    const views = (): { x: number; y: number; shaders: number }[] => k.world!.zones.map((z) => {
      const view = k.renderer.views.get(z.id) as unknown as { obj: { position: { x: number; y: number }; children: { material: { type: string } }[] } } | undefined;
      return view ? { x: view.obj.position.x - z.x, y: view.obj.position.y - z.y, shaders: view.obj.children.filter((c) => c.material?.type === 'ShaderMaterial').length } : { x: NaN, y: NaN, shaders: 0 };
    });
    for (let i = 0; i < 40 && !k.world!.zones.length; i++) k.tick(1 / 60);
    k.tick(1 / 60);
    const burst = { zones: k.world!.zones.map((z) => z.look), views: views() };
    const ids = k.world!.zones.map((z) => z.id);
    for (let i = 0; i < Math.ceil((flak!.duration + 0.2) * 60); i++) k.tick(1 / 60);
    return { burst, after: k.world!.zones.length, flakViews: ids.filter((id) => k.renderer.views.has(id)).length };
  });
  expect(seen.burst.zones.length, 'the whole ring burst').toBe(6);
  expect(seen.burst.zones.every((l) => l === 'flak')).toBe(true);
  for (const v of seen.burst.views) {
    expect(v.shaders, 'smoke and fire').toBe(2);
    expect(Math.abs(v.x) + Math.abs(v.y), 'drawn where the cloud is').toBeLessThan(1e-6);
  }
  expect(seen.after, 'the clouds clear').toBe(0);
  expect(seen.flakViews, 'and their pictures go with them').toBe(0);
  expect(errors, 'no errors drawing them').toEqual([]);
});
