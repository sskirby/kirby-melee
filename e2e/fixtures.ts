// Shared helpers for the UI tests.
import { test as base, expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import type { TweakFiles } from '../src/types.ts';

export { expect };

declare global {
  interface Window {
    /** Set by a test's script-injection payload if it ever runs, which it must not. */
    __pwned?: number;
  }
}

export const TWEAKS_KEY = 'kirby-melee.tweaks';

/**
 * Open the game with these saved tweaks (path -> merge patch) and wait until it's running.
 * The real-time loop is stopped so tests aren't slowed by rendering; call game.tick() to advance.
 */
export async function openGame(page: Page, { tweaks, query = '', wait = true }: { tweaks?: TweakFiles; query?: string; wait?: boolean } = {}): Promise<void> {
  // Stop the real-time loop the moment the game exists, before its first frame: drawing the
  // menu demo (sky and planet textures, ship models) would cost seconds on software GL.
  // Kept for reloads, like every init script.
  await page.addInitScript(() => {
    let game: Window['kirbyMelee'] | undefined;
    Object.defineProperty(window, 'kirbyMelee', {
      configurable: true,
      get: () => game,
      set: (g: Window['kirbyMelee']) => { game = g; g.setManual(true); },
    });
  });
  if (tweaks) {
    await page.addInitScript(([key, files]) => {
      // Only seed once, so reloads see what the page itself saved.
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files }));
        sessionStorage.setItem('seeded', '1');
      }
    }, [TWEAKS_KEY, tweaks] as const);
  }
  await page.goto(`/${query}`);
  if (wait) await waitForGame(page);
}

/**
 * Before `openGame`, in a test that counts or measures what is drawn and never looks at a pixel: three.js
 * does all its work (shapes and shaders sent, draw calls made and counted), but the draw calls stop there.
 * The software GPU works through them later, on the time of whichever test runs next. Clearing and copying
 * the frame's buffers stop too: left in, they held the next page up for 25 seconds on CI.
 */
export async function noPixels(page: Page): Promise<void> {
  await page.addInitScript(() => {
    for (const call of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'clear', 'blitFramebuffer'] as const) {
      WebGL2RenderingContext.prototype[call] = () => {};
    }
  });
}

/**
 * Draw this context's pages without the slight blur behind the menus (`backdrop-filter`). Without a GPU, it is
 * about half of the time a click takes. The `context` and `page` of a test have this already, unless it says
 * `test.use({ blur: true })`: do that to look at a screenshot. Call this on a context a test makes itself.
 */
export async function noBlur(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('* { backdrop-filter: none !important; }');
    document.adoptedStyleSheets.push(sheet);
  });
}

export async function waitForGame(page: Page): Promise<void> {
  await page.waitForFunction(() => window.kirbyMelee);
  await page.evaluate(() => window.kirbyMelee.setManual(true));
}

export const savedTweaks = (page: Page): Promise<TweakFiles | null> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.files ?? null, TWEAKS_KEY);

export const test = base.extend<{ allowedErrors: RegExp | null; blur: boolean }>({
  /** Uncaught page errors a test throws on purpose (matching this), which the page check below lets through. */
  allowedErrors: [null, { option: true }],
  /** Draw the page as players see it, for a test that looks at a screenshot. */
  blur: [false, { option: true }],
  // No test reports to the real GoatCounter or Sentry, even one that turns
  // reporting on with ?telemetry: their requests are answered here. A test
  // that wants to see them routes the host on its page (page routes win).
  context: async ({ context, blur }, use) => {
    if (!blur) await noBlur(context);
    await context.route(/^https:\/\/([\w-]+\.)*(goatcounter\.com|sentry\.io)\//, (route) => route.fulfill({ status: 200, body: '' }));
    await use(context);
  },
  page: async ({ page, allowedErrors }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => { if (!allowedErrors?.test(e.message)) errors.push(e.message); });
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});
