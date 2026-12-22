// Watching the last fight again from the result screen (src/replay.ts).
import { test, expect, openGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { AsteroidView } from '../src/views/asteroid.ts';
import type { ShipView } from '../src/views/ship.ts';

test.use({ viewport: { width: 1400, height: 900 } });

/** Plays frames of 1/60 s, undrawn, until `done` (a function of the game, in the page) or as many as `most`. Returns how many. */
const play = (page: Page, most: number, done = 'false') => page.evaluate(([most, done]) => {
  const k = window.kirbyMelee;
  k.setRendering(false);
  const stop = new Function('k', `return ${done}`) as (g: typeof k) => boolean;
  let n = 0;
  while (n < most && !stop(k)) { k.tick(1 / 60); n++; }
  return n;
}, [most, done] as const);
const press = async (page: Page, key: string) => { await page.keyboard.press(key); await play(page, 1); };
const time = (page: Page) => page.evaluate(() => window.kirbyMelee.world!.time);
const crews = (page: Page) => page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.crew));
const result = (page: Page) => page.locator('#over');
const bar = (page: Page) => page.locator('#replay');

/** Two people fight, player 1 with keys held, until the result shows. Returns how long it took. */
async function fight(page: Page): Promise<number> {
  await page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], humans: [true, false], skills: ['normal', 'hard'], seed: 5 }));
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyA');
  await play(page, 40);
  await page.keyboard.up('KeyA');
  await play(page, 60 * 300, "k.state === 'over'");
  await page.keyboard.up('KeyF');
  await expect(result(page)).toBeVisible();
  return time(page);
}

test('the result screen plays the last seconds again, and comes back as it was', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  const shown = await result(page).innerText(), before = await crews(page);
  const { replaySeconds, endDelay } = await page.evaluate(() => window.kirbyMelee.config.game.match) as { replaySeconds: number; endDelay: number };
  expect(length).toBeGreaterThan(replaySeconds + endDelay + 1);

  await page.getByRole('button', { name: 'Watch replay' }).click();
  await play(page, 200, 'k.world === k.replay?.world');
  await expect(bar(page)).toBeVisible();
  await expect(result(page)).toBeHidden();
  expect(Math.abs(length - (await time(page)) - replaySeconds - endDelay)).toBeLessThan(0.05);

  // Enter is no rematch here. Space stops it, and H halves its speed.
  await press(page, 'Enter');
  await press(page, 'Space');
  const at = await time(page);
  await play(page, 30);
  expect(await time(page)).toBe(at);
  await press(page, 'KeyH');
  await expect(page.locator('#btn-replay-slow')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Space');
  await play(page, 60);
  expect((await time(page)) - at).toBeCloseTo(0.5, 1);

  // A clicked button leaves Space to pause.
  await page.locator('#btn-replay-slow').click();
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Space');

  // The replay's own ending has the crew of the real one. Then the result screen is back.
  await page.evaluate(() => { const k = window.kirbyMelee, { world } = k.replay!; world.onEvent = (ev, w) => { if (ev.type === 'over') document.title = JSON.stringify([w.winner, w.ships.map((s) => s.crew)]); }; });
  await play(page, 60 * 20, '!k.replay');
  expect(JSON.parse(await page.title())).toEqual([await page.evaluate(() => window.kirbyMelee.world!.winner), before]);
  await expect(bar(page)).toBeHidden();
  expect(await result(page).innerText()).toBe(shown);
  expect(await crews(page)).toEqual(before);
});

/** From now on a frame puts everything in its place as a drawn one does, but leaves the drawing out: hundreds of those would hold up the next test. */
const pose = (page: Page) => page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(true); k.renderer.composer.render = () => {}; });

/** Where on the page a share of the way along the timeline is. The thumb's middle stops half its width short of the ends. */
async function onTimeline(page: Page, share: number) {
  const box = (await page.locator('#replay-timeline').boundingBox())!;
  return [box.x + 8 + share * (box.width - 16), box.y + box.height / 2] as const;
}
const position = (page: Page) => page.evaluate(() => { const t = document.querySelector<HTMLInputElement>('#replay-timeline')!; return Number(t.value) / Number(t.max); });

test('the timeline shows the moment, and dragging it goes there, back or on, as in a video', async ({ page }) => {
  await openGame(page);
  const length = await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await play(page, 60);
  expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  const shown = await page.locator('#replay-time').innerText();
  const [min, sec] = shown.split(':').map(Number);
  expect(min * 60 + sec).toBe(Math.floor(await time(page)));

  // Held, it stands still where it is dragged to; let go, anywhere, it plays on from there.
  await page.mouse.move(...await onTimeline(page, await position(page)));
  await page.mouse.down();
  for (const share of [0.5, 0.2]) {
    await page.mouse.move(...await onTimeline(page, share), { steps: 5 });
    await play(page, 30);
    expect((await time(page)) / length).toBeCloseTo(share, 1);
    expect(await position(page)).toBeCloseTo((await time(page)) / length, 2);
  }
  // The sounds from before were thrown away once, not on every move: that takes too long.
  const made = await page.evaluate(() => { const { sound } = window.kirbyMelee; let n = 0; const connect = sound['connect']; sound['connect'] = (ctx) => { n++; connect.call(sound, ctx); }; for (const at of [0.3, 0.25, 0.2]) { window.kirbyMelee.seekReplay(at); do window.kirbyMelee.tick(1 / 60); while (window.kirbyMelee.replay!.jumped); } sound['connect'] = connect; return [!!sound.ctx, sound['paused'], n]; });
  expect(made).toEqual([true, true, 0]);
  const at = await time(page);
  await play(page, 30);
  expect(await time(page)).toBe(at);
  await page.mouse.move(700, 300);
  await page.mouse.up();
  const from = await time(page);
  await play(page, 60);
  expect((await time(page)) - from).toBeGreaterThan(0.9);
  // The keys are the replay's again.
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);

  // Paused, it stays paused through a click elsewhere on it.
  await page.mouse.click(...await onTimeline(page, 0.7));
  await play(page, 30);
  expect((await time(page)) / length).toBeCloseTo(0.7, 1);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);

  // At the very end it waits, and can be taken back. Playing on from there leads to the result.
  await press(page, 'Space');
  await page.mouse.move(...await onTimeline(page, 0.7));
  await page.mouse.down();
  await page.mouse.move(...await onTimeline(page, 1.2));
  await play(page, 5);
  await page.mouse.up();
  await play(page, 30);
  expect(await position(page)).toBe(1);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Space');
  await play(page, 2);
  await expect(result(page)).toBeVisible();
});

test('after a jump the picture is of that moment alone, even paused', async ({ page }) => {
  await openGame(page);
  // Player 1 raises a shield 3 s in, for a moment, and falls to the other in the end.
  await page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['tomb_scythe', 'bastion_carrier'], humans: [true, false], skills: ['normal', 'hard'], seed: 5 }));
  await play(page, 180);
  await page.keyboard.down('KeyG');
  await play(page, 10);
  await page.keyboard.up('KeyG');
  await play(page, 60 * 300, "k.state === 'over'");
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await press(page, 'Space');
  await pose(page);
  /** What ship 1 looks like at a time: its shield, the parts of its model that show, how it rolls; and the shake, any blasts and glowing rocks. */
  const look = (seconds: number) => page.evaluate((seconds) => {
    const k = window.kirbyMelee, { renderer: r } = k;
    k.seekReplay(seconds / k.replay!.length);
    do k.tick(1 / 60); while (k.replay!.jumped);
    const ship = k.world!.ships[0], view = r.views.get(ship.id) as ShipView;
    let parts = 0;
    view.obj.traverseVisible(() => { parts++; });
    const aura = r.abilityFx.auras.get(ship.id)!;
    return { shield: !!ship.shield, lit: [...aura.layers].filter(([, l]) => l.obj.visible && l.level > 0.5).map(([key]) => key), parts, bank: Math.round(view.bank * 1000), shake: r.shake, blasts: r.explosions.sprites.length + r.explosions.debris.length, flash: view.hitFlash.glow.level, sees: r.view.x };
  }, seconds);
  const start = await look(0), plain = await look(1), shielded = await look(3.4);
  expect([plain.shield, plain.lit]).toEqual([false, []]);
  expect(shielded.shield).toBe(true);
  expect(shielded.lit, 'drawn at once, though time stands still').toEqual(['shield']);
  for (let i = 0; i < 3; i++) {
    expect(await look(1), 'nothing is left over from later').toEqual(plain);
    expect(await look(3.4), 'and nothing piles up').toEqual(shielded);
  }
  // At the very start nothing leads up to the moment that would hide what was left.
  expect(await look(0)).toEqual(start);
  expect((await look(await page.evaluate(() => window.kirbyMelee.replay!.length - window.kirbyMelee.config.game.match.endDelay + 0.2))).blasts, 'a blast is in the picture').toBeGreaterThan(0);
  await page.evaluate(() => { const k = window.kirbyMelee, view = k.renderer.views.get(k.world!.ships[0].id) as ShipView; view.hit(10, false); view.bank = 1; });
  expect(await look(0)).toEqual(start);
});

test('after a jump, a ship has its shape and a broken rock\'s pieces the look they had', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => { window.kirbyMelee.hazardLevel = 'high'; window.kirbyMelee.startMatch({ ships: ['variable_kestrel', 'bastion_carrier'], humans: [true, false], skills: ['normal', 'hard'], seed: 16 }); });
  await play(page, 180);
  await page.keyboard.down('KeyG');
  await play(page, 3);
  await page.keyboard.up('KeyG');
  await play(page, 60 * 300, "k.state === 'over'");
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await pose(page);
  const look = (seconds: number | null, frames = 2) => page.evaluate(([seconds, frames]) => {
    const k = window.kirbyMelee, { renderer: r } = k;
    if (seconds !== null) k.seekReplay(seconds / k.replay!.length);
    for (let i = 0; i < frames! || k.replay!.jumped; i++) k.tick(1 / 60);
    const ship = k.world!.ships[0], turns: number[] = [];
    r.views.get(ship.id)!.obj.traverse((o) => { turns.push(Math.round(o.rotation.y * 1000)); });
    const rocks = k.world!.asteroids.map((a) => { const v = r.views.get(a.id) as AsteroidView; return `${a.id} ${v.kind} ${v.fullColor.getHexString()}`; });
    return { mode: !!ship.mode, shape: [...new Set(turns)].join(), rocks, pieces: k.world!.asteroids.filter((a) => k.replay!.rockOrigins.has(a.id)).length };
  }, [seconds, frames]);
  const press = async () => { await page.keyboard.press('Space'); await look(null, 1); };
  // Played through from the start, undisturbed, to late in the fight.
  const start = await look(0);
  const { length } = await page.evaluate(() => ({ length: window.kirbyMelee.replay!.length }));
  // On the way, note when the ship changes shape and when each piece of a rock is first seen, and its look.
  const seen = await page.evaluate((frames) => {
    const k = window.kirbyMelee, world = k.world!, pieces: Record<number, { time: number; look: string }> = {};
    let changed = 0;
    for (let i = 0; i < frames; i++) {
      k.tick(1 / 60);
      if (!changed && world.ships[0].mode) changed = world.time;
      for (const { id } of world.asteroids) if (k.replay!.rockOrigins.has(id) && !pieces[id]) { const v = k.renderer.views.get(id) as AsteroidView; pieces[id] = { time: world.time, look: `${id} ${v.kind} ${v.fullColor.getHexString()}` }; }
    }
    return { changed, dt: world.dt, pieces: Object.values(pieces) };
  }, Math.floor((length - 0.3) * 60));
  const played = await look(null, 0);
  expect(start.mode).toBe(false);
  expect(played.mode).toBe(true);
  expect(played.shape).not.toBe(start.shape);
  expect(played.pieces, 'some rock broke').toBeGreaterThan(0);
  await press();
  const now = await page.evaluate(() => window.kirbyMelee.world!.time);
  expect((await look(now)).rocks).toEqual(played.rocks);
  // A rock that breaks on the first steps a jump plays to the picture, and a ship halfway through its change.
  for (const { time, look: was } of seen.pieces) {
    const { rocks } = await look(time + 118 * seen.dt), id = was.split(' ')[0];
    if (rocks.some((r) => r.startsWith(`${id} `))) expect(rocks).toContain(was);
  }
  const halfway = (await look(seen.changed + 0.1)).shape.split(',').map(Number).filter((turn) => turn < 0);
  expect(halfway.length).toBeGreaterThan(0);
  for (const turn of halfway) expect(turn).toBeGreaterThan(-1100);
  expect(await look(0)).toEqual(start);
});

test('Space in the middle of a drag, or the other mouse button, leaves the hold as it is', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  const moves = async () => { const from = await time(page); await play(page, 30); return (await time(page)) !== from; };
  const here = await onTimeline(page, 0.4);
  await page.mouse.move(...here);
  await page.mouse.down({ button: 'right' });
  expect(await moves(), 'the right button holds nothing').toBe(true);
  await page.mouse.up({ button: 'right' });
  await page.mouse.down();
  await play(page, 2);
  await press(page, 'Space');
  await press(page, 'Space');
  expect(await moves(), 'still held').toBe(false);
  // Its spoken value keeps up, held or not.
  await page.mouse.up();
  await play(page, 150);
  const spoken = await page.locator('#replay-timeline').getAttribute('aria-valuetext');
  expect(spoken?.split(' of ')[0]).toBe(await page.locator('#replay-time').innerText());
  // Another window taking over mid-drag lets go of it, and pauses.
  await page.mouse.down();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await page.evaluate(() => [window.kirbyMelee.replay!.held, window.kirbyMelee.replay!.paused])).toEqual([false, true]);
  await page.mouse.up();
});

test('a second finger on the timeline does not let go of it for the first', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  const held = await page.locator('#replay-timeline').evaluate((el) => {
    const send = (type: string, pointerId: number) => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, pointerType: 'touch' })); return window.kirbyMelee.replay!.held; };
    return [send('pointerdown', 1), send('pointerdown', 2), send('pointerup', 2), send('pointerup', 1)];
  });
  expect(held).toEqual([true, true, true, false]);
});

test('the timeline moves by keys, and focusing it does not stop the replay', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await page.locator('#replay-timeline').focus();
  const before = await time(page);
  await play(page, 30);
  expect((await time(page)) - before, 'the focus alone does not hold it').toBeGreaterThan(0.4);
  await page.keyboard.press('Home');
  await play(page, 1);
  expect(await time(page)).toBeLessThan(0.1);
  await page.keyboard.press('End');
  await play(page, 200, 'k.replay?.ready');
  await play(page, 5);
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  expect(await position(page)).toBe(1);
});

test('looking away, Esc and a rematch stop a replay', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  // Looking away pauses it.
  await page.evaluate(() => { for (let i = 0; i < 2; i++) window.dispatchEvent(new Event('blur')); });
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Escape');
  await expect(result(page)).toBeVisible();
  expect(await page.evaluate(() => window.kirbyMelee.world!.over)).toBe(true);

  await page.locator('#btn-replay').click();
  await press(page, 'Escape'); // (it may still be getting ready)
  await expect(result(page)).toBeVisible();
  await press(page, 'Enter');
  expect(await page.evaluate(() => [window.kirbyMelee.state, window.kirbyMelee.replay])).toEqual(['playing', null]);
});

test('when the opponent leaves during a replay it plays on, and Esc still goes back to the result first', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await page.evaluate(() => window.kirbyMelee.stayBehind('Your opponent left the game.')); // as online play does
  await play(page, 90); // past the moment in which keys do nothing
  await expect(bar(page)).toContainText('Your opponent left the game.');
  await press(page, 'Escape');
  await expect(result(page)).toContainText('Your opponent left the game.');
  await expect(page.locator('#btn-replay')).toBeVisible();
  await play(page, 90);
  await press(page, 'Escape');
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('menu');
});

test('a team battle\'s result replays its last duel', async ({ page }) => {
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.startMatch({ teams: [['talon_interceptor', 'talon_interceptor'], ['bastion_carrier', 'bastion_carrier']], seed: 5 }));
  await play(page, 60 * 900, "k.state === 'over'");
  const ships = () => page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => [s.cfg.id, s.crew]));
  const before = await ships();
  await page.getByRole('button', { name: 'Watch replay of the last duel' }).click();
  await play(page, 200, 'k.world === k.replay?.world');
  expect(await page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.alive))).toEqual([true, true]);
  await page.evaluate(() => { const { replay } = window.kirbyMelee; while (!replay!.over) replay!.advance(); });
  expect(await ships()).toEqual(before);
  await play(page, 2);
  await expect(result(page)).toBeVisible();
  expect(await ships()).toEqual(before);
});

test('R on the result screen watches the replay, unless it has another use', async ({ page }) => {
  await openGame(page);
  await press(page, 'KeyR'); // nothing to watch yet
  await fight(page);
  await expect(page.locator('#btn-replay')).toHaveText('Watch replay (R)');
  await press(page, 'KeyR');
  await play(page, 200, 'k.world === k.replay?.world');
  await expect(bar(page)).toBeVisible();
  const started = await page.evaluateHandle(() => window.kirbyMelee.replay);
  await press(page, 'KeyR'); // it is on already
  expect(await page.evaluate((r) => window.kirbyMelee.replay === r, started)).toBe(true);
  await press(page, 'Escape');
  await expect(result(page)).toBeVisible();
  // (Also where tweaks saved before this key was one give R to something else.)
  for (const use of ['mute', 'primary'] as const) {
    await page.evaluate((use) => {
      const k = window.kirbyMelee, { controls } = k.config;
      if (use === 'mute') controls.mute = 'KeyR';
      else { controls.mute = 'KeyM'; controls.players[1].primary = 'KeyR'; }
      k.render();
    }, use);
    await expect(page.locator('#btn-replay'), use).toHaveText('Watch replay');
    await press(page, 'KeyR');
    expect(await page.evaluate(() => window.kirbyMelee.replay), use).toBeNull();
  }
});

test('until it shows, a replay is not started over by another click, nor paused by its keys', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.watchReplay(); k.replay!.catchUp = () => {}; }); // as on a slow machine
  const first = await page.evaluateHandle(() => window.kirbyMelee.replay);
  await page.locator('#btn-replay').click();
  await press(page, 'Space');
  await press(page, 'KeyH');
  expect(await page.evaluate((r) => { const { replay } = window.kirbyMelee; return [replay === r, replay!.paused, replay!.slow]; }, first)).toEqual([true, false, false]);
});

test('a paused replay holds the picture still, its sounds are the fight\'s without the end of the match, and no shake is carried over', async ({ page }) => {
  await openGame(page);
  await fight(page);
  await page.evaluate(() => {
    const k = window.kirbyMelee, w = window as unknown as { heard: string[]; moved: number[]; fresh: number };
    w.heard = []; w.moved = []; w.fresh = 0;
    const { sound, renderer } = k, onEvent = sound.onEvent.bind(sound);
    sound.onEvent = (ev, world) => { w.heard.push(ev.type); onEvent(ev, world); };
    const newFight = sound.newFight.bind(sound);
    sound.newFight = (own) => { w.fresh++; newFight(own); };
    renderer.render = (_world, dt) => { w.moved.push(dt); };
    renderer.shake = 14;
  });
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  expect(await page.evaluate(() => window.kirbyMelee.renderer.shake)).toBe(0);
  const moved = () => page.evaluate(() => {
    const k = window.kirbyMelee, w = window as unknown as { moved: number[] };
    w.moved = [];
    k.setRendering(true); k.tick(1 / 60); k.setRendering(false);
    return w.moved[0] * 60;
  });
  expect(await moved()).toBeCloseTo(1);
  await press(page, 'KeyH');
  expect(await moved()).toBeCloseTo(0.5);
  await press(page, 'Space');
  expect(await moved()).toBe(0);
  await press(page, 'Space');
  await play(page, 60 * 40, '!k.replay');
  const heard = await page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  expect(heard).toContain('explosion');
  expect(heard).not.toContain('over');
  // The low-crew alarm compares with the last frame, which was another world's.
  expect(await page.evaluate(() => (window as unknown as { fresh: number }).fresh), 'the replay\'s world, then the result\'s').toBe(2);
});

test('a match that starts, or rules that change, during a replay end it', async ({ page }) => {
  await openGame(page);
  for (const what of ['match', 'rules'] as const) {
    await fight(page);
    await page.locator('#btn-replay').click();
    await play(page, 200, 'k.world === k.replay?.world');
    // Online, the other player's "ready" or the host's tweaks do these.
    const after = await page.evaluate((what) => {
      const k = window.kirbyMelee, old = k.world;
      if (what === 'match') k.startMatch({ ships: ['talon_interceptor', 'bastion_carrier'], seed: 5 });
      else k.useGameConfig({ ...k.config, game: { ...k.config.game } });
      return [k.replay, k.resultWorld, k.world === old, !!k.recording?.complete];
    }, what);
    expect(after, what).toEqual([null, null, false, false]);
    if (what === 'rules') break;
    await expect(bar(page)).toBeHidden();
    await page.evaluate(() => window.kirbyMelee.showMenu());
  }
});

test('the replay keys do as its buttons say, whatever pauses a fight', async ({ page }) => {
  const players = [{ thrust: 'KeyW', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' }, { thrust: 'KeyI', left: 'KeyJ', right: 'KeyL', primary: 'KeyO', secondary: 'KeyP' }];
  await page.route('**/config/controls.json', (route) => route.fulfill({ json: { players, pause: 'Space', mute: 'KeyM' } }));
  await openGame(page);
  await fight(page);
  await page.locator('#btn-replay').click();
  await play(page, 200, 'k.world === k.replay?.world');
  await press(page, 'Space');
  await expect(page.locator('#btn-replay-pause')).toHaveText(/Play/);
  await press(page, 'Escape');
  await expect(result(page)).toBeVisible();
});
