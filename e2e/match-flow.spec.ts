// Starting a local match and moving through it as players do: by the picker's keys, Enter and the buttons.
import { test, expect, openGame } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 1400, height: 900 } });

// State checks only: nothing is drawn.
const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await tick(page); };
const state = (page: Page) => page.evaluate(() => window.kirbyMelee.state);
const ready = (page: Page) => page.evaluate(() => window.kirbyMelee.picks.map((p) => !!p.ready));
const humans = (page: Page) => page.evaluate(() => window.kirbyMelee.picks.map((p) => p.human));
const teams = (page: Page) => page.evaluate(() => window.kirbyMelee.picks.map((p) => p.team.join()));
const column = (page: Page, i: number) => page.locator('#players .player').nth(i);
const clickPilot = async (page: Page, i: number, name: 'Human' | 'Computer') => { await column(page, i).getByRole('button', { name }).click(); await tick(page); };
/** Destroy player i's ship and play on until the duel is called. */
const destroy = async (page: Page, i: number) => {
  await page.evaluate((i) => { const w = window.kirbyMelee.world!; w.damageShip(w.ships[i], 999); }, i);
  await tick(page, 200);
};

test('clicking a ship takes back that player\'s ready, and only theirs', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  for (const [i, key] of [[0, 'KeyF'], [1, 'Period']] as const) {
    await press(page, key);
    expect((await ready(page))[i]).toBe(true);
    await column(page, 1 - i).locator('.ships li').nth(5).click();
    expect((await ready(page))[i], 'the other player clicked a ship').toBe(true);
    await column(page, i).locator('.ships li').nth(6).click();
    expect(await ready(page)).toEqual([false, false]);
    await tick(page);
    expect(await state(page)).toBe('menu');
  }
});

for (const mode of ['duel', 'team'] as const) test(`${mode}: with one player ready, clicking the other over to Computer starts the match`, async ({ page }) => {
  await openGame(page);
  await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
  await clickPilot(page, 1, 'Human');
  await clickPilot(page, 0, 'Computer');
  await clickPilot(page, 0, 'Human');
  expect(await state(page), 'nobody has pressed ready').toBe('menu');
  await press(page, 'KeyF');
  await clickPilot(page, 0, 'Human'); // it already is
  expect(await ready(page)).toEqual([true, false]);
  await clickPilot(page, 0, 'Computer'); // the one who was ready: now nobody is
  await clickPilot(page, 0, 'Human');
  expect(await ready(page)).toEqual([false, false]);
  expect(await state(page)).toBe('menu');

  await press(page, 'KeyF');
  await clickPilot(page, 1, 'Computer');
  expect(await state(page)).toBe('playing');
  expect(await page.evaluate(() => window.kirbyMelee.controllers.map((c) => 'human' in c))).toEqual([true, false]);
});

test('switching both players to Computer starts nothing', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 0, 'Computer');
  expect(await humans(page)).toEqual([false, false]);
  expect(await state(page)).toBe('menu');
});

test('a key pressed just before the click on Computer still counts', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  for (const key of ['KeyF', 'KeyG', 'KeyW', 'KeyT']) { // not ready after all, computer, another ship, team battle
    await press(page, 'KeyF');
    expect(await ready(page), key).toEqual([true, false]);
    await page.keyboard.press(key);
    await clickPilot(page, 1, 'Computer');
    expect(await state(page), key).toBe('menu');
    expect((await ready(page))[0], key).toBe(false);
    await clickPilot(page, 0, 'Human');
    await clickPilot(page, 1, 'Human');
  }
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('team');
});

test('Space does not press Computer again after a click on it', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  await clickPilot(page, 1, 'Computer');
  await press(page, 'Slash');
  await press(page, 'KeyF');
  await press(page, 'Space');
  expect(await humans(page)).toEqual([true, true]);
  expect(await state(page)).toBe('menu');
});

test('a budget already at its limit leaves READY alone', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  await clickPilot(page, 1, 'Human');
  for (const [limit, title, key] of [['maxBudget', 'Bigger budget', 'KeyW'], ['minBudget', 'Smaller budget', 'KeyS']] as const) {
    await page.evaluate((limit) => { const k = window.kirbyMelee; k.picks[0].budget = k.config.teams[limit]; k.picks[0].ready = false; k.render(); }, limit);
    await press(page, 'KeyF');
    await column(page, 0).getByTitle(title).click();
    expect(await ready(page), title).toEqual([true, false]);
    await press(page, key);
    expect(await ready(page), key).toEqual([true, false]);
  }
  await press(page, 'KeyW'); // a real change
  expect(await ready(page)).toEqual([false, false]);
});

test('Enter starts the match as it is shown, without pressing the last button clicked again', async ({ page }) => {
  await openGame(page);
  await clickPilot(page, 1, 'Human');
  await clickPilot(page, 1, 'Computer');
  await press(page, 'Slash'); // back to human by key
  expect(await humans(page)).toEqual([true, true]);
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  expect(await humans(page)).toEqual([true, true]);

  await page.evaluate(() => { window.kirbyMelee.showMenu(); window.kirbyMelee.setMode('team'); });
  for (const name of ['New team', '+', '−']) {
    const before = await teams(page);
    await column(page, 0).getByRole('button', { name, exact: true }).click();
    const shown = await teams(page);
    expect(shown[0], name).not.toBe(before[0]);
    await press(page, 'Enter');
    expect(await state(page), name).toBe('playing');
    expect(await teams(page), name).toEqual(shown);
    await page.evaluate(() => window.kirbyMelee.showMenu());
  }
});

test('the ready keys start a match once every human is ready', async ({ page }) => {
  await openGame(page);
  await press(page, 'Slash');
  expect(await humans(page)).toEqual([true, true]);
  await press(page, 'KeyF');
  expect(await ready(page)).toEqual([true, false]);
  await press(page, 'KeyF'); // changed their mind
  await press(page, 'KeyF');
  await press(page, 'KeyG'); // over to the computer and back: not ready any more
  await press(page, 'KeyG');
  expect(await ready(page)).toEqual([false, false]);
  await press(page, 'Period');
  expect(await ready(page)).toEqual([false, true]);
  expect(await state(page)).toBe('menu');
  await press(page, 'KeyF');
  expect(await state(page)).toBe('playing');

  // With player 1 ready, the key that makes player 2 the computer starts it too.
  await page.evaluate(() => window.kirbyMelee.showMenu());
  expect(await ready(page)).toEqual([false, false]);
  await press(page, 'KeyF');
  expect(await state(page)).toBe('menu');
  await press(page, 'Slash');
  expect(await state(page)).toBe('playing');
  expect(await humans(page)).toEqual([true, false]);
});

test('browser shortcuts with a game key in them are left to the browser, unless a player flies with Ctrl', async ({ page, browser }) => {
  // Hold a modifier, press a key: whether the game kept that key from the browser, and what it did with it.
  const shortcut = async (p: Page, modifier: string, key: string) => {
    await p.keyboard.down(modifier);
    await p.evaluate(() => window.addEventListener('keydown', (e) => { document.title = `prevented: ${e.defaultPrevented}`; }, { once: true }));
    await p.keyboard.down(key);
    const seen = await p.evaluate(() => {
      const k = window.kirbyMelee, { right } = k.keys.player(0);
      k.tick(1 / 60);
      return { title: document.title, state: k.state, ship: k.picks[0].ship, right };
    });
    await p.keyboard.up(key);
    await p.keyboard.up(modifier);
    return seen;
  };
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setRendering(false));
  const ship = await page.evaluate(() => window.kirbyMelee.picks[0].ship);
  for (const [modifier, key] of [['Control', 'KeyD'], ['Meta', 'KeyD'], ['Control', 'KeyF']]) {
    expect(await shortcut(page, modifier, key), `${modifier} ${key}`).toEqual({ title: 'prevented: false', state: 'menu', ship, right: false });
  }

  // A flight key still down when Ctrl comes up flies from then on. On a Mac nobody says that a key came up while Cmd was down.
  const right = () => page.evaluate(() => window.kirbyMelee.keys.player(0).right);
  await page.keyboard.down('Control');
  await page.keyboard.down('KeyD');
  expect(await right()).toBe(false);
  await page.keyboard.up('Control');
  expect(await right(), 'Ctrl let go').toBe(true);
  await page.keyboard.down('Meta');
  await page.keyboard.up('Meta');
  expect(await right(), 'Cmd let go').toBe(false);
  await page.keyboard.up('KeyD');

  // Player 1 has moved thrust to Ctrl, or Cmd: it must not switch their other keys off.
  const { players: [one, two], ...rest } = JSON.parse(await readFile(new URL('../config/controls.json', import.meta.url), 'utf8'));
  for (const thrust of ['ControlLeft', 'MetaLeft']) {
    const own = await browser.newPage();
    await own.route('**/config/controls.json', (route) => route.fulfill({ json: { ...rest, players: [{ ...one, thrust }, two] } }));
    await openGame(own);
    await own.evaluate(() => window.kirbyMelee.setRendering(false));
    expect(await shortcut(own, thrust, 'KeyD'), thrust).toMatchObject({ title: 'prevented: true', right: true });
    await own.close();
  }
});

test('Enter and the buttons start a match, a rematch, and go back to the picker', async ({ page }) => {
  await openGame(page);
  const enter = () => press(page, 'Enter'), click = (id: string) => () => page.locator(id).click();
  for (const [fight, rematch, menu] of [[enter, enter, () => press(page, 'Escape')], [click('#btn-fight'), click('#btn-rematch'), click('#btn-menu')]]) {
    await fight();
    expect(await state(page)).toBe('playing');
    await destroy(page, 1);
    expect(await state(page)).toBe('over');
    await rematch();
    expect(await state(page)).toBe('playing');
    expect(await page.evaluate(() => window.kirbyMelee.world!.ships.every((s) => s.alive))).toBe(true);
    await destroy(page, 1);
    await menu();
    expect(await state(page)).toBe('menu');
    await expect(page.locator('#menu')).toBeVisible();
  }
});

test('the camera keeps a ship that explodes in view until the result shows', async ({ page }) => {
  await openGame(page);
  await press(page, 'Enter');
  await page.evaluate(() => {
    const w = window.kirbyMelee.world!;
    Object.assign(w.ships[0], { x: -1500, y: 900, vx: -500, vy: 0 }); // flying away from where the other dies
    Object.assign(w.ships[1], { x: -1300, y: 900 });
    window.kirbyMelee.renderer.updateCamera(w, 0, true);
    w.damageShip(w.ships[1], 999);
  });
  for (let s = 0; s < 2; s += 0.25) {
    await tick(page, 15);
    const shown = await page.evaluate(() => {
      const { world, renderer: r } = window.kirbyMelee, wreck = world!.ships[1];
      r.updateCamera(world, 0.25); // drawing is off, so the camera is moved by hand
      return Math.abs(world!.arena.dx(r.view, wreck)) < r.view.h * r.aspect / 2 && Math.abs(world!.arena.dy(r.view, wreck)) < r.view.h / 2;
    });
    expect(shown, `${s + 0.25} s after the death`).toBe(true);
  }
  expect(await state(page)).toBe('playing');
});

test('T switches between duel, team battle and gauntlet', async ({ page }) => {
  await openGame(page);
  const pressed = page.locator('#mode-tabs button[aria-pressed="true"]');
  await press(page, 'KeyT');
  await expect(pressed).toHaveText('Team battle');
  await expect(page.locator('#players .team-list')).toHaveCount(2);
  await press(page, 'KeyT');
  await expect(pressed).toHaveText('Gauntlet');
  await press(page, 'KeyT');
  await expect(pressed).toHaveText('Duel');
  await expect(page.locator('#players .ships')).toHaveCount(2);
});

/** What has the focus: a button's id or else its words, or BODY for nothing. */
const focused = (page: Page) => page.evaluate(() => { const el = document.activeElement!; return el === document.body ? 'BODY' : el.id || el.textContent; });
/** Press Tab until the button with this id has the focus. */
const tabTo = async (page: Page, id: string) => {
  for (let i = 0; i < 40; i++) { if (await focused(page) === id) return; await press(page, 'Tab'); }
  throw new Error(`Tab never reached #${id}`);
};

test('Tab reaches the menu\'s buttons, and Enter and Space press the one it is on', async ({ page }) => {
  await openGame(page);
  const mode = () => page.evaluate(() => window.kirbyMelee.mode);
  await press(page, 'Tab');
  expect(await focused(page), 'in the top left corner').toBe('btn-how');
  await press(page, 'Tab');
  expect(await focused(page)).toBe('Duel');
  await press(page, 'Tab');
  await press(page, 'Enter');
  expect(await mode()).toBe('team');
  expect(await state(page), 'Enter pressed the button only').toBe('menu');
  await page.keyboard.press('Shift+Tab');
  await press(page, 'Space');
  expect(await mode()).toBe('duel');
  await tabTo(page, 'btn-tweaks');
  await press(page, 'Enter');
  await expect(page.locator('#tweaks')).toBeVisible();
  expect(await state(page)).toBe('menu');
  await press(page, 'Escape');
  await expect(page.locator('#menu')).toBeVisible();
  await tabTo(page, 'btn-fight');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
});

test('in a fight Tab moves nothing and no button keeps the focus', async ({ page }) => {
  await openGame(page);
  await tabTo(page, 'sound-toggle');
  await page.evaluate(() => window.kirbyMelee.startMatch());
  expect(await focused(page)).toBe('BODY');
  for (let i = 0; i < 3; i++) { await press(page, 'Tab'); expect(await focused(page)).toBe('BODY'); }
});

test('pressing the mouse on a button and letting go elsewhere leaves no focus on it', async ({ page }) => {
  await openGame(page);
  for (const start of [false, true]) {
    if (start) await page.evaluate(() => window.kirbyMelee.startMatch());
    const box = (await page.locator('#sound-toggle').boundingBox())!;
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(300, 300);
    await page.mouse.up();
    expect(await focused(page)).toBe('BODY');
  }
});

test('a player who flies with T uses it on the menu, where it no longer switches modes', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/controls.json': { players: [
    { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyT', secondary: 'KeyG' },
    { thrust: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' }] } } });
  await clickPilot(page, 1, 'Human');
  await expect(page.locator('#mode-tabs')).not.toContainText('switches');
  await press(page, 'KeyT');
  expect(await ready(page)).toEqual([true, false]);
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('duel');
});

test('the sound button can be pressed by key, and the key that turns the sound on does not mute it', async ({ page }) => {
  await openGame(page);
  const muted = () => page.evaluate(() => window.kirbyMelee.sound.muted);
  await page.locator('#sound-toggle').focus(); // (Tab would be a key press already)
  for (let i = 0; i < 4; i++) { await page.keyboard.down('Space'); await page.waitForTimeout(100); } // held, so it repeats
  await page.keyboard.up('Space');
  await expect.poll(() => page.evaluate(() => window.kirbyMelee.sound.status)).toBe('on');
  expect(await muted()).toBe(false);
  await press(page, 'Enter');
  expect(await muted()).toBe(true);
  await press(page, 'Space');
  expect(await muted()).toBe(false);
});

test('the pause screen has one highlight, which Tab and the flight keys both move, and Enter presses it', async ({ page }) => {
  await openGame(page);
  const selected = page.locator('#pause button.sel');
  const pause = async () => { await page.evaluate(() => window.kirbyMelee.startMatch()); await tick(page); await press(page, 'Escape'); };
  await pause();
  await tabTo(page, 'btn-quit');
  await expect(selected).toHaveText('Quit to menu');
  for (const past of ['btn-quit', 'sound-toggle']) { // whichever button Tab got to, a flight key takes over
    await tabTo(page, past);
    const rings = await page.locator('button').evaluateAll((all) => all.filter((b) => getComputedStyle(b).outlineStyle !== 'none').map((b) => b.id));
    expect(rings, 'only the button that Enter presses has a ring').toEqual([past]);
    await press(page, 'KeyW');
    await expect(selected).toContainText('Resume');
    await press(page, 'Enter');
    expect(await state(page), past).toBe('playing');
    await press(page, 'Escape');
  }
  await page.evaluate(() => window.kirbyMelee.showMenu());
  await pause();
  await tabTo(page, 'btn-quit');
  await press(page, 'Enter');
  expect(await state(page)).toBe('menu');
});

test('Space does not press the last clicked budget or team button again', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  await clickPilot(page, 1, 'Human'); // or being ready would start the match
  for (const name of ['+', '−', 'New team']) {
    await column(page, 0).getByRole('button', { name, exact: true }).click();
    await press(page, 'KeyF');
    const before = await teams(page);
    await press(page, 'Space');
    expect(await teams(page), name).toEqual(before);
    expect(await ready(page), name).toEqual([true, false]);
  }
});

test('Random draws different ships from match to match, and stays the pick', async ({ page }) => {
  await openGame(page);
  for (const i of [0, 1]) await column(page, i).locator('.ships li[data-id="random"]').click();
  const seen = await page.evaluate(() => {
    const k = window.kirbyMelee, seen: string[][] = [[], []];
    k.setRendering(false);
    for (let n = 0; n < 12; n++) { k.startMatch(); k.world!.ships.forEach((s, i) => seen[i].push(s.cfg.id)); }
    return seen;
  });
  // 12 draws out of 36 ships: all the same by chance once in 10^17.
  for (const ids of seen) expect(new Set(ids).size).toBeGreaterThan(1);
  expect(await page.evaluate(() => window.kirbyMelee.picks.map((p) => p.ship))).toEqual(['random', 'random']);
  const names = await page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.name));
  for (const i of [0, 1]) await expect(page.locator(`#hud .p${i} .ship`)).toContainText(names[i]);
});

/** Start a team battle of two ships a side and play to the standings after its first duel. */
const toBetween = async (page: Page, humans = [true, true]) => {
  await page.evaluate((humans) => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.startMatch({ teams: [[ids[0], ids[1]], [ids[2], ids[3]]], humans, seed: 1 });
    // Destroyed, and only just until the duel is called: the countdown has all its time left.
    const w = k.world!;
    k.setRendering(false);
    w.damageShip(w.ships[1], 999);
    for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
  }, humans);
  expect(await state(page)).toBe('between');
};

test('between duels the next one starts by itself, by Enter or by button, and holding Esc or Quit leaves', async ({ page }) => {
  await openGame(page);
  const nextDuel = async (how: string) => {
    expect(await state(page), how).toBe('playing');
    expect(await page.evaluate(() => { const k = window.kirbyMelee; return k.world!.ships[1].cfg.id === k.config.ships[3].id; }), how).toBe(true);
  };

  await toBetween(page);
  const seconds = await page.evaluate(() => window.kirbyMelee.config.teams.intermissionSeconds);
  await expect(page.locator('#btn-next')).toContainText(`${seconds}s`);
  await tick(page, (seconds - 1) * 60 + 5);
  expect(await state(page)).toBe('between');
  await expect(page.locator('#btn-next')).toContainText('1s');
  await tick(page, 60);
  await nextDuel('the countdown');

  await toBetween(page);
  await press(page, 'Enter');
  await nextDuel('Enter');
  await toBetween(page);
  await page.locator('#btn-next').click();
  await nextDuel('the button');

  await toBetween(page);
  await expect(page.locator('#btn-between-quit')).toContainText('(hold Esc)');
  await page.keyboard.down('Escape');
  await tick(page, 30);
  expect(await state(page), 'held for half a second').toBe('between');
  await expect.poll(() => page.locator('#btn-between-quit').evaluate((el) => el.style.backgroundImage)).toMatch(/ (49|50|51)[.\d]*%/); // fills up
  await tick(page, 32);
  expect(await state(page)).toBe('menu');
  await page.keyboard.up('Escape');
  await toBetween(page);
  await page.locator('#btn-between-quit').click();
  expect(await state(page)).toBe('menu');
});

test('between duels a tap of Esc pauses the countdown, and another lets it go on', async ({ page }) => {
  await openGame(page);
  await toBetween(page);
  const next = page.locator('#btn-next');
  await press(page, 'Escape');
  await tick(page, 600);
  expect(await state(page)).toBe('between');
  await expect(next).toContainText('paused');
  await expect(page.locator('#between')).toContainText('Tap Esc to go on');
  await press(page, 'Escape');
  await expect(next).not.toContainText('paused');
  await tick(page, 300);
  expect(await state(page)).toBe('playing');

  // The next duel doesn't start under a finger on its way to leave, and Enter starts a paused one.
  await toBetween(page);
  await expect(next, 'the pause was for that countdown only').not.toContainText('paused');
  await page.evaluate(() => { window.kirbyMelee.betweenTimer = 0.1; });
  await page.keyboard.down('Escape');
  await tick(page, 30);
  await page.keyboard.up('Escape');
  await tick(page);
  expect(await state(page)).toBe('between');
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');

  // Cmd empties the keys that are down: Esc is still held, so that is no tap. Nor is one let go in the next duel.
  await toBetween(page);
  await page.keyboard.down('Escape');
  await tick(page);
  await page.keyboard.press('Meta');
  await tick(page);
  await page.keyboard.up('Escape');
  await tick(page);
  await expect(next).not.toContainText('paused');
  await page.keyboard.down('Escape');
  await tick(page);
  await press(page, 'Enter');
  expect(await state(page)).toBe('playing');
  await page.keyboard.up('Escape');
  await tick(page);
  await toBetween(page);
  await tick(page);
  await expect(next).not.toContainText('paused');
});

test('a local fight pauses when its window loses focus or its page is hidden, and waits to be resumed', async ({ page }) => {
  await openGame(page);
  const away = {
    blur: () => page.evaluate(() => { window.dispatchEvent(new Event('blur')); }),
    hidden: () => page.evaluate(() => {
      const seen = (v: string) => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: v }); document.dispatchEvent(new Event('visibilitychange')); };
      seen('hidden');
      seen('visible');
    }),
  };
  const start = (humans: boolean[]) => page.evaluate((humans) => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans, seed: 1 });
  }, humans);
  const time = () => page.evaluate(() => window.kirbyMelee.world!.time);
  for (const how of ['blur', 'hidden'] as const) {
    await start([false, true]);
    await tick(page, 5);
    await page.keyboard.press('Escape'); // not seen by the game yet: it must not end the pause that comes first
    await away[how]();
    await expect(page.locator('#pause'), how).toBeVisible();
    const at = await time();
    await page.keyboard.press('Escape');
    await away[how](); // once more, already paused
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await tick(page, 30);
    expect(await state(page), how).toBe('paused');
    expect(await time(), how).toBe(at);
    await page.locator('#btn-resume').click();
    await tick(page, 5);
    expect(await time(), how).toBeGreaterThan(at);

    // Two computers fight on, and the menu stays the menu.
    await start([false, false]);
    await away[how]();
    expect(await state(page), how).toBe('playing');
    await page.evaluate(() => window.kirbyMelee.showMenu());
    await away[how]();
    expect(await state(page), how).toBe('menu');

    // Between duels the countdown waits instead, even with Esc on its way down.
    await toBetween(page);
    await away[how]();
    await tick(page, 300);
    expect(await state(page), how).toBe('between');
    await expect(page.locator('#btn-next'), how).toContainText('paused');
    await toBetween(page);
    await page.keyboard.down('Escape');
    await tick(page);
    await away[how]();
    await page.keyboard.up('Escape');
    await tick(page, 600);
    expect(await state(page), how).toBe('between');
    await expect(page.locator('#btn-next'), how).toContainText('paused');
    await toBetween(page, [false, false]);
    await page.keyboard.down('Escape');
    await tick(page);
    await away.blur();
    await away[how]();
    await tick(page, 300);
    await page.keyboard.up('Escape');
    expect(await state(page), how).toBe('playing');
  }
});

test('keys held as the window loses focus are let go', async ({ page }) => {
  await openGame(page);
  await press(page, 'KeyF');
  expect(await state(page)).toBe('playing');
  const input = () => page.evaluate(() => window.kirbyMelee.humanInput(0));
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyF');
  expect(await input()).toMatchObject({ thrust: true, primary: true });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await input()).toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
});

test('the HUD bars show the crew and energy each ship has left', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 1 });
  });
  await tick(page);
  /** How full the bar is drawn, 0 to 1. */
  const bar = (i: number, what: string) => page.locator(`#hud .p${i} .${what} .fill`).evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.clientWidth);
  for (const i of [0, 1]) for (const what of ['crew', 'energy']) await expect.poll(() => bar(i, what)).toBeCloseTo(1, 1);

  const left = await page.evaluate(() => {
    const k = window.kirbyMelee, [a, b] = k.world!.ships;
    k.world!.damageShip(a, Math.floor(a.crew / 2));
    b.energy = b.cfg.energy.max / 4;
    k.tick(1 / 60);
    return { crew: a.crew, crewShare: a.crew / a.cfg.crew, energyShare: b.energy / b.cfg.energy.max };
  });
  expect(left.crewShare).toBeLessThan(0.7);
  await expect.poll(() => bar(0, 'crew')).toBeCloseTo(left.crewShare, 1);
  await expect.poll(() => bar(1, 'energy')).toBeCloseTo(left.energyShare, 1);
  await expect.poll(() => bar(1, 'crew')).toBeCloseTo(1, 1);
  await expect(page.locator('#hud .p0 .crew .label')).toHaveText(`Crew ${left.crew}`);

  await destroy(page, 0);
  await expect.poll(() => bar(0, 'crew')).toBe(0);
  const dead = page.locator('#hud .dead');
  await expect(dead).toHaveCount(1);
  await expect(dead).toHaveClass(/^p0 /);
});

test('a team\'s points are shown without rounding noise when scores have decimals', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.setMode('team');
    [20.1, 21.2, 19.3].forEach((score, i) => { k.config.ships[i].score = score; });
    k.picks[0].team = k.config.ships.slice(0, 3).map((s) => s.id);
    k.render();
  });
  await expect(page.locator('#players')).toContainText('60.6 pts spent');
});
