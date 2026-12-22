// Asteroid looks in the real renderer (src/views/asteroid.ts).
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { AsteroidView } from '../src/views/asteroid.ts';
import type { SolidMesh } from '../src/views/view.ts';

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
    const view = k.renderer.views.get(rock.id) as AsteroidView;
    return { drawn: view.obj.scale.x / view.stretch.x, want: rock.r * (0.85 + 0.15 * health) * (rock.presence ?? 1), presence: rock.presence ?? 1 };
  });
  expect(seen.presence).toBeLessThan(0.5);
  expect(seen.drawn).toBeCloseTo(seen.want, 6);
});

test('a rock glows as it is worn down, and breaks into pieces of its own kind', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 2 });
    k.setRendering(true);
    k.tick(1 / 60);
    const world = k.world!;
    const view = (id: number) => r.views.get(id) as AsteroidView;
    const heat = (id: number) => view(id).obj.material.emissiveIntensity;
    const rocks = world.asteroids.filter((a) => a.r >= world.game.asteroids.splitMinRadius);
    const worn = rocks[0], whole = heat(worn.id);
    world.damageAsteroid(worn, worn.hp - 1);
    for (let i = 0; i < 30; i++) k.tick(1 / 60); // the flash of the hit dies away
    const nearlyGone = heat(worn.id);
    const broken = rocks.map((rock) => {
      const { kind, color } = view(rock.id), before = new Set(world.asteroids.map((a) => a.id));
      world.damageAsteroid(rock, rock.hp);
      const chunksBefore = r.rockChunks.pool.live;
      k.tick(1 / 60);
      const pieces = world.asteroids.filter((a) => !before.has(a.id) && a.presence === undefined).map((a) => view(a.id));
      return { pieces: pieces.length, alike: pieces.every((p) => p.kind === kind && p.color.equals(color)), chunks: r.rockChunks.pool.live > chunksBefore, shown: r.rockChunks.batch!.visible };
    });
    for (let i = 0; i < 180; i++) k.tick(1 / 60);
    return { whole, nearlyGone, broken, chunksLeft: r.rockChunks.batch!.visible, remembered: r.rockPieces.size };
  });
  expect(seen.whole).toBe(0);
  expect(seen.nearlyGone).toBeGreaterThan(0.3);
  expect(seen.broken.length).toBeGreaterThan(3);
  for (const b of seen.broken) expect(b).toEqual({ pieces: 2, alike: true, chunks: true, shown: true });
  expect(seen.chunksLeft, 'the loose chunks crumble away').toBe(false);
  expect(seen.remembered).toBe(0);
});

test('pieces look like the rock they came from however long the frame, and one gone before it is drawn bursts like it too', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 2 });
    const world = k.world!;
    k.setRendering(true);
    k.tick(1 / 60);
    const rocks = world.asteroids.filter((a) => a.r >= world.game.asteroids.splitMinRadius).slice(0, 5);
    // All in a heap, flying fast, and broken together.
    rocks.forEach((a, i) => Object.assign(a, { x: -1500 + i * 20, y: 700, vx: 900, vy: 0 }));
    r.render(world, 0);
    const looks = rocks.map((a) => r.views.get(a.id) as AsteroidView).map((v) => ({ kind: v.kind, color: v.color.getHex() }));
    const pieces = rocks.map((rock) => {
      const next = world.nextId;
      world.damageAsteroid(rock, 99);
      return world.asteroids.filter((a) => a.id >= next);
    });
    const [gone] = pieces[0].splice(0, 1);
    world.damageAsteroid(gone, 99);
    for (const p of pieces.flat()) p.x += 400; // a long time without a frame
    r.render(world, 0);
    const like = pieces.map((ps, i) => ps.every((p) => { const v = r.views.get(p.id) as AsteroidView; return v.kind === looks[i].kind && v.color.getHex() === looks[i].color; }));
    const chunks = r.rockChunks.pool.items.slice(0, r.rockChunks.pool.live);
    const drift = chunks.reduce((sum, c) => sum + c.vx, 0) / chunks.length;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 2 });
    return { like, kinds: new Set(looks.map((l) => l.kind)).size, bursts: chunks.length / 14, drift, afterReset: r.rockChunks.pool.live, bakedLight: !!(r.rockChunks.batch!.material as SolidMesh['material']).normalMap };
  });
  expect(seen.kinds, 'the rocks were of different kinds').toBeGreaterThan(1);
  expect(seen.like).toEqual([true, true, true, true, true]);
  expect(seen.bursts).toBe(6);
  expect(seen.drift, 'chunks carry on the way the rock was going, the undrawn piece\'s too').toBeGreaterThan(850);
  // (three.js lights a batch with such a map as if none of its copies were turned.)
  expect(seen.bakedLight, 'chunks have no object-space normal map').toBe(false);
  expect(seen.afterReset, 'a new match starts clear').toBe(0);
});

test('only rocks burst into rock: a drone does not', async ({ page }) => {
  await openGame(page);
  const live = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.startMatch({ ships: ['bastion_carrier', 'red_marlin'], humans: [true, true], seed: 2 });
    k.setRendering(true);
    k.tick(1 / 60);
    const sparks = r.pool.live;
    k.world!.emit({ type: 'explosion', x: 0, y: 700, size: 20, color: '#88aaff', debris: true, what: 'drone' });
    r.render(k.world, 0);
    return { chunks: r.rockChunks.pool.live, sparks: r.pool.live - sparks };
  });
  expect(live.chunks).toBe(0);
  expect(live.sparks).toBeGreaterThan(20);
});

test('the pictures of every rock are on the GPU before a fight needs them, made after the sky', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as Window & { jobs?: string[] }, post = Worker.prototype.postMessage as (this: Worker, message: unknown) => void;
    w.jobs = [];
    Worker.prototype.postMessage = function (message: { job?: { kind: string } }) { if (message.job) w.jobs!.push(message.job.kind); post.call(this, message); };
  });
  await openGame(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(true); k.tick(1 / 60); });
  await page.waitForFunction(() => window.kirbyMelee.renderer.texturesPending === 0, null, { timeout: 40_000 });
  const sent = await page.evaluate(() => {
    const { gl, rocks } = window.kirbyMelee.renderer;
    return rocks!.flatMap((rock) => [rock.map, rock.normal, rock.finish, rock.heat].map((t) => (gl.properties.get(t) as { __version?: number }).__version === t.version));
  });
  expect(sent.length).toBe(36);
  expect(sent.every(Boolean)).toBe(true);
  // The sky and the central body are what the menu shows first, so the workers get those before the rocks.
  const jobs = await page.evaluate(() => (window as Window & { jobs?: string[] }).jobs!);
  expect(jobs.filter((kind) => kind === 'rock').length).toBe(9);
  expect(jobs.indexOf('rock')).toBeGreaterThan(jobs.lastIndexOf('sky'));
  expect(jobs.lastIndexOf('sky')).toBeGreaterThan(-1);
});
