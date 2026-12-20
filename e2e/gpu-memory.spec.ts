// Things that leave the arena give back what they held on the GPU: fight after
// fight, the renderer's count of geometries and textures stays where it was.
import { test, expect, openGame } from './fixtures.ts';

// Tiny: this counts what is built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

// Ships that launch decoys and drones and fire modelled shots, against each other.
const FIGHTS: [string, string][] = [
  ['red_marlin', 'bastion_carrier'],
  ['hive_kraken', 'shard_lattice'],
  ['ravager_hulk', 'red_marlin'],
];

test('geometries and textures stay level over many fights', async ({ page }) => {
  test.setTimeout(120_000);
  await openGame(page);
  const counts = await page.evaluate((fights) => {
    const k = window.kirbyMelee;
    const out: { geometries: number; textures: number }[] = [];
    for (let round = 0; round < 3; round++) {
      for (const ships of fights) {
        k.startMatch({ ships, humans: [false, false], seed: 5 });
        k.setRendering(true);
        // A long stretch of fighting, drawing every fourth step.
        for (let i = 0; i < 240; i++) {
          k.setRendering(i % 4 === 0);
          k.tick(1 / 30);
        }
        // Everything removed during the fight is gone by now: count before the next.
        k.setRendering(true);
        k.tick(1 / 30);
      }
      const { geometries, textures } = k.renderer.gl.info.memory;
      out.push({ geometries, textures });
    }
    return out;
  }, FIGHTS);
  // The first round builds what is kept for good (cached shots and drones,
  // the planet, shared shapes); the same fights again add nothing.
  expect(counts[2], JSON.stringify(counts)).toEqual(counts[1]);
});
