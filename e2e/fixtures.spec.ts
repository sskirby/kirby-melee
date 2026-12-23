// The shared helpers in fixtures.ts that a test could not tell had stopped working.
import { test, expect, noPixels, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

test('noPixels leaves the GPU no clearing or copying to do', async ({ page }) => {
  await noPixels(page);
  await page.goto('about:blank');
  const red = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')!, px = new Uint8Array(4);
    const target = () => {
      const f = gl.createFramebuffer(), b = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, b);
      return f;
    };
    const read = () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return px[0]; };
    // A red clear does nothing.
    target();
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const cleared = read();
    // Nor does a copy from a buffer made red another way.
    const from = target();
    gl.clearBufferfv(gl.COLOR, 0, [1, 0, 0, 1]);
    const source = read(), to = target();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to);
    return { cleared, source, copied: read() };
  });
  expect(red).toEqual({ cleared: 0, source: 255, copied: 0 });
});

const menuBlur = (page: Page) => page.locator('#menu .veil').evaluate((veil) => getComputedStyle(veil).backdropFilter);

test('nothing is blurred behind the menus', async ({ page }) => {
  await openGame(page);
  expect(await menuBlur(page)).toBe('none');
});

test.describe('in a test that looks at a screenshot', () => {
  test.use({ blur: true });

  test('the menus blur what is behind them, as they do for players', async ({ page }) => {
    await openGame(page);
    expect(await menuBlur(page)).toMatch(/^blur/);
  });
});
