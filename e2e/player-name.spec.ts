// The box for the player's name, and long names on small screens. (What counts as a name, and where it is shown: test/player-name.test.ts.)
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';
import type { Received, StartInfo } from '../src/protocol.ts';

/** Online as the host, with someone who says only their name. */
const goOnline = (page: Page, name: string) => page.evaluate((name) => {
  const told: string[] = [];
  Object.assign(window, { told });
  window.kirbyMelee.connectOnline({ send: (m: { type: string; name?: string }) => { if (m.type === 'name') told.push(m.name!); }, close() {} } as unknown as NetLink, 0, 'TEST');
  window.kirbyMelee.online!.receive({ type: 'name', who: 1, name } as Received);
}, name);
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told);

test('a name typed before or after joining reaches the opponent, and typing it presses no keys of the game', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean K');
  await expect(page.locator('#lobby-name')).toHaveValue('Sean K');
  await goOnline(page, 'Bob');
  expect(await told(page)).toEqual(['Sean K']);

  const set = () => page.evaluate(() => { const g = window.kirbyMelee; g.tick(1 / 60); return [g.mode, g.picks[0].ship, g.picks[0].ready, g.sound.muted, g.state]; });
  const before = await set(), box = page.locator('#picker-name');
  await expect(box).toHaveValue('Sean K');
  await box.fill('');
  await box.pressSequentially('wasdtmf fghjklzxcvb'); // cut at 16
  await expect(box).toHaveValue('wasdtmf fghjklzx');
  expect(await set()).toEqual(before);
  expect(await told(page)).toHaveLength(1);
  await box.press('Enter');
  await expect(box).not.toBeFocused();
  expect(await told(page)).toEqual(['Sean K', 'wasdtmf fghjklzx']);
  expect(await set(), 'nor was that Enter for the game').toEqual(before);
  // A keyboard that composes its words doesn't double them.
  await box.fill('');
  const ime = await page.context().newCDPSession(page);
  for (const text of ['ㅅ', '셔', '션']) await ime.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.insertText', { text: '션' });
  await expect(box).toHaveValue('션');
  await box.press('Escape');
  await expect(box).not.toBeFocused();
  expect((await told(page)).at(-1)).toBe('션');
  expect(await page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
});

for (const [what, use] of [['phone', { viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true }], ['desktop', { viewport: { width: 1280, height: 720 } }]] as const) {
  test.describe(what, () => {
    test.use(use);
    test('the longest name fits its places', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.click('#btn-online');
      await expect(page.locator('#btn-host')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#btn-online-cancel')).toBeInViewport({ ratio: 1 });
      await goOnline(page, 'W'.repeat(16));
      await page.evaluate(() => window.kirbyMelee.online!.receive({ type: 'away', who: 1, away: true } as Received));
      const heading = page.locator('[data-player="1"] h2');
      await expect(heading).toContainText('switched away');
      expect(await heading.evaluate((h) => h.scrollWidth - h.clientWidth)).toBe(0);
      const lists = await page.locator('#players .ships').evaluateAll((all) => all.map((l) => l.getBoundingClientRect().top));
      expect(Math.abs(lists[0] - lists[1]), 'both lists start level').toBeLessThan(1);
      await expect(page.locator('#picker-name')).toBeInViewport({ ratio: 1 });

      await page.evaluate(() => {
        const g = window.kirbyMelee, { config } = g;
        const long = [...config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
        g.online!.beginMatch({ seed: 1, mode: 'duel', ships: [long, long], teams: null, hazards: 'normal', delayTicks: 3, tune: config.net, hashEvery: 60 } as StartInfo);
      });
      const [left, right] = await Promise.all([0, 1].map(async (i) => (await page.locator(`#hud .p${i}`).boundingBox())!));
      const width = page.viewportSize()!.width;
      expect(right.x + right.width).toBeLessThanOrEqual(width);
      expect(left.x + left.width).toBeLessThan(right.x);
      expect(await page.locator('#hud .p1').evaluate((p) => p.scrollWidth - p.clientWidth)).toBeLessThanOrEqual(0);
      await page.evaluate(() => { const g = window.kirbyMelee, w = g.world!; w.damageShip(w.ships[0], 9999); while (!w.over) w.step([]); g.showResult(); });
      await expect(page.locator('#over')).toContainText('WWWWWWWWWWWWWWWW wins!');
      const title = (await page.locator('#over h1').boundingBox())!;
      expect(title.x).toBeGreaterThanOrEqual(0);
      expect(title.x + title.width).toBeLessThanOrEqual(width);
    });
  });
}
