// Stars and black holes draw in the real renderer: their own look instead of a
// planet's, and their hazard's warning and eruption (shaders compile, no errors).
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { CentralBodyKind } from '../src/types.ts';

// Tiny: these tests check what gets built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

for (const kind of ['star', 'blackHole'] as const) {
  test(`a ${kind} draws, and so does its hazard while it builds and fires`, async ({ page }) => {
    const shaderErrors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error' && /shader|program/i.test(m.text())) shaderErrors.push(m.text()); });
    await openGame(page);
    const seen = await page.evaluate((kind: CentralBodyKind) => {
      const k = window.kirbyMelee;
      // The first match seed that rolls this kind of central body.
      let seed = 1;
      for (; seed < 500; seed++) {
        k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
        if (k.world!.theme.centralBody.kind === kind) break;
      }
      const w = k.world!;
      k.setRendering(true);
      k.tick(1 / 60);
      const h = w.hazards[0];
      const view = k.renderer.views.get(h.id) as unknown as { u: Record<string, { value: number }> };
      const phases: number[] = [];
      for (const phase of ['calm', 'warning', 'firing'] as const) {
        h.phase = phase; h.t = h.duration = 2; h.front = w.centralBody.r + 100;
        k.tick(1 / 60);
        phases.push(view.u.phase.value);
      }
      return { body: !!k.renderer.centralBody!.look, hazard: h.type, phases, kind: w.theme.centralBody.kind };
    }, kind);
    expect(seen.kind).toBe(kind);
    expect(seen.body).toBe(true);
    expect(seen.hazard).toBe(kind === 'star' ? 'flare' : 'jets');
    // The view follows the hazard through calm, warning and firing.
    expect(seen.phases).toEqual([0, 1, 2]);
    expect(shaderErrors).toEqual([]);
  });
}

test('a planet has no star or black hole look and no hazard', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    let seed = 1;
    for (; seed < 500; seed++) {
      k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
      if (k.world!.theme.centralBody.kind === 'planet') break;
    }
    k.setRendering(true);
    k.tick(1 / 60);
    return { body: k.renderer.centralBody!.look, hazards: k.world!.hazards.length };
  });
  expect(seen).toEqual({ body: null, hazards: 0 });
});
