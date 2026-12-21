// A new material's shaders are built before the frame that would draw it, and
// it stays out of sight until they are ready, so building them never stops the
// game. The test browser builds shaders at once (its software GL has no
// KHR_parallel_shader_compile), so the page here pretends it builds them in the
// background, and counts every question three.js asks of a program that isn't
// ready: on a real GPU, each one waits for the build to finish.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 200 } });

declare global {
  interface Window {
    __shaders: { building: Set<WebGLProgram>; waits: number; finish(): void };
  }
}

async function slowShaders(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const COMPLETION_STATUS = 0x91b1;
    const building = new Set<WebGLProgram>();
    const state = { building, waits: 0, finish: () => building.clear() };
    window.__shaders = state;
    for (const Ctx of [WebGL2RenderingContext, WebGLRenderingContext]) {
      const proto = Ctx.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      const getExtension = proto.getExtension;
      proto.getExtension = function (this: unknown, name: unknown) {
        if (name === 'KHR_parallel_shader_compile') return { COMPLETION_STATUS_KHR: COMPLETION_STATUS, maxShaderCompilerThreadsKHR() {} };
        return getExtension.call(this, name);
      };
      const link = proto.linkProgram;
      proto.linkProgram = function (this: unknown, p: unknown) {
        building.add(p as WebGLProgram);
        return link.call(this, p);
      };
      const getProgramParameter = proto.getProgramParameter;
      proto.getProgramParameter = function (this: unknown, p: unknown, name: unknown) {
        if (name === COMPLETION_STATUS) return !building.has(p as WebGLProgram);
        if (building.has(p as WebGLProgram)) state.waits++;
        return getProgramParameter.call(this, p, name);
      };
      // Everything else that reads a program waits for it to be built.
      for (const k of ['getProgramInfoLog', 'getUniformLocation', 'getAttribLocation', 'getActiveUniform', 'getActiveAttrib', 'useProgram']) {
        const real = proto[k];
        proto[k] = function (this: unknown, p: unknown, ...rest: unknown[]) {
          if (building.has(p as WebGLProgram)) state.waits++;
          return real.call(this, p, ...rest);
        };
      }
    }
  });
}

/** Draw calls in the last frame's arena passes. */
async function drawFrame(page: Page): Promise<number> {
  return page.evaluate(() => {
    const k = window.kirbyMelee, gl = k.renderer.gl;
    gl.info.autoReset = false;
    let calls = 0;
    const render = gl.render.bind(gl);
    gl.render = (scene, camera) => { gl.info.reset(); render(scene, camera); if (scene === k.renderer.scene) calls += gl.info.render.calls; };
    try { k.tick(1 / 60); } finally { gl.render = render; gl.info.autoReset = true; }
    return calls;
  });
}

test('a frame never waits for a shader still being built: what is new shows once it is ready', async ({ page }) => {
  await slowShaders(page);
  await openGame(page);
  // The menu's first frame builds what every frame draws with (the environment map, bloom, the
  // final pass): those are built once a page, before any match.
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(true);
    k.tick(1 / 60);
    window.__shaders.finish();
    k.tick(1 / 60);
    window.__shaders.waits = 0;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [false, false], seed: 5 });
  });

  // The first frame of a match: these ships and this sky may bring shaders the menu's didn't.
  await drawFrame(page);
  expect(await page.evaluate(() => window.__shaders.waits), 'nothing is drawn with a shader still building').toBe(0);
  await page.evaluate(() => window.__shaders.finish());
  await drawFrame(page);

  // Mid-fight: something with materials never drawn before shows up (a ship blowing up).
  await page.evaluate(() => {
    const k = window.kirbyMelee, s = k.world!.ships[0];
    k.world!.emit({ type: 'explosion', x: s.x, y: s.y, size: s.r * 4, color: '#ffaa55', id: s.id, what: 'ship' });
  });
  const building = await drawFrame(page);
  expect(await page.evaluate(() => window.__shaders.building.size), 'the explosion brought new shaders').toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__shaders.waits), 'and the frame did not wait for them').toBe(0);
  await page.evaluate(() => window.__shaders.finish());
  const built = await drawFrame(page);
  expect(await page.evaluate(() => window.__shaders.waits)).toBe(0);
  expect(built, 'once built, the explosion is drawn').toBeGreaterThan(building);
});
