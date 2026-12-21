// What a frame costs to draw, counted rather than timed (the test machines
// have no GPU): how often the arena and the sky are sent to it, and how much
// of the particle batches. Slow phones and laptops pay for each of these.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Tiny: this counts what is drawn, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

/** Start a duel between two computer pilots and draw its first frame. */
async function startFight(page: Page): Promise<void> {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
  });
}

test('copies of the arena that are out of view cost no draw calls, even with sparks flying', async ({ page }) => {
  await startFight(page);
  const passes = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl;
    // Both ships near the middle, so the camera is there and zoomed in: only the middle copy is in view.
    k.world!.ships.forEach((s, i) => { s.x = i ? 150 : -150; s.y = 200; s.vx = s.vy = 0; });
    r.updateCamera(k.world, 0, true);
    k.setManual(true);
    // Every kind of particle, where the ships are.
    r.spawnParticles(0, 200, 50, '#ffffff', 10, 5);
    r.explosions.sparkBurst(0, 200, 50, 10, 0, 0);
    r.explosions.smokeAt(0, 200, 0, 0);
    r.render(k.world, 1 / 60);
    gl.info.autoReset = false;
    const out: { middle: boolean; calls: number }[] = [];
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => {
      gl.info.reset();
      render(scene, camera);
      if (scene === r.scene) out.push({ middle: Math.abs(camera.position.x - r.view.x) < r.arena.width / 2 && Math.abs(camera.position.y - r.view.y) < r.arena.height / 2, calls: gl.info.render.calls });
    };
    r.render(k.world, 1 / 60);
    gl.render = render;
    return { out, live: [r.pool.live, r.explosions.sparks.live, r.explosions.smoke.live], moved: r.root.position.toArray() };
  });
  for (const n of passes.live) expect(n, 'particles, sparks and smoke are alive').toBeGreaterThan(0);
  const middle = passes.out.filter((p) => p.middle), others = passes.out.filter((p) => !p.middle);
  expect(middle.length).toBe(1);
  expect(middle[0].calls, 'the copy in view is drawn').toBeGreaterThan(20);
  expect(others.length, 'copies near the view are still looked at, for what reaches in from them').toBeGreaterThan(0);
  expect(others.map((p) => p.calls), 'and nothing in them is sent to the GPU').toEqual(others.map(() => 0));
  expect(passes.moved, 'the world stays where it is while its copies are drawn').toEqual([0, 0, 0]);
});

test('a ship wrapping across the edge still shows on both sides', async ({ page }) => {
  await startFight(page);
  const calls = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl;
    // The ships either side of the left and right edge, a short way apart across it; the camera frames them there.
    const w = r.arena.width / 2;
    k.world!.ships.forEach((s, i) => { s.x = i ? w - 80 : -w + 80; s.y = 0; s.vx = s.vy = 0; });
    r.updateCamera(k.world, 0, true);
    r.render(k.world, 1 / 60);
    gl.info.autoReset = false;
    const out: number[] = [];
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => { gl.info.reset(); render(scene, camera); if (scene === r.scene) out.push(gl.info.render.calls); };
    r.render(k.world, 1 / 60);
    gl.render = render;
    return out.filter((n) => n > 0);
  });
  expect(calls.length, 'two copies of the arena have something in view').toBe(2);
});

test('only the live particles are drawn and sent to the GPU', async ({ page }) => {
  await startFight(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.setManual(true);
    r.reset();
    r.render(null, 1 / 60);
    const idle = { visible: r.particles.visible, sparks: r.explosions.sparkLines.visible, smoke: r.explosions.smokePoints.visible };
    r.spawnParticles(100, 100, 30, '#ffffff', 10, 5);
    r.explosions.sparkBurst(100, 100, 20, 10, 0, 0);
    r.render(null, 1 / 60); // (the first drawn frame makes the GPU's buffers, whole)
    // How many numbers each upload to the GPU carries, over one more frame.
    const ctx = r.gl.getContext() as WebGL2RenderingContext;
    const sent: number[] = [];
    const upload = ctx.bufferSubData;
    ctx.bufferSubData = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      sent.push((args[4] as number | undefined) ?? (args[2] as Float32Array).length);
      (upload as (...a: unknown[]) => void).apply(this, args);
    } as typeof ctx.bufferSubData;
    r.render(null, 1 / 60);
    ctx.bufferSubData = upload;
    return { idle, particles: r.particles.geometry.drawRange.count, sparks: r.explosions.sparkLines.geometry.drawRange.count, sent, places: r.pool.items.length };
  });
  expect(seen.idle, 'with nothing alive the batches are not drawn at all').toEqual({ visible: false, sparks: false, smoke: false });
  expect(seen.places, 'out of thousands of places').toBeGreaterThan(1000);
  expect(seen.particles).toBe(30);
  expect(seen.sparks, 'a spark is a line: two points').toBe(40);
  // 30 particles: 3 numbers each for where and 3 for colour. 20 sparks: two points each.
  expect(seen.sent.sort((a, b) => a - b)).toEqual([90, 90, 120, 120]);
});

test('the sky clouds are blended into one picture once they have arrived', async ({ page }) => {
  await startFight(page);
  // The clouds are made in workers and fade in over the next frames.
  await expect.poll(() => page.evaluate(() => { const k = window.kirbyMelee; k.tick(1 / 10); return k.renderer.sky.visible; })).toBe(true);
  const sky = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl;
    const count = () => {
      gl.info.autoReset = false;
      let calls = 0;
      const render = gl.render.bind(gl);
      gl.render = (scene, camera) => { gl.info.reset(); render(scene, camera); if (scene === r.bgScene) calls += gl.info.render.calls; };
      r.render(k.world, 1 / 60);
      gl.render = render;
      return calls;
    };
    const baked = count();
    const clouds = r.nebulas.filter((m) => m.visible).length;
    // What it replaces: every cloud drawn by itself each frame.
    for (const m of r.nebulas) m.layers.enable(0);
    r.sky.visible = false;
    r.skyAspect = r.aspect; // (keep it from baking again while we count)
    const unbaked = count();
    return { baked, unbaked, clouds, size: [r.skyTarget.width, r.skyTarget.height] };
  });
  expect(sky.clouds).toBeGreaterThan(3);
  expect(sky.unbaked - sky.baked, 'one picture is drawn in place of every cloud').toBe(sky.clouds - 1);
  expect(sky.size[1]).toBe(512);

  // A window of another shape gets a picture that covers it.
  await page.setViewportSize({ width: 200, height: 320 });
  const again = await page.evaluate(() => { const k = window.kirbyMelee, r = k.renderer; r.render(k.world, 1 / 60); return { aspect: r.skyAspect, width: r.skyTarget.width, wide: r.sky.scale.x / r.sky.scale.y }; });
  expect(again.aspect).toBeCloseTo(200 / 320, 5);
  expect(again.wide, 'taller than wide now').toBeLessThan(1);
});

test('the canvas has no antialiasing of its own, and the slingshot ring is one shape', async ({ page }) => {
  await startFight(page);
  const seen = await page.evaluate(() => {
    const r = window.kirbyMelee.renderer;
    return { antialias: r.gl.getContext().getContextAttributes()!.antialias, ring: r.slingRing?.type, parts: r.slingRing?.children.length };
  });
  expect(seen).toEqual({ antialias: false, ring: 'Mesh', parts: 0 });
});
