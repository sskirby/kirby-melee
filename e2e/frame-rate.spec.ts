// Things that are smoothed for the eye must move by time passed, not by frames
// drawn, so the game looks the same on a 60 Hz and a 120 Hz display.
import { test, expect, openGame, noPixels } from './fixtures.ts';

// Tiny: only the scene's numbers are read, and software GL pays per pixel.
test.use({ viewport: { width: 320, height: 200 } });
test.beforeEach(({ page }) => noPixels(page));

test('a ship rolls into a turn, and a transforming hull changes shape, as far in the same time at 60 or 120 frames a second', async ({ page }) => {
  await openGame(page);
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee;
    const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
    const transformer = k.config.ships.find((s) => s.model.type === 'valkyrie')!;
    const run = (fps: number) => {
      k.startMatch({ ships: [transformer.id, k.config.ships.find((s) => s.id !== transformer.id)!.id], humans: [true, true], seed: 3 });
      const s = k.world!.ships[0];
      k.keys.player = (h: number) => (h === 0 ? { ...none, left: true } : none);
      k.setRendering(true);
      k.tick(1 / fps);
      s.mode = 1; // guardian shape, so the hull starts changing
      const view = k.renderer.views.get(s.id) as unknown as { bank: number; model: { body: unknown } };
      const turns = () => {
        const out: number[] = [];
        (view.model.body as unknown as { traverse(f: (o: { rotation: { y: number } }) => void): void }).traverse((o) => out.push(o.rotation.y));
        return out;
      };
      // A tenth of a second in, the hull is part-way through changing shape, which is where
      // a difference in speed shows. Its legs fold out: find how far any part has turned since.
      const before = turns();
      for (let i = 0; i < fps / 10; i++) k.tick(1 / fps);
      const swing = Math.max(...turns().map((y, i) => Math.abs(y - before[i])));
      // After half a second of steady turning the roll has settled.
      for (let i = 0; i < (fps * 4) / 10 - 1; i++) k.tick(1 / fps);
      return { bank: view.bank, swing };
    };
    return { at60: run(60), at120: run(120) };
  });
  expect(Math.abs(seen.at60.bank), 'the ship rolls at all').toBeGreaterThan(0.05);
  expect(seen.at120.bank / seen.at60.bank, 'roll').toBeCloseTo(1, 1);
  expect(seen.at60.swing, 'the hull has started changing shape').toBeGreaterThan(0.3);
  expect(seen.at60.swing, 'and has not finished').toBeLessThan(1);
  expect(seen.at120.swing / seen.at60.swing, 'shape change').toBeCloseTo(1, 1);
});

test('ships move evenly on a 90 Hz screen, and hold still while the game is paused', async ({ page }) => {
  await openGame(page);
  const { moves, paused, spots } = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 3 });
    k.setRendering(true);
    const s = k.world!.ships[0];
    Object.assign(s, { x: -1500, y: 1200, vx: 400, vy: 0 });
    for (let i = 0; i < 2; i++) k.tick(1 / 90); // (the first drawn frame has no step before it to go by)
    const at = () => k.renderer.views.get(s.id)!.obj.position.x;
    const moves: number[] = [];
    for (let i = 0; i < 30; i++) { const was = at(); k.tick(1 / 90); moves.push(at() - was); }
    const was = at();
    k.togglePause();
    for (let i = 0; i < 5; i++) k.tick(1 / 90);
    const paused = at() - was, spot = () => k.renderer.shipSpots(k.world!)[0].x, spots = [spot()];
    s.x += 200; // (not drawn there)
    spots.push(spot());
    return { moves, paused, spots };
  });
  // (One step more or less a frame would be 3.3 of these 4.4 units; the planet's pull changes the speed only a little.)
  expect(Math.max(...moves) - Math.min(...moves), moves.join()).toBeLessThan(0.5);
  expect(paused).toBe(0);
  expect(spots[1], 'the pause screen leaves clear where the ship is drawn').toBe(spots[0]);
});

/**
 * Everything that gives off sparks, smoke or arcs steadily: what keeps it going, called before every frame.
 * (These run in the page, from their source text.)
 */
const STREAMS: Record<string, (k: typeof window.kirbyMelee, first: boolean) => void> = {
  'engine exhaust': (k) => { k.world!.ships[0].thrusting = true; },
  'a shut-down ship\'s sparks': (k) => { k.world!.ships[0].status.shutdown = 1; },
  'ice dust off a frozen ship': (k) => { k.world!.ships[0].status.freeze = 1; },
  'matter falling into a gravity well': (k, first) => {
    if (first) k.world!.wells.push({ id: 9999, kind: 'well', owner: k.world!.ships[0], GM: 0, x: 900, y: 900, vx: 0, vy: 0, radius: 300, softening: 50, t: 0, duration: 99, color: '#ffffff', alive: true });
  },
  'a burning beam': (k) => {
    const burner = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'channel' && a.damagePerSecond > 0);
    k.world!.ships[0].channel = burner as NonNullable<typeof k.world>['ships'][0]['channel'];
  },
  'a ramming prow': (k) => {
    const ram = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'buff' && a.ramDamage)!;
    k.world!.ships[0].buff = { ab: ram as never, t: 9 };
  },
  'a jump spooling up': (k) => {
    const jump = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'teleport')! as { spoolTime: number };
    k.world!.ships[0].spool = { ab: jump as never, t: jump.spoolTime / 2 };
  },
  'wreckage trailing fire and smoke': (k, first) => {
    if (first) k.renderer.explosions.ship(0, 900, 100, '#ffffff', (k.renderer.views.get(k.world!.ships[0].id) as unknown as { model: { body: never } }).model.body);
  },
  'arcs of an EMP': (k, first) => { if (first) for (let i = 0; i < 10; i++) k.renderer.pulses.spawn(0, 900, 200, '#ffffff', 'emp'); },
};

test('exhaust, sparks and smoke come as thick at 60 as at 144 frames a second, and stop while the game is paused', async ({ page }) => {
  await openGame(page);
  // The scene is worked out in full, but not sent to the (software) GPU.
  await page.evaluate(() => { window.kirbyMelee.renderer.composer.render = () => {}; });
  for (const [name, keepGoing] of Object.entries(STREAMS)) {
    await test.step(name, async () => {
      const seen = await page.evaluate((source) => {
        const k = window.kirbyMelee, r = k.renderer;
        const keepGoing = new Function(`return ${source}`)() as (g: typeof k, first: boolean) => void;
        const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
        k.keys.player = () => none;
        k.setRendering(true);
        const run = (fps: number) => {
          k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
          k.tick(1 / fps);
          // Nothing else that sparks: no rocks to bump into, the other ship out of the way, and no simulation to undo what is set here.
          k.world!.asteroids.length = 0;
          k.world!.step = () => {};
          let made = 0;
          const count = <F extends (...a: never[]) => unknown>(f: F) => ((...a: Parameters<F>) => { made++; return f(...a); }) as F;
          const spark = r.pool.add, smoke = r.explosions.smoke.add, arc = r.pulses.arc;
          keepGoing(k, true);
          r.pool.add = count(r.pool.add.bind(r.pool));
          r.explosions.smoke.add = count(r.explosions.smoke.add.bind(r.explosions.smoke));
          r.pulses.arc = count(r.pulses.arc.bind(r.pulses));
          for (let i = 0; i < fps * 2; i++) { keepGoing(k, false); k.tick(1 / fps); }
          const flying = made;
          // Paused, and drawn 300 times more.
          keepGoing(k, true);
          k.tick(1 / fps);
          k.togglePause();
          made = 0;
          for (let i = 0; i < 300; i++) k.tick(1 / fps);
          const paused = made;
          k.togglePause();
          r.pool.add = spark; r.explosions.smoke.add = smoke; r.pulses.arc = arc;
          return { flying, paused };
        };
        return { at60: run(60), at144: run(144) };
      }, keepGoing.toString());
      expect(seen.at60.flying, 'it gives something off').toBeGreaterThan(10);
      expect(Math.abs(seen.at144.flying / seen.at60.flying - 1), `${seen.at60.flying} at 60, ${seen.at144.flying} at 144`).toBeLessThan(0.15);
      expect([seen.at60.paused, seen.at144.paused], 'while paused').toEqual([0, 0]);
    });
  }
});

/** Things that flicker or shimmer, set going in a running match. (These run in the page, from their source text.) */
const FLICKERING: Record<string, (k: typeof window.kirbyMelee) => void> = {
  'engine flames': (k) => { k.world!.ships[0].thrusting = true; },
  'a decoy\'s engine flames': (k) => { k.world!.useAbility(k.world!.ships[0], 'secondary'); },
  'the tip of a burning beam': (k) => {
    const burner = k.config.ships.flatMap((s) => [s.primary, s.secondary]).find((a) => a?.type === 'channel' && a.damagePerSecond > 0);
    k.world!.ships[0].channel = burner as NonNullable<typeof k.world>['ships'][0]['channel'];
  },
  'the glow where a beam hits': (k) => {
    k.world!.emit({ type: 'beam', x: 0, y: 900, angle: 0 as never, length: 300, color: '#ffffff', width: 6, duration: 1, owner: 1 });
  },
  'lightning in a psionic storm': (k) => {
    if (!k.world!.zones.length) k.world!.zones.push({ id: 9998, kind: 'zone', look: 'storm', owner: k.world!.ships[1], x: 900, y: 900, vx: 0, vy: 0, radius: 200, dps: 0, damage: 0, shredsShots: false, t: 9, duration: 9, acc: {}, hit: {}, color: '#ffffff', alive: true });
  },
};

test('nothing flickers in a paused picture', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => { window.kirbyMelee.renderer.composer.render = () => {}; });
  for (const [name, start] of Object.entries(FLICKERING)) {
    await test.step(name, async () => {
      const seen = await page.evaluate((source) => {
        const k = window.kirbyMelee, r = k.renderer;
        const none = { thrust: false, left: false, right: false, primary: false, secondary: false };
        k.keys.player = () => none;
        k.setRendering(true);
        k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
        k.tick(1 / 60);
        /** Every size, place, turn and opacity in the arena. */
        const look = () => {
          const out: number[] = [];
          r.root.traverse((o) => {
            const m = (o as unknown as { material?: { opacity?: number } }).material;
            out.push(...o.scale.toArray(), ...o.position.toArray(), o.rotation.x, o.rotation.y, o.rotation.z, Number(o.visible), m?.opacity ?? 1);
          });
          return out;
        };
        (new Function(`return ${source}`)() as (g: typeof k) => void)(k);
        for (let i = 0; i < 6; i++) k.tick(1 / 60);
        (new Function(`return ${source}`)() as (g: typeof k) => void)(k);
        // (Lightning strikes many times a second, but not every frame.)
        const storm = k.world!.zones.map((z) => r.views.get(z.id)!.obj);
        for (let i = 0; i < 300 && storm.some((s) => s.children.length < 2); i++) k.tick(1 / 60);
        if (storm.some((s) => s.children.length < 2)) throw new Error('no lightning struck');
        k.togglePause();
        k.tick(1 / 60);
        const first = look();
        const changed: number[] = [];
        for (let i = 0; i < 5; i++) { k.tick(1 / 60); const now = look(); changed.push(now.length === first.length ? now.filter((v, j) => v !== first[j]).length : -1); }
        k.togglePause();
        return { changed, state: k.state };
      }, start.toString());
      expect(seen).toEqual({ changed: [0, 0, 0, 0, 0], state: 'playing' });
    });
  }
});

test('a sky whose picture arrives while the game is paused still fades in', async ({ page }) => {
  await openGame(page);
  const shown = await page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    r.composer.render = () => {};
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 3 });
    k.setRendering(true);
    k.tick(1 / 60);
    k.togglePause();
    const sky = r.sky!, { material } = sky.picture;
    sky.fadeIns = [{ material, opacity: 0.8, t: 0 }];
    // What it hides, how bright it is, and how bright the stars that light it are.
    const look = () => [material.opacity, material.color.r, sky.clusterMaterial.uniforms.light.value as number];
    const out = [look()];
    for (let i = 0; i < 60; i++) { k.tick(1 / 60); if (i === 17) out.push(look()); }
    return [...out, look()];
  });
  const [, half, whole] = shown;
  for (const [i, full] of [0.8, 1, 1].entries()) {
    expect(half[i], 'half way through').toBeCloseTo(full / 2, 1);
    expect(whole[i]).toBeCloseTo(full, 5);
  }
  expect(shown[0][2], 'its stars are not there before it').toBe(0);
});
