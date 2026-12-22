// Smoke tests: the game boots, a match starts, and the modes switch.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

/** Play online with someone who never says a word: enough to see this side's screens. */
const goOnline = (page: Page) => page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'));
/** What the menu has for each player. */
const columns = (page: Page) => page.evaluate(() => window.kirbyMelee.picks.map(({ ship, human, budget }) => ({ ship, human, budget })));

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
    for (let i = 0; i < 3; i++) k.tick(1 / 60);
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

test('the Fight button is on screen in short windows, and nothing moves between Duel and Team battle', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // the note about tweaks takes a line too
  for (const [width, height] of [[1366, 650], [1280, 720], [1100, 700], [1536, 730], [1440, 790], [1400, 850]]) {
    await page.setViewportSize({ width, height });
    const tops: string[] = [];
    for (const [mode, list] of [['duel', '.ships'], ['team', '.team-list']]) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const at = `${mode} at ${width}x${height}`;
      const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
      const fight = await box('#btn-fight'), players = await box('#players');
      expect(fight.y + fight.height, at).toBeLessThanOrEqual(height);
      expect(players.y + players.height, at).toBeLessThanOrEqual(fight.y);
      expect(await page.locator('#menu').evaluate((el) => el.scrollHeight - el.clientHeight), `${at}: scrolls`).toBe(0);
      const shown = await box(`#players ${list}`);
      expect(shown.height, `${at}: at least two cards`).toBeGreaterThan(140);
      expect(shown.y + shown.height, `${at}: the list ends inside its column`).toBeLessThan(players.y + players.height);
      tops.push([players, fight].map((b) => b.y).join());
    }
    expect(tops[1], `${width}x${height}`).toBe(tops[0]);
  }
});

test('online in a short window, the status bar covers neither the Ready button nor the hint', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
  await goOnline(page);
  for (const [width, height, sel] of [[1366, 650, '#menu > :last-child'], [1280, 580, '#btn-fight'], [800, 600, '#btn-fight']] as const) {
    await page.setViewportSize({ width, height });
    for (const mode of ['duel', 'team']) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const above = (await page.locator(sel).boundingBox())!, bar = (await page.locator('#net-info').boundingBox())!;
      expect(above.y + above.height, `${mode} at ${width}x${height}`).toBeLessThanOrEqual(bar.y);
    }
  }
});

test('the ship lists stay where they are between modes, side by side, however long the names of the keys', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openGame(page, { tweaks: { 'config/controls.json': { players: [
    { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' },
    { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'ShiftRight', secondary: 'Slash' }] } } });
  await page.evaluate(() => window.kirbyMelee.setHuman(1, true));
  const tops = async (sel: string) => (await page.locator(sel).all()).reduce(async (all, l) => [...await all, (await l.boundingBox())!.y], Promise.resolve([] as number[]));
  const duel = await tops('#players .player > :last-child');
  expect(duel[0]).toBe(duel[1]);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  expect(await tops('#players .player > :last-child')).toEqual(duel);
});

test('the next visit starts with the mode, ships, opponents and budgets of the last', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openGame(page);
  const tick = () => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
  const shown = () => page.evaluate(() => { const k = window.kirbyMelee; return { mode: k.mode, picks: k.picks.map(({ ship, human, budget }) => ({ ship, human, budget })) }; });
  const again = async () => { await page.reload(); await waitForGame(page); return shown(); };
  const start = await shown();
  const column = (i: number) => page.locator('#players .player').nth(i);

  await column(0).locator('li[data-id="red_marlin"]').click(); // by mouse
  await page.keyboard.press('ArrowUp'); // by key
  await tick();
  await column(1).getByRole('button', { name: 'Human' }).click();
  await page.keyboard.press('KeyT');
  await tick();
  await column(1).getByTitle('Smaller budget').click();
  const set = await shown();
  expect(set).toEqual({ mode: 'team', picks: [
    { ship: 'red_marlin', human: true, budget: start.picks[0].budget },
    { ship: await page.evaluate(() => window.kirbyMelee.config.ships[0].id), human: true, budget: start.picks[1].budget - 5 },
  ] });
  expect(await again()).toEqual(set);
  const spent = await page.evaluate(() => { const k = window.kirbyMelee; return k.picks[1].team.reduce((n, id) => n + k.ship(id).score, 0); });
  expect(spent, 'the team drawn fits the budget').toBeLessThanOrEqual(set.picks[1].budget);

  // Random is remembered; a ship that is gone and a budget out of range are not.
  await page.evaluate(() => localStorage.setItem('kirbyMelee.picks', JSON.stringify({ mode: 'duel', players: [{ ship: 'random', budget: 1e9 }, { ship: 'scrapped', human: false }] })));
  expect(await again()).toEqual({ mode: 'duel', picks: [
    { ship: 'random', human: true, budget: await page.evaluate(() => window.kirbyMelee.config.teams.maxBudget) },
    start.picks[1],
  ] });
  await page.evaluate(() => localStorage.setItem('kirbyMelee.picks', '[broken'));
  expect(await again()).toEqual(start);
});

test('each computer player has its own skill, which reaches its pilot and is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await openGame(page);
  const skill = (i: number) => page.locator('#players .player').nth(i).locator('.skill');
  const pressed = (i: number) => skill(i).locator('button[aria-pressed="true"]');
  await expect(skill(0), 'player 1 is a person').toBeHidden();
  await expect(pressed(1)).toHaveText('Normal');
  const lists = async () => (await page.locator('#players .ships').all()).reduce(async (all, l) => [...await all, (await l.boundingBox())!.y], Promise.resolve([] as number[]));
  const before = await lists();
  expect(before[0]).toBe(before[1]);
  await page.evaluate(() => window.kirbyMelee.setHuman(0, false));
  expect(await lists(), 'the switch takes the place of the flight keys').toEqual(before);
  await skill(0).getByRole('button', { name: 'Hard' }).click();
  await skill(1).getByRole('button', { name: 'Easy' }).click();
  await page.reload();
  await waitForGame(page);
  await expect(pressed(0)).toHaveText('Hard');
  await expect(pressed(1)).toHaveText('Easy');
  const pilots = () => page.evaluate(() => window.kirbyMelee.controllers.map((c) => 'ai' in c && c.ai.skill));
  expect(await pilots(), 'the demo behind the menu').toEqual(['normal', 'normal']);
  await page.locator('#btn-fight').click();
  expect(await pilots()).toEqual(['hard', 'easy']);
  await expect(page.locator('#hud')).toContainText('(Hard)');
  await expect(page.locator('#hud')).toContainText('(Easy)');
  await page.evaluate(() => { const k = window.kirbyMelee; k.showMenu(); k.setMode('team'); k.startMatch(); });
  expect(await pilots(), 'in a team battle too').toEqual(['hard', 'easy']);
});

test('online there is no computer player, so no skill to choose', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await expect(page.locator('#players .player')).toHaveCount(2);
  await expect(page.locator('.skill')).toHaveCount(0);
  await page.evaluate(() => window.kirbyMelee.setSkill(1, 'hard'));
  expect(await page.evaluate(() => window.kirbyMelee.picks[1].skill)).toBe('normal');
});

test('the lists keep their least height in a very short window, with the mouse and by touch', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 420 });
  await openGame(page);
  for (const touch of [false, true]) {
    await page.evaluate((on) => { const k = window.kirbyMelee; k.touchUi = on; k.render(); }, touch);
    // (With the row over it: the filter box and sort.)
    expect((await page.locator('#players .player > :has(> .ships)').first().boundingBox())!.height, touch ? 'touch' : 'mouse').toBeGreaterThan(178);
  }
});

test('a ship\'s name and its pilot\'s skill fit on one line of the HUD', async ({ page }) => {
  await openGame(page);
  const height = (skill: 'easy' | 'normal' | 'hard') => page.evaluate((skill) => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['basilica_dreadnought', 'basilica_dreadnought'], skills: [skill, skill], seed: 1 });
    return [...document.querySelectorAll('#hud .ship')].map((el) => el.parentElement!.offsetHeight);
  }, skill);
  const normal = await height('normal');
  expect(await height('easy')).toEqual(normal);
  expect(await height('hard')).toEqual(normal);
});

test('a bigger budget comes back with a team worth it, and one left alone follows the default', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('team'); for (let i = 0; i < 40; i++) k.stepBudget(0, 1); });
  await page.route('**/config/teams.json', async (route) => route.fulfill({ json: { ...await (await route.fetch()).json(), defaultBudget: 60 } }));
  await page.reload();
  await waitForGame(page);
  expect((await columns(page)).map((c) => c.budget)).toEqual([300, 60]);
  const worth = () => page.evaluate(() => { const k = window.kirbyMelee; return k.picks.map((p) => p.team.reduce((n, id) => n + k.ship(id).score, 0)); });
  expect((await worth())[0]).toBeGreaterThan(200);
  expect((await worth())[1]).toBeLessThanOrEqual(60);
});

test('what is picked online is neither kept nor remembered', async ({ page }) => {
  await openGame(page);
  const saved = () => page.evaluate(() => localStorage.getItem('kirbyMelee.picks'));
  const playOnline = async () => {
    await goOnline(page);
    await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('team'); k.stepBudget(0, -1); k.choose(0, 'red_marlin'); Object.assign(k.picks[1], { ship: 'hex_bloom', budget: 30 }); });
    await page.keyboard.press('KeyS');
    await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); k.leaveOnline(); });
  };
  const menu = async () => ({ mode: await page.evaluate(() => window.kirbyMelee.mode), columns: await columns(page) });
  const first = await menu();
  await playOnline();
  expect(await menu(), 'with nothing chosen before').toEqual(first);
  expect(await saved()).toBeNull();
  await page.evaluate(() => { const k = window.kirbyMelee; k.choose(1, 'talon_interceptor'); k.setHuman(1, true); });
  const mine = await menu(), before = await saved();
  await playOnline();
  expect(await menu()).toEqual(mine);
  expect(await saved()).toBe(before);
});

test('a visit without tweaks does not forget what was picked with them', async ({ page }) => {
  await openGame(page, { query: '?notweaks', tweaks: { 'config/ships/index.json': [] } }); // (any saved tweak)
  const picks = JSON.stringify({ mode: 'duel', players: [{ ship: 'only_in_my_tweaks', human: true }, { ship: 'red_marlin', human: false }] });
  await page.evaluate((p) => localStorage.setItem('kirbyMelee.picks', p), picks);
  await page.reload();
  await waitForGame(page);
  await page.evaluate(() => window.kirbyMelee.setHuman(1, true));
  expect(await page.evaluate(() => localStorage.getItem('kirbyMelee.picks'))).toBe(picks);
});

test('Cancel in Play online leaves the picks as they were', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.choose(1, 'red_marlin'); k.setHuman(1, true); k.lobby.open(); k.leaveOnline(); });
  expect(await page.evaluate(() => { const { ship, human } = window.kirbyMelee.picks[1]; return { ship, human }; })).toEqual({ ship: 'red_marlin', human: true });
});

test('the mode and hazards switches and both columns fit across a small phone held sideways', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openGame(page);
  for (const sel of ['#mode-tabs', '#hazard-level', '.player:first-child', '.player:last-child']) {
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
  const index = () => page.evaluate(() => { const k = window.kirbyMelee; return k.duelChoices(k.picks[0]).indexOf(k.picks[0].ship); });
  const before = await index();
  // Playwright marks a keydown for a key that is already down as an OS repeat (event.repeat).
  await page.keyboard.down('KeyS');
  await step();
  for (let i = 0; i < 3; i++) { await page.keyboard.down('KeyS'); await step(); }
  await page.keyboard.up('KeyS');
  await step();
  const n = await page.evaluate(() => window.kirbyMelee.duelChoices(window.kirbyMelee.picks[0]).length);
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
