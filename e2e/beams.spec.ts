// A beam's afterglow stays attached to the ship that fired it, even when the ship slides sideways.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Radians } from '../src/angles.ts';

// Tiny: these tests check what gets built, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('a beam moves with the ship that fired it', async ({ page }) => {
  await openGame(page);
  const drift = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['mire_leech', 'formic_breaker'], humans: [true, true], seed: 1 });
    const w = k.world!;
    const [s, foe] = w.ships;
    // Park the enemy far away and fly sideways to where we point, fast.
    foe.x = s.x + 1500; foe.y = s.y + 900; foe.vx = foe.vy = 0;
    s.angle = 0 as Radians; s.vx = 0; s.vy = 400;
    k.tick(1 / 60);
    w.useAbility(s, 'primary');
    k.tick(1 / 60);
    const fx = k.renderer.effects.at(-1)!;
    const before = { bx: fx.obj.position.x - s.x, by: fx.obj.position.y - s.y };
    for (let i = 0; i < 8; i++) k.tick(1 / 60);
    const after = { bx: fx.obj.position.x - s.x, by: fx.obj.position.y - s.y };
    return { before, after, alive: k.renderer.effects.includes(fx), r: s.r };
  });
  expect(drift.alive).toBe(true);
  // The beam's root is still at the nose, not left behind where it was fired.
  expect(drift.after.bx).toBeCloseTo(drift.before.bx, 1);
  expect(drift.after.by).toBeCloseTo(drift.before.by, 1);
  expect(Math.hypot(drift.after.bx, drift.after.by)).toBeLessThan(drift.r * 1.5);
});

// The beam paths, held beams, light wall and klaw chain draw (shaders compile, no errors) and clean up.
test('each beam, held beam and cable draws and is cleared', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    const out: Record<string, unknown> = {};
    const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
    const fire = (ship: string, slot: 'primary' | 'secondary', frames: number) => {
      k.startMatch({ ships: [ship, 'formic_breaker'], humans: [true, true], seed: 1 });
      const w = k.world!;
      const [s, foe] = w.ships;
      foe.x = s.x + 250; foe.y = s.y; foe.vx = foe.vy = s.vx = s.vy = 0; s.angle = 0 as Radians;
      s.energy = s.cfg.energy.max;
      const input = { ...none, [slot]: true };
      k.keys.player = (h: number) => (h === 0 ? input : none);
      // Simulate with drawing off, then draw the last frame (drawing is slow without a GPU).
      k.setRendering(false);
      for (let i = 0; i < frames - 1; i++) { foe.vx = foe.vy = 0; k.tick(1 / 60); }
      k.setRendering(true);
      const before = k.renderer.effects.length;
      k.tick(1 / 60);
      const rec = k.renderer.views.get(s.id) as unknown as { held: { group: { visible: boolean } }; chain: { mesh: { visible: boolean } } };
      const effects = k.renderer.effects.length - before, held = rec.held.group.visible, chain = rec.chain.mesh.visible;
      input[slot] = false;
      k.renderer.updateEffects(5);
      const left = k.renderer.effects.length;
      return { effects: effects > 0 && left === 0, held, chain };
    };
    // One ship per kind of path: straight laser, lightning, tendril, sweep.
    for (const ship of ['concord_explorer', 'psion_arbiter', 'mire_leech', 'umbral_weaver']) out[ship] = fire(ship, 'primary', 3).effects;
    for (const ship of ['dominion_wedge', 'stasis_warden', 'zealot_lantern']) out[ship] = fire(ship, 'secondary', 10).held;
    out.klaw = fire('scrap_krusha', 'secondary', 40).chain;
    k.startMatch({ ships: ['grid_lightjet', 'formic_breaker'], humans: [true, true], seed: 1 });
    const w = k.world!;
    k.keys.player = (h: number) => (h === 0 ? { ...none, secondary: true, thrust: true } : none);
    k.setRendering(false);
    for (let i = 0; i < 40; i++) k.tick(1 / 60);
    k.setRendering(true);
    k.tick(1 / 60);
    out.wall = w.walls.length > 0 && w.walls.every((wl) => k.renderer.views.has(wl.id));
    return out;
  });
  for (const [what, v] of Object.entries(seen)) expect(v, what).toBeTruthy();
});
