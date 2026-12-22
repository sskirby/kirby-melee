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
  // Each player's bars are dark at the end their label is on.
  const gradient = (p: string) => page.locator(`#hud ${p} .fill`).evaluateAll((els) => els.map((el) => /to \w+/.exec(getComputedStyle(el).backgroundImage)?.[0]));
  expect(await gradient('.p0')).toEqual(['to right', 'to right']);
  expect(await gradient('.p1')).toEqual(['to left', 'to left']);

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
  await expect(page.locator('#over h1')).toHaveText('You win!');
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
  await expect(page.locator('#over h1')).toHaveText('You win!');
  const name = await page.evaluate(() => window.kirbyMelee.config.ships[1].name);
  const body = await page.evaluate(() => window.kirbyMelee.world!.theme.centralBody.name);
  await expect(page.locator('#over .roast')).toHaveCount(1);
  const roast = await page.locator('#over .roast').textContent();
  await expect(page.locator('#announcer')).toContainText(roast!);
  expect(roast).not.toMatch(/[{}]/);
  expect(roast!.includes(name) || roast!.includes(body)).toBe(true);

  // Shot down: no roast.
  await page.getByRole('button', { name: /Rematch/ }).click();
  await page.evaluate(() => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[1], 999); });
  await tick(page, 200);
  await expect(page.locator('#over h1')).toHaveText('You win!');
  await expect(page.locator('#over .roast')).toHaveCount(0);
});

test('the result screen keeps score over rematches, and speaks to the only human as "you"', async ({ page }) => {
  await openGame(page);
  const title = page.locator('#over h1'), tally = page.locator('#tally');
  /** Destroy these players' ships and play on until the match is over. */
  const lose = async (...losers: number[]) => {
    await page.evaluate((losers) => { const w = window.kirbyMelee.world!; for (const i of losers) w.damageShip(w.ships[i], 999); }, losers);
    await tick(page, 200);
  };
  const rematch = () => page.getByRole('button', { name: /Rematch/ }).click();
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
  });
  await lose(0);
  await expect(title).toHaveText('You lose');
  await expect(tally).toHaveText('You 0 – 1 The computer');
  await rematch();
  await lose(1);
  await expect(title).toHaveText('You win!');
  await expect(tally).toHaveText('You 1 – 1 The computer');
  await rematch();
  await lose(0, 1);
  await expect(tally).toHaveText('You 1 – 1 The computer, 1 draw');
  await expect(page.locator('#announcer')).toContainText('Score: You 1, The computer 1, 1 draw.');

  // Another ship keeps the count.
  await page.getByRole('button', { name: /Change ships/ }).click();
  const p2 = page.locator('#players .player').nth(1), fight = page.locator('#btn-fight');
  await p2.locator('.ships li').nth(5).click();
  await fight.click();
  await lose(1);
  await expect(tally).toHaveText('You 2 – 1 The computer, 1 draw');

  // Watching the replay is no reason to read the score out again.
  await page.locator('#announcer').evaluate((el) => {
    new MutationObserver((all) => { for (const m of all) if (m.target.textContent?.includes('Score:')) el.dataset.again = 'yes'; }).observe(el, { subtree: true, childList: true, characterData: true });
  });
  await page.evaluate(() => window.kirbyMelee.watchReplay());
  await expect.poll(async () => { await tick(page, 5); return page.evaluate(() => window.kirbyMelee.overlay); }).toBe('replay');
  await page.evaluate(() => window.kirbyMelee.endReplay());
  await expect(tally).toBeVisible();
  await expect(page.locator('#announcer')).not.toHaveAttribute('data-again');

  // A friend in the computer's seat is someone else to play.
  await page.getByRole('button', { name: /Change ships/ }).click();
  await p2.getByRole('button', { name: 'Human' }).click();
  await fight.click();
  await lose(0);
  await expect(title).toHaveText('Player 2 wins!');
  await expect(tally).toHaveText('Player 1 0 – 1 Player 2');
});

test('a team battle against the computer speaks to the only human as "you" too', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.startMatch({ teams: [[ids[0]], [ids[1], ids[2]]], humans: [true, false], seed: 1 });
  });
  const destroy = async (i: number) => {
    await page.evaluate((i) => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[i], 999); }, i);
    await tick(page, 200);
  };
  await destroy(1);
  await expect(page.locator('#between h1')).toHaveText('You won the duel');
  await expect(page.locator('#between .teams h3')).toHaveText(['Your team · 1 left', 'The computer\'s team · 1 left']);
  await page.locator('#btn-next').click();
  await destroy(0);
  await expect(page.locator('#over h1')).toHaveText('Your team lost');
  await expect(page.locator('#tally')).toHaveText('You 0 – 1 The computer');
});

test('the result screen counts boarders still on their way home', async ({ page }) => {
  await openGame(page);
  const crew = await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['ravager_hulk', 'dominion_wedge'], humans: [true, true], seed: 1 });
    const w = k.world!, [s, t] = w.ships;
    s.energy = s.cfg.energy.max;
    w.useAbility(s, 'secondary');
    // Too far away to be back before the result.
    for (const d of w.drones) { d.x = s.x; d.y = s.y + 1300; d.returning = true; }
    w.damageShip(t, 999);
    return s.cfg.crew;
  });
  await tick(page, 160);
  await expect(page.locator('#over')).toContainText(`with ${crew} crew left`);
  expect(await page.evaluate(() => window.kirbyMelee.world!.drones.length)).toBeGreaterThan(0);
  // The fight goes on behind the screen, but what happens there doesn't change the result.
  await page.evaluate(() => { const k = window.kirbyMelee, w = k.world!; for (const d of w.drones) w.damage(d, 99); k.render(); });
  await tick(page, 2);
  expect(await page.evaluate(() => window.kirbyMelee.world!.drones.length)).toBe(0);
  await expect(page.locator('#over')).toContainText(`with ${crew} crew left`);
});

test('ships that destroy each other end a duel, and a team battle on its last ships, in a draw', async ({ page }) => {
  await openGame(page);
  /** Starts a match, destroys both ships at once and plays on until it is over. */
  const drawn = async (teams: boolean) => {
    await page.evaluate((teams) => {
      const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
      k.startMatch({ ...(teams ? { teams: [[ids[0]], [ids[1]]] } : { ships: [ids[0], ids[1]] }), humans: [false, false], seed: 1 });
      for (const s of k.world!.ships) k.world!.damageShip(s, 999);
    }, teams);
    await tick(page, 200);
  };
  await drawn(false);
  await expect(page.locator('#over h1')).toHaveText('Mutual destruction');
  await expect(page.locator('#over')).toContainText('Nobody made it home.');
  await drawn(true);
  await expect(page.locator('#over h1')).toHaveText('Both teams destroyed');
  await expect(page.locator('#over')).toContainText('The last two ships took each other out.');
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
  // That screen has the teams: the fight's panels name only the ships in it.
  const fighting = await page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.name));
  for (const i of [0, 1]) await expect(page.locator(`#hud .p${i}`)).toHaveText(new RegExp(`^P${i + 1} ${fighting[i]} \\(CPU\\)Crew \\d+Energy \\d+$`));
});

test('every ship\'s stat card is written out in words', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 }); // (wider, and the picker has its own place for it: picker.spec)
  await openGame(page);
  const ships = await page.evaluate(() => window.kirbyMelee.config.ships.map((s) => ({ id: s.id, name: s.name })));
  const list = page.locator('#players .player').first().locator('.ships');
  const tip = page.locator('#ship-tip');
  for (const { id, name } of ships) {
    await list.locator(`li[data-id="${id}"]`).hover();
    await expect(tip).toContainText(name);
    const text = await tip.textContent();
    expect(text, id).not.toMatch(/\[object|undefined|NaN/);
    // Laid out to be read: a value never touches its label, and only a long list takes more than a line or two.
    const stats = await tip.locator('.stat').evaluateAll((rows) => rows.map((r) => {
      const [label, value] = [...r.children].map((c) => c.getBoundingClientRect());
      return { text: r.textContent, height: r.getBoundingClientRect().height, gap: value.left - label.right };
    }));
    expect(stats.length, id).toBeGreaterThan(8);
    expect(stats.filter((r) => r.height > 60 || r.gap < 7), id).toEqual([]);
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

test('Esc closes Play online while the room code box has focus', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP' } } }); // the button says Esc whatever the pause key is
  await page.getByRole('button', { name: 'Play online' }).click();
  await page.locator('#join-code').click();
  await page.keyboard.type('pm'); // the pause and mute keys
  await tick(page);
  await expect(page.locator('#join-code')).toHaveValue('pm');
  expect(await page.evaluate(() => window.kirbyMelee.sound.muted)).toBe(false);
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#online')).toHaveCount(0);
  await expect(page.locator('#menu')).toBeVisible();
});

for (const height of [720, 500]) test(`picking a ship with the keys keeps it in sight, in a window ${height}px high`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height });
  await openGame(page);
  expect(await page.locator('#menu').evaluate((el) => el.scrollTop)).toBe(0);
  for (const [key, times] of [['KeyS', 12], ['KeyW', 9], ['KeyW', 6]] as const) { // down, up, and round to the end
    for (let i = 0; i < times; i++) { await page.keyboard.press(key); await tick(page); }
    const { card, list } = await page.locator('#players .player').first().evaluate((el) => {
      const box = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      return { card: box('.ships li.sel'), list: box('.ships') };
    });
    expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(list.top - 1);
    expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(list.bottom + 1);
    expect(card.top, `${times} × ${key}`).toBeGreaterThanOrEqual(-1);
    expect(card.bottom, `${times} × ${key}`).toBeLessThanOrEqual(height + 1);
  }
});

test('the buttons that say Esc answer to it when the pause key is another one', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { pause: 'KeyP' } } });
  const state = () => page.evaluate(() => window.kirbyMelee.state);
  const press = async (key: string) => { await page.keyboard.press(key); await tick(page); };
  const start = () => page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.startMatch({ teams: [[ids[0], ids[1]], [ids[2]]], humans: [true, true], seed: 1 });
  });
  const kill = async (i: number) => { await page.evaluate((i) => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[i], 999); }, i); await tick(page, 200); };
  await start();
  await press('KeyP');
  await expect(page.locator('#btn-resume')).toContainText('(Esc)');
  await press('Escape');
  expect(await state()).toBe('playing');
  await kill(0);
  await expect(page.locator('#btn-between-quit')).toContainText('(hold Esc)');
  for (const key of ['KeyP', 'Escape']) {
    if (await state() === 'menu') { await start(); await kill(0); }
    await page.keyboard.down(key);
    await tick(page, 65);
    await page.keyboard.up(key);
    expect(await state(), key).toBe('menu');
  }
  expect(await state()).toBe('menu');
  await start();
  await kill(1);
  await expect(page.locator('#btn-menu')).toContainText('(Esc)');
  await press('Escape');
  expect(await state()).toBe('menu');
});

test('the stat card goes when its row becomes another ship\'s', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  await page.locator('#players .player').nth(1).locator('.team-list li').first().hover();
  await expect(page.locator('#ship-tip')).toBeVisible();
  // As when an online opponent draws a new team.
  await page.evaluate(() => { const k = window.kirbyMelee, p = k.picks[1]; p.team = [k.config.ships.find((s) => s.id !== p.team[0])!.id, ...p.team.slice(1)]; k.render(); });
  await expect(page.locator('#ship-tip')).toHaveCount(0);
});

test('a mod\'s very long word wraps inside the stat card, hovered or picked', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 720 });
  await openGame(page);
  const id = await page.evaluate(() => {
    const k = window.kirbyMelee, ship = k.config.ships.find((s) => s.secondary?.type === 'transform')!;
    Object.assign(ship.secondary!, { modes: ['W'.repeat(60), 'Guardian'] });
    return ship.id;
  });
  await page.locator('#players .player').first().locator(`.ships li[data-id="${id}"]`).hover();
  const tip = page.locator('#ship-tip');
  await expect(tip).toContainText('WWWW');
  expect(await tip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.evaluate((id) => window.kirbyMelee.choose(0, id), id);
  for (const width of [1024, 1366]) {
    await page.setViewportSize({ width, height: 768 });
    const card = page.locator('.picked-sheet.p0');
    await expect(card).toContainText('WWWW');
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth), `${width} px wide`).toBe(0);
  }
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
  const resume = () => page.locator('#btn-resume').click(); // losing the focus pauses
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await resume();
  await page.keyboard.down('KeyF'); // (already down, so the browser sends what a held key repeats)
  await tick(page, 20);
  expect(await shots(), 'held all along').toBe(0);
  // Let go in the other window: this page never hears of it.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await resume();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' })));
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

test('the HUD names each player\'s abilities, with keys and energy costs, and dims what there isn\'t the energy for', async ({ page }) => {
  await openGame(page);
  const start = (humans: [boolean, boolean]) => page.evaluate((humans) => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['talon_interceptor', 'dawnstar_battleship'], humans, seed: 1 });
  }, humans);
  const label = (i: number, slot: string) => page.locator(`#hud .p${i} .ability[data-slot="${slot}"]`);
  const setEnergy = async (energy: number) => {
    await page.evaluate((energy) => { for (const s of window.kirbyMelee.world!.ships) s.energy = energy; }, energy);
    await tick(page);
  };
  await start([true, true]);
  await tick(page);
  const abilities = await page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => [s.cfg.primary!, s.cfg.secondary!].map((a) => ({ name: a.name!, cost: a.energyCost, pours: 'scalesWithEnergy' in a && a.scalesWithEnergy }))));
  const keys = [['F', 'G'], ['.', '/']];
  for (const i of [0, 1]) {
    for (const [n, slot] of ['primary', 'secondary'].entries()) {
      const { name, cost, pours } = abilities[i][n];
      await expect(label(i, slot).locator('.key')).toHaveText(keys[i][n]);
      await expect(label(i, slot).locator('.name')).toHaveText(name);
      await expect(label(i, slot).locator('.cost')).toHaveText(`${cost}${pours ? '+' : ''}`);
    }
  }
  await setEnergy(0);
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '0.45');
  // New ones (here as a player goes from touch to keys) come up dimmed, before the next frame.
  await page.evaluate(() => { const k = window.kirbyMelee; for (const touch of [true, false]) { k.touchUi = touch; k.render(); } });
  await expect(label(0, 'secondary')).toHaveCSS('opacity', '0.45');
  await setEnergy(await page.evaluate(() => Math.min(...window.kirbyMelee.world!.ships.map((s) => s.cfg.energy.max))));
  for (const i of [0, 1]) await expect(label(i, 'secondary')).toHaveCSS('opacity', '1');

  // Nothing for the computer's ship, nor in a replay, where the keys do nothing.
  await start([true, false]);
  await tick(page);
  await expect(page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(page.locator('#hud .p1 .ability')).toHaveCount(0);
  await page.evaluate(() => { const k = window.kirbyMelee; k.world!.damageShip(k.world!.ships[1], 999); });
  await tick(page, 300);
  await page.locator('#btn-replay').click();
  await tick(page, 5);
  await expect(page.locator('#replay-timeline')).toBeVisible();
  await expect(page.locator('#hud .ability')).toHaveCount(0);
});

test('the HUD dims a held ability, and names one that has no name', async ({ page }) => {
  await openGame(page);
  const slot = await page.evaluate(() => {
    const k = window.kirbyMelee, jet = k.ship('grid_lightjet');
    const held = jet.primary?.type === 'channel' ? 'primary' : 'secondary', other = held === 'primary' ? 'secondary' : 'primary';
    jet[other]!.name = '';
    k.startMatch({ ships: [jet.id, jet.id], humans: [true, false], seed: 1 });
    k.world!.ships[0].energy = 0;
    return { held, other };
  });
  await tick(page);
  const held = page.locator(`#hud .ability[data-slot="${slot.held}"]`);
  await expect(held.locator('.cost')).toHaveText(/^\d+\/s$/);
  await expect(held).toHaveCSS('opacity', '0.45');
  const fallback = slot.other === 'primary' ? 'Primary' : 'Special';
  await expect(page.locator(`#hud .ability[data-slot="${slot.other}"] .name`)).toHaveText(fallback);
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(page.locator('#pause-keys dd', { hasText: fallback })).toHaveCount(1);
});

test('a ship name too long for the HUD stays inside its panel', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, [a, b] = k.config.ships;
    a.name = b.name = 'W'.repeat(60); // as a mod might
    k.setRendering(false);
    k.startMatch({ ships: [a.id, b.id], humans: [true, false], seed: 1 });
    k.tick(1 / 60);
    k.world!.ships[1].cfg = { ...k.world!.ships[1].cfg, name: 'Talon' };
    k.togglePause(); // draws the HUD with the second player's name short again
  });
  // The other player's panel keeps its own height.
  const height = async (p: string) => (await page.locator(`#hud ${p}`).boundingBox())!.height;
  expect(await height('.p1')).toBeLessThan(await height('.p0'));
  for (const p of ['.p0', '.p1']) {
    const panel = (await page.locator(`#hud ${p}`).boundingBox())!;
    const box = (await page.locator(`#hud ${p} .ship`).boundingBox())!;
    expect(box.x, p).toBeGreaterThanOrEqual(panel.x);
    expect(box.x + box.width, p).toBeLessThanOrEqual(panel.x + panel.width);
  }
});
