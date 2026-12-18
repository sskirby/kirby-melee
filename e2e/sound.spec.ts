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
    for (const name of Object.keys(s.cfg.sounds)) if (!s.cfg.sounds[name].loop) s.play(name, 100, { time: 0.3 });
    const ship = k.world!.ships[0];
    for (const ev of ['thrust', 'tractor', 'channelBeam', 'lightWall']) s.loop(ev, ship);
    const running = s.loops.size;
    s.reset();
    return { running, after: s.loops.size };
  });
  expect(result).toEqual({ running: 4, after: 0 });
});
