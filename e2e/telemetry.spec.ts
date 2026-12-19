// Visitor counting (src/telemetry.ts): off in tests unless ?telemetry turns it on.
import { test, expect, openGame } from './fixtures.ts';

test('counts the page view and each match started, only when reporting is on', async ({ page }) => {
  const hits: URL[] = [];
  await page.route('https://*.goatcounter.com/**', (route) => {
    hits.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });
  // Keep the test's page loads out of the real Sentry project.
  await page.route('https://*.sentry.io/**', (route) => route.fulfill({ status: 200, body: '{}' }));

  await openGame(page);
  await page.evaluate(() => { window.kirbyMelee.setRendering(false); window.kirbyMelee.startMatch(); });
  expect(hits, 'a browser test is not a visitor').toEqual([]);

  await openGame(page, { query: '?telemetry' });
  await expect.poll(() => hits.length).toBe(1);
  expect(hits[0].searchParams.get('p')).toBe('/');
  expect(hits[0].searchParams.get('e')).toBeNull();

  await page.evaluate(() => { window.kirbyMelee.setRendering(false); window.kirbyMelee.startMatch(); });
  await expect.poll(() => hits.length).toBe(2);
  expect(hits[1].searchParams.get('p')).toBe('match/duel/vs-ai');
  expect(hits[1].searchParams.get('e')).toBe('true');
});
