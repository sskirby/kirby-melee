// The player ring closing in onto each ship at the start of a duel
// (src/fx/start-highlight.ts), so players can find their ships.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Tiny: these tests check what is drawn when, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

/** Each ship's start ring after `seconds` of a fresh duel: whether it shows, and how far through it is. */
async function ringsAfter(page: Page, seconds: number, setup = ''): Promise<({ visible: boolean; k: number; alpha: number; end: number; width: number; plain: [number, number] } | null)[]> {
  return page.evaluate(([seconds, setup]) => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
    new Function('k', setup)(k);
    const steps = Math.max(1, Math.round(seconds * 60));
    // Drawing a tenth of the frames, and the last few, is enough: the ring goes by the duel's clock.
    for (let i = 0; i < steps; i++) { k.setRendering(i % 10 === 0 || i >= steps - 3); k.tick(1 / 60); }
    return k.world!.ships.map((s) => {
      type Uniforms = Record<'uK' | 'uAlpha' | 'uEnd' | 'uW', { value: number }>;
      const view = k.renderer.views.get(s.id) as unknown as {
        highlight?: { mesh: { visible: boolean; scale: { x: number }; material: { uniforms: Uniforms } } };
        model: { root: { scale: { x: number } }; ring: { geometry: { parameters: { innerRadius: number; outerRadius: number } } } };
      };
      const h = view.highlight;
      if (!h) return null;
      const u = h.mesh.material.uniforms, size = view.model.root.scale.x, quad = h.mesh.scale.x * size; // world units per quad unit
      const { innerRadius, outerRadius } = view.model.ring.geometry.parameters;
      return {
        visible: h.mesh.visible, k: u.uK.value, alpha: u.uAlpha.value,
        // Where it ends, and the plain ring it ends on, in world units.
        end: u.uEnd.value * quad, width: u.uW.value * 2 * quad, plain: [innerRadius * size, outerRadius * size] as [number, number],
      };
    });
  }, [seconds, setup] as const);
}

test('each ship\'s ring starts wide and closes in at the start of a duel, then goes', async ({ page }) => {
  // A shader that fails to compile is only a console error in three.js.
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await openGame(page);
  const early = await ringsAfter(page, 0.1);
  expect(early.map((r) => r?.visible), 'both ships show it as the duel starts').toEqual([true, true]);
  for (const r of early) {
    expect(r!.k).toBeGreaterThan(0);
    expect(r!.k).toBeLessThan(0.2);
    expect(r!.alpha, 'at full strength').toBe(1);
    const [inner, outer] = r!.plain;
    expect(r!.end, 'it ends on the middle of the plain player ring').toBeCloseTo((inner + outer) / 2, 3);
    expect(r!.width, 'as thick as the plain ring').toBeCloseTo(outer - inner, 3);
  }
  const fading = await ringsAfter(page, 1.5);
  for (const r of fading) {
    expect(r!.visible).toBe(true);
    expect(r!.alpha, 'fading into the plain ring near the end').toBeLessThan(0.5);
  }
  const later = await ringsAfter(page, 2);
  expect(later.map((r) => r?.visible), 'gone once it is over').toEqual([false, false]);
  expect(errors, 'no errors drawing it').toEqual([]);
});

test('the start ring follows its setting, needs the player rings, and hides a cloaked ship', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const set = (field: string, value: unknown) => `k.config.game.render.${field} = ${JSON.stringify(value)};`;
  const longer = await ringsAfter(page, 1.5, set('startHighlightSeconds', 3));
  expect(longer.map((r) => r?.visible), 'a longer setting keeps it up longer').toEqual([true, true]);
  expect(longer[0]!.k).toBeCloseTo(0.5, 1);
  expect(await ringsAfter(page, 0.1, set('startHighlightSeconds', 0)), '0 turns it off').toEqual([null, null]);
  expect(await ringsAfter(page, 0.1, set('startHighlightSeconds', 1.6) + set('showPlayerRings', false)), 'no player rings, no start ring').toEqual([null, null]);
  const cloaked = await ringsAfter(page, 0.1, set('showPlayerRings', true) + 'k.world.ships[0].cloak = 5;');
  expect(cloaked.map((r) => r?.visible), 'a cloaked ship is not given away').toEqual([false, true]);
});
