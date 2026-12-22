// Crew and energy gauges: thin arcs just outside each ship's player ring (src/views/ship.ts).
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';

// Small: these tests read a few pixels and draw calls, and software GL pays per pixel.
test.use({ viewport: { width: 640, height: 400 } });

type Uniforms = Record<string, { value: number }>;
type GaugeView = { obj: { rotation: { z: number } }; model: { ring?: { material: { opacity: number } }; gauges?: { mesh: { visible: boolean; rotation: { z: number }; material: { uniforms: Uniforms } } } } };

/** Two ships sitting still near the middle of the arena, the camera on them, drawn once. */
async function startStill(page: Page): Promise<void> {
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
    k.setRendering(true);
    k.tick(1 / 60);
    k.world!.ships.forEach((s, i) => { s.x = i ? 250 : -250; s.y = 200; s.vx = s.vy = 0; s.angle = (i ? 2 : -1) as typeof s.angle; });
    k.renderer.shake = 0;
    k.renderer.updateCamera(k.world, 0, true);
    k.renderer.render(k.world, 0);
  });
}

test('the gauges show each ship\'s crew and energy, and a cloaked ship\'s are no brighter than its ring', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startStill(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, s = k.world!.ships[0];
    const view = k.renderer.views.get(s.id) as unknown as GaugeView;
    const u = view.model.gauges!.mesh.material.uniforms;
    const read = () => ({ crew: u.crew.value, energy: u.energy.value, opacity: u.opacity.value });
    const full = read();
    s.crew = s.cfg.crew / 2; s.energy = s.cfg.energy.max / 4;
    k.renderer.render(k.world, 1 / 60);
    const hurt = read();
    s.cloak = 1;
    const cloaked = [];
    for (let i = 0; i < 20; i++) {
      k.renderer.render(k.world, 1 / 60);
      cloaked.push({ gauge: u.fillOpacity.value * u.opacity.value, ring: view.model.ring!.material.opacity });
    }
    return { full, hurt, cloaked };
  });
  expect(seen.full).toEqual({ crew: 1, energy: 1, opacity: 1 });
  expect(seen.hurt).toEqual({ crew: 0.5, energy: 0.25, opacity: 1 });
  for (const c of seen.cloaked) expect(c.gauge).toBeLessThanOrEqual(c.ring + 1e-6);
});

test('crew lights the left of the ring and energy the right, from the bottom up, whichever way the ship faces', async ({ page }) => {
  // Big enough that the thin gauges are more than a pixel wide.
  await page.setViewportSize({ width: 1280, height: 800 });
  await openGame(page);
  await startStill(page);
  const lit = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, w = k.world!;
    const canvas = r.gl.domElement, W = canvas.width, H = canvas.height, halfH = r.view.h / 2;
    const pad = document.createElement('canvas'); pad.width = W; pad.height = H;
    const ctx = pad.getContext('2d', { willReadFrequently: true })!;
    // What colour the gauge circle of each ship has at these angles (degrees round from the bottom, clockwise on screen, so 90 is the left).
    const sample = (crew: number, energy: number, at: number[]) => {
      for (const s of w.ships) { s.crew = crew * s.cfg.crew; s.energy = energy * s.cfg.energy.max; }
      r.render(w, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(canvas, 0, 0); // read in the same task as the draw, before the browser clears it
      return w.ships.map((s) => {
        const mesh = (r.views.get(s.id) as unknown as { model: { gauges: { mesh: { geometry: { parameters: { innerRadius: number; outerRadius: number } }; matrixWorld: { elements: number[] } } } } }).model.gauges.mesh;
        const { innerRadius, outerRadius } = mesh.geometry.parameters;
        // The gauge's height above the arena brings it nearer the camera, so it looks bigger and further out.
        const e = mesh.matrixWorld.elements, near = r.camera.position.z / (r.camera.position.z - e[14]);
        const cx = (near * w.arena.dx(r.view, s) / (halfH * r.aspect) + 1) / 2 * W, cy = (1 - near * w.arena.dy(r.view, s) / halfH) / 2 * H;
        // The middle of the gauge's band, from its shape and the ship model's scale.
        const radius = near * ((innerRadius + outerRadius) / 2) * Math.hypot(e[0], e[1], e[2]) / halfH * H / 2;
        return at.map((deg) => {
          const a = (deg * Math.PI) / 180;
          const d = ctx.getImageData(Math.round(cx - Math.sin(a) * radius) - 1, Math.round(cy + Math.cos(a) * radius) - 1, 3, 3).data;
          // The brightest of the 3x3 pixels: the band is only a pixel or so wide.
          let red = 0, g = 0, b = 0;
          for (let i = 0; i < d.length; i += 4) { red = Math.max(red, d[i]); g = Math.max(g, d[i + 1]); b = Math.max(b, d[i + 2]); }
          return { red, g, b };
        });
      });
    };
    const at = [45, 90, 135, 225, 270, 315]; // lower left, left, upper left, upper right, right, lower right
    const lit = { none: sample(0, 0, at), crew: sample(1, 0, at), energy: sample(0, 1, at), someCrew: sample(0.3, 0, at) };
    for (const s of w.ships) w.emit({ type: 'refused', id: s.id, slot: 'primary' });
    return { ...lit, refused: sample(0, 0, at) };
  });
  for (let ship = 0; ship < 2; ship++) {
    const none = lit.none[ship], more = (k: 'crew' | 'energy' | 'someCrew', i: number) => ({ g: lit[k][ship][i].g - none[i].g, b: lit[k][ship][i].b - none[i].b });
    // Full crew lights the whole left half green and nothing on the right.
    for (const i of [0, 1, 2]) expect(more('crew', i).g, `ship ${ship}: crew lights the left (${i})`).toBeGreaterThan(40);
    for (const i of [3, 4, 5]) expect(more('crew', i).g, `ship ${ship}: crew leaves the right dark (${i})`).toBeLessThan(10);
    // Full energy lights the right half blue and nothing on the left.
    for (const i of [3, 4, 5]) expect(more('energy', i).b, `ship ${ship}: energy lights the right (${i})`).toBeGreaterThan(40);
    for (const i of [0, 1, 2]) expect(more('energy', i).b, `ship ${ship}: energy leaves the left dark (${i})`).toBeLessThan(10);
    // An ability refused for want of energy turns the whole energy side red.
    const redder = (i: number) => lit.refused[ship][i].red - none[i].red;
    for (const i of [3, 4, 5]) expect(redder(i), `ship ${ship}: refused turns the right red (${i})`).toBeGreaterThan(20);
    for (const i of [0, 1, 2]) expect(redder(i), `ship ${ship}: but not the left (${i})`).toBeLessThan(10);
    // A little crew lights only the bottom of the left side.
    expect(more('someCrew', 0).g, `ship ${ship}: a little crew lights the lower left`).toBeGreaterThan(40);
    expect(more('someCrew', 2).g, `ship ${ship}: but not the upper left`).toBeLessThan(10);
  }
});

test('each ship\'s gauges are one draw call a frame', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startStill(page);
  const draws = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer, gl = r.gl as unknown as { renderBufferDirect: (...a: unknown[]) => void };
    const gauges = k.world!.ships.map((s) => (r.views.get(s.id) as unknown as GaugeView).model.gauges!.mesh);
    const counts = gauges.map(() => 0);
    const draw = gl.renderBufferDirect.bind(gl);
    // Every draw call three.js makes goes through here, with the object it draws.
    gl.renderBufferDirect = (...a: unknown[]) => { const i = gauges.indexOf(a[4] as never); if (i >= 0) counts[i]++; draw(...a); };
    for (let i = 0; i < 5; i++) r.render(k.world, 0); // a few frames, so no shader is still being built
    counts.fill(0);
    r.render(k.world, 0);
    gl.renderBufferDirect = draw;
    return counts;
  });
  expect(draws).toEqual([1, 1]);
});

test('the gauges are half as thick as the player ring, the same for every ship', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startStill(page);
  const widths = await page.evaluate(() => {
    const k = window.kirbyMelee;
    type Band = { geometry: { parameters: { innerRadius: number; outerRadius: number } } };
    const width = (m: Band) => m.geometry.parameters.outerRadius - m.geometry.parameters.innerRadius;
    return k.world!.ships.map((s) => {
      const model = (k.renderer.views.get(s.id) as unknown as { model: { ring: Band; gauges: { mesh: Band } } }).model;
      return { ring: width(model.ring) * s.r, gauge: width(model.gauges.mesh) * s.r };
    });
  });
  for (const w of widths) expect(w.gauge).toBeCloseTo(w.ring / 2, 6);
  expect(widths[0].gauge).toBeCloseTo(widths[1].gauge, 6);
});

test('render.showShipGauges false leaves them out', async ({ page }) => {
  await noPixels(page);
  await openGame(page, { tweaks: { 'config/game.json': { render: { showShipGauges: false } } } });
  await startStill(page);
  const gauges = await page.evaluate(() => {
    const k = window.kirbyMelee;
    return k.world!.ships.map((s) => !!(k.renderer.views.get(s.id) as unknown as GaugeView).model.gauges);
  });
  expect(gauges).toEqual([false, false]);
});

test('pressing an ability without the energy blinks the energy arc of a ship flown here, not the computer\'s', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, false], seed: 5 });
    k.tick(1 / 60);
    const w = k.world!;
    const refused = () => w.ships.map((s) => (k.renderer.views.get(s.id) as unknown as GaugeView).model.gauges!.mesh.material.uniforms.refused.value);
    const press = () => { for (const s of w.ships) { s.energy = 0; w.emit({ type: 'refused', id: s.id, slot: 'primary' }); } k.renderer.render(w, 1 / 60); };
    const before = refused();
    press();
    const after = refused();
    for (let i = 0; i < 40; i++) k.renderer.render(w, 1 / 60);
    return { before, after, later: refused() };
  });
  expect(seen.before).toEqual([0, 0]);
  expect(seen.after[0]).toBeGreaterThan(0.9);
  expect(seen.after[1]).toBe(0);
  expect(seen.later).toEqual([0, 0]);
});
