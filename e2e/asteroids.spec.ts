// Asteroid looks in the real renderer (src/views/asteroid.ts).
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { AsteroidView } from '../src/views/asteroid.ts';

test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('a rock is drawn at its presence: growing in and shrinking away', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 2 });
    k.setRendering(true);
    k.tick(1 / 60);
    const rock = k.world!.asteroids[0];
    rock.presence = 0.25;
    k.tick(1 / 1000);
    const health = Math.max(0, rock.hp / (rock.maxHp ?? rock.hp));
    const view = k.renderer.views.get(rock.id) as AsteroidView;
    return { drawn: view.obj.scale.x / view.stretch.x, want: rock.r * (0.85 + 0.15 * health) * (rock.presence ?? 1), presence: rock.presence ?? 1 };
  });
  expect(seen.presence).toBeLessThan(0.5);
  expect(seen.drawn).toBeCloseTo(seen.want, 6);
});

test('a rock glows as it is worn down, and breaks into pieces of its own kind', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 2 });
    k.setRendering(true);
    k.tick(1 / 60);
    const world = k.world!;
    const view = (id: number) => r.views.get(id) as AsteroidView;
    const heat = (id: number) => view(id).obj.material.emissiveIntensity;
    const rocks = world.asteroids.filter((a) => a.r >= world.game.asteroids.splitMinRadius);
    const worn = rocks[0], whole = heat(worn.id);
    world.damageAsteroid(worn, worn.hp - 1);
    for (let i = 0; i < 30; i++) k.tick(1 / 60); // the flash of the hit dies away
    const nearlyGone = heat(worn.id);
    const broken = rocks.map((rock) => {
      const { kind, color } = view(rock.id), before = new Set(world.asteroids.map((a) => a.id));
      world.damageAsteroid(rock, rock.hp);
      const chunksBefore = r.rockChunks.pool.live;
      k.tick(1 / 60);
      const pieces = world.asteroids.filter((a) => !before.has(a.id) && a.presence === undefined).map((a) => view(a.id));
      return { pieces: pieces.length, alike: pieces.every((p) => p.kind === kind && p.color.equals(color)), chunks: r.rockChunks.pool.live > chunksBefore, shown: r.rockChunks.batch!.visible };
    });
    for (let i = 0; i < 180; i++) k.tick(1 / 60);
    return { whole, nearlyGone, broken, chunksLeft: r.rockChunks.batch!.visible, remembered: r.brokenRocks.length };
  });
  expect(seen.whole).toBe(0);
  expect(seen.nearlyGone).toBeGreaterThan(0.3);
  expect(seen.broken.length).toBeGreaterThan(3);
  for (const b of seen.broken) expect(b).toEqual({ pieces: 2, alike: true, chunks: true, shown: true });
  expect(seen.chunksLeft, 'the loose chunks crumble away').toBe(false);
  expect(seen.remembered).toBe(0);
});
