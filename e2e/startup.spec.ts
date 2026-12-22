// Before the game is up, and when it breaks: the loading screen, files that don't arrive, frames that
// fail, and saved tweaks that hang the page. (What the "could not start" screen says of a bad config: e2e/editor.spec.ts.)
import { test, expect, openGame, waitForGame, noPixels, TWEAKS_KEY } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

test.use({ viewport: { width: 640, height: 400 } });

const TWEAKS = { 'config/teams.json': { budgetStep: 10 } };

test('the title and "Loading" show until the game has its files', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route('**/config/game.json', async (route) => { await held; await route.continue(); });
  await openGame(page, { wait: false });
  await expect(page.locator('#loading')).toHaveText(/^\s*KIRBY MELEE\s*Loading\.\.\.\s*$/, { useInnerText: true });
  arrive();
  await waitForGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#loading')).toHaveCount(0);
});

test('when the code itself does not arrive, the page says so and offers a reload', async ({ page }) => {
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  await openGame(page, { wait: false });
  await expect(page.locator('#loading')).toHaveText(/^\s*KIRBY MELEE\s*The game could not be downloaded.*Reload\s*$/s, { useInnerText: true });
  await page.unroute(/\/assets\/.*\.js$/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await waitForGame(page);
});

test('one dropped request does not stop the game from starting', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort(), { times: 1 });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
});

test('a file that never arrives is named, with a reload and no blame for the tweaks', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort());
  await openGame(page, { tweaks: TWEAKS, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/^Could not download config\/game\.json \(.*\)\s*Check your internet connection, then reload\.$/);
  await expect(page.locator('#fatal button')).toHaveText(['Reload']);
  await page.unroute('**/config/game.json');
  await page.click('#btn-fatal-reload');
  await waitForGame(page);
});

test.describe('a frame that fails', () => {
  test.use({ allowedErrors: /frame test error/ });

  /** Let the loop run, without drawing; the next `times` steps of the world fail. */
  const failSteps = (page: Page, times: number) => page.evaluate((times) => {
    const k = window.kirbyMelee, { step } = k.world!;
    k.setRendering(false);
    k.world!.step = function (inputs) { if (times-- > 0) throw new Error('frame test error'); step.call(this, inputs); };
    k.setManual(false);
  }, times);

  test('once does not stop a local match, and each error is reported once', async ({ page }) => {
    const reports: string[] = [];
    page.on('pageerror', (e) => reports.push(e.message));
    await openGame(page);
    await page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, true], seed: 1 }));
    await failSteps(page, 3);
    await page.waitForFunction(() => window.kirbyMelee.world!.time > 0.5);
    await expect(page.locator('#hud')).toBeVisible();
    await expect(page.locator('#fatal')).toHaveCount(0);
    expect(reports).toEqual(['frame test error']);
    // The keys still work.
    await page.keyboard.press('Escape');
    await expect(page.locator('#pause')).toBeVisible();
  });

  test('again and again stops the game, with a reload', async ({ page }) => {
    const reports: string[] = [];
    page.on('pageerror', (e) => reports.push(e.message));
    await openGame(page);
    await failSteps(page, Infinity);
    await expect(page.locator('#fatal')).toContainText('The game stopped');
    await expect(page.locator('#fatal pre')).toHaveText('frame test error');
    expect(reports).toEqual(['frame test error']);
    await page.click('#btn-fatal-reload');
    await waitForGame(page);
  });

  test('ends an online match, with a message', async ({ page }) => {
    await openGame(page);
    const sent = await page.evaluate(() => {
      const k = window.kirbyMelee, sent: string[] = [];
      k.setRendering(false);
      k.connectOnline({ send: (m: { type: string }) => { sent.push(m.type); }, close() {} } as unknown as NetLink, 1, 'TEST');
      k.online!.beginMatch({ seed: 1, mode: 'duel', ships: ['talon_interceptor', 'bastion_carrier'], hazards: 'normal', delayTicks: 3, hashEvery: 60 } as Parameters<NonNullable<typeof k.online>['beginMatch']>[0]);
      k.holdEsc = () => { delete (k as Partial<typeof k>).holdEsc; throw new Error('frame test error'); }; // part of a frame that no other check covers
      k.setManual(false);
      return sent;
    });
    expect(sent).toContain('hello');
    await expect(page.locator('#toast')).toHaveText('Something went wrong in the online game, so it ended.');
    await expect(page.locator('#menu')).toBeVisible();
    expect(await page.evaluate(() => window.kirbyMelee.online)).toBeNull();
  });
});

test.describe('saved tweaks that hang the page', () => {
  /** The page never gets a frame once the game runs, as if the first had never ended. */
  const hang = (page: Page) => page.addInitScript(() => {
    if (sessionStorage.getItem('hung')) return;
    sessionStorage.setItem('hung', '1');
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (run) => { window.requestAnimationFrame = () => 0; return requestAnimationFrame(run); };
  });

  // Not with openGame, which takes over the clock.
  const start = async (page: Page, tweaks: object) => {
    await noPixels(page);
    await page.addInitScript(([key, files]) => localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files })), [TWEAKS_KEY, tweaks] as const);
    await page.goto('/');
    await page.waitForFunction(() => window.kirbyMelee, null, { polling: 100 }); // (not on frames, as there may be none)
  };

  test('are left out if the player likes, on the next load', async ({ page }) => {
    await hang(page);
    await start(page, TWEAKS);
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
    await expect(page.locator('#fatal button')).toHaveText(['Start without tweaks', 'Delete all tweaks', 'Try again with them']);
    await page.click('#btn-fatal-reload');
    await page.waitForFunction(() => window.kirbyMelee?.tweaks.tweaked === 1);
  });

  test('a game that got going is not taken for one that hung', async ({ page }) => {
    await start(page, TWEAKS);
    await page.waitForFunction(() => sessionStorage.getItem('kirbyMelee.starting') === null, null, { timeout: 30_000 });
    await page.reload();
    await page.waitForFunction(() => window.kirbyMelee);
    await expect(page.locator('#fatal')).toHaveCount(0);
  });
});
