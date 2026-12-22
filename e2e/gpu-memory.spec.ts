// Things that leave the arena give back what they held on the GPU: fight after
// fight, the renderer's count of geometries and textures stays where it was.
import { test, expect, openGame, noPixels } from './fixtures.ts';

// Tiny: this counts what is built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

// Ships that launch decoys and drones and fire modelled shots, against each other.
const FIGHTS: [string, string][] = [
  ['red_marlin', 'bastion_carrier'],
  ['hive_kraken', 'shard_lattice'],
  ['ravager_hulk', 'red_marlin'],
];

test('geometries and textures stay level over many fights', async ({ page }) => {
  await noPixels(page);
  test.setTimeout(120_000);
  await openGame(page);
  const rounds = await page.evaluate((fights) => {
    const k = window.kirbyMelee;
    const out: { geometries: number; textures: number; deaths: number; removed: number }[] = [];
    for (let round = 0; round < 3; round++) {
      let deaths = 0, removed = 0;
      for (const ships of fights) {
        k.startMatch({ ships, humans: [false, false], seed: 5 });
        let seen = new Set<number>();
        // A long stretch of fighting, drawing every fourth step. Halfway, one
        // ship is left with a single crew, so it dies and breaks up.
        for (let i = 0; i < 240; i++) {
          if (i === 120) k.world!.ships[1].crew = 1;
          k.setRendering(i % 4 === 0);
          k.tick(1 / 30);
          const now = new Set([...k.world!.drones, ...k.world!.projectiles].map((e) => e.id));
          for (const id of seen) if (!now.has(id)) removed++;
          seen = now;
        }
        deaths += k.world!.ships.filter((s) => !s.alive).length;
      }
      // Count with only a fresh match on screen, so nothing from the fights is still meant to be there.
      k.startMatch({ ships: fights[0], humans: [false, false], seed: 5 });
      k.setRendering(true);
      k.tick(1 / 30);
      const { geometries, textures } = k.renderer.gl.info.memory;
      out.push({ geometries, textures, deaths, removed });
    }
    return out;
  }, FIGHTS);
  const counts = rounds.map(({ geometries, textures }) => ({ geometries, textures }));
  for (const r of rounds) {
    expect(r.deaths, 'ships died and broke up').toBeGreaterThan(0);
    expect(r.removed, 'drones and shots came and went').toBeGreaterThan(10);
  }
  // The first round builds what is kept for good (cached shots and drones,
  // the planet, shared shapes); the same fights again add nothing.
  expect(counts[2], JSON.stringify(counts)).toEqual(counts[1]);
});

test('starting the same fight again compiles no shaders', async ({ page }) => {
  await noPixels(page);
  // Freeing the last material that uses a shader throws the compiled shader
  // away, so the next match would compile it again: a hitch as it starts.
  await page.addInitScript(() => {
    const w = window as Window & { compiles?: number };
    w.compiles = 0;
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const compile = C.prototype.compileShader;
      C.prototype.compileShader = function (s) { w.compiles!++; compile.call(this, s); };
    }
  });
  await openGame(page);
  const compiles = await page.evaluate((ships) => {
    const k = window.kirbyMelee;
    const w = window as Window & { compiles?: number };
    const play = () => {
      k.startMatch({ ships, humans: [false, false], seed: 5 });
      for (let i = 0; i < 60; i++) { k.setRendering(i % 4 === 0); k.tick(1 / 30); }
    };
    play();
    const first = w.compiles!;
    play();
    return { first, again: w.compiles! - first };
  }, FIGHTS[0]);
  expect(compiles.first, 'the first fight compiled its shaders').toBeGreaterThan(0);
  expect(compiles.again).toBe(0);
});
