// What the renderer keeps, and what it draws afresh, when a saved world replaces the one it was
// drawing (online: a resync, or the host's ending). In it an id may belong to something else.
// (e2e/online.spec.ts loads a real one between two players.)
import { test, expect, openGame, noPixels } from './fixtures.ts';

// Tiny: this looks at which views there are, not at what they draw.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('only things whose id means something else are drawn afresh: a captured decoy keeps its look, two drones that swap ids do not', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['polite_disagreement', 'red_marlin'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    const w = k.world!, [captor, marlin] = w.ships, { views } = k.renderer;
    w.asteroids.length = 1; // one to keep, none in the way
    const use = (s: typeof captor, type: string) => {
      s.energy = s.cfg.energy.max;
      s.cd.primary = s.cd.secondary = 0;
      return w.useAbility(s, s.cfg.primary?.type === type ? 'primary' : 'secondary');
    };
    const load = () => { w.loads++; k.tick(1 / 60); }; // as loadWorld does

    Object.assign(captor, { x: marlin.x + 150, y: marlin.y });
    use(marlin, 'summon');
    k.tick(1 / 60);
    const decoy = w.drones[0], launched = views.get(decoy.id), rock = views.get(w.asteroids[0].id);
    use(captor, 'area');
    k.tick(1 / 60);
    const captured = decoy.owner === captor;
    load();
    const kept = { decoy: views.get(decoy.id) === launched, rock: views.get(w.asteroids[0].id) === rock };

    // Another decoy, still the Marlin's, and the captured one swap ids.
    captor.x += 1000;
    use(marlin, 'summon');
    k.tick(1 / 60);
    const other = w.drones.find((d) => d.owner === marlin)!;
    const before = [views.get(decoy.id), views.get(other.id)];
    [decoy.id, other.id] = [other.id, decoy.id];
    load();
    return { captured, kept, redrawn: [decoy, other].map((d) => !before.includes(views.get(d.id))), rockStill: views.get(w.asteroids[0].id) === rock };
  });
  expect(seen).toEqual({ captured: true, kept: { decoy: true, rock: true }, redrawn: [true, true], rockStill: true });
});
