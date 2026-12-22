// Checks the site players get, after each deploy: that it is the new version, that a match can be
// played on it, and that its error reports and visitor counts are accepted by the real services.
// What the game does in detail is e2e/'s job, on a local build with stand-ins for those services.
//
// What this sends is kept apart from players' (src/telemetry.ts): Sentry gets it under the
// environment "live-check", and GoatCounter counts it as a bot.
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** Open the game with its clock stopped (as openGame does in e2e/fixtures.ts, but at any address). */
async function open(page: Page, query: string): Promise<void> {
  await page.addInitScript(() => {
    let game: Window['kirbyMelee'] | undefined;
    Object.defineProperty(window, 'kirbyMelee', {
      configurable: true,
      get: () => game,
      set: (g: Window['kirbyMelee']) => { game = g; g.setManual(true); },
    });
  });
  await page.goto(query);
  await page.waitForFunction(() => window.kirbyMelee);
}

test('the site serves the version just deployed', async ({ request, baseURL }) => {
  const release = process.env.LIVE_RELEASE;
  test.skip(!release, 'LIVE_RELEASE does not say which commit to expect');
  // The commit is in the game's script, for error reports. Old copies can linger on GitHub's servers for a while.
  await expect.poll(async () => {
    const html = await (await request.get(`?fresh=${Date.now()}`)).text();
    const script = /<script[^>]* src="([^"]+)"/.exec(html)?.[1];
    if (!script) return 'a page with no script';
    return (await (await request.get(new URL(script, baseURL).href)).text()).includes(release!) ? release : 'another version';
  }, { timeout: 80_000, intervals: [2000, 5000] }).toBe(release);
});

test('a match can be started and played', async ({ page, baseURL }) => {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => { if (r.url().startsWith(baseURL!) && r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => { if (r.url().startsWith(baseURL!)) problems.push(`${r.failure()?.errorText} ${r.url()}`); });

  await open(page, '?notelemetry');
  await expect(page.locator('#menu')).toBeVisible();
  await page.keyboard.press('Enter');
  const played = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.tick(1 / 60); // starts the match, and draws it
    k.setRendering(false);
    for (let i = 0; i < 120; i++) k.tick(1 / 60);
    k.setRendering(true);
    k.tick(1 / 60);
    return { state: k.state, ships: k.world!.ships.length, time: k.world!.time };
  });
  expect(played.state).toBe('playing');
  expect(played.ships).toBe(2);
  expect(played.time).toBeGreaterThan(1.9);
  await expect(page.locator('#hud')).toBeVisible();
  expect(problems).toEqual([]);
});

test('GoatCounter takes the page view', async ({ page }) => {
  const counted: number[] = [];
  page.on('response', (r) => { if (new URL(r.url()).hostname.endsWith('.goatcounter.com')) counted.push(r.status()); });
  await open(page, '?telemetry');
  await expect.poll(() => counted).toEqual([200]);
});

test('Sentry takes error and speed reports', async ({ page }) => {
  /** Sentry's answers to what holds an error, and to what holds the page load's timings. */
  const errors: number[] = [], speeds: number[] = [];
  page.on('response', (r) => {
    if (!new URL(r.url()).hostname.endsWith('.sentry.io')) return;
    const sent = r.request().postData() ?? '';
    if (sent.includes('"type":"event"')) errors.push(r.status());
    if (/"type":"(span|transaction)"/.test(sent)) speeds.push(r.status());
  });
  await open(page, '?telemetry');
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  // Always the same words, so that Sentry keeps them all as one issue.
  await page.evaluate(() => { setTimeout(() => { throw new Error('Live-site check: thrown on purpose after each deploy'); }); });
  await expect.poll(() => errors, 'an error').toEqual([200]);
  await expect.poll(() => speeds, 'the page load').toContain(200);
});
