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
  // An error in a browser extension's script is no failure of the game's.
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'x', filename: 'chrome-extension://x/y.js' })));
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
  await expect(page.getByRole('alert'), 'read out by a screen reader').toContainText('could not be downloaded');
  await page.unroute(/\/assets\/.*\.js$/);
  await page.getByRole('button', { name: 'Reload' }).click();
  await waitForGame(page);
});

test.describe('code that does not run', () => {
  test.use({ allowedErrors: /Invalid or unexpected token/ });
  test('is said so, not waited for', async ({ page }) => {
    await page.route(/\/assets\/index.*\.js$/, (route) => route.fulfill({ contentType: 'text/javascript', body: 'let a = @;' }));
    await openGame(page, { wait: false });
    await expect(page.locator('#loading')).toHaveText(/^\s*KIRBY MELEE\s*The game does not run in this browser.*Reload\s*$/s, { useInnerText: true });
  });
});

test('opened from disk, the page says how to serve it', async ({ page }) => {
  await page.goto(new URL('../dist/index.html', import.meta.url).href);
  await expect(page.locator('#loading')).toContainText('Run "mise run serve"');
});

test('one dropped request does not stop the game from starting', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort(), { times: 1 });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
});

test('with the shipped copy of the config out of reach, a mistake is still named and a missing file is a failed download', async ({ page }) => {
  await page.route('**/assets/shipped-config-*.js', (route) => route.abort());
  await openGame(page, { tweaks: { 'config/game.json': { render: 5 } }, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/render must be an object, not 5/);
  await expect(page.locator('#btn-fatal-notweaks')).toBeVisible();
  await page.route('**/config/net.json', (route) => route.fulfill({ status: 404 }));
  await page.reload();
  await expect(page.locator('#fatal pre')).toHaveText(/^Could not download what config\/net\.json leaves out \(.*\)\s*Check your internet connection, then reload\.$/);
});

test('a file that never arrives is named, with a reload and no blame for the tweaks', async ({ page }) => {
  await page.route('**/config/game.json', (route) => route.abort());
  await openGame(page, { tweaks: TWEAKS, wait: false });
  await expect(page.locator('#fatal pre')).toHaveText(/^Could not download config\/game\.json \(.*\)\s*Check your internet connection, then reload\.$/);
  await expect(page.locator('#fatal').getByRole('alert'), 'read out by a screen reader').toContainText('config/game.json');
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

  test('after five other kinds of error is still reported if it stops the game', async ({ page }) => {
    const reports: string[] = [];
    page.on('pageerror', (e) => reports.push(e.message));
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      let n = 0;
      k.setRendering(false);
      k.tick = () => { throw new Error(`frame test error ${Math.min(++n, 7)}`); };
      k.setManual(false);
    });
    await expect(page.locator('#fatal pre')).toHaveText('frame test error 7');
    expect(reports.map((m) => m.at(-1))).toEqual(['1', '2', '3', '4', '5', '7']);
  });

  test('now and then does not stop the game, and neither does a key whose action fails', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      // Frames by hand, a second and more of good ones between two that fail.
      const { tick } = k;
      let now = k.last, n = 0;
      k.tick = () => { if (n++ % 15 === 0) throw new Error('frame test error'); };
      k.manual = false;
      const { requestAnimationFrame } = window;
      window.requestAnimationFrame = () => 0;
      for (let i = 0; i < 15 * 12; i++) k.frame(now += 100);
      // The key is dropped with the frame, or every frame would try it again.
      k.tick = tick;
      k.setMode = () => { throw new Error('frame test error'); };
      window.requestAnimationFrame = requestAnimationFrame;
      k.last = performance.now();
      k.frame(performance.now());
    });
    await page.keyboard.press('KeyT');
    await page.waitForFunction(() => window.kirbyMelee.failedFrames === 1 && window.kirbyMelee.steady > 0.3);
    await expect(page.locator('#fatal')).toHaveCount(0);
    await expect(page.locator('#menu')).toBeVisible();
  });

  test('in drawing the menus has them drawn again', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.tick(0); // (the first draws the menus again anyway)
      let left = 2; // (React tries once more by itself)
      Object.defineProperty(k, 'spectating', { configurable: true, get: () => { if (left-- > 0) throw new Error('frame test error'); return false; } });
      const { tick } = k;
      k.tick = () => { k.tick = tick; k.render(); };
      k.setManual(false);
    });
    await expect.poll(() => page.evaluate(() => window.kirbyMelee.reported.size)).toBe(1);
    await expect(page.locator('#menu')).toBeVisible();
  });

  test('at the end of a team duel does not record it twice', async ({ page }) => {
    await openGame(page);
    const duels = await page.evaluate(() => {
      const k = window.kirbyMelee;
      k.setRendering(false);
      k.startMatch({ teams: [['talon_interceptor', 'bastion_carrier'], ['bastion_carrier', 'talon_interceptor']], humans: [false, false], seed: 1 });
      const { result } = k.sound;
      k.sound.result = () => { k.sound.result = result; throw new Error('frame test error'); };
      const world = k.world!;
      world.over = true;
      world.winner = 0;
      window.requestAnimationFrame = () => 0;
      k.manual = false;
      for (let i = 1; i < 10; i++) k.frame(k.last + 20);
      return k.teamMatch!.duels.length;
    });
    expect(duels).toBe(1);
    await expect(page.locator('#between')).toBeVisible();
  });

  test('again and again in an online room tells the other side goodbye', async ({ page }) => {
    await openGame(page);
    await page.evaluate(() => {
      const k = window.kirbyMelee, sent: string[] = [];
      Object.assign(window, { sent });
      k.setRendering(false);
      k.connectOnline({ send: (m: { type: string }) => { sent.push(m.type); }, close() {} } as unknown as NetLink, 0, 'TEST');
      k.tick = () => { throw new Error('frame test error'); };
      k.setManual(false);
    });
    await expect(page.locator('#fatal')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toContain('bye');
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
  /** The page never gets a frame once the game runs, as if the first had never ended, and is thrown away without a goodbye. */
  const hang = (page: Page) => page.addInitScript(() => {
    if (sessionStorage.getItem('hung')) return;
    sessionStorage.setItem('hung', '1');
    const { requestAnimationFrame } = window;
    window.requestAnimationFrame = (run) => { window.requestAnimationFrame = () => 0; return requestAnimationFrame(run); };
    window.addEventListener('pagehide', (e) => e.stopImmediatePropagation());
  });

  // Not with openGame, which takes over the clock.
  const start = async (page: Page, tweaks: object, query = '') => {
    await noPixels(page);
    await page.addInitScript(([key, files]) => localStorage.setItem(key, JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: 1, files })), [TWEAKS_KEY, tweaks] as const);
    await page.goto(`/${query}`);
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

  test('are left out without losing an invite', async ({ page }) => {
    await page.addInitScript(() => { if (!location.search.includes('notweaks')) sessionStorage.setItem('kirbyMelee.starting', '1'); });
    await openGame(page, { tweaks: TWEAKS, query: '?join=ABCDE', wait: false });
    await page.route(/peerjs\.com/, (route) => route.abort());
    await Promise.all([page.waitForURL(/notweaks/), page.click('#btn-fatal-notweaks')]);
    expect(new URL(page.url()).searchParams.get('join')).toBe('ABCDE');
  });

  test('are found out while the game is being set up too', async ({ page }) => {
    // Building the game needs a WebGL context: look at the mark as it asks for one.
    await page.addInitScript(() => {
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof getContext>) {
        (window as { markThen?: string | null }).markThen ??= sessionStorage.getItem('kirbyMelee.starting');
        return getContext.apply(this, args);
      } as typeof getContext;
    });
    await openGame(page, { tweaks: TWEAKS });
    expect(await page.evaluate(() => (window as { markThen?: string | null }).markThen)).toBe('1');
  });

  test('are not suspected when a healthy game is reloaded at once', async ({ page }) => {
    // No second frame comes before the reload.
    await page.addInitScript(() => {
      const { requestAnimationFrame } = window;
      window.requestAnimationFrame = (run) => { window.requestAnimationFrame = () => 0; return requestAnimationFrame(run); };
    });
    await start(page, TWEAKS);
    expect(await page.evaluate(() => sessionStorage.getItem('kirbyMelee.starting'))).toBe('1');
    await page.evaluate(() => { window.kirbyMelee.last = performance.now(); }); // (however slow this machine is)
    await page.reload();
    await page.waitForFunction(() => window.kirbyMelee, null, { polling: 100 });
    await expect(page.locator('#fatal')).toHaveCount(0);
  });

  test('are suspected when a game that crawls is reloaded', async ({ page }) => {
    // Every frame takes over a second, by its clock.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('crawled')) return;
      const { requestAnimationFrame } = window;
      let now = performance.now();
      window.requestAnimationFrame = (run) => requestAnimationFrame(() => { run(now += 1500); sessionStorage.setItem('crawled', '1'); });
    });
    await start(page, TWEAKS);
    await page.waitForFunction(() => window.kirbyMelee.played > 2, null, { polling: 100 });
    await page.reload();
    await expect(page.locator('#fatal')).toContainText('Start without your tweaks?');
  });

  test('a game that got going is not taken for one that hung', async ({ page }) => {
    await start(page, TWEAKS);
    await page.waitForFunction(() => sessionStorage.getItem('kirbyMelee.starting') === null, null, { timeout: 30_000 });
    await page.reload();
    await page.waitForFunction(() => window.kirbyMelee);
    await expect(page.locator('#fatal')).toHaveCount(0);
  });
});
