// What the renderer keeps, and what it draws afresh, when a saved world replaces the one it was
// drawing (online: a resync, or the host's ending). In it an id may belong to something else.
// (e2e/online.spec.ts loads a real one between two players.) Also what becomes of a view when an
// effector turns the thing it draws.
import { test, expect, openGame, noPixels } from './fixtures.ts';

// Tiny: this looks at which views there are, not at what they draw.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('only things whose id means something else are drawn afresh: a captured decoy keeps its look, two decoys of different ships that swap ids do not', async ({ page }) => {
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
    type Mesh = { geometry?: unknown; children: Mesh[] };
    const shapes = (o: Mesh): unknown[] => [o.geometry, ...o.children.flatMap(shapes)].filter(Boolean);
    const lookOf = (id: number) => shapes(views.get(id)!.obj as unknown as Mesh);
    const marlinShapes = lookOf(decoy.id);
    use(captor, 'area');
    k.tick(1 / 60);
    const captured = decoy.owner === captor;
    load();
    const kept = { decoy: views.get(decoy.id) === launched, rock: views.get(w.asteroids[0].id) === rock };

    // Another decoy, made the captor's own by hand (it launches none), and the captured one swap ids.
    captor.x += 1000;
    use(marlin, 'summon');
    const other = w.drones.find((d) => d.owner === marlin)!;
    other.owner = captor;
    k.tick(1 / 60);
    const before = [views.get(decoy.id), views.get(other.id)];
    [decoy.id, other.id] = [other.id, decoy.id];
    load();
    const now = lookOf(decoy.id);
    return {
      captured, kept, redrawn: [decoy, other].map((d) => !before.includes(views.get(d.id))), rockStill: views.get(w.asteroids[0].id) === rock,
      stillAMarlin: now.length === marlinShapes.length && now.every((g, i) => g === marlinShapes[i]),
    };
  });
  expect(seen).toEqual({ captured: true, kept: { decoy: true, rock: true }, redrawn: [true, true], rockStill: true, stillAMarlin: true });
});

test("shots and drones turned by an effector take its colour, on their launcher's hull, and a resync leaves them be", async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, { views, root } = k.renderer;
    type Mesh = { material?: unknown; children: Mesh[] };
    const materials = (o: Mesh): unknown[] => [o.material, ...o.children.flatMap(materials)].filter(Boolean);
    // A plain bolt, a missile with a model, and a fighter.
    return ([['talon_interceptor', 'primary'], ['talon_interceptor', 'secondary'], ['bastion_carrier', 'secondary']] as const).map(([ship, slot]) => {
      k.startMatch({ ships: ['polite_disagreement', ship], humans: [true, true], seed: 5 });
      k.setRendering(true);
      const w = k.world!, [captor, maker] = w.ships;
      w.asteroids.length = 0;
      const use = (s: typeof captor, slot: 'primary' | 'secondary') => { s.energy = s.cfg.energy.max; s.cd.primary = s.cd.secondary = 0; w.useAbility(s, slot); };
      use(maker, slot);
      const thing = [...w.projectiles, ...w.drones].find((e) => e.owner === maker)!;
      k.tick(1 / 60);
      const look = () => materials(views.get(thing.id)!.obj as unknown as Mesh);
      const launched = look(), drawn = root.children.length;
      Object.assign(captor, { x: thing.x + 60, y: thing.y });
      use(captor, 'secondary');
      const turned = thing.owner === captor;
      k.renderer.sync(w, 0);
      const after = look(), view = views.get(thing.id)!;
      const { x, y } = view.obj.position;
      const inPlace = x === thing.x && y === thing.y && root.children.includes(view.obj) && root.children.length === drawn;
      w.loads++; // as loadWorld does
      k.renderer.sync(w, 0);
      const kept = views.get(thing.id) === view;

      // Drawn anew, as if the ship that launched it had fired it in this colour.
      k.renderer.dropView(thing.id, view);
      thing.owner = maker;
      delete thing.launcher;
      k.renderer.sync(w, 0);
      const sameAsFired = look().every((m, i) => m === after[i]);
      return { turned, recoloured: after.length === launched.length && after.some((m, i) => m !== launched[i]), inPlace, kept, sameAsFired };
    });
  });
  const right = { turned: true, recoloured: true, inPlace: true, kept: true, sameAsFired: true };
  expect(seen).toEqual([right, right, right]);
});
