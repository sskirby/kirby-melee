// Shared helpers for the UI tests.
import { test as base, expect } from '@playwright/test';
import { routeCdn } from '../tools/cdn-mirror.mjs';

// Serve three.js, React and the rest from local copies where the CDN is unreachable (see tools/cdn-mirror.mjs).
export { routeCdn };

export { expect };

export const TWEAKS_KEY = 'kirby-melee.tweaks';

/**
 * Open the game with these saved tweaks (path -> merge patch) and wait until it's running.
 * The real-time loop is stopped so tests aren't slowed by rendering; call game.tick() to advance.
 */
export async function openGame(page, { tweaks, query = '', wait = true } = {}) {
  if (tweaks) {
    await page.addInitScript(([key, files]) => {
      // Only seed once, so reloads see what the page itself saved.
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files }));
        sessionStorage.setItem('seeded', '1');
      }
    }, [TWEAKS_KEY, tweaks]);
  }
  await page.goto(`/${query}`);
  if (wait) await waitForGame(page);
}

export async function waitForGame(page) {
  await page.waitForFunction(() => window.kirbyMelee);
  await page.evaluate(() => window.kirbyMelee.setManual(true));
}

export const savedTweaks = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.files ?? null, TWEAKS_KEY);

export const test = base.extend({
  context: async ({ context }, use) => {
    await routeCdn(context);
    await use(context);
  },
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});
