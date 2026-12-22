// Touch controls (src/touch-ui.tsx): the aiming stick and ability buttons drive the player's ship.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { CDPSession, Page } from '@playwright/test';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const tick = (page: Page, n = 1) => page.evaluate((n) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  for (let i = 0; i < n; i++) k.tick(1 / 60);
}, n);

// Touch moves reach the page with the next animation frame, so poll.
const held = (page: Page) => page.evaluate(() => window.kirbyMelee.keys.player(0));

type Point = { x: number; y: number; id: number };
/** Real touches (pointerType "touch"), several at once: Playwright's touchscreen only taps. A touchEnd lifts the fingers it names, or all of them if none. */
const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

async function centre(page: Page, sel: string) {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test('the stick turns the ship to where it points and thrusts when pushed far; buttons fire', async ({ page }) => {
  await openGame(page);
  // A fixed fight (ships, arena and AI all from the seed), so eight seconds of flying ends the same way every run.
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  await expect(page.locator('#touch-controls')).toBeVisible();
  // Ticks for this ship to turn half a circle, the farthest it ever has to.
  const halfTurn = await page.evaluate(() => { const k = window.kirbyMelee; return Math.ceil(180 / (k.world!.ships[0].cfg.turnRate * k.world!.dt)) + 2; });

  const cdp = await page.context().newCDPSession(page);
  const box = (await page.locator('#touch-stick').boundingBox())!;
  const o = { x: box.x + 150, y: box.y + box.height - 120 };
  const thumb = (dx: number, dy: number): Point => ({ x: o.x + dx, y: o.y + dy, id: 1 });
  // How far the ship is from the stick's heading (Game.touchAim, unit-tested with steerToward), and the keys it holds.
  const aimed = () => page.evaluate(() => ({ ...window.kirbyMelee.touchAim(0)!, input: window.kirbyMelee.humanInput(0) }));

  await touch(cdp, 'touchStart', [thumb(0, 0)]);
  await touch(cdp, 'touchMove', [thumb(-30, 0)]); // left, inside the inner ring: aim only
  // Wait for the move itself (it lands with the next frame): until then the thumb rests in the dead zone.
  await expect.poll(() => page.evaluate(() => Math.abs(window.kirbyMelee.keys.touch[0]?.aim ?? 0))).toBeCloseTo(Math.PI); // ±π: straight left
  expect(await held(page)).toMatchObject({ thrust: false });
  await tick(page, halfTurn);
  let a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9); // facing it...
  expect(a.input).toMatchObject({ left: false, right: false, thrust: false }); // ...and holding still

  await touch(cdp, 'touchMove', [thumb(0, -70)]); // up, past the inner ring: aim and thrust
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('#touch-stick .knob.thrusting')).toBeVisible();
  await tick(page, halfTurn);
  a = await aimed();
  expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9);

  // A second thumb fires while the first keeps turning.
  const fire = await centre(page, '#touch-primary');
  await touch(cdp, 'touchStart', [thumb(0, -70), { ...fire, id: 2 }]);
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, primary: true, secondary: false });
  const ship = () => page.evaluate(() => { const s = window.kirbyMelee.world!.ships[0]; return { alive: s.alive, energy: s.energy }; });
  const before = await ship();
  expect(before.alive).toBe(true);
  await tick(page, 5);
  expect((await ship()).energy).toBeLessThan(before.energy); // it fired

  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
  expect(await page.evaluate(() => window.kirbyMelee.keys.touch[0]?.aim ?? null)).toBeNull();

  // The pause button pauses, and the controls get out of the way.
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#pause-keys')).toHaveCount(0); // no keyboard keys to show
  await expect(page.locator('#touch-controls')).toBeHidden();
  await page.locator('#btn-resume').tap();
  await expect(page.locator('#touch-controls')).toBeVisible();

  // Pressing a key goes back to the keyboard.
  await page.keyboard.press('KeyW');
  await expect(page.locator('#touch-controls')).toBeHidden();
});

test('the special button holds the ship\'s special for as long as it is pressed', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  const special = await page.evaluate(() => window.kirbyMelee.config.ships[0].secondary!.name!);
  await expect(page.locator('#touch-secondary')).toHaveText(special);
  const cdp = await page.context().newCDPSession(page);
  const energy = () => page.evaluate(() => window.kirbyMelee.world!.ships[0].energy);
  const before = await energy();
  await touch(cdp, 'touchStart', [{ ...await centre(page, '#touch-secondary'), id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: true });
  await tick(page, 5);
  expect(await energy()).toBeLessThan(before); // it was used
  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: false });
});

test('an ability button stays held until the last finger on it lifts', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page), at = await centre(page, '#touch-primary');
  const [one, two] = [{ ...at, x: at.x - 15, id: 1 }, { ...at, x: at.x + 15, id: 2 }];
  await touch(cdp, 'touchStart', [one]);
  await touch(cdp, 'touchStart', [one, two]);
  await expect.poll(() => held(page)).toMatchObject({ primary: true });
  const lifted = page.evaluate(() => new Promise((done) => document.querySelector('#touch-primary')!.addEventListener('pointerup', () => setTimeout(done, 0), { once: true })));
  await touch(cdp, 'touchEnd', [two]);
  await lifted;
  expect(await held(page)).toMatchObject({ primary: true });
  await touch(cdp, 'touchEnd', []);
  await expect.poll(() => held(page)).toMatchObject({ primary: false });
});

test('an ability button is dimmed while there is not the energy for it', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 7 });
  });
  const primary = page.locator('#touch-primary'), secondary = page.locator('#touch-secondary');
  const setEnergy = async (pick: 'none' | 'primary' | 'full') => {
    await page.evaluate((pick) => { const s = window.kirbyMelee.world!.ships[0]; s.energy = pick === 'none' ? 0 : pick === 'full' ? s.cfg.energy.max : s.cfg.primary!.energyCost; }, pick);
    await tick(page);
  };
  await setEnergy('full');
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '1');
  await setEnergy('primary'); // enough for the cheaper one only
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '0.35');
  await setEnergy('none');
  await expect(primary).toHaveCSS('opacity', '0.35');

  // Pressing it redraws the button: it stays dim. With the energy back it lights up.
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, 'touchStart', [{ ...await centre(page, '#touch-primary'), id: 1 }]);
  await expect(primary).toHaveClass(/held/);
  await expect(primary).toHaveCSS('opacity', '0.35');
  await touch(cdp, 'touchEnd', []);
  await setEnergy('full');
  await expect(primary).toHaveCSS('opacity', '1');

  // One that drains as it is held isn't dimmed for running on its last drops, only once it has cut out.
  await page.evaluate(() => {
    const k = window.kirbyMelee, ship = k.config.ships.find((s) => s.secondary?.type === 'channel')!;
    k.startMatch({ ships: [ship.id, k.config.ships[0].id], humans: [true, true], seed: 7 });
  });
  await tick(page);
  await touch(cdp, 'touchStart', [{ ...await centre(page, '#touch-secondary'), id: 1 }]);
  await expect.poll(() => held(page)).toMatchObject({ secondary: true });
  const drainTo = async (seconds: number) => {
    await page.evaluate((seconds) => { const s = window.kirbyMelee.world!.ships[0], ab = s.cfg.secondary!; if (ab.type === 'channel') s.energy = ab.drainPerSecond * seconds; }, seconds);
    await tick(page);
  };
  await drainTo(0.1);
  await expect(secondary).toHaveCSS('opacity', '1');
  await drainTo(0);
  await expect(secondary).toHaveCSS('opacity', '0.35');
});

test('the resting stick hides while a ship is under it', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, true], seed: 7 });
    k.tick(1 / 60); // drawn once, for the ships' views
  });
  const rest = page.locator('#touch-rest');
  /** Move the camera so that ship `i` is drawn at this point of the screen, the other far from it. */
  const showAt = (x: number, y: number, i = 0) => page.evaluate(([x, y, i]) => {
    const k = window.kirbyMelee, view = k.renderer.view, s = k.world!.ships[i], scale = innerHeight / view.h;
    Object.assign(k.world!.ships[1 - i], { x: s.x + k.world!.arena.width / 2, y: s.y });
    Object.assign(view, { x: s.x - (x - innerWidth / 2) / scale, y: s.y + (y - innerHeight / 2) / scale });
    k.updateHud();
  }, [x, y, i]);
  const at = await centre(page, '#touch-rest');
  await showAt(at.x, at.y);
  await expect(rest).toHaveCSS('opacity', '0');
  // As the thumb lifts, the new ring is hidden from the start.
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, 'touchStart', [{ ...at, id: 1 }]);
  await expect(rest).toHaveCount(0);
  await page.evaluate(() => {
    new MutationObserver(() => { const el = document.querySelector('#touch-rest'); if (el) (window as unknown as { __first: string }).__first ??= getComputedStyle(el).opacity; }).observe(document.querySelector('#touch-stick')!, { childList: true });
  });
  await touch(cdp, 'touchEnd', []);
  await expect(rest).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __first: string }).__first)).toBe('0');

  const cloaked = (i: number) => page.evaluate((i) => { window.kirbyMelee.world!.ships[i].cloak = 5; window.kirbyMelee.updateHud(); }, i);
  await cloaked(0); // your own, so nothing is given away
  await expect(rest).toHaveCSS('opacity', '0');
  await showAt(at.x + 250, 60);
  await expect(rest).toHaveCSS('opacity', '0.6');

  // The other ship hides it too, unless it is cloaked: the other player's at this screen as much as the computer's.
  await showAt(at.x, at.y, 1);
  await expect(rest).toHaveCSS('opacity', '0');
  await cloaked(1);
  await expect(rest).toHaveCSS('opacity', '0.6');
});

test('on a phone the fight\'s panels are small, and a team is a row of squares', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    const longest = [...k.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
    k.setRendering(false);
    k.startMatch({ teams: [[longest, ...ids.slice(0, 5)], ids.slice(6, 12)], humans: [true, false], seed: 1 });
    k.tick(1 / 60);
  });
  for (const i of [0, 1]) {
    const box = (await page.locator(`#hud .p${i}`).boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(185);
    expect(box.height).toBeLessThanOrEqual(65);
  }
  await expect(page.locator('#hud .p0 .roster > span')).toHaveCount(6);
  await expect(page.locator('#hud .energy .label').first()).toBeHidden();

  // A name from the config editor can be any length: it wraps short of the pause button.
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => { const k = window.kirbyMelee; for (const s of k.world!.ships) s.cfg = { ...s.cfg, name: `The Long-Named Battlecruiser ${'x'.repeat(50)}` }; k.render(); });
  const pause = (await page.locator('#touch-pause').boundingBox())!;
  for (const [i, sel] of ['#hud .p0', '#hud .p1'].entries()) {
    const { left, right, spills } = await page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, spills: el.scrollWidth > el.clientWidth }; });
    expect(spills, sel).toBe(false);
    if (i === 0) expect(right).toBeLessThanOrEqual(pause.x);
    else expect(left).toBeGreaterThanOrEqual(pause.x + pause.width);
  }

  // A tablet has the room for the full panels.
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await page.locator('#hud .p0').boundingBox())!.width).toBe(260);
  await expect(page.locator('#hud .energy .label').first()).toBeVisible();
});

test('a phone held upright is asked to turn sideways', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#rotate-note')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
});

test('phones draw lighter unless asked not to, and ?fps shows the frame rate', async ({ page }) => {
  await openGame(page, { query: '?fps' });
  expect(await page.evaluate(() => [window.kirbyMelee.renderer.lowPower, window.kirbyMelee.renderer.gl.getPixelRatio() <= 2])).toEqual([true, true]);
  // The loop runs for real, but draws nothing: a frame takes software GL so long that the first count is slow to come.
  await page.evaluate(() => { window.kirbyMelee.setRendering(false); window.kirbyMelee.setManual(false); });
  await expect(page.locator('#fps')).toHaveText(/^\d+ fps$/);
  await page.evaluate(() => window.kirbyMelee.setManual(true));
  await openGame(page, { query: '?quality=high' });
  expect(await page.evaluate(() => window.kirbyMelee.renderer.lowPower)).toBe(false);
});

test('by touch the menus show no keys, and a tapped ship\'s stat card closes with another tap', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText('(Enter)');
  await expect(menu).not.toContainText('Esc pauses');
  await expect(page.locator('.keys.fly')).toHaveCount(0);

  const p1 = page.locator('#players .player').first();
  const id = await page.evaluate(() => window.kirbyMelee.config.ships[2].id);
  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe(id); // the tap still picks it
  const tip = page.locator('#ship-tip');
  await expect(tip).toBeVisible();
  await tip.tap(); // closes, and doesn't pick whatever is under the card
  await expect(tip).toHaveCount(0);
  expect(await page.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe(id);

  await p1.locator(`.ships li[data-id="${id}"]`).tap();
  await expect(tip).toBeVisible();
  await page.locator('#menu h1').tap(); // anywhere else closes it too
  await expect(tip).toHaveCount(0);
});

test('the pause button works while a thumb is on the stick or a button, and a tap on its own pauses once', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    const w = window as unknown as { __toggles: number; __clicks: string[] };
    w.__toggles = 0;
    w.__clicks = [];
    const toggle = k.togglePause;
    k.togglePause = () => { w.__toggles++; toggle.call(k); };
    document.addEventListener('click', (e) => w.__clicks.push((e.target as Element).id), true);
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page);
  const state = () => page.evaluate(() => window.kirbyMelee.state);
  const seen = () => page.evaluate(() => { const w = window as unknown as { __toggles: number; __clicks: string[] }; return { toggles: w.__toggles, clicks: w.__clicks }; });
  const pause = { ...await centre(page, '#touch-pause'), id: 2 };

  for (const sel of ['#touch-stick', '#touch-primary']) {
    const thumb = { ...await centre(page, sel), id: 1 };
    await touch(cdp, 'touchStart', [thumb]);
    await touch(cdp, 'touchStart', [thumb, pause]);
    await touch(cdp, 'touchEnd', [pause]); // this finger lifts; the thumb stays
    await expect.poll(state, sel).toBe('paused');
    await touch(cdp, 'touchEnd', []);
    await page.evaluate(() => window.kirbyMelee.togglePause());
    await expect(page.locator('#touch-pause')).toBeVisible();
  }

  // A finger that slides off the button before lifting has changed its mind.
  await touch(cdp, 'touchStart', [pause]);
  await touch(cdp, 'touchMove', [{ ...pause, y: pause.y + 120 }]);
  await touch(cdp, 'touchEnd', []);
  expect(await state()).toBe('playing');

  // One tap: paused once, and no click follows it onto the pause screen.
  const before = await seen();
  await page.locator('#touch-pause').tap();
  await expect.poll(state).toBe('paused');
  await page.waitForTimeout(400); // a click after a tap comes within 300 ms
  expect(await state()).toBe('paused');
  expect(await seen()).toEqual({ toggles: before.toggles + 1, clicks: before.clicks });

  // Online the button stays up until both sides pause: no click may follow the tap there either, asking again.
  await page.evaluate(() => {
    const k = window.kirbyMelee, w = window as unknown as { __toggles: number };
    k.togglePause();
    (window as unknown as { __toggle: () => void }).__toggle = k.togglePause;
    k.togglePause = () => { w.__toggles++; };
  });
  const asked = (await seen()).toggles;
  await page.locator('#touch-pause').tap();
  await expect.poll(async () => (await seen()).toggles).toBe(asked + 1);
  await page.waitForTimeout(400);
  expect(await seen()).toEqual({ toggles: asked + 1, clicks: before.clicks });
  await page.evaluate(() => { window.kirbyMelee.togglePause = (window as unknown as { __toggle: () => void }).__toggle; window.kirbyMelee.togglePause(); });

  // A click with no touch (a screen reader, a mouse) pauses too.
  await page.evaluate(() => window.kirbyMelee.togglePause());
  await page.locator('#touch-pause').evaluate((el: HTMLElement) => el.click());
  expect(await state()).toBe('paused');
});

test('Resume and Quit can be tapped while a thumb still rests where the stick was, and a tap on its own counts once', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.setRendering(false);
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 });
    const w = window as unknown as { __toggles: number };
    w.__toggles = 0;
    const toggle = k.togglePause;
    k.togglePause = () => { w.__toggles++; toggle.call(k); };
  });
  await tick(page);
  const cdp = await page.context().newCDPSession(page);
  const state = () => page.evaluate(() => window.kirbyMelee.state);
  const toggles = () => page.evaluate(() => (window as unknown as { __toggles: number }).__toggles);
  const thumb = { ...await centre(page, '#touch-stick'), id: 1 };
  /** Pause with a second finger, leaving the thumb down, and return where `sel` is on the pause screen. */
  const pauseUnderThumb = async (sel: string) => {
    const pause = { ...await centre(page, '#touch-pause'), id: 2 };
    await touch(cdp, 'touchStart', [thumb]);
    await touch(cdp, 'touchStart', [thumb, pause]);
    await touch(cdp, 'touchEnd', [pause]);
    await expect.poll(state).toBe('paused');
    return { ...await centre(page, sel), id: 3 };
  };

  // A second finger that drags away, even back onto the button, is no tap.
  const resume = await pauseUnderThumb('#btn-resume');
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchMove', [thumb, { ...resume, x: resume.x + 30 }]);
  await touch(cdp, 'touchMove', [thumb, resume]);
  await touch(cdp, 'touchEnd', [resume]);
  expect(await state()).toBe('paused');
  await touch(cdp, 'touchEnd', []);

  // The thumb may lift first: the browser sends no click for this finger even then.
  await touch(cdp, 'touchStart', [thumb]);
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchEnd', [thumb]);
  await touch(cdp, 'touchEnd', [resume]);
  await expect.poll(state).toBe('playing');
  await page.evaluate(() => window.kirbyMelee.togglePause());

  const before = await toggles();
  await touch(cdp, 'touchStart', [thumb, resume]);
  await touch(cdp, 'touchEnd', [resume]);
  await expect.poll(state).toBe('playing');
  expect(await toggles()).toBe(before + 1);
  await touch(cdp, 'touchEnd', []);

  const quit = await pauseUnderThumb('#btn-quit');
  await touch(cdp, 'touchStart', [thumb, quit]);
  await touch(cdp, 'touchEnd', [quit]);
  await expect.poll(state).toBe('menu');
  await touch(cdp, 'touchEnd', []);

  // With no other finger down it is the browser's click, once.
  await page.evaluate(() => { const k = window.kirbyMelee; k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 7 }); k.togglePause(); });
  const alone = await toggles();
  await page.locator('#btn-resume').tap();
  await expect.poll(state).toBe('playing');
  await page.waitForTimeout(400); // a click after a tap comes within 300 ms
  expect(await toggles()).toBe(alone + 1);
});

test('the menu opens at its top, and picking a ship scrolls only the list', async ({ page }) => {
  await openGame(page);
  const menu = page.locator('#menu');
  const top = () => menu.evaluate((el) => el.scrollTop);
  expect(await top()).toBe(0);
  const last = await page.evaluate(() => { const k = window.kirbyMelee; const id = k.config.ships.at(-1)!.id; k.choose(0, id); return id; });
  expect(await top()).toBe(0);
  const { card, list } = await page.locator('#players .ships').first().evaluate((el, id) => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
    return { list: box(el), card: box(el.querySelector(`li[data-id="${id}"]`)!) };
  }, last);
  expect(card.top).toBeGreaterThanOrEqual(list.top - 1);
  expect(card.bottom).toBeLessThanOrEqual(list.bottom + 1);
});

test('a stat card opened between two duels closes when the next one starts, not at each second of the countdown', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.startMatch({ teams: [[ids[0], ids[1]], [ids[2], ids[3]]], humans: [true, false], seed: 1 });
    k.world!.damageShip(k.world!.ships[1], 999);
  });
  await tick(page, 200);
  const row = page.locator('#between .teams li').first(), tip = page.locator('#ship-tip');
  await row.tap();
  await expect(tip).toBeVisible();
  await tick(page, 90); // over a second: the countdown is redrawn
  await expect(tip).toBeVisible();
  await page.evaluate(() => { window.kirbyMelee.betweenTimer = 0.01; });
  await tick(page, 2);
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await expect(tip).toHaveCount(0);
});

test('the mode and hazards switches share a line on a phone held sideways', async ({ page }) => {
  await page.setViewportSize({ width: 734, height: 343 });
  await openGame(page);
  const [mode, hazards] = await Promise.all(['#mode-tabs', '#hazard-level'].map((sel) => page.locator(sel).boundingBox()));
  expect(hazards!.y).toBeLessThan(mode!.y + mode!.height);
});

test('on the smallest phone the sound button stops short of the rematch button after a team battle', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.setRendering(false);
    k.startMatch({ teams: [[ids[0]], [ids[1]]], humans: [true, false], seed: 1 });
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
  });
  await expect(page.locator('#btn-rematch')).toContainText('with the same teams');
  await expect(page.locator('#sound-toggle')).toContainText('Tap for sound'); // the button at its widest
  const rematch = (await page.locator('#btn-rematch').boundingBox())!, sound = (await page.locator('#sound-toggle').boundingBox())!;
  const clear = rematch.x + rematch.width <= sound.x || rematch.y + rematch.height <= sound.y || rematch.y >= sound.y + sound.height;
  expect(clear, JSON.stringify({ rematch, sound })).toBe(true);
});

test('typing a room code is not switching to a keyboard', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.lobby.open());
  await page.locator('#join-code').tap();
  await page.keyboard.type('ab');
  await expect(page.locator('#join-code')).toHaveValue('ab');
  expect(await page.evaluate(() => window.kirbyMelee.touchUi)).toBe(true);
  await expect(page.locator('#btn-online-cancel')).toHaveText('Cancel');

  await page.locator('#join-code').blur();
  await page.keyboard.press('KeyW'); // outside a text box, a key is a key
  expect(await page.evaluate(() => window.kirbyMelee.touchUi)).toBe(false);
});

test('turning the phone upright pauses a local fight, which waits to be resumed once it is sideways again', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 });
  });
  await tick(page, 5);
  const state = () => page.evaluate(() => window.kirbyMelee.state);
  expect(await state()).toBe('playing');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#rotate-note')).toBeVisible();
  await expect.poll(state).toBe('paused');
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#rotate-note')).toBeHidden();
  await tick(page, 5);
  expect(await state()).toBe('paused');
  await page.locator('#btn-resume').tap();
  expect(await state()).toBe('playing');
});

test('turning the phone upright between two duels stops the countdown, and the button that goes on is in view however big the teams', async ({ page }) => {
  await openGame(page);
  const state = () => page.evaluate(() => window.kirbyMelee.state);
  await page.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.setRendering(false);
    k.startMatch({ teams: [ids.slice(0, 6), ids.slice(6, 12)], humans: [true, false], seed: 1 });
    k.world!.damageShip(k.world!.ships[1], 999);
    for (let i = 0; i < 600 && k.state === 'playing'; i++) k.tick(1 / 60);
  });
  expect(await state()).toBe('between');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#btn-next')).toContainText('paused');
  for (const [width, height] of [[844, 390], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('#btn-next')).toBeInViewport({ ratio: 1 });
  }
  await tick(page, 300);
  expect(await state()).toBe('between');
  await page.locator('#btn-next').tap();
  expect(await state()).toBe('playing');
});
