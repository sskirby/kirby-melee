// Asteroid looks in the real renderer (src/views/asteroid.ts).
import { test, expect, openGame, noPixels } from './fixtures.ts';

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
    const view = k.renderer.views.get(rock.id) as unknown as { obj: { scale: { x: number } } };
    return { drawn: view.obj.scale.x, want: rock.r * (0.85 + 0.15 * health) * (rock.presence ?? 1), presence: rock.presence ?? 1 };
  });
  expect(seen.presence).toBeLessThan(0.5);
  expect(seen.drawn).toBeCloseTo(seen.want, 6);
});
