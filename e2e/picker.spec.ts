// The duel picker: the picked ships' stat cards, and sorting and filtering the lists.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const WIDE = { width: 1366, height: 650 }, NARROW = { width: 1280, height: 720 };

const tick = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.tick(1 / 60); });
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await tick(page); };
const ship = (page: Page, i: number) => page.evaluate((i) => { const k = window.kirbyMelee, id = k.picks[i].ship; return { id, name: k.shipById(id)?.name ?? '' }; }, i);
const choose = (page: Page, ...ids: string[]) => page.evaluate((ids) => ids.forEach((id, i) => window.kirbyMelee.choose(i, id)), ids);
const column = (page: Page, i: number) => page.locator('#players .player').nth(i);
const card = (page: Page, i: number) => page.locator(`.picked-sheet.p${i}`);
const row = (page: Page, i: number, id: string) => column(page, i).locator(`.ships li[data-id="${id}"]`);
const listed = (page: Page, i: number) => column(page, i).locator('.ships li[data-id]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.id));

test('each picked ship\'s card stands beside its own column, follows the keys, and gives way to the ship under the mouse', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  for (const [i, key] of [[0, 'KeyS'], [1, 'ArrowDown']] as const) {
    await press(page, key);
    await expect(card(page, i).locator('h3')).toContainText((await ship(page, i)).name);
  }
  await choose(page, 'red_marlin', 'hive_kraken');
  await row(page, 0, 'talon_interceptor').hover();
  await expect(card(page, 0).locator('h3')).toContainText('Talon Interceptor');
  await expect(card(page, 1).locator('h3')).toContainText('Hive Kraken');
  // The list scrolls under a mouse at rest: the card goes on following the keys.
  for (let n = 0; n < 4; n++) await press(page, 'KeyS');
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200))); // (time for the browser to say what the mouse is on now)
  await expect(card(page, 0).locator('h3')).toContainText((await ship(page, 0)).name);
  const at = (await row(page, 0, (await ship(page, 0)).id).boundingBox())!;
  await page.mouse.move(at.x + 20, at.y - 20); // it moves: the ship above
  await expect(card(page, 0).locator('h3')).not.toContainText((await ship(page, 0)).name);
  await page.mouse.move(700, 5);
  await expect(card(page, 0).locator('h3')).toContainText((await ship(page, 0)).name);
  // None for Random, for a team, or in a fight.
  await choose(page, 'random');
  await expect(card(page, 0)).toHaveCount(0);
  await expect(card(page, 1)).toBeVisible();
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('duel'); k.startMatch(); });
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
});

test('every ship\'s card fits beside the columns, over nothing else', async ({ page }) => {
  await openGame(page);
  for (const [width, height] of [[1340, 650], [1366, 650], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    const wrong = await page.evaluate(() => {
      const k = window.kirbyMelee, wrong: string[] = [];
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      for (const s of k.config.ships) {
        for (const i of [0, 1]) k.choose(i, s.id);
        for (const i of [0, 1]) {
          const el = document.querySelector<HTMLElement>(`.picked-sheet.p${i}`)!, c = el.getBoundingClientRect();
          if (c.left < 0 || c.top < 0 || c.right > innerWidth || c.bottom > innerHeight || el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) wrong.push(`${s.id} ${i}: cut short`);
          for (const sel of ['[data-player="0"]', '[data-player="1"]', '#mode-tabs', '#hazard-level', '#btn-fight', '#sound-toggle']) {
            const b = box(sel);
            if (c.left < b.right && c.right > b.left && c.top < b.bottom && c.bottom > b.top) wrong.push(`${s.id} ${i}: over ${sel}`);
          }
          for (const r of el.querySelectorAll('.stat')) {
            const [label, value] = [...r.children].map((x) => x.getBoundingClientRect());
            if (value.left - label.right < 7) wrong.push(`${s.id} ${i}: ${r.textContent}`);
          }
        }
      }
      return wrong;
    });
    expect(wrong, `${width}x${height}`).toEqual([]);
  }
});

test('in a narrower window the picked ship\'s row says what it does instead', async ({ page }) => {
  await page.setViewportSize(NARROW);
  await openGame(page);
  await press(page, 'KeyS');
  await expect(page.locator('.picked-sheet')).toHaveCount(0);
  const { description, ability } = await page.evaluate(() => { const k = window.kirbyMelee, s = k.ship(k.picks[0].ship); return { description: s.description!, ability: s.secondary!.name! }; });
  const about = column(page, 0).locator('.ships .about');
  await expect(about).toHaveCount(1);
  await expect(about).toContainText(description);
  await expect(about).toContainText(`${ability} Energy `);
  await expect(about).toBeInViewport({ ratio: 0.95 });
  const names = about.getByText(/^[^·]+ · [^·]+$/); // the abilities' names alone, in place of their stats in a short list
  await expect(names).toBeHidden();
  const words = await page.evaluate(() => { const k = window.kirbyMelee; return k.config.ships.map((s) => { k.choose(0, s.id); return document.querySelector('.about')!.textContent; }); });
  for (const text of words) expect(text).not.toMatch(/\[object|undefined|NaN/);
  // Whatever the ship and the window, its row fits in the list (or nearly: a wide font can add a line).
  for (const height of [720, 600, 500]) {
    await page.setViewportSize({ width: 1280, height });
    const cut = await page.evaluate(() => { const k = window.kirbyMelee; return k.config.ships.filter((s) => { k.choose(0, s.id); const list = document.querySelector<HTMLElement>('.ships')!; return list.querySelector<HTMLElement>('.sel')!.offsetHeight > list.clientHeight + 20; }).map((s) => s.id); });
    expect(cut, `${height} px high`).toEqual([]);
    await expect(names).toBeVisible({ visible: height < 720 });
    await expect(about.getByText(/ Energy /).first()).toBeVisible({ visible: height === 720 });
  }
  // The window gets room for the card, and back.
  await page.setViewportSize(WIDE);
  await expect(card(page, 0)).toBeVisible();
  await expect(about).toHaveCount(0);
  await page.setViewportSize(NARROW);
  await expect(about).toHaveCount(1);
});

test('each list has its own order, which the keys follow and the browser remembers', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  const config = () => page.evaluate(() => window.kirbyMelee.config.ships.map((s) => s.id));
  const before = await config();
  await choose(page, 'red_marlin');
  await column(page, 0).getByRole('button', { name: 'Name' }).click();
  const names = await page.evaluate(() => window.kirbyMelee.config.ships.slice().sort((a, b) => a.name.localeCompare(b.name)).map((s) => s.id));
  expect(await listed(page, 0)).toEqual(['random', ...names]);
  expect(await listed(page, 1)).not.toEqual(['random', ...names]);
  expect(await config()).toEqual(before);
  await expect(row(page, 0, 'red_marlin'), 'the pick is still in view').toBeInViewport({ ratio: 0.95 });
  await press(page, 'KeyS');
  expect((await ship(page, 0)).id).toBe(names[names.indexOf('red_marlin') + 1]);
  await page.reload();
  await waitForGame(page);
  expect(await listed(page, 0)).toEqual(['random', ...names]);
});

test('typing in a filter box picks nothing by itself; Enter picks the first ship found, and Esc lists them all', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  await choose(page, 'talon_interceptor', 'talon_interceptor');
  const box = column(page, 0).getByPlaceholder('Find a ship');
  const state = () => page.evaluate(() => { const k = window.kirbyMelee; return { ships: k.picks.map((p) => p.ship), human: k.picks[0].human, ready: k.picks.some((p) => p.ready), mode: k.mode, muted: k.sound.muted, state: k.state, overlay: k.overlay }; });
  const before = await state();
  await box.click();
  await page.keyboard.type('swadfgtm/.'); // every player's keys, the mode key and mute
  await tick(page);
  expect(await state()).toEqual(before);
  await expect(box).toHaveValue('swadfgtm/.');
  expect(await listed(page, 0)).toEqual([]);
  await expect(column(page, 0).locator('.ships')).toContainText('No ship');

  await box.fill('marlin');
  expect(await listed(page, 0)).toEqual(['red_marlin']);
  expect((await listed(page, 1)).length).toBeGreaterThan(30);
  await page.keyboard.press('Enter');
  await tick(page);
  expect(await state(), 'it starts no fight').toEqual({ ...before, ships: ['red_marlin', 'talon_interceptor'] });
  await expect(box).toHaveValue('');
  await expect(box).not.toBeFocused();
  await expect(row(page, 0, 'red_marlin')).toBeInViewport({ ratio: 0.95 });

  // The keys go through what is listed.
  await box.fill('carrier');
  await box.blur();
  const found = await listed(page, 0);
  await press(page, 'KeyS');
  expect((await ship(page, 0)).id).toBe(found[0]);
  await box.press('Escape');
  await tick(page);
  expect(await state()).toMatchObject({ state: 'menu', overlay: 'menu' });
  await expect(box).toHaveValue('');
  // After a fight every ship is listed again.
  await box.fill('carrier');
  await page.evaluate(() => { const k = window.kirbyMelee; k.startMatch(); k.showMenu(); });
  await expect(box).toHaveValue('');
});

test('online, sorting and filtering are this browser\'s own, and leave the opponent\'s pick alone', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await openGame(page);
  await page.evaluate(() => {
    const sent: { type: string }[] = [];
    Object.assign(window, { sent });
    window.kirbyMelee.connectOnline({ send: (m: { type: string }) => { sent.push(m); }, close() {} } as unknown as NetLink, 0, 'TEST');
    window.kirbyMelee.setRendering(false);
  });
  const theirs = await ship(page, 1);
  const sent = () => page.evaluate(() => (window as unknown as { sent: { type: string }[] }).sent.filter((m) => m.type === 'pick').length);
  const before = await sent();
  await page.evaluate(() => { window.kirbyMelee.picks[0].ready = true; });
  for (const i of [0, 1]) {
    await column(page, i).getByRole('button', { name: 'Role' }).click();
    await column(page, i).getByPlaceholder('Find a ship').fill('marlin');
  }
  expect(await sent()).toBe(before);
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ready)).toBe(true);
  await column(page, 1).getByPlaceholder('Find a ship').press('Enter');
  expect(await ship(page, 1)).toEqual(theirs);
  await column(page, 0).getByPlaceholder('Find a ship').press('Enter');
  expect((await ship(page, 0)).id).toBe('red_marlin');
  expect(await sent()).toBe(before + 1);
  // Either set of keys moves this player's own pick through the list as sorted.
  const ids = await listed(page, 0);
  await press(page, 'ArrowDown');
  expect((await ship(page, 0)).id).toBe(ids[ids.indexOf('red_marlin') + 1]);
});
