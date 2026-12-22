// Sounds are synthesized from config/sound.json (src/audio.ts). These render every
// recipe offline and play them live, so a broken recipe or synth change fails here.
import { test, expect, openGame } from './fixtures.ts';

test('every recipe renders: audible, finite and without clipping', async ({ page }) => {
  await openGame(page);
  const levels = await page.evaluate(async () => {
    const s = window.kirbyMelee.sound;
    const out: Record<string, { peak: number; finite: boolean }> = {};
    for (const name of Object.keys(s.cfg.sounds)) {
      const buf = await s.render(name, { seconds: 0.5, time: 0.5 });
      let peak = 0, finite = true;
      for (let ch = 0; ch < buf.numberOfChannels; ch++) {
        for (const v of buf.getChannelData(ch)) { if (!Number.isFinite(v)) finite = false; else peak = Math.max(peak, Math.abs(v)); }
      }
      out[name] = { peak, finite };
    }
    return out;
  });
  expect(Object.keys(levels).length).toBeGreaterThan(40);
  for (const [name, { peak, finite }] of Object.entries(levels)) {
    expect(finite, `${name} has NaN or Infinity samples`).toBe(true);
    expect(peak, `${name} is silent`).toBeGreaterThan(0.002);
    expect(peak, `${name} clips`).toBeLessThan(1);
  }
});

test('every sound plays live and held loops start and stop', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift'); // browsers only start audio after a key press or click
  await page.waitForFunction(() => window.kirbyMelee.sound.ready);
  const result = await page.evaluate(() => {
    const k = window.kirbyMelee;
    const s = k.sound;
    if (s.muted) s.toggleMute();
    const ship = k.world!.ships[0];
    // Every hit at full volume: no divide by zero.
    const cfg = s.cfg;
    s.cfg = { ...cfg, hitMaxVolumeDamage: 0, hitMinVolume: 1 };
    s.onEvent({ type: 'hit', id: ship.id, amount: 0, by: { look: 'bolt', kinetic: false } } as unknown as Parameters<typeof s.onEvent>[0], k.world!);
    s.cfg = cfg;
    for (const name of Object.keys(s.cfg.sounds)) if (!s.cfg.sounds[name].loop) s.play(name, 100, { time: 0.3 });
    for (const ev of ['thrust', 'tractor', 'channelBeam', 'lightWall']) s.loop(ev, ship);
    const running = s.loops.size;
    s.reset();
    return { running, after: s.loops.size };
  });
  expect(result).toEqual({ running: 4, after: 0 });
});

test('sweep, resonate, ring, crush, filter wobble and vary all render, and vary changes each play', async ({ page }) => {
  await openGame(page);
  const result = await page.evaluate(async () => {
    const Sound = window.kirbyMelee.sound.constructor as new (cfg: object) => typeof window.kirbyMelee.sound;
    const recipe = { reverb: 0, vary: { pitch: 0.1, filter: 0.1, volume: 0.1 }, layers: [
      { wave: 'sawtooth', freq: [1800, 120], sweep: 0.04, duration: 0.2, volume: 0.1, crush: 4, ring: { ratio: 1.5, mix: 0.5 }, filter: { type: 'lowpass', freq: [6000, 800], sweep: 0.05, lfo: { rate: 20, depth: 600 } } },
      { wave: 'noise', duration: 0.3, volume: 0.05, resonate: { freqs: [420, 1130, 1870], q: 60 } },
    ] };
    const s = new Sound({ enabled: false, master: { compressor: true }, sounds: { t: recipe } });
    const a = await s.render('t'), b = await s.render('t');
    let peak = 0, finite = true, diff = 0;
    const da = a.getChannelData(0), db = b.getChannelData(0);
    for (let i = 0; i < da.length; i++) {
      if (!Number.isFinite(da[i])) finite = false; else peak = Math.max(peak, Math.abs(da[i]));
      diff = Math.max(diff, Math.abs(da[i] - db[i]));
    }
    return { peak, finite, diff };
  });
  expect(result.finite).toBe(true);
  expect(result.peak).toBeGreaterThan(0.01);
  expect(result.peak).toBeLessThan(1);
  expect(result.diff, 'two plays with vary sound the same').toBeGreaterThan(0.001);
});

test('fading the volume of a one-shot sound silences every part of it', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.kirbyMelee.sound.ready);
  const peaks = await page.evaluate(async () => {
    const Synth = window.kirbyMelee.sound.synth!.constructor as new (ctx: BaseAudioContext, dest: AudioNode, cfg: object) => NonNullable<typeof window.kirbyMelee.sound.synth>;
    const tone = { wave: 'sine', freq: 440, duration: 1, volume: 0.2, attack: 0.01, curve: 'linear' };
    /** The loudest sample of the second half of a second, with the sound faded out at the start of it or not. */
    const late = async (recipe: object, fade: boolean) => {
      const ctx = new OfflineAudioContext(2, 44100, 44100);
      const played = new Synth(ctx, ctx.destination, { compressor: false }).oneShot(recipe as never, 0, 0, {});
      if (fade) played.gain.gain.setValueAtTime(0, 0.4);
      const buf = await ctx.startRendering();
      return Math.max(...buf.getChannelData(0).slice(22050, 30000).map(Math.abs));
    };
    const layered = { reverb: 0, layers: [tone, { ...tone, freq: 660 }] }, sequence = { reverb: 0, step: 0.1, sequence: [tone, tone] };
    return { layered: [await late(layered, false), await late(layered, true)], sequence: [await late(sequence, false), await late(sequence, true)] };
  });
  for (const [kind, [kept, faded]] of Object.entries(peaks)) {
    expect(kept, `${kind}, left alone`).toBeGreaterThan(0.005);
    expect(faded, `${kind}, faded`).toBeLessThan(1e-4);
  }
});

test('a looped ability sound (the flamethrower) runs while the trigger keeps firing, then stops', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.kirbyMelee.sound.ready);
  const result = await page.evaluate(() => {
    const s = window.kirbyMelee.sound;
    if (s.muted) s.toggleMute();
    const ship = { id: 1, alive: true, x: 0, cloak: 0, thrusting: false, channel: null, cfg: { radius: 30, primary: { type: 'projectile', look: 'flame' } } };
    const world = { ships: [ship], W: 2000 } as unknown as Parameters<typeof s.update>[0];
    s.onEvent({ type: 'ability', id: 1, slot: 'primary', ability: 'projectile', look: 'flame' }, world!);
    s.update(world);
    const running = [...s.loops.keys()];
    for (const h of s.held.values()) h.until = 0; // the trigger was let go
    s.update(world);
    return { running, after: s.loops.size };
  });
  expect(result).toEqual({ running: ['flameRoar:1'], after: 0 });
});

test('an engine falls silent when the page goes to the background, in a match and on the menu, and sounds again on return', async ({ page }) => {
  await openGame(page);
  await page.keyboard.press('Shift');
  await page.waitForFunction(() => window.kirbyMelee.sound.ready);
  /** The page goes to the background or comes back, as the browser tells it; nothing is ticked, as nothing is while it is hidden. */
  const show = (state: 'hidden' | 'visible') => page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    return window.kirbyMelee.sound.loops.size;
  }, state);
  const thrust = () => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    if (k.sound.muted) k.sound.toggleMute();
    k.world!.step = () => { k.world!.ships[0].thrusting = true; }; // (whatever the demo's pilots would do)
    k.tick(1 / 30);
    return k.sound.loops.size;
  });
  for (const where of ['menu', 'playing']) {
    if (where === 'playing') await page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 }));
    expect(await page.evaluate(() => window.kirbyMelee.state)).toBe(where);
    expect(await thrust(), where).toBe(1);
    expect(await show('hidden'), where).toBe(0);
    expect(await show('visible'), where).toBe(0);
    if (where === 'playing') await page.locator('#btn-resume').click(); // hiding the page paused the fight
    expect(await thrust(), `${where}, back again`).toBe(1);
  }
});

test('the button waiting for a key press pulses, but not for a player who asked for less motion', async ({ page }) => {
  await openGame(page); // with reduced motion, as every test here (playwright.config.ts)
  const button = page.locator('#sound-toggle');
  await expect(button).toContainText('Press any key for sound');
  const moving = () => button.evaluate((el) => el.getAnimations().length);
  expect(await moving()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await moving()).toBe(1);
});
