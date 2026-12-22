// Smoke tests: the game boots, a match starts, and the modes switch.
import { test, expect, openGame, waitForGame } from './fixtures.ts';

test.use({ viewport: { width: 640, height: 400 } });

test('boots to the menu with every ship listed, plus Random', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  const count = await page.evaluate(() => window.kirbyMelee.config.ships.length);
  await expect(page.locator('#players .player').first().locator('.ships li')).toHaveCount(count + 1);
  await expect(page.locator('#menu .hint.main')).not.toContainText('config/');
});

test('nothing moves as the page loads', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as Window & { shifts?: string[] };
    w.shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; sources: { node: Element | null }[] })[])
        w.shifts!.push(`${e.sources.map((s) => s.node?.id || s.node?.nodeName).join()} ${e.value}`);
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  // Hold the game's script back until the bare page has been drawn, as on a slow connection: only what was drawn can shift.
  // Only that one: the texture workers' scripts come later, and one still held when the test ends would fail it.
  await page.route('**/*.js', async (route) => { await frames(); await route.continue(); }, { times: 1 });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await frames();
  expect(await page.evaluate(() => (window as Window & { shifts?: string[] }).shifts)).toEqual([]);
});

test('a computer-vs-computer duel runs', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [false, false], seed: 1 });
    for (let i = 0; i < 30; i++) k.tick(1 / 60);
  });
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await expect(page.locator('#hud')).toBeVisible();
});

test('the team battle tab shows teams', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('team')); // the tab itself is off-screen at this size; overlays.spec clicks it
  const team = await page.evaluate(() => window.kirbyMelee.picks[0].team);
  expect(team.length).toBeGreaterThan(0);
  await expect(page.locator('#players .player').first().locator('.team-list li')).toHaveCount(team.length);
  await expect(page.locator('#players .ships')).toHaveCount(0);
});

test('the hazards switch sets the arena\'s hazards for the next match, and the browser remembers it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); // the whole menu on screen
  await openGame(page);
  const pressed = page.locator('#hazard-level button[aria-pressed="true"]');
  await expect(pressed).toHaveText('Normal');
  const respawnDelay = () => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [false, false], seed: 1 });
    return k.world!.game.asteroids.respawnDelay;
  });
  const normal = await respawnDelay();
  expect(normal).toBe(await page.evaluate(() => window.kirbyMelee.config.game.asteroids.respawnDelay));
  await page.evaluate(() => window.kirbyMelee.showMenu());
  await page.locator('#hazard-level button[data-level="high"]').click();
  await expect(pressed).toHaveText('High');
  expect(await respawnDelay()).toBe(normal / 2);
  await page.reload();
  await waitForGame(page);
  await expect(pressed).toHaveText('High');
});

test('the mode and hazards switches fit across a small phone held sideways', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openGame(page);
  for (const sel of ['#mode-tabs', '#hazard-level']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.x, sel).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, sel).toBeLessThanOrEqual(667);
  }
});

test('scrollbars are dark', async ({ page }) => {
  await openGame(page);
  for (const [mode, sel] of [['duel', '#players .ships'], ['team', '#players .team-list']]) {
    await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
    const color = await page.locator(sel).first().evaluate((el) => getComputedStyle(el).scrollbarColor);
    expect(color).toMatch(/rgb\(46, 58, 87\)/);
  }
});

test('holding a picker key repeats it, as the OS repeats the key', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false)); // keys and state only
  const step = () => page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  const index = () => page.evaluate(() => { const k = window.kirbyMelee; return k.duelChoices().indexOf(k.picks[0].ship); });
  const before = await index();
  // Playwright marks a keydown for a key that is already down as an OS repeat (event.repeat).
  await page.keyboard.down('KeyS');
  await step();
  for (let i = 0; i < 3; i++) { await page.keyboard.down('KeyS'); await step(); }
  await page.keyboard.up('KeyS');
  await step();
  const n = await page.evaluate(() => window.kirbyMelee.duelChoices().length);
  expect(await index()).toBe((before + 4) % n);

  // The team budget repeats too.
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  const budget = await page.evaluate(() => window.kirbyMelee.picks[1].budget);
  await page.keyboard.down('ArrowDown');
  await step();
  await page.keyboard.down('ArrowDown');
  await step();
  await page.keyboard.up('ArrowDown');
  const step2 = await page.evaluate(() => window.kirbyMelee.config.teams.budgetStep);
  const min = await page.evaluate(() => window.kirbyMelee.config.teams.minBudget);
  expect(await page.evaluate(() => window.kirbyMelee.picks[1].budget)).toBe(Math.max(min, budget - 2 * step2));
});

test('every tab and home-screen icon the page names loads as an image', async ({ page, request }) => {
  await page.goto('./');
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => l.href));
  const manifestUrl = await page.locator('link[rel="manifest"]').evaluate((l: HTMLLinkElement) => l.href);
  const manifest = await (await request.get(manifestUrl)).json() as { icons: { src: string }[] };
  const all = [...icons, ...manifest.icons.map((i) => new URL(i.src, manifestUrl).href)];
  expect(icons.length).toBeGreaterThanOrEqual(2); // SVG plus a PNG for browsers without SVG icons
  for (const url of all) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    expect(res.headers()['content-type'], url).toMatch(/^image\/(svg\+xml|png)/);
  }
});

test('a ship card\'s score badge stays one line tall when its role wraps', async ({ page }) => {
  for (const width of [640, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await openGame(page);
    for (const [mode, sel] of [['duel', '#players .ships li'], ['team', '#players .team-list li']]) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const heads = await page.locator(sel).evaluateAll((cards) => cards.map((c) => {
        const head = c.firstElementChild!;
        return { head: head.getBoundingClientRect().height, badge: head.lastElementChild!.getBoundingClientRect().height };
      }));
      expect(heads.length, `${mode} at ${width}px`).toBeGreaterThan(0);
      expect(new Set(heads.map((h) => h.badge)), `${mode} at ${width}px`).toEqual(new Set([heads[0].badge]));
      // At 640px some roles wrap (so the test sees the case it's about); at 1280px none do.
      if (width === 640 && mode === 'duel') expect(heads.some((h) => h.head > h.badge * 1.5)).toBe(true);
    }
  }
});
