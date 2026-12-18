// A beam's afterglow stays attached to the ship that fired it, even when the ship slides sideways.
import { test, expect, openGame } from './fixtures.ts';

test('a beam moves with the ship that fired it', async ({ page }) => {
  await openGame(page);
  const drift = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['mire_leech', 'formic_breaker'], humans: [true, true], seed: 1 });
    const w = k.world!;
    const [s, foe] = w.ships;
    // Park the enemy far away and fly sideways to where we point, fast.
    foe.x = s.x + 1500; foe.y = s.y + 900; foe.vx = foe.vy = 0;
    s.angle = 0; s.vx = 0; s.vy = 400;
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
