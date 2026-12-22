// Flak clouds (Bastion Carrier's Flak Screen): each shell that bursts gets a
// cloud drawn where it went off, its shaders compile, it looks the same at any
// point in a match, its smoke never dims the burst, and the cloud's picture
// is freed when it goes.
import { test, expect, openGame, noPixels } from './fixtures.ts';

// Tiny: this checks what is drawn when, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('a flak shell bursts into a cloud that is drawn while it hangs and freed when it goes', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    const w = k.world!;
    const [s, t] = w.ships;
    const ab = s.cfg.primary!;
    const flak = ab.type === 'projectile' ? ab.flak! : null;
    type Part = { renderOrder: number; material: { type: string; uniforms?: { time?: { value: number } } } };
    const partsOf = (id: number) => (k.renderer.views.get(id) as unknown as { obj: { children: Part[] } } | undefined)?.obj.children ?? [];
    /** Fire a ring with the enemy well clear, step to just after the burst, and look at the clouds' views. */
    const volley = () => {
      t.x = s.x + 1500; t.y = s.y; // so every shell lasts its whole life
      s.energy = s.cfg.energy.max;
      w.useAbility(s, 'primary');
      for (let i = 0; i < 40 && !w.zones.length; i++) k.tick(1 / 60);
      k.tick(1 / 60);
      return w.zones.map((z) => ({ id: z.id, look: z.look, age: z.duration - z.t - (1 - k.stepShare) * w.dt, // (as drawn, between the last two steps)
        parts: partsOf(z.id).map((c) => ({ order: c.renderOrder, type: c.material.type, time: c.material.uniforms?.time?.value })) }));
    };
    // Only the frames that matter are drawn (software GL is slow on CI): the
    // clouds hang undrawn, then one drawn frame takes away what has gone.
    const clear = () => {
      k.setRendering(false);
      for (let i = 0; i < Math.ceil((flak!.duration + 0.3) * 60); i++) k.tick(1 / 60);
      k.setRendering(true);
      k.tick(1 / 60);
    };
    // A first volley well into the match, so anything built once (shaders, pools) already is.
    k.setRendering(false);
    for (let i = 0; i < 180; i++) k.tick(1 / 60);
    k.setRendering(true);
    volley();
    clear();
    const before = k.renderer.gl.info.memory.geometries;
    const clouds = volley();
    const ids = clouds.map((c) => c.id);
    clear();
    return {
      clouds, matchTime: w.time, particlesOrder: k.renderer.particles.renderOrder,
      after: w.zones.length, views: ids.filter((id) => k.renderer.views.has(id)).length,
      leaked: k.renderer.gl.info.memory.geometries - before,
    };
  });
  expect(seen.clouds.length, 'the whole ring burst').toBe(6);
  for (const c of seen.clouds) {
    expect(c.look).toBe('flak');
    expect(c.parts.map((p) => p.type), 'smoke and fire').toEqual(['ShaderMaterial', 'ShaderMaterial']);
    for (const p of c.parts) expect(p.time, 'posed by its own age, not the match clock').toBeCloseTo(c.age, 5);
    const smoke = Math.min(...c.parts.map((p) => p.order));
    expect(smoke, 'the smoke goes down before the sparks, so it never dims them').toBeLessThan(seen.particlesOrder);
  }
  expect(seen.matchTime).toBeGreaterThan(5);
  expect(seen.after, 'the clouds clear').toBe(0);
  expect(seen.views, 'and their views go with them').toBe(0);
  expect(seen.leaked, 'their shapes are freed').toBe(0);
  expect(errors, 'no errors drawing them').toEqual([]);
});

test('a flak shell is drawn at half the size it hits at', async ({ page }) => {
  await openGame(page);
  const shells = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    const w = k.world!;
    w.useAbility(w.ships[0], 'primary');
    k.tick(1 / 60);
    return w.projectiles.map((p) => ({
      hits: p.r,
      drawn: (k.renderer.views.get(p.id) as unknown as { obj: { scale: { x: number } } }).obj.scale.x,
    }));
  });
  expect(shells.length).toBe(6);
  for (const s of shells) expect(s).toEqual({ hits: 14, drawn: 7 });
});

test('a modded flak shell that looks like a mine is shrunk too, and a full-size shot gets a view of its own', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    const w = k.world!;
    const primary = w.ships[0].cfg.primary!;
    if (primary.type === 'projectile') primary.look = 'mine';
    w.useAbility(w.ships[0], 'primary');
    k.tick(1 / 60);
    const shell = w.projectiles[0];
    const drawn = () => (k.renderer.views.get(shell.id) as unknown as { obj: { scale: { x: number } } }).obj.scale.x;
    const small = drawn(), before = k.renderer.views.get(shell.id);
    // As after an online resync: the same id is now a shot that isn't a flak shell.
    shell.flak = null;
    w.loads++;
    k.renderer.render(w, 0);
    return { small, full: drawn(), rebuilt: k.renderer.views.get(shell.id) !== before };
  });
  // A mine throbs by 15% around its size: 7 for the shell, 14 for the full shot.
  expect(seen.small).toBeGreaterThan(5.9);
  expect(seen.small).toBeLessThan(8.1);
  expect(seen.full).toBeGreaterThan(11.8);
  expect(seen.rebuilt).toBe(true); // a mine resizes itself, so ask for the new view too
});
