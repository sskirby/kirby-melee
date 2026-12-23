// What players who ask for less motion, or use a screen reader, get.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

const heard = (page: Page) => page.locator('#announcer');

test('explosions shake the camera unless the system asks for less motion, and the pause screen has a switch that is remembered', async ({ page }) => {
  await openGame(page); // with reduced motion, as every test here (playwright.config.ts)
  const fight = () => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.tick(1 / 60);
  });
  /** How hard a ship blowing up shakes the camera. */
  const shake = () => page.evaluate(() => {
    const { renderer: r, world } = window.kirbyMelee;
    r.shake = 0;
    r.explode({ type: 'explosion', what: 'ship', x: 0, y: 0, size: 50, color: '#ffffff' }, world!);
    return r.shake;
  });
  await fight();
  expect(await shake()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await shake()).toBeGreaterThan(0);

  await page.evaluate(() => window.kirbyMelee.togglePause());
  const group = page.getByRole('group', { name: 'Camera shake' });
  const on = group.getByRole('button', { name: 'On' }), off = group.getByRole('button', { name: 'Off' });
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await on.click();
  await expect(on).toHaveAttribute('aria-pressed', 'true');
  expect(await shake(), 'the player\'s own pick wins').toBeGreaterThan(0);

  await page.reload();
  await waitForGame(page);
  await fight();
  expect(await shake(), 'after a reload').toBeGreaterThan(0);
  await page.evaluate(() => window.kirbyMelee.togglePause());
  await off.click();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await shake()).toBe(0);
});

test('messages and results reach a screen reader through a live region that is always there', async ({ page }) => {
  await openGame(page);
  await expect(heard(page)).toHaveAttribute('role', 'status');
  await expect(heard(page), 'only the line that changed is read').toHaveAttribute('aria-atomic', 'false');
  await heard(page).evaluate((el) => { el.dataset.same = 'yes'; }); // a region made anew with its text would go unread
  await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.toast('Something to know.'); });
  await expect(heard(page)).toContainText('Something to know.');

  // A duel, from its pause to its result.
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 1 });
    k.tick(1 / 60);
    k.togglePause();
  });
  await expect(heard(page)).toContainText('Paused.');
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.togglePause();
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 1200 && k.state !== 'over'; i++) k.tick(1 / 60);
  });
  const title = await page.locator('#over h1').innerText(), sub = await page.locator('#over h1 + div > p:first-child').innerText();
  expect(title).toMatch(/^Player 1 wins!$/);
  await expect(heard(page)).toContainText(`${title} ${sub}`);
  await expect(heard(page)).toHaveAttribute('data-same', 'yes');
});

test('online, a screen reader hears the room code, how joining goes and what the opponent does', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.lobby.show();
    k.lobby.setStatus('No game with that code.', true);
  });
  await expect(heard(page)).toContainText('No game with that code.');
  await page.evaluate(() => { const k = window.kirbyMelee; k.lobby.code = 'QXZT'; k.render(); });
  await expect(heard(page)).toContainText('Your room code: QXZT');
  await page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'QXZT'));

  // The opponent scrolls through the ships, picks one, and looks elsewhere.
  const theirs = (ship: number, ready: boolean, away = false) => page.evaluate(([ship, ready, away]) => {
    const k = window.kirbyMelee;
    Object.assign(k.picks[1], { ship: k.config.ships[ship].id, ready });
    k.online!.away[1] = away;
    k.render();
    return k.config.ships[ship].name;
  }, [ship, ready, away] as const);
  for (const ship of [1, 2]) { await theirs(ship, false); await expect(heard(page)).toContainText('Player 2: choosing.'); }
  await expect(heard(page)).toContainText(`Player 2: ${await theirs(3, true)}, ready.`);
  await theirs(3, false, true);
  await expect(heard(page)).toContainText('Player 2: choosing, switched away.');
  await page.evaluate(() => { const k = window.kirbyMelee; Object.defineProperty(k.editor, 'saving', { value: true }); k.render(); });
  await expect(heard(page)).toContainText('No match can start until they have loaded.');

  // They leave in the middle of the fight.
  await page.evaluate(() => { const k = window.kirbyMelee; k.parted = { reason: 'Your opponent left the game.' }; k.setOverlay('stopped'); });
  await expect(heard(page)).toContainText('Match ended. Your opponent left the game.');
  await page.evaluate(() => window.kirbyMelee.leaveOnline({ reason: 'Someone left.' }));
  await expect(heard(page)).toContainText('Someone left.');
});

test('a spectator hears who switched away, and that only they leave if it lasts', async ({ page }) => {
  await openGame(page);
  const said = (watching: boolean) => page.evaluate((watching) => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    if (!k.online) k.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'QXZT');
    // A match that has stood still for a while, paused by player 1, with player 2 looking elsewhere.
    const o = k.online!;
    for (const [name, value] of Object.entries({ watching, longStalled: true, givesUpIn: 5, lock: { pausedBy: 0, watching: true } })) Object.defineProperty(o, name, { value, configurable: true });
    for (const [name, value] of Object.entries({ onlinePaused: true, netWaiting: () => true, spectating: watching })) Object.defineProperty(k, name, { value, configurable: true });
    o.away = [false, true];
    k.setOverlay(null);
    return document.querySelector('#announcer')!.textContent;
  }, watching);
  const spectator = await said(true);
  expect(spectator).toContain('Player 1 paused the game.');
  expect(spectator).toContain('Player 2 switched away');
  expect(spectator).toContain('You leave the game if this takes too long.');
  const player = await said(false);
  expect(player!.match(/switched away/g)).toHaveLength(1);
  expect(player).toContain('The match ends if this takes too long.');
});
