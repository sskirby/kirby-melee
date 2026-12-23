// A gauntlet run, moved through as a player does. Its rules are tested in test/gauntlet.test.ts.
import { test, expect, noPixels, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

test.use({ viewport: { width: 1400, height: 900 } });
test.beforeEach(({ page }) => noPixels(page));

const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await tick(page); };
const state = (page: Page) => page.evaluate(() => window.kirbyMelee.state);
/** End the fight: player i's ship is destroyed, or both, the other left with this much crew. */
const destroy = async (page: Page, i: number, left = 5, both = false) => {
  await page.evaluate(([i, left, both]) => {
    const w = window.kirbyMelee.world!;
    w.ships[1 - i].crew = left;
    w.ships[1 - i].invuln = both ? 0 : 99; // (from whatever is flying about)
    for (const ship of both ? w.ships : [w.ships[i]]) w.damageShip(ship, 999);
  }, [i, left, both] as const);
  await tick(page, 230); // (a second longer than it takes the choice to come up, which clicks have to wait)
};
const openGauntlet = async (page: Page) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await page.locator('#players .ships [data-id="talon_interceptor"]').click();
};
const offers = (page: Page) => page.locator('#gauntlet-between .offers button');
const ship = (page: Page) => page.evaluate(() => { const { cfg, crew } = window.kirbyMelee.world!.ships[0]; return { id: cfg.id, crew, regen: cfg.energy.regenPerSecond }; });

test('a run: pick a ship, win, choose with the keys, lose, and find the run on the list', async ({ page }) => {
  await openGauntlet(page);
  await expect(page.locator('#gauntlet .none')).toContainText('None yet');
  await expect(page.locator('#players .player')).toHaveCount(1);
  await expect(page.locator('#hazard-level')).not.toBeVisible();
  await press(page, 'KeyG'); // switches a duel's player to the computer: nothing here
  expect(await state(page)).toBe('menu');
  await press(page, 'KeyF');
  expect(await state(page)).toBe('playing');
  await expect(page.locator('#run-line')).toHaveText('Fight 1 of 8 · 0 points');
  expect(await page.evaluate(() => window.kirbyMelee.controllers.map((c) => 'human' in c))).toEqual([true, false]);

  await destroy(page, 1, 5);
  await expect(page.locator('#gauntlet-between h1')).toHaveText('Fight 1 of 8 won');
  await expect(offers(page)).toHaveCount(3);
  await expect(offers(page).first()).toContainText('Repair');
  await expect(offers(page).first()).toHaveClass(/sel/);
  // No fire key takes a choice, nor does time.
  await press(page, 'KeyF');
  // The ship stands still meanwhile, wherever it was heading, and the screen is read out.
  const places = () => page.evaluate(() => window.kirbyMelee.world!.ships.map(({ x, y }) => [x, y]));
  const before = await places();
  await page.evaluate(() => { const { sound } = window.kirbyMelee, { reset } = sound; sound.reset = () => { sound.reset = reset; reset.call(sound); document.body.dataset.quiet = ''; }; });
  await tick(page, 1200);
  await expect(page.locator('body'), 'no engine goes on').toHaveAttribute('data-quiet');
  expect(await state(page)).toBe('between');
  expect(await places()).toEqual(before);
  await expect(page.locator('#announcer')).toContainText(/Fight 1 of 8 won\. .* in all\. Talon Interceptor: 8 of 12 crew.* Pick one: Repair/);
  const [next, points] = await page.evaluate(() => { const { fight, points } = window.kirbyMelee.gauntlet!; return [fight.ship.id, points]; });
  await press(page, 'KeyD');
  await expect(offers(page).nth(1)).toHaveClass(/sel/);
  await press(page, 'KeyA');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await page.evaluate(() => window.kirbyMelee.world!.ships[1].cfg.id)).toBe(next);
  // 5 left, 3 back with the win and 4 with the repair, as no more fit.
  expect(await ship(page)).toMatchObject({ id: 'talon_interceptor', crew: 12 });
  await expect(page.locator('#run-line')).toContainText(`Fight 2 of 8 · ${points} points`);

  await destroy(page, 0);
  await expect(page.locator('#over h1')).toHaveText('Run over');
  await expect(page.locator('#run-points')).toHaveText(`${points} points`);
  await expect(page.locator('#over')).toContainText('Your best run yet!');
  await expect(page.locator('#announcer')).toContainText(`${points} points. Your best run yet!`);
  await expect(page.locator('#tally')).toHaveCount(0);
  await expect(page.locator('#btn-replay')).toBeVisible();
  await press(page, 'Escape');
  await expect(page.locator('#gauntlet .best-runs li')).toHaveText([new RegExp(`Talon Interceptor.*1 of 8.*${points}`)]);
  // The menu and the list are still there after a reload.
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#gauntlet .best-runs li')).toHaveCount(1);
});

test('an upgrade clicked is on the ship in the next fight, and a new run starts without it', async ({ page }) => {
  await openGauntlet(page);
  await page.evaluate(() => { const g = window.kirbyMelee.config.gauntlet; g.upgrades = g.upgrades.filter((u) => u.id === 'reactor'); });
  await page.locator('#btn-fight').click();
  await destroy(page, 1);
  await offers(page).filter({ hasText: 'Tuned reactor' }).click();
  expect((await ship(page)).regen).toBeCloseTo(3 * 1.25);
  await destroy(page, 0, 5, true);
  await expect(page.locator('#over')).toContainText('took each other out in fight 2 of 8');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await ship(page)).toMatchObject({ regen: 3, crew: 12 });
  await expect(page.locator('#run-line')).toHaveText('Fight 1 of 8 · 0 points');
});

test('leaving halfway keeps what was won, and holding Esc is what leaves', async ({ page }) => {
  await openGauntlet(page);
  await press(page, 'Enter');
  await destroy(page, 1);
  await press(page, 'Escape'); // a tap
  await tick(page, 90);
  expect(await state(page)).toBe('between');
  await page.keyboard.down('Escape');
  await tick(page, 70);
  await page.keyboard.up('Escape');
  expect(await state(page)).toBe('menu');
  await expect(page.locator('#gauntlet .best-runs li')).toHaveCount(1);
  // In a duel afterwards nothing of the run is left.
  await press(page, 'KeyT');
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('duel');
  await press(page, 'Enter');
  await destroy(page, 1);
  await expect(page.locator('#over h1')).toHaveText('You win!');
  await expect(page.locator('#run-points')).toHaveCount(0);
});

test('runs with tweaked ships are not kept', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/ships/talon_interceptor.json': { crew: 90 } } });
  await page.getByRole('button', { name: 'Gauntlet' }).click();
  await expect(page.locator('#gauntlet .none')).toContainText('not kept');
  await press(page, 'Enter');
  await destroy(page, 1);
  await press(page, 'Enter');
  await destroy(page, 0);
  await expect(page.locator('#over')).toContainText('Runs with tweaked ships or rules are not kept.');
  expect(await page.evaluate(() => localStorage.getItem('kirbyMelee.gauntlet'))).toBeNull();
});

test('clearing the last fight wins the gauntlet', async ({ page }) => {
  await openGauntlet(page);
  await page.evaluate(() => { window.kirbyMelee.config.gauntlet.fights.length = 1; });
  await press(page, 'Enter');
  await destroy(page, 1);
  await expect(page.locator('#over h1')).toHaveText('Gauntlet cleared!');
  await expect(page.locator('#over')).toContainText('Cleared');
});

test('each fight has the crew, pilot, hazards and seed the run says, whatever the menu was set to', async ({ page }) => {
  await openGame(page);
  const fights = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.setHazardLevel('high');
    k.setHuman(0, false);
    for (const i of [0, 1]) k.setSkill(i, 'hard');
    k.setMode('gauntlet');
    k.choose(0, 'talon_interceptor');
    const seen: unknown[] = [], newWorld = k.newWorld.bind(k);
    k.newWorld = (ships, humans, seed, start) => { seen.push([ships.map((s) => s.id), humans, seed, start]); newWorld(ships, humans, seed, start); };
    k.startMatch({ seed: 21 });
    const run = k.gauntlet!, said = () => [[run.ship.id, run.fight.ship.id], [true, false], run.fight.seed, { crew: [run.crew, null], skills: ['normal', run.fight.skill], hazards: run.fight.hazards }];
    const want = [said()];
    k.endGauntletFight(run, { crew: [4, 0] } as never);
    k.chooseOffer(run.offers.findIndex((o) => 'upgrade' in o && !o.upgrade.multiply.crew));
    want.push(said());
    return { seen, want, crew: k.world!.ships[0].crew, full: k.world!.ships[0].cfg.crew };
  });
  expect(fights.seen).toEqual(fights.want);
  expect(fights.crew, 'hurt').toBeLessThan(fights.full);
  // The player flies, though the computer had the seat in a duel: the pause screen tells their keys.
  await press(page, 'Escape');
  await expect(page.locator('#pause-keys .p0')).toBeVisible();
});

test('the player\'s keys take the focus back from "End the run", and a fight that failed to start can be tried again', async ({ page }) => {
  await openGauntlet(page);
  await press(page, 'Enter');
  await destroy(page, 1);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  await expect(page.locator('#btn-between-quit')).toBeFocused();
  await press(page, 'KeyA');
  await expect(offers(page).nth(1)).toHaveClass(/sel/);
  await page.evaluate(() => {
    const k = window.kirbyMelee, { newWorld } = k;
    k.newWorld = () => { k.newWorld = newWorld; throw new Error('once'); };
    try { k.chooseOffer(k.gauntletChoice); } catch { /* as a frame would */ }
    k.render();
  });
  await expect(offers(page)).toHaveText([/Carry on/]);
  await expect(offers(page).first()).toHaveClass(/sel/);
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  await expect(page.locator('#run-line')).toContainText('Fight 2 of 8');
  expect(await page.evaluate(() => window.kirbyMelee.gauntlet!.upgrades.length)).toBe(1);
});

test('what else is on the page keeps out of a run, and a run out of it', async ({ page }) => {
  await openGauntlet(page);
  const them = () => page.evaluate(() => { const { ship, human, ready } = window.kirbyMelee.picks[1]; return { ship, human, ready }; });
  const before = await them();
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowDown']) await press(page, key);
  await page.evaluate(() => { const [, k] = window.kirbyMelee.config.controls.players; window.kirbyMelee.keys.pressed.add(k.primary).add(k.secondary); });
  await tick(page);
  expect(await them(), 'player 2\'s keys do nothing').toEqual(before);
  // Tweaks saved now count from the next run.
  await page.evaluate(() => window.kirbyMelee.applyTweaks({ 'config/gauntlet.json': { choices: 2 } }));
  await press(page, 'Enter');
  await destroy(page, 1);
  await expect(offers(page)).toHaveCount(2);
  await press(page, 'Enter');
  await destroy(page, 0);
  expect(await page.evaluate(() => window.kirbyMelee.tally.wins), 'no part of the score of duels').toEqual([0, 0]);
  await press(page, 'Escape');
  await page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'));
  await expect(page.locator('#mode-tabs button')).toHaveText(['Duel', 'Team battle']);
  await page.evaluate(() => window.kirbyMelee.setMode('gauntlet'));
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('duel');
});

for (const [hasTouch, sizes] of [[true, [[568, 320], [661, 331], [844, 390], [1024, 768], [768, 1024], [1180, 820]]], [false, [[960, 640], [1024, 640], [1280, 720], [1400, 900], [1920, 1080]]]] as const) {
  test.describe(hasTouch ? 'on a phone or tablet' : 'on a computer', () => {
    test.use({ hasTouch, isMobile: hasTouch });

    test('switching to the gauntlet moves nothing in the menu, and nothing covers its text', async ({ page }) => {
      await openGame(page);
      const layout = () => page.evaluate(() => ['#menu h1', '#mode-tabs', '#players', '#players > :first-child', '#players > :last-child', '#menu-bar'].map((sel) => {
        const { x, y, width } = document.querySelector(sel)!.getBoundingClientRect();
        return [sel, Math.round(x), Math.round(y), Math.round(width)];
      }));
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => window.kirbyMelee.setMode('duel'));
        const duel = await layout();
        await page.evaluate(() => window.kirbyMelee.setMode('gauntlet'));
        // (The lit tab's bolder name takes a few pixels, more in some fonts.)
        const moved = (await layout()).filter((box, i) => box.some((v, j) => typeof v === 'number' && Math.abs(v - (duel[i][j] as number)) > 8));
        expect(moved, `${width}x${height}`).toEqual([]);
        const covered = await page.evaluate(async () => {
          const k = window.kirbyMelee, range = document.createRange(), hit: string[] = [];
          range.selectNodeContents(document.querySelector('#menu .intro')!);
          const text = range.getBoundingClientRect();
          for (const { id } of k.config.ships) {
            k.choose(0, id);
            await new Promise(requestAnimationFrame);
            for (const card of document.querySelectorAll('.picked-sheet')) {
              const c = card.getBoundingClientRect();
              if (c.width && c.right > text.left && c.left < text.right && c.bottom > text.top && c.top < text.bottom) hit.push(id);
            }
          }
          return hit;
        });
        expect(covered, `${width}x${height}`).toEqual([]);
      }
      if (!hasTouch) return;
      await page.locator('#btn-fight').tap();
      await tick(page);
      const line = (await page.locator('#run-line').boundingBox())!, pause = (await page.locator('#touch-pause').boundingBox())!;
      expect(line.y, 'clear of the pause button').toBeGreaterThanOrEqual(pause.y + pause.height);
    });
  });
}

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true });

  for (const [what, sel] of [['the first choice', '#gauntlet-between .offers button'], ['End the run', '#btn-between-quit']]) {
    test(`a thumb still flying, or lifting off the stick, does not press ${what}`, async ({ page }) => {
      await openGame(page);
      const begin = async () => {
        await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('gauntlet'); k.choose(0, 'talon_interceptor'); k.startMatch({ seed: 5 }); });
        await tick(page);
      };
      await begin();
      await destroy(page, 1);
      const button = (await page.locator(sel).first().boundingBox())!, stick = await page.evaluate(() => innerWidth / 2);
      const thumb = { x: Math.min(button.x + button.width / 2, stick - 10), y: button.y + button.height / 2, id: 1 }; // over the button, and the stick before it
      await begin();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [thumb] });
      await destroy(page, 1);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await tick(page);
      expect(await state(page), 'lifted').toBe('between');
      await page.evaluate(() => { window.kirbyMelee.dialogGrace = 1; }); // as it comes up
      await page.touchscreen.tap(thumb.x, thumb.y);
      await tick(page);
      expect(await state(page), 'tapped at once').toBe('between');
      await tick(page, 70);
      await page.touchscreen.tap(thumb.x, thumb.y);
      expect(await state(page)).not.toBe('between');
    });
  }
});
