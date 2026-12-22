// What a frame costs to draw, counted rather than timed (the test machines
// have no GPU): how often the arena and the sky are sent to it, and how much
// of the particle batches. Slow phones and laptops pay for each of these.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Tiny: this counts what is drawn, not how it looks, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });

/** Change the window's size, and wait until the game has seen it (the resize event comes a moment later). */
async function resizeTo(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.waitForFunction((aspect) => Math.abs(window.kirbyMelee.renderer.aspect - aspect) < 1e-6, width / height);
}

/** Play on until every sky cloud has come from the workers and faded in, and the picture of them is up to date. */
async function cloudsArrive(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, compose = r.composer.render;
    r.composer.render = () => {}; // these frames are not looked at, and drawing them holds up the workers
    k.tick(1 / 10);
    r.composer.render = compose;
    return r.nebulas.every((m) => m.visible) && !r.fadeIns.length && !r.skyStale && r.texturesPending === 0;
  }), { timeout: 40_000 }).toBe(true); // (seven textures from the workers, which every other test running is also keeping busy)
}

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
  await noPixels(page);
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
  await noPixels(page);
  await startFight(page);
  const calls = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl;
    // The ships either side of the left and right edge, a short way apart across it; the camera frames them there.
    const w = r.arena.width / 2;
    k.world!.ships.forEach((s, i) => { s.x = i ? w - 80 : -w + 80; s.y = 0; s.vx = s.vy = 0; s.thrusting = false; });
    r.pool.clear(); // (one batch draws the exhaust of both ships, so it is in view from every copy between them)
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
  await noPixels(page);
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

test('the sky clouds are blended into one picture, which looks the same as drawing each', async ({ page }) => {
  await startFight(page);
  // From the first frame the clouds are only ever in the picture, so they never jump from their own places into it.
  expect(await page.evaluate(() => { const r = window.kirbyMelee.renderer; return r.sky!.picture.visible && r.sky!.nebulas.every((m) => !m.layers.isEnabled(0)); })).toBe(true);
  // The clouds are made in workers and fade in over the next frames.
<<<<<<< HEAD
  await cloudsArrive(page);
=======
  await expect.poll(() => page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.tick(1 / 10);
    return r.sky!.nebulas.every((m) => m.visible) && !r.sky!.fadeIns.length && !r.sky!.stale;
  }), { timeout: 40_000 }).toBe(true); // (seven textures from the workers, which every other test running is also keeping busy)
>>>>>>> origin/main
  // Big enough to compare pictures.
  await resizeTo(page, 480, 300);
  const sky = await page.evaluate(async () => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl;
    // Only the sky, from the middle of the arena (where the picture is taken from), standing still.
    r.root.visible = false;
    k.world!.ships.forEach((s) => { s.x = s.y = 0; });
    r.updateCamera(k.world, 0, true);
    r.shake = 0;
    /** Draw a frame; return the sky's draw calls and the canvas's pixels. */
    const draw = async () => {
      gl.info.autoReset = false;
      let calls = 0;
      const render = gl.render.bind(gl);
      gl.render = (scene, camera) => { gl.info.reset(); render(scene, camera); if (scene === r.bgScene && camera === r.bgCamera) calls += gl.info.render.calls; };
      r.render(k.world, 0);
      gl.render = render;
      const copy = new OffscreenCanvas(r.canvas.width, r.canvas.height).getContext('2d')!;
      copy.drawImage(r.canvas, 0, 0);
      return { calls, pixels: copy.getImageData(0, 0, r.canvas.width, r.canvas.height).data };
    };
    const settled = await draw();
    // A frame in which the picture is taken again must look no different.
    r.sky!.stale = true;
    const baking = await draw();
    // What the picture replaces: every cloud drawn by itself.
    for (const m of r.sky!.nebulas) m.layers.set(0);
    r.sky!.picture.visible = false;
    r.sky!.bake = () => {};
    const each = await draw();
    const differ = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let sum = 0, max = 0;
      for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > max) max = d; }
      return { mean: sum / a.length, max };
    };
    let lit = 0;
    for (let i = 0; i < each.pixels.length; i += 4) if (each.pixels[i] + each.pixels[i + 1] + each.pixels[i + 2] > 120) lit++;
    return {
      calls: { baked: settled.calls, each: each.calls }, clouds: r.sky!.nebulas.length, height: r.sky!.target.height,
      litShare: lit / (each.pixels.length / 4), bakeFrame: differ(settled.pixels, baking.pixels), bakedVsEach: differ(settled.pixels, each.pixels),
    };
  });
  expect(sky.clouds).toBeGreaterThan(3);
  expect(sky.calls.each - sky.calls.baked, 'one picture is drawn in place of every cloud').toBe(sky.clouds - 1);
  expect(sky.height).toBe(512);
  expect(sky.litShare, 'there are clouds to compare').toBeGreaterThan(0.05);
  expect(sky.bakeFrame.max, 'the frame that takes the picture looks like any other').toBeLessThanOrEqual(1);
  expect(sky.bakedVsEach.mean, 'the picture matches the clouds drawn one by one').toBeLessThan(0.5);
  expect(sky.bakedVsEach.max).toBeLessThan(24);
});

test('the sky picture is taken again for a window of another shape or a reset GPU, and never for a window with no size', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const count = () => page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer as typeof k.renderer & { bakes?: number };
    if (r.bakes === undefined) {
      r.bakes = 0;
      const setSize = r.sky!.target.setSize.bind(r.sky!.target);
      r.sky!.target.setSize = (w, h) => { r.bakes!++; setSize(w, h); };
    }
    for (const f of r.sky!.fadeIns) f.t = 1; // (no fades in progress, which also retake it)
    r.render(k.world, 1 / 60);
    r.render(k.world, 1 / 60);
    const n = r.bakes;
    r.bakes = 0;
    return { n, aspect: r.sky!.bakedAspect, wide: r.sky!.picture.scale.x / r.sky!.picture.scale.y, size: [r.sky!.target.width, r.sky!.target.height] };
  });
  // Every cloud has arrived (each arrival retakes the picture too).
<<<<<<< HEAD
  await cloudsArrive(page);
=======
  await expect.poll(() => page.evaluate(() => { const k = window.kirbyMelee; k.tick(1 / 10); return k.renderer.sky!.nebulas.every((m) => m.visible); }), { timeout: 40_000 }).toBe(true);
>>>>>>> origin/main
  await count();
  expect((await count()).n, 'nothing changed: the picture is kept').toBe(0);

  await resizeTo(page, 200, 320);
  const tall = await count();
  expect(tall.n).toBe(1);
  expect(tall.aspect).toBeCloseTo(200 / 320, 5);
  expect(tall.wide, 'taller than wide now').toBeLessThan(1);

  // The GPU is reset (a phone does this to a tab left in the background): its picture is gone.
  await page.evaluate(() => window.kirbyMelee.renderer.canvas.dispatchEvent(new Event('webglcontextrestored')));
  expect((await count()).n).toBe(1);

  // A window with no height or no size at all has no shape to take a picture for.
  for (const aspect of [Infinity, NaN, 0]) {
    const none = await page.evaluate((aspect) => { const r = window.kirbyMelee.renderer; r.bgCamera.aspect = aspect; r.sky!.stale = true; r.sky!.bake(r.gl, r.bgScene, r.bgCamera); return [r.sky!.target.width, r.sky!.target.height]; }, aspect);
    expect(none, `aspect ${aspect}`).toEqual(tall.size);
  }
  // Nor does a frame drawn in one lose the camera once there is a window again.
  const height = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, { aspect } = r;
    for (const none of [Infinity, NaN, 0]) { r.aspect = none; r.updateCamera(k.world, 1 / 60); }
    r.aspect = aspect;
    r.updateCamera(k.world, 0, true);
    return r.view.h;
  });
  expect(height).toBeGreaterThan(0);
});

test('the canvas has no antialiasing of its own, and the slingshot ring is one shape', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const seen = await page.evaluate(() => {
    const r = window.kirbyMelee.renderer;
    return { antialias: r.gl.getContext().getContextAttributes()!.antialias, ring: r.centralBody!.slingRing?.type, parts: r.centralBody!.slingRing?.children.length };
  });
  expect(seen).toEqual({ antialias: false, ring: 'Mesh', parts: 0 });
});

test('after a real reset of the GPU the sky and the ships are as bright as before', async ({ page }) => {
  await startFight(page);
<<<<<<< HEAD
  await cloudsArrive(page);
=======
  await expect.poll(() => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.tick(1 / 10);
    return k.renderer.sky!.nebulas.every((m) => m.visible) && !k.renderer.sky!.fadeIns.length && k.renderer.texturesPending === 0;
  }), { timeout: 40_000 }).toBe(true);
>>>>>>> origin/main
  /** How bright the middle of a ship is, and the picture with nothing in it but what it is cleared to. */
  const look = () => page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, s = k.world!.ships[1];
    k.world!.ships.forEach((s, i) => { s.x = i ? 0 : 160; s.y = 700; s.vx = s.vy = 0; s.angle = 0 as typeof s.angle; });
    r.updateCamera(k.world, 0, true);
    r.shake = 0;
    const draw = () => {
      r.render(k.world, 0);
      const copy = new OffscreenCanvas(r.canvas.width, r.canvas.height).getContext('2d')!;
      copy.drawImage(r.canvas, 0, 0);
      return copy;
    };
    const mean = (d: Uint8ClampedArray) => { const sum = [0, 0, 0]; d.forEach((v, i) => { if (i % 4 < 3) sum[i % 4] += v; }); return sum.map((v) => v / (d.length / 4)); };
    const spot = r.shipSpots(k.world!)[1], scale = r.canvas.width / innerWidth, half = Math.max(4, Math.round((spot.r * scale) / 3));
    const ship = mean(draw().getImageData(Math.round(spot.x * scale) - half, Math.round(spot.y * scale) - half, 2 * half, 2 * half).data);
    r.scene.visible = r.bgScene.visible = false;
    const empty = mean(draw().getImageData(0, 0, r.canvas.width, r.canvas.height).data);
    r.scene.visible = r.bgScene.visible = true;
    return { ship: ship[0] + ship[1] + ship[2], empty, id: s.id };
  });
  /** How many shaders each of a few matches in a row builds. */
  const built = (matches: number) => page.evaluate(async (matches) => {
    const k = window.kirbyMelee, gl = k.renderer.gl.getContext();
    let n = 0;
    const link = gl.linkProgram;
    gl.linkProgram = (p) => { n++; link.call(gl, p); };
    const counts: number[] = [];
    for (let match = 0; match < matches; match++) {
      k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
      for (let i = 0; i < 3; i++) { k.tick(1 / 60); await new Promise((done) => setTimeout(done, 50)); }
      counts.push(n);
      n = 0;
    }
    gl.linkProgram = link;
    return counts;
  }, matches);
  expect((await built(2))[1], 'shaders built for a match just like the last').toBe(0);
  const before = await look();
  expect(before.ship, 'the ship is lit').toBeGreaterThan(20);
  expect(before.empty[2], 'deep blue').toBeGreaterThan(0);
  await page.evaluate(async () => {
    const { canvas, gl } = window.kirbyMelee.renderer;
    const event = (name: string) => new Promise((done) => canvas.addEventListener(name, done, { once: true }));
    const ext = gl.getContext().getExtension('WEBGL_lose_context')!;
    const lost = event('webglcontextlost');
    ext.loseContext();
    await lost;
    await new Promise((done) => setTimeout(done)); // (it can't be asked back until the event has been dealt with)
    const back = event('webglcontextrestored');
    ext.restoreContext();
    await back;
  });
  // (New shaders are built in the background, and what needs them waits out of sight.)
  await expect.poll(async () => { const now = await look(); return Math.abs(now.ship / before.ship - 1); }, { timeout: 40_000 }).toBeLessThan(0.05);
  const after = await look();
  after.empty.forEach((v, i) => expect(v).toBeCloseTo(before.empty[i], 0));

  // A match freed from here on leaves its shaders for the next, as before the reset.
  expect((await built(3)).slice(1), 'after the reset').toEqual([0, 0]);
});

test('the arena is drawn at the screen\'s own sharpness when that changes, with or without a resize', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const cdp = await page.context().newCDPSession(page);
  const size = () => page.evaluate(() => {
    const r = window.kirbyMelee.renderer;
    return { canvas: r.canvas.width / innerWidth, composer: r.composer.renderTarget1.width / innerWidth, stars: r.sky!.starMaterial.uniforms.pixelRatio.value as number };
  });
  expect(await size()).toEqual({ canvas: 1, composer: 1, stars: 1 });
  const change = async (density: number, width: number, how: string) => {
    // (The window narrows a little each time, or this emulated screen tells the page nothing at all.)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 200, deviceScaleFactor: density, mobile: false });
    await expect.poll(size, { message: `${density} pixels a CSS pixel, ${how}` }).toEqual({ canvas: density, composer: density, stars: density });
  };
  // Zooming the browser resizes the page.
  await page.evaluate(() => { const r = window.kirbyMelee.renderer; r.densityChange?.removeEventListener('change', r.onResize); });
  await change(2, 318, 'told by the resize alone');
  // Another screen may not: then only the change of density tells it, each time.
  await page.evaluate(() => window.removeEventListener('resize', window.kirbyMelee.renderer.onResize));
  for (const [i, density] of [1.5, 1, 2].entries()) await change(density, 316 - 2 * i, 'told by the density alone');
  // The next match's sky starts out right.
  expect(await page.evaluate(() => {
    const k = window.kirbyMelee, last = k.renderer.sky;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 77 });
    k.tick(1 / 60);
    return k.renderer.sky !== last;
  }), 'a new sky').toBe(true);
  expect(await size()).toEqual({ canvas: 2, composer: 2, stars: 2 });
});

test('a renderer that has handed its canvas to the next one no longer follows the screen\'s sharpness', async ({ page }) => {
  await noPixels(page);
  await startFight(page);
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, old = k.renderer;
    // (What an online match with the host's own settings does.)
    k.useGameConfig({ ...k.config, game: structuredClone(k.config.game) });
    if (k.renderer === old) throw new Error('the renderer was not replaced');
    const w = window as unknown as { oldResizes: number };
    w.oldResizes = 0;
    const resize = old.resize.bind(old);
    old.resize = () => { w.oldResizes++; resize(); };
  });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 318, height: 200, deviceScaleFactor: 2, mobile: false });
  await expect.poll(() => page.evaluate(() => window.kirbyMelee.renderer.canvas.width / innerWidth)).toBe(2);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  expect(await page.evaluate(() => (window as unknown as { oldResizes: number }).oldResizes)).toBe(0);
});
