// Crew and energy gauges: thin arcs just outside each ship's player ring (src/views/ship.ts).
import { test, expect, openGame } from './fixtures.ts';

// Tiny: these tests check what gets built and how it is set, not how it looks.
test.use({ viewport: { width: 320, height: 200 } });

type GaugeMesh = { material: { uniforms: Record<string, { value: number }> } };
type GaugeView = { model: { gauges?: { group: { rotation: { z: number } }; crew: GaugeMesh; energy: GaugeMesh } } };

test('the gauges show each ship\'s crew and energy, crew on the left whichever way it faces', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['concord_explorer', 'talon_interceptor'], humans: [true, true], seed: 3 });
    k.setRendering(true);
    k.tick(1 / 60);
    const s = k.world!.ships[0];
    const view = k.renderer.views.get(s.id) as unknown as GaugeView;
    const g = view.model.gauges!;
    const read = () => ({
      crew: g.crew.material.uniforms.full.value, energy: g.energy.material.uniforms.full.value,
      opacity: g.crew.material.uniforms.opacity.value,
    });
    const full = read();
    s.crew = s.cfg.crew / 2; s.energy = s.cfg.energy.max / 4; s.angle = 2 as typeof s.angle;
    k.tick(1 / 60);
    const hurt = read();
    // The ship turns; the gauges turn back by as much, so they stay put on screen.
    const turn = (view as unknown as { obj: { rotation: { z: number } } }).obj.rotation.z + g.group.rotation.z;
    s.cloak = 1;
    k.tick(1 / 60);
    const cloaked = read();
    return { full, hurt, turn, cloaked };
  });
  expect(seen.full).toEqual({ crew: 1, energy: 1, opacity: 1 });
  expect(seen.hurt.crew).toBe(0.5);
  expect(seen.hurt.energy).toBeCloseTo(0.25, 1); // plus a step's regeneration
  expect(seen.hurt.opacity).toBe(1);
  expect(seen.turn).toBeCloseTo(0, 6);
  // A cloaked ship's gauges fade with its ring.
  expect(seen.cloaked.opacity).toBeLessThan(0.5);
});

test('render.showShipGauges false leaves them out', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { render: { showShipGauges: false } } } });
  const gauges = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['concord_explorer', 'talon_interceptor'], humans: [true, true], seed: 3 });
    k.setRendering(true);
    k.tick(1 / 60);
    return k.world!.ships.map((s) => !!(k.renderer.views.get(s.id) as unknown as GaugeView).model.gauges);
  });
  expect(gauges).toEqual([false, false]);
});
