// Visitor counting (src/telemetry.ts): off in tests unless ?telemetry turns it on.
import { test, expect, openGame } from './fixtures.ts';

test('counts the page view and each match started, only when reporting is on', async ({ page }) => {
  const hits: URL[] = [];
  await page.route('https://*.goatcounter.com/**', (route) => {
    hits.push(new URL(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'image/gif', body: '' });
  });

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

test('reports each finished duel to Sentry: ships, crew at start and end, winner', async ({ page }) => {
  const bodies: string[] = [];
  await page.route('https://*.sentry.io/**', (route) => {
    bodies.push(route.request().postData() ?? '');
    return route.fulfill({ status: 200, body: '{}' });
  });
  await openGame(page, { query: '?telemetry' });
  await page.waitForFunction(() => '__SENTRY__' in window); // error reporting has loaded
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
    const loser = k.world!.ships[1];
    loser.crew = 0; // player 2's ship is destroyed
    for (let i = 0; i < 600 && !k.world!.over; i++) k.tick(1 / 60);
  });
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('over');
  const [a, b] = await page.evaluate(() => window.kirbyMelee.config.ships.slice(0, 2).map((s) => s.id));
  await expect.poll(() => bodies.find((x) => x.includes(`duel ${a} vs ${b}`)) ?? '', { timeout: 15000 }).not.toBe('');
  const log = JSON.parse(bodies.find((x) => x.includes(`duel ${a} vs ${b}`))!.split('\n')[2]).items[0];
  const attr = (k: string) => log.attributes[k]?.value;
  expect([attr('ship_1'), attr('ship_2')]).toEqual([a, b]);
  expect([attr('crew_start_1'), attr('crew_start_2')]).toEqual([100, 100]);
  expect(attr('crew_end_2')).toBe(0);
  expect(attr('winner')).toBe(a);
  expect([attr('pilot_1'), attr('pilot_2'), attr('winner_pilot')]).toEqual(['human', 'ai', 'human']);
});
