// Things that are smoothed for the eye must move by time passed, not by frames
// drawn, so the game looks the same on a 60 Hz and a 120 Hz display.
import { test, expect, openGame } from './fixtures.ts';

// Tiny: only the scene's numbers are read, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

test('a ship rolls into a turn, and a transforming hull changes shape, as far in the same time at 60 or 120 frames a second', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
    const transformer = k.config.ships.find((s) => s.model.type === 'valkyrie')!;
    const run = (fps: number) => {
      k.startMatch({ ships: [transformer.id, k.config.ships.find((s) => s.id !== transformer.id)!.id], humans: [true, true], seed: 3 });
      const s = k.world!.ships[0];
      k.keys.player = (h: number) => (h === 0 ? { ...none, left: true } : none);
      k.setRendering(true);
      k.tick(1 / fps);
      s.mode = 1; // guardian shape, so the hull starts changing
      const view = k.renderer.views.get(s.id) as unknown as { bank: number; model: { body: unknown } };
      const turns = () => {
        const out: number[] = [];
        (view.model.body as unknown as { traverse(f: (o: { rotation: { y: number } }) => void): void }).traverse((o) => out.push(o.rotation.y));
        return out;
      };
      // A tenth of a second in, the hull is part-way through changing shape, which is where
      // a difference in speed shows. Its legs fold out: find how far any part has turned since.
      const before = turns();
      for (let i = 0; i < fps / 10; i++) k.tick(1 / fps);
      const swing = Math.max(...turns().map((y, i) => Math.abs(y - before[i])));
      // After half a second of steady turning the roll has settled.
      for (let i = 0; i < (fps * 4) / 10 - 1; i++) k.tick(1 / fps);
      return { bank: view.bank, swing };
    };
    return { at60: run(60), at120: run(120) };
  });
  expect(Math.abs(seen.at60.bank), 'the ship rolls at all').toBeGreaterThan(0.05);
  expect(seen.at120.bank / seen.at60.bank, 'roll').toBeCloseTo(1, 1);
  expect(seen.at60.swing, 'the hull has started changing shape').toBeGreaterThan(0.3);
  expect(seen.at60.swing, 'and has not finished').toBeLessThan(1);
  expect(seen.at120.swing / seen.at60.swing, 'shape change').toBeCloseTo(1, 1);
});
