// What players who ask for less motion, or use a screen reader, get.
import { test, expect, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';

/** The ship Player 2 is seen to have picked, as a screen reader finds it. */
const marked = (page: Page) => page.locator('#players .player').nth(1).locator('li[aria-current="true"]');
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

test('on the menu a screen reader is told each player\'s ship and who is ready', async ({ page }) => {
  await openGame(page);
  const [id, name] = await page.evaluate(() => { const s = window.kirbyMelee.config.ships[3]; return [s.id, s.name]; });
  await page.locator('#players .player').nth(1).locator(`.ships li[data-id="${id}"]`).click();
  await expect(marked(page)).toHaveCount(1);
  await expect(marked(page)).toHaveAttribute('data-id', id);
  await expect(heard(page)).toContainText(`Player 2: ${name}.`);

  const ready = page.locator('.ready-tag');
  await expect(ready.nth(0)).toHaveAttribute('aria-hidden', 'true');
  await expect(ready.nth(1)).toHaveAttribute('aria-hidden', 'true');
  await page.evaluate(() => { const k = window.kirbyMelee; k.picks[1].ready = true; k.render(); });
  await expect(ready.nth(0)).toHaveAttribute('aria-hidden', 'true');
  await expect(ready.nth(1)).toHaveAttribute('aria-hidden', 'false');
  await expect(heard(page)).toContainText(`Player 2: ${name}, ready.`);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect(heard(page)).not.toContainText(name);
});

test('messages and results reach a screen reader through a live region that is always there', async ({ page }) => {
  await openGame(page);
  await expect(heard(page)).toHaveAttribute('role', 'status');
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
  const title = await page.locator('#over h1').innerText(), sub = await page.locator('#over h1 + p').innerText();
  expect(title).toMatch(/^Player 1 wins!$/);
  await expect(heard(page)).toContainText(`${title} ${sub}`);
  await expect(heard(page)).toHaveAttribute('data-same', 'yes');
});

test('between the duels of a team battle a screen reader hears who won, but not the countdown', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.setMode('team');
    k.startMatch({ humans: [true, true], seed: 1 });
    k.tick(1 / 60);
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 1200 && k.state !== 'between'; i++) k.tick(1 / 60);
  });
  await expect(page.locator('#between')).toBeVisible();
  const said = await heard(page).textContent();
  expect(said).toContain(await page.locator('#between h1').innerText());
  expect(said).toContain('is lost.');
  const button = await page.locator('#btn-next').innerText();
  await page.evaluate(() => { for (let i = 0; i < 90; i++) window.kirbyMelee.tick(1 / 60); });
  expect(await page.locator('#btn-next').innerText()).not.toBe(button);
  expect(await heard(page).textContent()).toBe(said);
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
  await page.evaluate(() => window.kirbyMelee.leaveOnline({ reason: 'Your opponent left.' }));
  await expect(heard(page)).toContainText('Your opponent left.');
});
