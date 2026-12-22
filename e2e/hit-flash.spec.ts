// The hull of a ship that is hit lights up for a moment (src/fx/hit-flash.ts).
import { test, expect, openGame } from './fixtures.ts';

test.use({ viewport: { width: 640, height: 400 } });

test('a hit lights up the hull of the ship that took it, and leaves a decloak or transform flash alone', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.tick(1 / 60);
    const w = k.world!;
    w.ships.forEach((s, i) => { s.x = i ? 150 : -150; s.y = 700; s.vx = s.vy = 0; });
    const canvas = r.gl.domElement, W = canvas.width, H = canvas.height;
    const pad = document.createElement('canvas'); pad.width = W; pad.height = H;
    const ctx = pad.getContext('2d', { willReadFrequently: true })!;
    /** How bright the picture is over the middle of each ship. */
    const look = (dt: number) => {
      r.shake = 0;
      r.updateCamera(w, 0, true);
      r.render(w, dt);
      ctx.drawImage(canvas, 0, 0); // read in the same task as the draw, before the browser clears it
      return r.shipSpots(w).map(({ x, y }) => {
        const k = W / window.innerWidth, d = ctx.getImageData(Math.round(x * k) - 8, Math.round(y * k) - 8, 16, 16).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
        return sum / (d.length / 4) / 3;
      });
    };
    // Once to have the shader built (a new one shows a frame or a few late).
    const [a, b] = w.ships;
    w.damageShip(a, 1);
    for (let i = 0; i < 12; i++) r.render(w, 1 / 60);
    const before = look(0);
    // A decloak flash is under way on the ship that is about to be hit.
    w.emit({ type: 'decloak', id: a.id, x: a.x, y: a.y });
    r.render(w, 1 / 60);
    const shell = r.abilityFx.auras.get(a.id)!.shell;
    w.damageShip(a, 6);
    w.events = w.events.filter((e) => e.type === 'hit' && ((e.x = 0), (e.y = 0), true)); // its sparks elsewhere
    const hit = look(1 / 600);
    const kept = !!shell && r.abilityFx.auras.get(a.id)!.shell === shell;
    for (let i = 0; i < 45; i++) r.render(w, 1 / 60);
    return { before, hit, after: look(0), kept, other: b.crew };
  });
  expect(seen.hit[0] - seen.before[0], 'the ship that was hit').toBeGreaterThan(60);
  expect(Math.abs(seen.hit[1] - seen.before[1]), 'the other').toBeLessThan(10);
  expect(Math.abs(seen.after[0] - seen.before[0]), 'gone again').toBeLessThan(10);
  expect(seen.kept, 'the decloak flash goes on').toBe(true);
});
