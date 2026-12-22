// The menu and the overlays (drawn by src/ui.tsx) follow the game's state and drive it with clicks.
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

// State checks only: the 3D view isn't drawn, which would make hundreds of steps very slow.
const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);

test('clicking picks a ship and switches human / computer', async ({ page }) => {
  await openGame(page);
  const p2 = page.locator('#players .player').nth(1);
  const id = await page.evaluate(() => window.kirbyMelee.config.ships[3].id);
  await p2.locator(`.ships li[data-id="${id}"]`).click();
  await expect(p2.locator('.ships li.sel')).toHaveAttribute('data-id', id);
  expect(await page.evaluate(() => window.kirbyMelee.picks[1].ship)).toBe(id);

  await expect(p2.locator('.keys.fly')).toBeHidden(); // computer: no flight keys
  await p2.getByRole('button', { name: 'Human' }).click();
  await expect(p2.getByRole('button', { name: 'Human' })).toHaveAttribute('aria-pressed', 'true');
  await expect(p2.locator('.keys.fly')).toBeVisible();
});

test('the team picker changes budget and shows the stat card on hover', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Team battle' }).click();
  const p1 = page.locator('#players .player').first();
  const before = Number(await p1.locator('.budget .val').textContent());
  await p1.getByTitle('Bigger budget').click();
  const after = await page.evaluate(() => window.kirbyMelee.picks[0].budget);
  expect(after).toBeGreaterThan(before);
  await expect(p1.locator('.budget .val')).toHaveText(String(after));

  const first = p1.locator('.team-list li').first();
  const name = await page.evaluate(() => { const k = window.kirbyMelee; return k.ship(k.picks[0].team[0]).name; });
  await first.hover();
  await expect(page.locator('#ship-tip h3')).toContainText(name);
  await page.mouse.move(700, 5);
  await expect(page.locator('#ship-tip')).toHaveCount(0);
});

test('a duel shows the HUD, pauses on Esc, and ends on the result screen', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
  });
  await tick(page, 2);
  await expect(page.locator('#menu')).toHaveCount(0);
  await expect(page.locator('#hud .p0 .ship')).toHaveText(await page.evaluate(() => window.kirbyMelee.config.ships[0].name));
  await expect(page.locator('#hud .p1 .ship')).toContainText('(CPU)');
  await expect(page.locator('#hud .p0 .crew .label')).toHaveText(/^Crew \d+$/);

  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#pause h1')).toHaveText('Paused');
  // The human's battle keys, with their ship's ability names; none for the computer player.
  const ship = await page.evaluate(() => window.kirbyMelee.config.ships[0]);
  const keys = page.locator('#pause-keys .p0');
  await expect(keys).toContainText(ship.name);
  await expect(keys).toContainText(`F${ship.primary!.name}`);
  await expect(keys).toContainText(`G${ship.secondary!.name}`);
  await expect(keys).toContainText('A  DTurn');
  await expect(keys).toContainText('WThrust');
  await expect(page.locator('#pause-keys .p1')).toHaveCount(0);
  // Both fighting ships' full stat sheets, the computer's too, on their players' sides.
  const ships = await page.evaluate(() => window.kirbyMelee.config.ships.slice(0, 2));
  for (const [i, s] of ships.entries()) {
    const sheet = page.locator(`#pause .pause-ship.p${i}`);
    await expect(sheet.locator('h3')).toContainText(s.name);
    await expect(sheet).toContainText(`Player ${i + 1}${i ? ' (CPU)' : ''}`);
    await expect(sheet).toContainText(`Primary: ${s.primary!.name}`);
    await expect(sheet).toContainText(`Special: ${s.secondary!.name}`);
  }
  // The sheets are a little see-through, so a ship under one still shows (the hover card isn't).
  const alpha = await page.locator('#pause .pause-ship.p0').evaluate((el) => Number(/\/ ([\d.]+)\)$/.exec(getComputedStyle(el).backgroundColor)?.[1]));
  expect(alpha).toBeGreaterThan(0.6);
  expect(alpha).toBeLessThan(0.85);
  const [left, menu, right] = await Promise.all(['.pause-ship.p0', '#btn-resume', '.pause-ship.p1']
    .map(async (sel) => (await page.locator(`#pause ${sel}`).boundingBox())!.x));
  expect(left).toBeLessThan(menu);
  expect(menu).toBeLessThan(right);
  // Too narrow for three columns: the sheets go side by side under the menu.
  await page.setViewportSize({ width: 900, height: 700 });
  const box = (sel: string) => page.locator(`#pause ${sel}`).boundingBox().then((b) => b!);
  const [quit, p0, p1] = await Promise.all([box('#btn-quit'), box('.pause-ship.p0'), box('.pause-ship.p1')]);
  expect(p0.y).toBeGreaterThan(quit.y);
  expect(p1.y).toBe(p0.y);
  expect(p0.x).toBeLessThan(p1.x);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole('button', { name: /Resume/ }).click();
  await expect(page.locator('#pause')).toHaveCount(0);

  // Blow up player 2's ship: player 1 wins.
  await page.evaluate(() => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[1], 999); });
  await tick(page, 200);
  await expect(page.locator('#over h1')).toHaveText('Player 1 wins!');
  await page.getByRole('button', { name: /Change ships/ }).click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('two players\' pause cards stay three across, or both go under the menu, beside a scrollbar', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 1 });
  });
  await tick(page, 2);
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#pause .pause-ship.p1')).toContainText('Player 2');
  await expect(page.locator('#pause .pause-ship.p1')).not.toContainText('(CPU)');
  // The test browser hides scrollbars; a desktop one takes about 15px off a short screen that scrolls.
  await page.addStyleTag({ content: '#pause { padding-right: 15px }' });
  const box = (sel: string) => page.locator(`#pause ${sel}`).boundingBox().then((b) => b!);
  for (const width of [1200, 1215, 1240, 1300]) {
    await page.setViewportSize({ width, height: 400 });
    const [p0, p1] = await Promise.all([box('.pause-ship.p0'), box('.pause-ship.p1')]);
    expect(p1.y, `at ${width}px`).toBe(p0.y);
  }
});

test('either player quits a paused duel from the keyboard', async ({ page }) => {
  await openGame(page);
  const start = () => page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 1 });
  });
  for (const [down, up] of [['KeyS', 'KeyW'], ['ArrowDown', 'ArrowUp']]) {
    await start();
    await tick(page, 2);
    await page.keyboard.press('Escape');
    await tick(page);
    await expect(page.locator('#btn-resume')).toHaveClass(/sel/);
    await expect(page.locator('#pause-keys .p1')).toContainText('←  →Turn');
    await page.keyboard.press(down);
    await tick(page);
    await expect(page.locator('#btn-quit')).toHaveClass(/sel/);
    await page.keyboard.press(up);
    await tick(page);
    await expect(page.locator('#btn-resume')).toHaveClass(/sel/);
    await page.keyboard.press(down);
    await tick(page);
    await page.keyboard.press('Enter');
    await tick(page);
    await expect(page.locator('#menu')).toBeVisible();
    expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('menu');
  }

  // Enter on Resume carries on with the match.
  await start();
  await tick(page, 2);
  await page.keyboard.press('Escape');
  await tick(page);
  await page.keyboard.press('Enter');
  await tick(page);
  await expect(page.locator('#pause')).toHaveCount(0);
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
});

test('crashing to death at speed gets roasted on the result screen', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
    // Fling player 2's ship, down to its last crew member, into the planet.
    const w = k.world!, s = w.ships[1];
    s.crew = 1; s.invuln = 0; s.shield = 0;
    s.x = w.centralBody.x - w.centralBody.r - s.r - 2; s.y = w.centralBody.y; s.vx = 500; s.vy = 0;
  });
  await tick(page, 200);
  await expect(page.locator('#over h1')).toHaveText('Player 1 wins!');
  const name = await page.evaluate(() => window.kirbyMelee.config.ships[1].name);
  const body = await page.evaluate(() => window.kirbyMelee.world!.theme.centralBody.name);
  await expect(page.locator('#over .roast')).toHaveCount(1);
  const roast = await page.locator('#over .roast').textContent();
  expect(roast).not.toMatch(/[{}]/);
  expect(roast!.includes(name) || roast!.includes(body)).toBe(true);

  // Shot down: no roast.
  await page.getByRole('button', { name: /Rematch/ }).click();
  await page.evaluate(() => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[1], 999); });
  await tick(page, 200);
  await expect(page.locator('#over h1')).toHaveText('Player 1 wins!');
  await expect(page.locator('#over .roast')).toHaveCount(0);
});

test('a team battle shows the standings between duels', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.startMatch({ teams: [[ids[0], ids[1]], [ids[2], ids[3]]], humans: [false, false], seed: 1 });
    k.world!.damageShip(k.world!.ships[1], 999);
  });
  await tick(page, 200);
  await expect(page.locator('#between h1')).toHaveText('Player 1 won the duel');
  await expect(page.locator('#between .teams .side')).toHaveCount(2);
  await expect(page.locator('#between .teams .side').nth(1).locator('li.lost')).toHaveCount(1);
  await expect(page.locator('#btn-next')).toContainText(/\d+s\)/);
  await page.locator('#btn-next').click();
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await expect(page.locator('#hud .p1 .roster span.lost')).toHaveCount(1);
});

test('every ship\'s stat card is written out in words', async ({ page }) => {
  await openGame(page);
  const ships = await page.evaluate(() => window.kirbyMelee.config.ships.map((s) => ({ id: s.id, name: s.name })));
  const list = page.locator('#players .player').first().locator('.ships');
  const tip = page.locator('#ship-tip');
  for (const { id, name } of ships) {
    await list.locator(`li[data-id="${id}"]`).hover();
    await expect(tip).toContainText(name);
    const text = await tip.textContent();
    expect(text, id).not.toMatch(/\[object|undefined|NaN/);
  }
});

test('the mute key works on the Play online screen, but not while typing a room code', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Play online' }).click();
  await expect(page.locator('#join-code')).toBeVisible();
  const muted = () => page.evaluate(() => window.kirbyMelee.sound.muted);
  const before = await muted();
  const key = await page.evaluate(() => window.kirbyMelee.config.controls.mute!);
  await page.locator('#join-code').press(key);
  await tick(page);
  expect(await muted()).toBe(before);

  await page.locator('#join-code').blur();
  await page.keyboard.press(key);
  await tick(page);
  expect(await muted()).toBe(!before);
  await expect(page.locator('#join-code')).toBeVisible(); // the dialog stays open
});

test('the key press that says ready does not fire when it starts the match, but the next one does', async ({ page }) => {
  await openGame(page);
  const shots = () => page.evaluate(() => {
    const w = window.kirbyMelee.world!, s = w.ships[0];
    return { state: window.kirbyMelee.state, shots: w.projectiles.filter((p) => p.owner === s).length, full: s.energy === s.cfg.energy.max };
  });
  await page.evaluate(() => { window.kirbyMelee.picks[0].ship = 'talon_interceptor'; });
  await page.keyboard.down('KeyF');
  await tick(page, 20);
  expect(await shots(), 'still held from the picker').toEqual({ state: 'playing', shots: 0, full: true });
  await page.keyboard.up('KeyF');
  await tick(page);
  await page.keyboard.down('KeyF');
  await tick(page, 2);
  expect((await shots()).shots, 'pressed again').toBeGreaterThan(0);
  await page.keyboard.up('KeyF');
});

test('a ready key still held after switching to another window and back does not fire, and one let go meanwhile fires at the next press', async ({ page }) => {
  await openGame(page);
  const shots = () => page.evaluate(() => { const w = window.kirbyMelee.world!; return w.projectiles.filter((p) => p.owner === w.ships[0]).length; });
  await page.evaluate(() => { window.kirbyMelee.picks[0].ship = 'talon_interceptor'; });
  await page.keyboard.down('KeyF');
  await tick(page, 5);
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.keyboard.down('KeyF'); // (already down, so the browser sends what a held key repeats)
  await tick(page, 20);
  expect(await shots(), 'held all along').toBe(0);
  // Let go in the other window: this page never hears of it.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
  });
  await tick(page, 2);
  expect(await shots(), 'pressed again').toBeGreaterThan(0);
  await page.keyboard.up('KeyF');
});

test('fire held through the countdown between duels still fires as the next one starts', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], humans: [true, false], seed: 1 });
  });
  await tick(page, 2);
  await page.evaluate(() => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[1], 999); });
  await tick(page, 300);
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('between');
  await page.keyboard.down('KeyF');
  await tick(page);
  await page.evaluate(() => { window.kirbyMelee.betweenTimer = 0; });
  await tick(page, 3);
  const after = await page.evaluate(() => { const k = window.kirbyMelee; return { state: k.state, shots: k.world!.projectiles.filter((p) => p.owner === k.world!.ships[0]).length }; });
  expect(after.state).toBe('playing');
  expect(after.shots).toBeGreaterThan(0);
  await page.keyboard.up('KeyF');
});
