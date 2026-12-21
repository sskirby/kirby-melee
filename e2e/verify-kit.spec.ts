// The kit that /verify checks are written with (tools/verify-kit.ts): it plays with real keys and takes pictures.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openKit } from '../tools/verify-kit.ts';

// Small: software GL pays per pixel.
const context = { viewport: { width: 320, height: 200 } };
const match = { ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 5 };

/** A JPEG's width and height, from its frame header. */
function jpegSize(jpg: Buffer): { width: number; height: number } {
  let i = 2;
  while (jpg[i + 1] < 0xc0 || jpg[i + 1] > 0xc2) i += 2 + jpg.readUInt16BE(i + 2);
  return { width: jpg.readUInt16BE(i + 7), height: jpg.readUInt16BE(i + 5) };
}

test('time moves only while playing, with the keys held, and stills change nothing', async ({ baseURL }, info) => {
  const v = await openKit({ url: baseURL, out: info.outputDir, context });
  const state = () => v.page.evaluate(() => {
    const k = window.kirbyMelee, { x, y, h } = k.renderer.view;
    return { time: k.world!.time, energy: k.world!.ships[0].energy, view: { x, y, h }, scale: k.renderer.gl.getPixelRatio() };
  });
  await v.startMatch(match);
  const start = await state();
  expect(start.time).toBe(0);

  await v.play(0.5, ['KeyF'], { drawn: 0.1 });
  const fired = await state();
  expect(fired.time).toBeCloseTo(0.5, 1);
  expect(fired.energy).toBeLessThan(start.energy);

  await v.still('whole');
  await v.still('close', { closeUp: { ship: 0, height: 300 } });
  expect(await state()).toEqual(fired);
  // Sharp: two pixels to a page pixel.
  expect(jpegSize(await readFile(info.outputPath('whole.jpg')))).toEqual({ width: 640, height: 400 });
  expect((await readFile(info.outputPath('close.jpg'))).equals(await readFile(info.outputPath('whole.jpg')))).toBe(false);

  await v.press('Escape');
  expect(await v.page.evaluate(() => window.kirbyMelee.state)).toBe('paused');
  await v.close();
});

test('closing fails if the page reported an error', async ({ baseURL }, info) => {
  const v = await openKit({ url: baseURL, out: info.outputDir, context });
  await v.page.evaluate(() => { setTimeout(() => { throw new Error('boom'); }); });
  await v.page.waitForTimeout(50);
  await expect(v.close()).rejects.toThrow('boom');
});
