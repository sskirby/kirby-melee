// Online play as the players see it: what the screens say, the keys, pausing, the sound and the
// config editor, with the host's tweaks reaching the guest for that session only. The rules behind
// it (who may start what, crossing messages, how matches end) are tested faster in
// test/online-session.test.ts: put a test here only if it needs the page.
// The two browsers talk through a relay in the test instead of WebRTC, so no broker is needed.
import { test, expect, openGame, noPixels } from './fixtures.ts';
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';
import { CONFIG_VERSION } from '../src/migrations.ts';
import type { TweakFiles } from '../src/types.ts';
import { fakeLink, type FakeLink, type SpecName, type RelayName } from './fakes/relay-link.ts';


interface Player { page: Page; context: Awaited<ReturnType<Browser['newContext']>>; errors: string[] }

test.use({ viewport: { width: 480, height: 320 } }); // small canvases: these tests render every step
test.setTimeout(180_000); // two browsers stepping in turn: slow on CPU-only machines

const TALON = 'config/ships/talon_interceptor.json';
// The guest switching to the host's config rebuilds its renderer and demo match (planet textures,
// ship models): about a second here, but several times that on CI's software GL.
const CONFIG_SWITCH = { timeout: 60_000 };

const NET = JSON.parse(await readFile(new URL('../config/net.json', import.meta.url), 'utf8'));

async function player(browser: Browser, tweaks?: TweakFiles, { pixels = true, phone = false, adaptiveDelay = NET.adaptiveDelay as boolean } = {}): Promise<Player> {
  const context = await browser.newContext({ viewport: { width: 480, height: 320 }, hasTouch: phone, isMobile: phone });
  // A busy machine can hold a page up for longer than the other waits before it hangs up (half of this, in real time).
  await context.route('**/config/net.json', (route) => route.fulfill({ json: { ...NET, adaptiveDelay, connectTimeoutSeconds: 1e6 } }));
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (!pixels) await noPixels(page);
  await openGame(page, { tweaks });
  await page.evaluate(() => window.kirbyMelee.setRendering(false)); // state checks only: drawing would make this very slow
  return { page, context, errors };
}

/** Pages that already have window.__relay (it can only be exposed once). */
const relayed = new WeakSet<Page>();

/** Join two pages as host (0) and guest (1). They can be joined again after leaving. */
async function connect(host: Player, guest: Player) {
  const pages = [host.page, guest.page];
  for (const [i, page] of pages.entries()) {
    if (!relayed.has(page)) {
      relayed.add(page);
      await page.exposeFunction('__relay', (msg: string) => pages[1 - i].evaluate((m) => window.__link.deliver(JSON.parse(m)), msg));
    }
    await fakeLink(page, '__link', '__relay');
  }
  for (const [i, page] of pages.entries()) await page.evaluate((me) => window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, me, 'TEST'), i);
}

/**
 * Another page joins the host's game: it is turned into a spectator, as the host's NetLink does for late callers.
 * `n` tells apart the host's channels to several spectators ('', '2'...).
 */
async function spectate(host: Player, spectator: Player, n = '') {
  const spec: SpecName = `__spec${n}`, relay: RelayName = `__relaySpec${n}`;
  await host.page.exposeFunction(relay, (msg: string) => spectator.page.evaluate((m) => window.__link.deliver(JSON.parse(m)), msg));
  await spectator.page.exposeFunction('__relay', (msg: string) => host.page.evaluate(([m, spec]) => (window as unknown as Record<string, FakeLink>)[spec].deliver(JSON.parse(m)), [msg, spec] as const));
  await fakeLink(host.page, spec, relay);
  await fakeLink(spectator.page, '__link', '__relay');
  expect(await host.page.evaluate((spec) => window.__link.onSpectator!((window as unknown as Record<string, FakeLink>)[spec]), spec)).toBe(true);
  await spectator.page.evaluate(() => window.kirbyMelee.connectOnline(window.__link as unknown as NetLink, 2, 'TEST'));
}

/** Step the games in turn, as the real-time loop would. */
async function run(a: Player, b: Player, ticks: number, ...more: Player[]) {
  for (let i = 0; i < ticks; i++) {
    for (const p of [a, b, ...more]) await p.page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  }
}

const state = (p: Player) => p.page.evaluate(() => {
  const g = window.kirbyMelee;
  return { mode: g.mode, state: g.state, tick: g.online?.lock?.tick, resyncs: g.online?.lock?.resyncs ?? 0, ships: g.world?.ships.map((s) => s.cfg.id) };
});

test('someone who joins after the guest watches the match live, with the host\'s tweaks, and can\'t change it', async ({ browser }) => {
  const host = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  const guest = await player(browser);
  const spectator = await player(browser);
  const s = spectator.page;
  await connect(host, guest);
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.config.game.arena.width), CONFIG_SWITCH).toBe(3000);

  // A match is under way, and paused, when the spectator arrives.
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 90);
  await guest.page.keyboard.press('Escape');
  await run(host, guest, 30);
  await spectate(host, spectator);
  await expect.poll(() => s.evaluate(() => window.kirbyMelee.config.game.arena.width), CONFIG_SWITCH).toBe(3000);
  await expect.poll(async () => { await run(host, guest, 1, spectator); return (await state(spectator)).state; }).toBe('playing');
  await expect(s.locator('#pause')).toContainText('Player 2 paused');
  await guest.page.keyboard.press('Enter');
  await run(host, guest, 30, spectator);
  await expect(s.locator('#pause')).toHaveCount(0);
  await run(host, guest, 150, spectator); // over two fingerprint checks
  const [h, sp] = [await state(host), await state(spectator)];
  expect(sp.ships).toEqual(h.ships);
  expect(sp.tick).toBeGreaterThan(h.tick! - 30);
  expect(sp.resyncs).toBe(0);
  // Each screen gives cues for its own player's ship, and tells that player whether they won; a spectator has neither.
  for (const [p, own] of [[host, [0]], [guest, [1]], [spectator, []]] as const) {
    expect(await p.page.evaluate(() => {
      const k = window.kirbyMelee, at = (ids: ReadonlySet<number>) => [...ids].map((id) => k.world!.ships.findIndex((s) => s.id === id));
      return [k.playersHere(), at(k.sound.ownShips), at(k.renderer.ownShips)];
    })).toEqual([own, own, own]);
  }
  await expect(s.locator('#net-info')).toContainText('Watching');
  await expect(host.page.locator('#net-info')).toContainText('1 watching');
  await expect(guest.page.locator('#net-info')).toContainText('1 watching');

  // The spectator's keys do nothing: Esc doesn't pause, and the picker isn't theirs.
  await s.keyboard.press('Escape');
  await run(host, guest, 20, spectator);
  await expect(host.page.locator('#pause')).toHaveCount(0);
  // A player's pause reaches the spectator, who can only leave.
  await guest.page.keyboard.press('Escape');
  await run(host, guest, 30, spectator);
  await expect(s.locator('#pause')).toContainText('Player 2 paused');
  await expect(s.locator('#btn-resume')).toHaveCount(0);
  await expect(s.locator('#pause-keys')).toHaveCount(0);
  await guest.page.keyboard.press('Enter');
  await run(host, guest, 30, spectator);
  await expect(s.locator('#pause')).toHaveCount(0);

  // Back in the picker, the spectator sees the players' choices but has no Ready button.
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.showMenu());
  await run(host, guest, 2, spectator);
  await expect.poll(() => s.evaluate(() => window.kirbyMelee.state)).toBe('menu');
  await host.page.evaluate(() => { const k = window.kirbyMelee; k.picks[0].ship = 'talon_interceptor'; k.online!.sendPick(); });
  await expect.poll(() => s.evaluate(() => window.kirbyMelee.picks[0].ship)).toBe('talon_interceptor');
  await expect(s.locator('#btn-fight')).toHaveCount(0);
  await expect(s.locator('.spectating')).toBeVisible();
  // Nor is the mode switch: T does nothing, the buttons are off and the "T switches" hint is gone.
  await expect(s.locator('#mode-tabs')).not.toContainText('switches');
  await expect(s.locator('#mode-tabs button').first()).toBeDisabled();
  await s.keyboard.press('KeyT');
  await run(host, guest, 5, spectator);
  for (const p of [s, host.page, guest.page]) expect(await p.evaluate(() => window.kirbyMelee.mode)).toBe('duel');

  // The guest turns the hazards up: the host and the spectator follow (the spectator can't change it).
  await guest.page.evaluate(() => window.kirbyMelee.setHazardLevel('high'));
  await run(host, guest, 2, spectator);
  for (const p of [s, host.page]) await expect.poll(() => p.evaluate(() => window.kirbyMelee.hazardLevel)).toBe('high');
  await expect(s.locator('#hazard-level button').first()).toBeDisabled();

  // A rematch starts on the spectator's screen too, from its first tick.
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 90, spectator);
  const [h2, sp2] = [await state(host), await state(spectator)];
  expect(sp2).toMatchObject({ state: 'playing', ships: h2.ships, resyncs: 0 });
  expect(h2.ships![0]).toBe('talon_interceptor');
  // ...played with the hazards the players picked, on every screen.
  for (const p of [host, guest, spectator]) expect(await p.page.evaluate(() => window.kirbyMelee.world!.game.asteroids.respawnDelay)).toBe(await host.page.evaluate(() => window.kirbyMelee.config.game.asteroids.respawnDelay / 2));

  // So does a team battle, with the same teams.
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.showMenu());
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await run(host, guest, 2, spectator);
  await expect.poll(() => s.evaluate(() => window.kirbyMelee.mode)).toBe('team');
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 90, spectator);
  const teams = (p: Player) => p.page.evaluate(() => window.kirbyMelee.teamMatch?.teams.map((t) => t.map((e) => e.id)));
  expect(await teams(spectator)).toEqual(await teams(host));
  expect(await state(spectator)).toMatchObject({ mode: 'team', state: 'playing', ships: (await state(host)).ships, resyncs: 0 });

  // When the guest leaves, the spectator waits in the picker with the host for the next one; when the host leaves, the game is over.
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(s.locator('#toast')).toHaveText(/The other player left/);
  await expect(s.locator('#menu .spectating')).toHaveText(/The other player left: take their place/);
  await expect(s.locator('#announcer')).toContainText('You\'re watching this game. The other player left: take their place');
  await expect(s.locator('#announcer')).toContainText('Player 2: nobody yet.');
  await host.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(s.locator('#toast')).toHaveText(/The host left/, CONFIG_SWITCH);
  expect(await s.evaluate(() => window.kirbyMelee.online)).toBeNull();

  for (const p of [host, guest, spectator]) {
    expect(p.errors).toEqual([]);
    await p.context.close();
  }
});

test('the guest plays with the host\'s tweaks, in a duel and in a team battle, then gets its own back', async ({ browser }) => {
  const talon = JSON.parse(await readFile(new URL(`../${TALON}`, import.meta.url), 'utf8'));
  const index = JSON.parse(await readFile(new URL('../config/ships/index.json', import.meta.url), 'utf8'));
  const host = await player(browser, {
    'config/game.json': { arena: { width: 3000 } },
    'config/teams.json': { maxBudget: 60, defaultBudget: 60 },
    'config/ships/index.json': { ships: [...index.ships, 'host_ship'] },
    'config/ships/host_ship.json': { ...talon, id: 'host_ship', name: 'Host Ship' },
  });
  const guest = await player(browser, { [TALON]: { crew: 1 } });
  const g = guest.page;
  await g.evaluate(() => { (window as unknown as { gl: unknown }).gl = window.kirbyMelee.renderer.gl; });
  await connect(host, guest);

  await expect.poll(() => g.evaluate(() => window.kirbyMelee.config.game.arena.width), CONFIG_SWITCH).toBe(3000);
  // The new renderer kept the GPU context: no slow shader compiles for the environment map again.
  expect(await g.evaluate(() => window.kirbyMelee.renderer.gl === (window as unknown as { gl: unknown }).gl)).toBe(true);
  expect(await g.evaluate(() => !!window.kirbyMelee.shipById('host_ship'))).toBe(true);
  expect(await g.evaluate(() => window.kirbyMelee.ship('talon_interceptor').crew)).toBe(12);
  expect(await g.evaluate(() => window.kirbyMelee.config.teams.maxBudget)).toBe(60);
  await expect(g.locator('#tweaks-note')).toHaveText(/host's config tweaks/);
  // The guest's own saved tweaks are untouched.
  expect(await g.evaluate(() => JSON.parse(localStorage.getItem('kirby-melee.tweaks')!).files)).toEqual({ [TALON]: { crew: 1 } });

  // A duel with the host's new ship stays in sync.
  await host.page.evaluate(() => { const k = window.kirbyMelee; k.picks[0].ship = 'host_ship'; k.online!.sendPick(); k.online!.setReady(); });
  await g.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 30);
  const [hd, gd] = [await state(host), await state(guest)];
  expect(hd).toMatchObject({ state: 'playing', ships: ['host_ship', expect.any(String)] });
  expect(gd.ships).toEqual(hd.ships);
  expect(gd.tick).toBeGreaterThan(0);
  expect(gd.resyncs).toBe(0);

  // Back to the menu, then a team battle drawn under the host's team rules.
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.showMenu());
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(() => g.evaluate(() => window.kirbyMelee.mode)).toBe('team');
  await host.page.evaluate(() => { const k = window.kirbyMelee; k.picks[0].team = ['host_ship', 'talon_interceptor']; k.online!.sendPick(); k.online!.setReady(); });
  await g.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 30);
  const [ht, gt] = [await state(host), await state(guest)];
  expect(ht).toMatchObject({ mode: 'team', state: 'playing' });
  expect(ht.ships?.[0]).toBe('host_ship');
  expect(gt.ships).toEqual(ht.ships);
  expect(gt.resyncs).toBe(0);

  // Leaving puts the guest's own config back.
  await g.evaluate(() => window.kirbyMelee.leaveOnline());
  expect(await g.evaluate(() => window.kirbyMelee.config.game.arena.width)).toBe(4800);
  expect(await g.evaluate(() => window.kirbyMelee.shipById('host_ship'))).toBeUndefined();
  expect(await g.evaluate(() => window.kirbyMelee.ship('talon_interceptor').crew)).toBe(1);

  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('players on different game versions are turned away', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  // The host's build is older (protocol versions only go up): the guest can't fix that by reloading.
  await guest.page.evaluate(() => window.kirbyMelee.online!.receive({ type: 'hello', v: 1, config: 'x' }));
  await expect(guest.page.locator('#toast')).toHaveText(/The host's copy of the game is older than yours. Ask them to reload/);
  await expect(guest.page.locator('#btn-toast-action')).toHaveCount(0);
  expect(await guest.page.evaluate(() => window.kirbyMelee.online)).toBeNull();
  // The host hangs up too, before our side of the link has closed: that must not replace what we were told.
  await guest.page.evaluate(() => window.__link.onClose!());
  await expect(guest.page.locator('#toast')).toHaveText(/The host's copy of the game is older than yours/);

  // The guest's build is older: it is offered a reload, which joins the host's room again (it stays open).
  // (The same goes for one from before an update that left the protocol alone, as here.)
  for (const [i, p] of [guest, host].entries()) await p.page.evaluate((at) => { window.kirbyMelee.release = { id: `built at ${at}`, at }; }, i + 1);
  await guest.page.evaluate(() => history.replaceState(null, '', '/?join=ABCDE&notelemetry'));
  await connect(host, guest);
  await expect(host.page.locator('#online-status')).toHaveText(/Your opponent's copy of the game is older than yours. Ask them to reload/);
  await expect(guest.page.locator('#toast')).toHaveText(/Your copy of the game is older than your opponent's. Reload the page/);
  const reloaded = guest.page.waitForEvent('load');
  await guest.page.click('#btn-toast-action');
  await reloaded;
  const params = new URL(guest.page.url()).searchParams;
  expect([params.has('join'), params.has('notelemetry')], 'the invite code stays').toEqual([true, true]);
  await host.context.close();
  await guest.context.close();
});

const XSS = '<img src=x onerror="window.__pwned=1">';

test('a host cannot run script on the guest through its tweaks', async ({ browser }) => {
  // HTML in free text is allowed, but shown as text.
  const host = await player(browser, { [TALON]: { name: XSS, role: XSS } });
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  const g = guest.page;
  // The host's own tweaks have arrived: any still on their way would replace the bad ones the test sends next.
  await expect.poll(() => g.evaluate(() => window.kirbyMelee.ship('talon_interceptor').name), CONFIG_SWITCH).toBe(XSS);
  await g.evaluate(() => window.kirbyMelee.setMode('team'));
  await g.evaluate(() => window.kirbyMelee.setMode('duel'));
  await expect(g.locator('#players .ship-card img')).toHaveCount(0);
  await expect(g.locator('#players .ship-card .name').filter({ hasText: XSS }).first()).toBeVisible();

  // HTML where the game expects a number or a color is refused outright: the guest leaves.
  // Leaving switches the guest back to its own config before the toast shows, so allow for that.
  await g.evaluate((xss) => window.kirbyMelee.online!.receive({ type: 'tweaks', files: { 'config/ships/talon_interceptor.json': { score: xss } }, config: 'x' }), XSS);
  await expect(g.locator('#toast')).toHaveText(/could not be used/, CONFIG_SWITCH);
  expect(await g.evaluate(() => window.kirbyMelee.online)).toBeNull();

  expect(await g.evaluate(() => window.__pwned)).toBeUndefined();
  // The host's tweaks were never saved on the guest.
  expect(await g.evaluate(() => JSON.parse(localStorage.getItem('kirby-melee.tweaks')!).files)).toEqual({ 'config/game.json': { arena: { width: 3000 } } });
  await host.context.close();
  await guest.context.close();
});

test('changing the hazards or the mode takes back both players\' "ready" on both screens, and leaving brings back your own hazards', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  const both = (what: () => unknown) => Promise.all([host, guest].map((p) => p.page.evaluate(what)));
  const ready = () => both(() => window.kirbyMelee.picks.map((p) => !!p.ready));
  // (By one player, then the other: each time the one who is ready isn't the one who changes it.)
  for (const [changes, waits, seat] of [[host, guest, 1], [guest, host, 0]] as const) {
    for (const change of ['hazards', 'mode'] as const) {
      await waits.page.evaluate(() => window.kirbyMelee.online!.setReady());
      await expect.poll(ready).toEqual([[!seat, !!seat], [!seat, !!seat]]);
      await changes.page.evaluate((change) => {
        const k = window.kirbyMelee;
        if (change === 'mode') k.setMode(k.mode === 'duel' ? 'team' : 'duel');
        else k.setHazardLevel(k.hazardLevel === 'normal' ? 'high' : 'low');
        if (k.picks.some((p) => p.ready)) throw new Error('still ready where it was changed');
      }, change);
      await expect.poll(ready).toEqual([[false, false], [false, false]]);
    }
  }
  expect(await both(() => [window.kirbyMelee.hazardLevel, window.kirbyMelee.mode])).toEqual([['low', 'duel'], ['low', 'duel']]);
  // The host picked High itself last, the guest Low.
  await host.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect.poll(() => both(() => window.kirbyMelee.hazardLevel)).toEqual(['high', 'low']);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('either player pauses an online match for both, and either resumes it', async ({ browser }) => {
  // A fixed input delay: one slow ping (the test's drawing below holds the pages up) could put the resume further ahead than the test plays.
  const host = await player(browser, undefined, { adaptiveDelay: false });
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 30);
  expect((await state(host)).state).toBe('playing');
  const shipX = (p: Player) => p.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.x));
  // The host is thrusting, and both hear its engine.
  const loops = (p: Player) => p.page.evaluate(() => [...window.kirbyMelee.sound.loops.keys()]);
  for (const p of [host, guest]) {
    await p.page.keyboard.press('Shift'); // browsers only start audio after a key press or click
    await p.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  }
  await host.page.keyboard.down('KeyW');
  await run(host, guest, 20);
  for (const p of [host, guest]) expect((await loops(p)).filter((l) => l.startsWith('thrust'))).toHaveLength(1);

  // Each sees their own ship's abilities, with both keys that use them.
  const primary = guest.page.locator('#hud .p1 .ability[data-slot="primary"]');
  await expect(primary.locator('.key')).toHaveText(['F', '.']);
  const [f, dot] = await primary.locator('.key').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
  expect(f, 'in the order the pause screen has them').toBeLessThan(dot);
  // Long key names leave the ability's name room, and a key that is in both sets shows once.
  const bind = (keys: string[]) => guest.page.evaluate((keys) => { const k = window.kirbyMelee; k.config.controls.players.forEach((p, i) => { p.primary = keys[i]; }); k.render(); }, keys);
  await bind(['NumpadSubtract', 'NumpadMultiply']);
  expect((await primary.locator('.name').boundingBox())!.width).toBeGreaterThan(80);
  expect((await primary.boundingBox())!.height).toBeLessThan(40);
  await bind(['KeyF', 'KeyF']);
  await expect(primary.locator('.key')).toHaveText(['F']);
  await bind(['KeyF', 'Period']);
  await expect(guest.page.locator('#hud .p0 .ability')).toHaveCount(0);
  await expect(host.page.locator('#hud .p0 .ability')).toHaveCount(2);
  await expect(host.page.locator('#hud .p1 .ability')).toHaveCount(0);

  // The guest pauses: both games stop and say who paused.
  await guest.page.keyboard.press('Escape');
  await run(host, guest, 20);
  await expect(host.page.locator('#pause')).toContainText(/Your opponent paused/);
  await expect(guest.page.locator('#pause')).toContainText(/You paused/);
  // The ships stand still, so nothing drones on, though the key is still down.
  for (const p of [host, guest]) {
    await p.page.waitForFunction(() => window.kirbyMelee.sound.ctx!.state === 'suspended');
    expect((await loops(p)).filter((l) => l.startsWith('thrust')), 'held, to go on with the fight').toHaveLength(1);
  }
  await host.page.keyboard.up('KeyW');
  // Each sees the keys for their own ship only: either set flies it online.
  await expect(guest.page.locator('#pause-keys .p1')).toContainText('W or ↑Thrust');
  await expect(guest.page.locator('#pause-keys .p0')).toHaveCount(0);
  await expect(host.page.locator('#pause-keys .p0')).toContainText('Player 1 (you)');
  const frozen = await shipX(host);
  await run(host, guest, 20);
  expect(await shipX(host)).toEqual(frozen);
  expect(await shipX(guest)).toEqual(frozen);
  // The paused picture holds still, so the holes the pause screen leaves round the ships stay on them:
  // a camera still easing toward the ships, or shaking from a hit, doesn't move.
  const still = await host.page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    k.setRendering(true);
    k.tick(1 / 60);
    r.view.x += 300;
    r.shake = 12;
    const view = { ...r.view };
    for (let i = 0; i < 5; i++) k.tick(1 / 60);
    // Online, a cloaked ship stays hidden while paused, even the player's own: no hole shows where it is.
    k.world!.ships.forEach((s) => { s.cloak = 1; });
    k.tick(1 / 60);
    const holes = r.shipSpots(k.world!).length;
    k.world!.ships.forEach((s) => { s.cloak = 0; });
    k.setRendering(false);
    return { moved: r.view.x - view.x, shake: r.shake, holes };
  });
  expect(still).toEqual({ moved: 0, shake: 0, holes: 0 });

  // The host resumes from the keyboard: Enter on the highlighted Resume.
  await host.page.keyboard.press('Enter');
  await run(host, guest, 20);
  await expect(host.page.locator('#pause')).toHaveCount(0);
  await expect(guest.page.locator('#pause')).toHaveCount(0);
  await run(host, guest, 10);
  for (const p of [host, guest]) await p.page.waitForFunction(() => window.kirbyMelee.sound.ctx!.state === 'running');
  expect(await shipX(host)).not.toEqual(frozen);
  expect((await state(guest)).resyncs).toBe(0);

  // Had the machine held either page up for 12 seconds, neither would have hung up on the other (see player()).
  for (const p of [host, guest]) await p.page.evaluate(() => {
    Object.defineProperty(window.kirbyMelee.online!, 'heard', { get: () => performance.now() - 12_000, set() {} });
  });
  await host.page.waitForTimeout(1000 * 2.5 * await host.page.evaluate(() => window.kirbyMelee.config.net.pingSeconds)); // past the next check
  for (const p of [host, guest]) expect(await p.page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);

  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('closing the tab tells the other side at once: the host when the guest goes, the guest and spectators when the host goes', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  const spectator = await player(browser);
  const closeTab = (p: Player, persisted = false) => p.page.evaluate((persisted) => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted }));
    return !!window.kirbyMelee.online; // now: a page kept for Back is frozen, and hears no answer
  }, persisted);
  const online = (p: Player) => p.page.evaluate(() => !!window.kirbyMelee.online);
  const play = async () => {
    await connect(host, guest);
    await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
    await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
    await run(host, guest, 30);
    expect((await state(host)).state).toBe('playing');
  };

  // The guest's browser keeps its page to show again on Back: that page has left the game too.
  await play();
  expect(await closeTab(guest, true)).toBe(false);
  await expect(host.page.locator('#stopped')).toContainText(/Your opponent left the game\. Your room is still open/);
  await expect(guest.page.locator('#menu')).toBeVisible();

  // The host goes for good, with someone watching.
  await play();
  await spectate(host, spectator);
  await expect.poll(() => host.page.evaluate(() => window.kirbyMelee.online!.watcherCount)).toBe(1);
  await closeTab(host);
  await expect(guest.page.locator('#stopped')).toContainText('Your opponent left the game.');
  await expect(spectator.page.locator('#stopped')).toContainText(/The host left/);
  for (const p of [guest, spectator]) await p.page.click('#btn-parted-menu');
  expect([await online(guest), await online(spectator)]).toEqual([false, false]);

  // A page kept for Back while playing offline goes on with its match.
  await guest.page.evaluate(() => { const k = window.kirbyMelee; k.startMatch({ ships: [k.config.ships[0].id, k.config.ships[1].id], humans: [true, false], seed: 1 }); });
  await closeTab(guest, true);
  expect((await state(guest)).state).toBe('playing');
  for (const p of [host, guest, spectator]) {
    expect(p.errors).toEqual([]);
    await p.context.close();
  }
});

test('the online status bar covers nothing in the picker or the match\'s screens', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  await connect(host, guest);
  await expect(guest.page.locator('#tweaks-note')).toHaveText(/host's config/, CONFIG_SWITCH); // one more line in the menu
  for (const [width, height] of [[1280, 720], [1400, 900], [844, 390]]) {
    await guest.page.setViewportSize({ width, height });
    for (const mode of ['duel', 'team'] as const) {
      // The host picks: it says a guest's choice back, and a late answer to an earlier one would undo this one.
      await host.page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      await expect.poll(async () => (await state(guest)).mode).toBe(mode);
      const { hint, bar, scrolls } = await guest.page.evaluate(() => {
        const menu = document.querySelector('#menu')!;
        const scrolls = menu.scrollHeight > menu.clientHeight;
        menu.scrollTop = menu.scrollHeight;
        return { scrolls, hint: menu.lastElementChild!.getBoundingClientRect().bottom, bar: document.querySelector('#net-info')!.getBoundingClientRect().top };
      });
      expect(hint, `${mode} at ${width}x${height}`).toBeLessThanOrEqual(bar);
      if (height >= 720) expect(scrolls, `${mode} at ${width}x${height}: all of it shows without scrolling`).toBe(false);
    }
  }

  // A phone's pause, between-duels and result screens, on the guest's page alone.
  await run(host, guest, 2);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => {
    await run(host, guest, 1);
    return [(await state(host)).state, (await state(guest)).state];
  }, { message: 'the match has started on both pages' }).toEqual(['playing', 'playing']);
  await run(host, guest, 60);
  await guest.page.keyboard.press('Escape');
  await run(host, guest, 30);
  const covered = (id: string) => guest.page.locator(id).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const bottom = Math.max(...[...el.children].filter((c) => !c.classList.contains('veil')).map((c) => c.getBoundingClientRect().bottom));
    return { scrolls: el.scrollHeight > el.clientHeight, under: bottom - document.querySelector('#net-info')!.getBoundingClientRect().top };
  });
  const end = () => guest.page.evaluate(() => window.kirbyMelee.endDuel({ crew: [5, 0], energy: [5, 0] }));
  for (const id of ['#pause', '#between', '#over']) {
    if (id === '#between') {
      await end();
      // Before any scrolling, the button that goes on waits just above the bar.
      const gap = await guest.page.evaluate(() => document.querySelector('#net-info')!.getBoundingClientRect().top - document.querySelector('#btn-next')!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(25);
    }
    if (id === '#over') while (await guest.page.evaluate(() => window.kirbyMelee.state) !== 'over') await end();
    const { scrolls, under } = await covered(id);
    expect(scrolls, `${id} is taller than the phone, so its end could be under the bar`).toBe(true);
    expect(under, id).toBeLessThanOrEqual(0);
  }

  // Its longest line, on a small phone with the sound muted: it stays off the sound button (Leave is at that end).
  await guest.page.setViewportSize({ width: 667, height: 375 });
  const [barRight, soundLeft] = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    if (!k.sound.muted) k.sound.toggleMute();
    Object.assign(o, { code: 'ABCDE', rtt: 238, watchers: 8 });
    o.lock!.resyncs = 3;
    k.render();
    return [document.querySelector('#net-info')!.getBoundingClientRect().right, document.querySelector('#sound-toggle')!.getBoundingClientRect().left];
  });
  await expect(guest.page.locator('#net-info')).toContainText('8 watching · resynced 3×');
  await expect(guest.page.locator('#sound-toggle')).toContainText('Muted');
  expect(barRight).toBeLessThanOrEqual(soundLeft);
  await host.context.close();
  await guest.context.close();
});

test('while the other player\'s game has gone quiet, the ships standing still make no sound or exhaust', async ({ browser }) => {
  // A fixed input delay: how far a once-a-second opponent gets depends on it, and a ping (sent by the real clock) would cut it mid-test.
  const host = await player(browser, undefined, { adaptiveDelay: false });
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.keyboard.press('Shift'); // browsers only start audio after a key press or click
  await host.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await host.page.keyboard.down('KeyW');
  await run(host, guest, 30);
  const engines = () => host.page.evaluate(() => [...window.kirbyMelee.sound.loops.keys()].filter((l) => l.startsWith('thrust')).length);
  expect(await engines()).toBe(1);

  // The guest's browser stops running its page (it switched tab, say).
  const quiet = await host.page.evaluate(() => {
    const k = window.kirbyMelee, r = k.renderer;
    r.composer.render = () => {}; // (the scene is worked out, but not sent to the software GPU)
    k.setRendering(true);
    const heard = () => k.sound.loops.size;
    while (!k.online!.stalled) k.tick(1 / 60);
    for (let i = 0; i < 6; i++) k.tick(1 / 60);
    const hiccup = heard();
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    const add = r.pool.add;
    let puffs = 0;
    r.pool.add = ((...a: Parameters<typeof add>) => { puffs++; return add.apply(r.pool, a); }) as typeof add;
    for (let i = 0; i < 60; i++) k.tick(1 / 60);
    r.pool.add = add;
    k.setRendering(false);
    return { waiting: k.netWaiting(), hiccup, after: heard(), puffs };
  });
  expect(quiet).toEqual({ waiting: true, hiccup: 1, after: 0, puffs: 0 });

  // Its page runs again, but only once a second: the picture, and so the camera, keeps up with the match.
  const at = () => host.page.evaluate(() => { const k = window.kirbyMelee; return { waiting: k.netWaiting(), drawn: k.renderer.time, played: k.online!.lock!.tick * k.world!.dt }; });
  await host.page.evaluate(() => window.kirbyMelee.setRendering(true));
  const before = await at();
  for (let s = 0; s < 3; s++) {
    await guest.page.evaluate(() => { for (let i = 0; i < 15; i++) window.kirbyMelee.tick(1 / 60); });
    await host.page.evaluate(() => { for (let i = 0; i < 60; i++) window.kirbyMelee.tick(1 / 60); });
  }
  const after = await at();
  expect(after.waiting).toBe(true);
  expect(after.played - before.played).toBeGreaterThan(0.4);
  expect(after.drawn - before.drawn).toBeCloseTo(after.played - before.played, 5);
  await host.page.evaluate(() => window.kirbyMelee.setRendering(false));

  // It comes back, and so does the engine, once play has run on for half a second.
  await run(host, guest, 50);
  expect(await engines()).toBe(1);
  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('the key press that says ready online does not fire when it starts the match, but the next one does', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => { window.kirbyMelee.picks[0].ship = 'talon_interceptor'; window.kirbyMelee.online!.sendPick(); });
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 2);
  const shots = () => host.page.evaluate(() => {
    const k = window.kirbyMelee, s = k.world!.ships[0];
    return { state: k.state, shots: k.world!.projectiles.filter((p) => p.owner === s).length, full: s.energy === s.cfg.energy.max };
  });
  await host.page.keyboard.down('KeyF');
  await run(host, guest, 40);
  expect(await shots(), 'still held from the picker').toEqual({ state: 'playing', shots: 0, full: true });
  await host.page.keyboard.up('KeyF');
  await run(host, guest, 2);
  await host.page.keyboard.down('KeyF');
  await run(host, guest, 20);
  expect((await shots()).shots, 'pressed again').toBeGreaterThan(0);
  await host.page.keyboard.up('KeyF');
  expect(host.errors).toEqual([]);
  expect(guest.errors).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

// How a match ends, checked by the TLA+ model in tla/Match.tla.

/** Host and guest in a duel that has just begun, with fingerprint checks off: a drift now is never resynced. */
async function duelUnderway(browser: Browser) {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 30);
  for (const p of [host, guest]) await p.page.evaluate(() => {
    const k = window.kirbyMelee;
    k.online!.lock!.hashEvery = 1e9;
    // Note the ending as it is shown: the ships drift on behind the result, and may still hit something.
    const show = k.showResult;
    k.showResult = () => {
      show.call(k);
      (window as unknown as { __ending: Ending }).__ending = { state: k.state, winner: k.world!.winner, crew: k.world!.ships.map((s) => s.crew) };
    };
  });
  return { host, guest };
}

/** Destroy ship i in this browser's copy of the match, which then ends after `ticks` more (by default the next one), not the usual wait. */
const destroy = (p: Player, i: number, ticks = 1) => p.page.evaluate(([i, ticks]) => {
  const w = window.kirbyMelee.world!;
  w.ships[i].alive = false;
  w.endTimer = (ticks - 0.5) * w.dt; // half a tick short, so rounding can't add one
}, [i, ticks] as const);
/** How this browser's match ended, as it was when the result came up (kept by duelUnderway). */
interface Ending { state: string; winner: number | null; crew: number[] }
const ending = (p: Player) => p.page.evaluate(() => (window as unknown as { __ending: Ending }).__ending);

test('a match whose guest has gone silent counts down on the host\'s screen, and the host can stop waiting and keep the room', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page, wait = h.locator('#net-wait'), stop = h.locator('#btn-stop-waiting');
  await h.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.config.net.connectTimeoutSeconds = 20; }); // (as shipped)
  const play = (seconds: number) => h.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.kirbyMelee.tick(1 / 60); }, seconds);
  await play(1.5);
  await expect(wait).toHaveText('Waiting for opponent...');
  const heard = h.locator('#announcer');
  await expect(heard, 'a hiccup is not read out').not.toContainText('Waiting');
  // A stall that lasts, with the guest still heard from (it switched tab, say): no countdown, but no need to wait either.
  await play(2);
  await expect(stop).toBeVisible();
  await expect(h.locator('#net-wait-left')).toHaveCount(0);
  await expect(heard).toHaveText('Waiting for opponent...');
  const silentFor = (seconds: number) => h.evaluate((s) => { const k = window.kirbyMelee; k.online!.heard = performance.now() - s * 1000; k.tick(1 / 60); }, seconds);
  await silentFor(4.5);
  await expect(h.locator('#net-wait-left')).toHaveText('Ending the match in 6');
  await expect(heard).toHaveText('Waiting for opponent...The match ends if this takes too long.');
  await silentFor(7.5);
  await expect(h.locator('#net-wait-left')).toHaveText('Ending the match in 3');

  // On the pause screen it stands in the menu, where it covers nothing, on a small phone too.
  await h.setViewportSize({ width: 667, height: 375 });
  await h.evaluate(() => { const k = window.kirbyMelee; k.online!.lock!.paused = true; k.render(); });
  await expect(h.locator('#pause #btn-stop-waiting')).toBeVisible();
  const box = async (id: string) => (await h.locator(id).boundingBox())!;
  // It comes and goes, so it must not move the buttons: a click on Resume would land on Leave.
  for (const [width, height] of [[1280, 720], [667, 375], [568, 320]]) {
    await h.setViewportSize({ width, height });
    await silentFor(5);
    const notice = await box('#net-wait'), resume = await box('#btn-resume');
    expect(notice.y).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual(resume.y);
    // On a wide screen it stands between the two ships' sheets.
    if (width === 1280) {
      const [left, right] = [await box('.pause-ship.p0'), await box('.pause-ship.p1')];
      expect(notice.x).toBeGreaterThanOrEqual(left.x + left.width);
      expect(notice.x + notice.width).toBeLessThanOrEqual(right.x);
    }
    await h.evaluate(() => { const k = window.kirbyMelee; k.online!.stalled = k.online!.waitShown = 0; k.live = ''; k.render(); }); // the guest's keys came
    await expect(wait).toHaveCount(0);
    expect(await box('#btn-resume')).toEqual(resume);
    await h.evaluate(() => { window.kirbyMelee.online!.stalled = 5; });
  }
  await silentFor(5);
  await h.evaluate(() => { window.kirbyMelee.online!.lock!.paused = false; });

  // Holding Esc does it too, but not a tap, which opens the box to leave from (or closes it), nor a hold that the guest's return cuts short.
  await silentFor(5);
  await expect(stop).toHaveText('Stop waiting (hold Esc)');
  const asked = () => h.evaluate(() => window.kirbyMelee.waitMenu);
  await h.keyboard.down('Escape');
  await play(0.4);
  await expect(stop).toHaveAttribute('style', /linear-gradient/);
  expect(await asked(), 'not known yet to be a tap').toBe(false);
  await h.keyboard.up('Escape');
  await play(0.1);
  expect(await asked()).toBe(true);
  await h.keyboard.press('Escape');
  await play(0.1);
  expect(await asked()).toBe(false);
  await h.keyboard.down('Escape');
  await play(0.4);
  await h.evaluate(() => { const k = window.kirbyMelee; k.online!.stalled = 0; k.tick(1 / 60); k.online!.stalled = 5; });
  await play(1.5);
  await h.keyboard.up('Escape');
  await play(0.1);
  expect([await asked(), await h.evaluate(() => window.kirbyMelee.state)]).toEqual([false, 'playing']);
  await h.keyboard.down('Escape');
  await play(1.1);
  await expect(h.locator('#online-status')).toHaveText(/^You stopped waiting for your opponent\. Your room is still open/);
  await play(1.5); // Esc still down
  await h.keyboard.up('Escape');
  await expect(h.locator('#room-code')).toBeVisible();
  await expect(wait).toHaveCount(0);
  await expect(guest.page.locator('#stopped')).toContainText('The host stopped waiting for you.');
});

/** The page goes out of sight, or comes back, as the browser tells it. */
const show = (p: Player, state: 'hidden' | 'visible') => p.page.evaluate((state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);
/** `seconds` on this page alone. */
const playOne = (p: Player, seconds: number) => p.page.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.kirbyMelee.tick(1 / 60); }, seconds);

test('when the other player leaves, the fight or its result stays on screen until the player moves on', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page, g = guest.page;
  const at = () => h.evaluate(() => window.kirbyMelee.world!.time);
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  const stopped = h.locator('#stopped');
  await expect(stopped).toContainText('Your opponent left the game. Your room is still open.');
  // What it says of the room is so: here the host is out of touch with the matchmaking server for a while.
  const broker = (state: 'lost' | 'back' | 'gone') => h.evaluate((state) => { const { lobby } = window.kirbyMelee; lobby.brokerChanged(lobby.pending!, state); }, state);
  await broker('lost');
  await expect(stopped).toContainText('Your opponent left the game. Lost touch with the matchmaking server, so nobody can join right now.');
  await broker('back');
  await expect(stopped).toContainText('Your opponent left the game. Your room is still open.');
  const then = await at();
  await h.keyboard.press('Enter'); // meant for something else, as the box came up
  await h.keyboard.press('Escape');
  await playOne(host, 1.1);
  await expect(stopped).toBeVisible();
  expect(await at()).toBe(then);
  await h.keyboard.press('Enter');
  await playOne(host, 0.1);
  await expect(h.locator('#online-status')).toHaveText('Waiting for your opponent to join...');
  await expect(h.locator('#room-code')).toHaveText('TEST');

  // The same two again, to the end this time. The host leaves first.
  await connect(host, guest);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => { await run(host, guest, 2); return (await state(guest)).state; }).toBe('playing');
  await destroy(host, 1);
  await expect.poll(async () => { await run(host, guest, 10); return [(await state(host)).state, (await state(guest)).state]; }, { timeout: 60_000 }).toEqual(['over', 'over']);
  const wins = (p: Page) => p.evaluate(() => window.kirbyMelee.tally.wins);
  expect([await wins(h), await wins(g)]).toEqual([[1, 0], [1, 0]]);
  await h.evaluate(() => window.kirbyMelee.leaveOnline());
  expect(await wins(h), 'whoever plays here next starts at nothing').toEqual([0, 0]);
  const over = g.locator('#over');
  await expect(over).toContainText('Your opponent left the game.');
  await expect(over).toContainText('You lose');
  await expect(over.locator('button')).toHaveText(['Back to menu (Enter)']);
  await expect(g.locator('#net-info')).toHaveCount(0);
  await over.locator('button').click();
  await expect(g.locator('#menu')).toBeVisible();
  expect(await g.evaluate(() => window.kirbyMelee.online)).toBeNull();

  // The room code dies while the host still looks at the fight.
  await connect(host, guest);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => { await run(host, guest, 2); return (await state(host)).state; }).toBe('playing');
  // It was paused, which held the sound: that is over at once, without a frame played, or a hidden host would not hear the next one join.
  await h.evaluate(() => { window.kirbyMelee.online!.lock!.request = 'pause'; });
  const held = () => h.evaluate(() => window.kirbyMelee.sound['paused']);
  await expect.poll(async () => { await run(host, guest, 5); return held(); }).toBe(true);
  await g.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(stopped).toContainText('Your room is still open.');
  expect(await held()).toBe(false);
  await broker('gone');
  await expect(stopped).toContainText('Your opponent left the game. Your room code has stopped working.');
  await expect(stopped.locator('button')).toHaveText(['Back to menu (Enter)']);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('on a phone the ways on from a battle the other player left between duels are in view, clear of the status bar', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page;
  await h.setViewportSize({ width: 844, height: 390 });
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(h.locator('#stopped')).toBeVisible();
  await h.click('#btn-wait-next');
  await connect(host, guest);
  await h.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.mode)).toBe('team');
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => { await run(host, guest, 2); return (await state(host)).state; }).toBe('playing');
  await h.evaluate(() => window.kirbyMelee.endDuel({ crew: [5, 0], energy: [5, 0] }));
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(h.locator('#between')).toContainText('Your opponent left the game.');
  const { scrolls, bar, ends } = await h.evaluate(() => {
    const el = document.querySelector('#between')!, box = (id: string) => document.querySelector(id)!.getBoundingClientRect();
    return { scrolls: el.scrollHeight > el.clientHeight, bar: box('#net-info').top, ends: [box('#btn-wait-next').bottom, box('#btn-parted-menu').bottom] };
  });
  // And so is what they answer to: nothing lies over it.
  expect(await h.locator('#between').getByText('Your room is still open.').evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  expect(scrolls, 'taller than the phone').toBe(true);
  for (const end of ends) expect(end).toBeLessThanOrEqual(bar);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('a player who switches away pauses the match, and the other is told why and goes on only once they are back', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page, pause = h.locator('#pause'), resume = h.locator('#btn-resume');
  const paused = (p: Player) => p.page.evaluate(() => window.kirbyMelee.onlinePaused);
  await show(guest, 'hidden');
  await expect.poll(async () => { await playOne(host, 0.1); return paused(host); }).toBe(true);
  await expect(pause).toContainText('Your opponent switched away. You can go on once they are back.');
  await expect(resume).toBeDisabled();
  await playOne(host, 1);
  // The waiting notice has taken the place of the pause's own words by now, and still says why Resume is off.
  for (const [width, height] of [[568, 320], [1280, 720], [480, 320]]) {
    await h.setViewportSize({ width, height });
    const why = h.locator('#net-wait').getByText('You can go on once they are back.');
    await expect(why).toBeVisible();
    const [notice, button] = [(await h.locator('#net-wait').boundingBox())!, (await resume.boundingBox())!];
    expect(notice.y, `${width}x${height}`).toBeGreaterThanOrEqual(0);
    expect(notice.y + notice.height).toBeLessThanOrEqual(button.y);
  }
  await expect(h.locator('#pause #net-wait')).toContainText('Your opponent switched away');
  await playOne(host, 2);
  expect((await h.locator('#announcer').textContent())!.match(/switched away/g), 'read out once').toHaveLength(1);
  // Lost as well now, so nobody can resume.
  const lost = await h.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    Object.assign(o, { absence: 'gone', heldUntil: performance.now() + 60_000, away: [false, false] });
    k.render();
    return document.querySelector('#announcer')!.textContent;
  });
  expect(lost).toContain('Your opponent lost connection.');
  expect(lost).not.toContain('can resume');
  await h.evaluate(() => { const k = window.kirbyMelee, o = k.online!; o.absence = null; o.away = [false, true]; k.render(); });
  for (const key of ['Enter', 'Escape']) await h.keyboard.press(key);
  await playOne(host, 0.1);
  expect(await h.evaluate(() => window.kirbyMelee.online!.lock!.request)).toBeNull();

  await show(guest, 'visible');
  await expect.poll(async () => { await run(host, guest, 5); return paused(guest); }).toBe(true);
  await expect(guest.page.locator('#pause')).toContainText('You switched away, so the game is paused. Either of you can resume.');
  await playOne(host, 0.6);
  await expect(pause).toContainText('Your opponent switched away, so the game is paused. Either of you can resume.');
  await resume.click();
  await expect.poll(async () => { await run(host, guest, 5); return [await paused(host), await paused(guest)]; }).toEqual([false, false]);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('Esc opens a box to leave from while the match stands still, which closes once it goes on', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const g = guest.page, wait = g.locator('#net-wait'), leave = g.locator('#btn-wait-leave');
  await playOne(guest, 1.5);
  await expect(wait).toHaveText('Waiting for opponent...');
  await g.keyboard.press('Escape');
  await playOne(guest, 0.1);
  await expect(g.locator('#btn-keep-waiting')).toBeVisible();
  await expect(g.locator('#announcer')).toContainText('Keep waiting, or leave the online game?');
  await g.keyboard.press('Escape');
  await playOne(guest, 0.1);
  await expect(leave).toHaveCount(0);
  await g.keyboard.press('Escape');
  await playOne(guest, 0.1);
  await expect(leave).toBeVisible();
  await expect.poll(async () => { await run(host, guest, 10); return leave.count(); }, { timeout: 30_000 }).toBe(0);
  // The pause button on a touch screen does the same.
  await playOne(guest, 1.5);
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = true; k.render(); });
  await g.locator('#touch-pause').click();
  await expect(leave).toBeVisible();
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = false; k.render(); });
  await expect.poll(async () => { await run(host, guest, 10); return leave.count(); }, { timeout: 30_000 }).toBe(0);
  expect(await g.evaluate(() => [window.kirbyMelee.onlinePaused, window.kirbyMelee.online!.lock!.request])).toEqual([false, null]);

  await playOne(guest, 1.5);
  await g.keyboard.press('Escape');
  await playOne(guest, 0.1);
  await g.keyboard.press('KeyS');
  await g.keyboard.press('Enter');
  await playOne(guest, 0.1);
  await expect(g.locator('#menu')).toBeVisible();
  expect(await g.evaluate(() => window.kirbyMelee.online)).toBeNull();
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('the result screen offers no rematch once the other player has changed the next match, and is named after the one that ended', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const h = host.page, over = guest.page.locator('#over');
  await destroy(host, 1);
  await expect.poll(async () => { await run(host, guest, 10); return [(await state(host)).state, (await state(guest)).state]; }, { timeout: 60_000 }).toEqual(['over', 'over']);
  await h.click('#btn-menu');
  await expect(over).toContainText('Your opponent is back in the picker.');
  await expect(over.locator('button')).toHaveText(['Rematch (Enter)', 'Change ships (Esc)']);
  // The tab of a player who looks elsewhere says that the other is waiting for them, until they look.
  const title = await guest.page.title();
  await show(guest, 'hidden');
  await expect(h.locator('.player').nth(1)).toContainText('switched away');
  await h.evaluate(() => window.kirbyMelee.setMode('team'));
  await h.click('#btn-fight');
  await expect(guest.page).toHaveTitle('Opponent is ready');
  await show(guest, 'visible');
  await expect(guest.page).toHaveTitle(title);
  await expect(over).toContainText('has changed the next match');
  await expect(over.locator('button')).toHaveText(['To the picker (Enter)']);
  await guest.page.keyboard.press('Enter');
  await playOne(guest, 0.1);
  await expect(guest.page.locator('#menu .team-list').first()).toBeVisible();
  expect(await guest.page.evaluate(() => window.kirbyMelee.picks.map((p) => !!p.ready))).toEqual([true, false]);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('a host who looks elsewhere hears someone join, and the tab says so', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser);
  await host.page.keyboard.press('Shift');
  await host.page.waitForFunction(() => window.kirbyMelee.sound.ready);
  await host.page.evaluate(() => {
    const { sound } = window.kirbyMelee, play = sound.play, w = window as unknown as { __played: unknown[] };
    w.__played = [];
    sound.play = (...a) => { const p = play.apply(sound, a); if (p) w.__played.push(a[0]); return p; };
  });
  await show(host, 'hidden');
  await connect(host, guest);
  await expect(host.page).toHaveTitle('Opponent joined!');
  expect(await host.page.evaluate(() => (window as unknown as { __played: unknown[] }).__played)).toContain(await host.page.evaluate(() => window.kirbyMelee.sound.cfg.events.joined));
  await show(host, 'visible');
  await expect(host.page).toHaveTitle(/Kirby Melee/i);
  // Someone who joins and leaves again leaves nothing to look for.
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(host.page.locator('#online-status')).toContainText('Your room is still open');
  await show(host, 'hidden');
  await connect(host, guest);
  await expect(host.page).toHaveTitle('Opponent joined!');
  await guest.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await expect(host.page).toHaveTitle(/Kirby Melee/i);
  expect([...host.errors, ...guest.errors]).toEqual([]);
});

test('someone who comes to watch between two duels sees the standings, not the picker', async ({ browser }) => {
  const host = await player(browser), guest = await player(browser), spectator = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.mode)).toBe('team');
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => { await run(host, guest, 2); return (await state(guest)).state; }).toBe('playing');
  await destroy(host, 1);
  await expect.poll(async () => { await run(host, guest, 10); return [(await state(host)).state, (await state(guest)).state]; }, { timeout: 60_000 }).toEqual(['between', 'between']);
  await spectate(host, spectator);
  await expect(spectator.page.locator('#between')).toContainText('Player 1 won the duel', CONFIG_SWITCH);
  await expect(spectator.page.locator('#between .side').nth(1).locator('.lost')).toHaveCount(1);
  expect((await state(spectator)).ships).toEqual((await state(host)).ships);
  await playOne(spectator, 1);
  expect([...host.errors, ...guest.errors, ...spectator.errors]).toEqual([]);
});

test('a duel ends with the host\'s result on both screens, even when the guest\'s world drifted at the end', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  // Too late for a resync, the two worlds disagree on who died.
  await destroy(host, 1);
  await destroy(guest, 0);
  await expect.poll(async () => { await run(host, guest, 10); return [(await state(host)).state, (await state(guest)).state]; }, { timeout: 60_000 }).toEqual(['over', 'over']);
  const h = await ending(host);
  expect(h.winner).toBe(0);
  expect(await ending(guest)).toEqual(h);
  await expect(host.page.locator('#over')).toContainText('You win!');
  await expect(guest.page.locator('#over')).toContainText('You lose');
  expect([...host.errors, ...guest.errors]).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('after a resync the guest draws the host\'s things as what they are, whatever had their ids', async ({ browser }) => {
  // No rocks but the ones below, and shots that last: with others about, some seeds had none left to look at.
  const tweaks: TweakFiles = { 'config/game.json': { asteroids: { count: [0, 0] } }, [TALON]: { primary: { lifetime: 3 } } };
  const host = await player(browser, tweaks);
  const guest = await player(browser, tweaks, { pixels: false });
  await connect(host, guest);
  await host.page.evaluate(() => { window.kirbyMelee.picks[0].ship = 'talon_interceptor'; window.kirbyMelee.online!.sendPick(); });
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5);
  // The drift: the guest has rocks the host doesn't, with the ids that the host's next shots get.
  const rocks = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!, s = w.ships[1];
    k.setRendering(true);
    const rocks = [0, 1, 2].map((i) => w.spawnAsteroid({ x: s.x + 300 + i * 100, y: s.y, vx: 0, vy: 0, r: 40 }).id);
    k.tick(1 / 60);
    (window as unknown as { __before: Map<number, unknown> }).__before = new Map(k.renderer.views);
    return rocks;
  });
  await host.page.keyboard.down('KeyF');
  await expect.poll(async () => { await run(host, guest, 5); return (await state(guest)).resyncs; }, { timeout: 60_000 }).toBeGreaterThan(0);
  await host.page.keyboard.up('KeyF');
  const drawn = await guest.page.evaluate((rocks) => {
    const k = window.kirbyMelee, { views } = k.renderer;
    k.tick(1 / 60);
    const before = (window as unknown as { __before: Map<number, unknown> }).__before;
    const shots = k.world!.projectiles.filter((p) => rocks.includes(p.id));
    return {
      shots: shots.length > 0,
      asRocks: shots.filter((p) => views.get(p.id) === before.get(p.id)).map((p) => p.id),
      shipsKept: k.world!.ships.every((s) => views.get(s.id) === before.get(s.id)),
    };
  }, rocks);
  expect(drawn).toEqual({ shots: true, asRocks: [], shipsKept: true });
  expect([...host.errors, ...guest.errors]).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

/** End the host's match with its last keys lost on the way: the guest has its ending, but is held up short of it. */
async function endWithoutLastKeys(host: Player, guest: Player) {
  // The host's keys stop getting through. The guest can play up to the last ones it was sent, then waits.
  const { tick, lastKeys } = await host.page.evaluate(() => {
    const w = window as unknown as { __dropKeys: boolean };
    w.__dropKeys = true;
    const send = window.__link.send;
    window.__link.send = (m) => { if (m.type !== 'in' || !w.__dropKeys) send(m); };
    const lock = window.kirbyMelee.online!.lock!;
    return { tick: lock.tick, lastKeys: lock.scheduledTo };
  });
  // The host's duel ends two ticks after that. It gets there on the keys the guest sent before it was
  // held up, which reach at least the shortest input delay (6 ticks) further. (Were its end past those keys,
  // it would be held up as well, its duel still going.)
  await destroy(host, 1, lastKeys + 2 - tick);
  await expect.poll(async () => { await run(host, guest, 5); return [(await state(host)).state, (await state(guest)).tick]; }, { timeout: 60_000 }).toEqual(['over', lastKeys]);
  await run(host, guest, 5);
  expect(await state(guest), 'the guest waits for keys that were lost').toMatchObject({ state: 'playing', tick: lastKeys });
}

test('a guest that lost the host\'s last keys still plays to the end: the host sends them again after its match is over', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  await endWithoutLastKeys(host, guest);
  await host.page.evaluate(() => { const k = window.kirbyMelee; k.watchReplay(); k.pauseReplay(); }); // looking at a replay stops nothing
  expect(await host.page.evaluate(() => !!window.kirbyMelee.replay)).toBe(true);
  await host.page.evaluate(() => { (window as unknown as { __dropKeys: boolean }).__dropKeys = false; });
  await expect.poll(async () => { await run(host, guest, 5); return (await state(guest)).state; }, { timeout: 30_000 }).toBe('over');
  expect(await ending(guest)).toEqual(await ending(host));
  expect([...host.errors, ...guest.errors]).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('a team battle online: each player hears that the other is ready, the second duel starts, and the last one ends the battle', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  const spectator = await player(browser);
  const everyone = [host, guest, spectator];
  await connect(host, guest);
  await spectate(host, spectator);
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(async () => (await state(guest)).mode).toBe('team');
  const ids = await host.page.evaluate(() => window.kirbyMelee.config.ships.toSorted((a, b) => a.score - b.score).slice(0, 3).map((s) => s.id));
  for (const [i, team] of [[ids[0]], [ids[1], ids[2]]].entries()) {
    await [host, guest][i].page.evaluate(([i, team]) => { const k = window.kirbyMelee; k.picks[i].team = team; k.online!.sendPick(); }, [i, team] as const);
    await expect.poll(() => [guest, host][i].page.evaluate((i) => window.kirbyMelee.picks[i].team, i)).toEqual(team);
  }
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5, spectator);
  const screens = async () => Promise.all(everyone.map(async (p) => (await state(p)).state));
  const fight = (p: Player) => p.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => [s.cfg.id, s.crew]));
  /** The guest's ship is destroyed on every screen, and the host's is left with this much crew. */
  const win = async (crew: number, then: string) => {
    await expect.poll(screens).toEqual(['playing', 'playing', 'playing']);
    for (const p of everyone) await p.page.evaluate((crew) => {
      const k = window.kirbyMelee, w = k.world!;
      k.online!.lock!.hashEvery = 1e9; // (the copies are changed at slightly different ticks)
      w.ships[0].crew = crew;
      w.ships[1].alive = false;
      w.endTimer = 20 * w.dt;
    }, crew);
    await expect.poll(async () => { await run(host, guest, 10, spectator); return screens(); }, { timeout: 60_000 }).toEqual([then, then, then]);
  };

  await win(2, 'between');
  const between = (p: Player) => p.page.locator('#between');
  await expect(between(host)).toContainText('You won the duel');
  await expect(between(guest)).toContainText('Your opponent won the duel');
  await expect(between(spectator)).toContainText('Player 1 won the duel');
  // Losing the focus stops nothing here, and a tap of Esc only says to hold it.
  for (const p of [host, guest]) await p.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await host.page.keyboard.press('Escape');
  await run(host, guest, 2, spectator);
  await expect(between(host)).toContainText('Hold Esc to leave.');
  await expect(host.page.locator('#announcer')).toContainText('Hold Esc to leave.');
  const parted = await host.page.evaluate(() => {
    const k = window.kirbyMelee;
    k.parted = { reason: 'Gone.' }; k.render();
    const said = document.querySelector('#announcer')!.textContent;
    k.parted = null; k.render();
    return said;
  });
  expect(parted, 'a tap leaves once the other player is gone').not.toContain('Hold Esc');
  await expect(between(guest)).not.toContainText('Hold Esc to leave.');
  for (const p of [host, guest]) await expect(between(p)).not.toContainText('paused');
  await host.page.keyboard.press('Enter');
  await run(host, guest, 2, spectator);
  await expect(between(host)).toContainText('Waiting for your opponent... Hold Esc to leave.');
  await expect(between(guest)).toContainText('Your opponent is ready.');
  await expect(guest.page.locator('#announcer')).toContainText('Your opponent is ready.');
  await expect(between(spectator)).toContainText('Waiting for the players...');
  expect(await screens()).toEqual(['between', 'between', 'between']);

  // The guest presses nothing: it is ready once its countdown runs out. The host's ship comes back as it was left.
  await guest.page.evaluate(() => { const k = window.kirbyMelee; for (let t = 0; t <= k.config.teams.intermissionSeconds; t += 0.1) k.tick(0.1); });
  await expect.poll(screens).toEqual(['playing', 'playing', 'playing']);
  const crew = await host.page.evaluate((id) => window.kirbyMelee.ship(id).crew, ids[2]);
  for (const p of everyone) expect(await fight(p)).toEqual([[ids[0], 2], [ids[2], crew]]);
  await run(host, guest, 5, spectator);

  await win(1, 'over');
  await expect(host.page.locator('#over')).toContainText('Your team wins!');
  await expect(guest.page.locator('#over')).toContainText('Your team lost');
  await expect(spectator.page.locator('#over')).toContainText('Player 1\'s team wins!');
  for (const [p, score] of [[host, 'You 1 – 0 Your opponent'], [guest, 'Your opponent 1 – 0 You'], [spectator, 'Player 1 1 – 0 Player 2']] as const) {
    await expect(p.page.locator('#tally')).toHaveText(score);
  }

  // The host goes back to the picker while the guest still looks at the result: the spectator follows the host.
  await host.page.keyboard.press('Escape');
  await run(host, guest, 2, spectator);
  await expect.poll(screens).toEqual(['menu', 'over', 'menu']);
  await expect(spectator.page.locator('.spectating')).toBeVisible();
  for (const p of everyone) expect(p.errors).toEqual([]);
  for (const p of everyone) await p.context.close();
});

test('a guest sent a broken world leaves the match and can go on using the page', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const g = guest.page;
  await g.evaluate(() => {
    const o = window.kirbyMelee.online!;
    o.lock!.awaitingSnapshot = true;
    o.receive({ type: 'snap', n: o.lock!.tick, s: {}, p: false });
  });
  expect((await state(guest)).state).toBe('menu');
  await expect(g.locator('#toast')).toContainText('Something went wrong in the online game');
  expect(await g.evaluate(() => !!window.kirbyMelee.online)).toBe(false);
  expect(guest.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a guest sent a broken ending, or a world that only breaks once it is drawn, leaves too', async ({ browser }) => {
  test.slow();
  const { host, guest } = await duelUnderway(browser);
  // The toast is read in the same go: on a busy machine, what was drawn keeps the page for so long that the toast's few seconds are over before the test can look again.
  const drawn = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, w = k.world!;
    k.setRendering(true);
    k.updateAbilityLabels = () => {}; // the HUD's labels would meet the empty ships as the result comes up, before any drawing
    // Everything the checks look at is there, but the ships themselves are empty.
    const s = { ships: w.ships.map((x) => ({ id: x.id, player: x.player })), projectiles: [], drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], asteroidRespawnTimers: [], orphans: [], winner: null };
    k.online!.receive({ type: 'over', n: 0, s });
    const onlineBeforeDrawing = !!k.online;
    k.acc = 0;
    k.tick(0.001); // too short for a step, so drawing is the first to meet it
    return { onlineBeforeDrawing, toast: document.querySelector('#toast')?.textContent };
  });
  expect(drawn.onlineBeforeDrawing).toBe(true);
  expect((await state(guest)).state).toBe('menu');
  expect(drawn.toast).toContain('Something went wrong in the online game');
  await guest.page.evaluate(() => { for (let i = 0; i < 3; i++) window.kirbyMelee.tick(1 / 60); });
  expect(await guest.page.evaluate(() => !!window.kirbyMelee.online)).toBe(false);
  expect(guest.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a world that turns out to be broken halfway through loading leaves the page usable', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  await guest.page.evaluate(async () => {
    const k = window.kirbyMelee, o = k.online!;
    const { ships } = k.world!;
    const s = { ships: ships.map((x) => ({ id: x.id, player: x.player })), projectiles: [null], drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], asteroidRespawnTimers: [], orphans: [], winner: null };
    o.lock!.awaitingSnapshot = true;
    o.receive({ type: 'snap', n: o.lock!.tick, s, p: false });
    for (let i = 0; i < 3; i++) k.tick(1 / 60);
  });
  expect((await state(guest)).state).toBe('menu');
  await expect(guest.page.locator('#toast')).toContainText('Something went wrong in the online game');
  expect(guest.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('an ending that cannot be shown leaves the page usable', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  await guest.page.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    k.showResult = () => { throw new Error('no such ship'); };
    o.final = { n: o.lock!.tick, s: { ships: k.world!.ships.map((x) => ({ id: x.id, player: x.player })), projectiles: [], drones: [], asteroids: [], wells: [], zones: [], walls: [], hazards: [], powerUps: [], asteroidRespawnTimers: [], orphans: [], winner: null } };
    k.tick(0.001); // reached from a step, not from a message
  });
  expect((await state(guest)).state).toBe('menu');
  await expect(guest.page.locator('#toast')).toContainText('Something went wrong in the online game');
  expect(guest.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a match whose every step takes a second ends after a few', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const steps = await guest.page.evaluate(() => {
    const k = window.kirbyMelee, lock = k.online!.lock!;
    let n = 0;
    lock.advance = () => { n++; const until = performance.now() + 1000; while (performance.now() < until); return true; };
    k.tick(0.25);
    return n;
  });
  expect(steps).toBeLessThan(5);
  expect((await state(guest)).state).toBe('menu');
  await expect(guest.page.locator('#toast')).toContainText('Something went wrong in the online game');
  for (const p of [host, guest]) await p.context.close();
});

test('a match with far too much in its world ends with a message, not a frozen page', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  await host.page.evaluate(() => {
    window.kirbyMelee.world!.theme.asteroidCount = 1e9; // as many rocks as a host's tweaks could ask for
  });
  await run(host, guest, 5);
  expect((await state(host)).state).toBe('menu');
  await expect(host.page.locator('#toast')).toContainText('Something went wrong in the online game');
  await expect(guest.page.locator('#stopped')).toContainText('Your opponent left the game');
  expect(host.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a player whose own config asks for too much for an online game leaves it with a message, and still has it', async ({ browser }) => {
  const host = await player(browser);
  const k = await host.page.evaluate(() => {
    const k = window.kirbyMelee;
    k.config.game.asteroids.count = [1100, 1100]; // more than the config checks let in
    k.showMenu();
    k.connectOnline({ send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as NetLink, 0, 'TEST');
    k.tick(1 / 60);
    return { online: !!k.online, state: k.state, crowded: k.world!.bodies() > 1000 };
  });
  expect(k).toEqual({ online: false, state: 'menu', crowded: true });
  await expect(host.page.locator('#toast')).toContainText('Something went wrong in the online game');
  expect(host.errors).toEqual([]);
  await host.context.close();
});

test('a spectator sent the picker many times at once draws it twice: the first, and the newest', async ({ browser }) => {
  const host = await player(browser), spectator = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await spectate(host, spectator);
  const drawn = await spectator.page.evaluate(async () => {
    const k = window.kirbyMelee, o = k.online!, show = o.showView;
    await new Promise((r) => setTimeout(r, 200));
    let n = 0;
    o.showView = (msg) => { n++; show.call(o, msg); };
    const pick = (budget: number) => ({ ship: 'red_marlin', ready: false, budget, team: ['red_marlin'] });
    for (let i = 0; i < 100; i++) o.receive({ type: 'view', mode: 'team', hazards: 'normal', menu: true, picks: [pick(50 + i), pick(50 + i)] });
    await new Promise((r) => setTimeout(r, 200));
    return { n, budget: k.picks[0].budget };
  });
  expect(drawn).toEqual({ n: 2, budget: 149 });
  for (const p of [host, guest, spectator]) await p.context.close();
});

test('a page that sends messages without end is hung up on: the other player, and a spectator', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const spectator = await player(browser);
  await spectate(host, spectator);
  await expect.poll(async () => (await state(spectator)).state).toBe('playing');
  // A connection closed at once takes the goodbye with it.
  await host.page.evaluate(() => {
    const { ch } = window.kirbyMelee.online!.spectators[0], log = ((window as unknown as { log: [string, number][] }).log = []) as [string, number][];
    const send = ch.send, close = ch.close;
    ch.send = (m) => { log.push([m.type, performance.now()]); return send.call(ch, m); };
    ch.close = () => { log.push(['closed', performance.now()]); close.call(ch); };
  });
  await spectator.page.evaluate(() => { for (let i = 0; i < 200; i++) window.kirbyMelee.online!.link.send({ type: 'resync' }); });
  await expect.poll(() => host.page.evaluate(() => window.kirbyMelee.online!.spectators.length)).toBe(0);
  await expect(spectator.page.locator('#stopped')).toContainText('The host left');
  expect((await state(host)).state, 'the players play on').toBe('playing');
  const times = () => host.page.evaluate(() => Object.fromEntries((window as unknown as { log: [string, number][] }).log) as Record<string, number>);
  await expect.poll(async () => (await times()).closed).toBeDefined();
  const { bye, closed } = await times();
  expect(closed - bye).toBeGreaterThan(100);
  await guest.page.evaluate(() => { for (let i = 0; i < 200; i++) window.kirbyMelee.online!.link.send({ type: 'resync' }); });
  await expect(host.page.locator('#toast')).toContainText('Your opponent\'s game sent far too many messages');
  expect((await state(host)).state).toBe('menu');
  for (const p of [host, guest, spectator]) await p.context.close();
});

test('each player is told when the other wants a rematch, and a "ready" outlasts the other going back to the picker', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  const bothOver = async () => {
    await destroy(host, 1);
    await expect.poll(async () => { await run(host, guest, 10); return [(await state(host)).state, (await state(guest)).state]; }, { timeout: 60_000 }).toEqual(['over', 'over']);
  };
  const readies = (p: Player) => p.page.evaluate(() => window.kirbyMelee.picks.map((x) => x.ready));
  for (const [asks, other, seat] of [[host, guest, 0], [guest, host, 1]] as const) {
    await bothOver();
    await asks.page.click('#btn-rematch');
    await expect(asks.page.locator('#over')).toContainText('Waiting for your opponent...');
    await expect(other.page.locator('#over')).toContainText('Your opponent wants a rematch.');
    // The other one looks at the ships first: the picker shows who is ready, on both screens.
    await other.page.click('#btn-menu');
    await expect.poll(async () => [await readies(asks), await readies(other)]).toEqual([[!seat, !!seat], [!seat, !!seat]]);
    await other.page.keyboard.press('KeyF'); // ready, by the fire key
    await expect.poll(async () => { await run(host, guest, 2); return [(await state(host)).state, (await state(guest)).state]; }).toEqual(['playing', 'playing']);
  }

  // The guest came back to this one with a newer release, say: they can't play another. Both keep the result, and the older side is offered a reload.
  await bothOver();
  for (const [at, p] of [host, guest].entries()) await p.page.evaluate((at) => { const k = window.kirbyMelee; k.release = { id: `built at ${at}`, at }; k.online!.mixed = { id: 'other', at: 1 - at }; }, at);
  await guest.page.click('#btn-rematch');
  await expect(host.page.locator('#over')).toContainText("Your copy of the game is older than your opponent's.");
  await expect(host.page.locator('#over button')).toHaveText(['Reload', 'Back to menu (Enter)', 'Watch replay (R)']);
  await expect(guest.page.locator('#over')).toContainText("The host's copy of the game is older than yours.");
  await expect(guest.page.locator('#btn-parted-reload')).toHaveCount(0);
  await expect(guest.page.locator('#btn-parted-menu')).toHaveText('Back to menu (Esc)');
  await expect(guest.page.locator('#over')).not.toContainText('automatically');
  await expect(guest.page.locator('#btn-parted-rejoin')).toHaveText('Join again (Enter)');
  await guest.page.evaluate(() => { window.kirbyMelee.dialogGrace = 0; });
  await guest.page.keyboard.press('Enter');
  await run(host, guest, 2);
  await expect(guest.page.locator('#online-status')).toContainText('You will rejoin automatically');
  await guest.page.click('#btn-online-cancel');
  const reloaded = host.page.waitForEvent('load');
  await host.page.click('#btn-parted-reload');
  await reloaded;
  expect([...host.errors, ...guest.errors]).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('teams that no longer fit the budget after the host\'s tweaks are drawn again, on both screens, and the battle starts', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(async () => (await state(guest)).mode).toBe('team');
  const teams = (p: Player) => p.page.evaluate(() => window.kirbyMelee.picks.map((pick) => pick.team));
  await expect.poll(async () => JSON.stringify(await teams(host)) === JSON.stringify(await teams(guest))).toBe(true);
  // The host makes every ship in both teams cost more than a whole budget.
  const before = await teams(host);
  await host.page.evaluate(async (ids) => {
    const k = window.kirbyMelee;
    const score = k.config.teams.maxBudget + 1;
    await k.applyTweaks(Object.fromEntries(ids.map((id) => [`config/ships/${id}.json`, { score }])));
  }, [...new Set(before.flat())]);
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.online!.configHash), CONFIG_SWITCH).toBe(await host.page.evaluate(() => window.kirbyMelee.online!.configHash));
  await run(host, guest, 5);
  const after = await teams(host);
  for (const i of [0, 1]) expect(after[i].filter((id) => before.flat().includes(id)), 'nobody keeps a ship they can\'t afford').toEqual([]);
  await expect.poll(() => teams(guest), 'both see the same two teams').toEqual(after);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5);
  await expect.poll(async () => [(await state(host)).state, (await state(guest)).state]).toEqual(['playing', 'playing']);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

/** The same tweak to config/teams.json. */
const budgets = (teams: Record<string, number>): TweakFiles => ({ 'config/teams.json': teams });
/** Both screens' pickers, once they agree. */
async function samePicks(host: Player, guest: Player) {
  const picks = (p: Player) => p.page.evaluate(() => window.kirbyMelee.picks.map(({ budget, team }) => ({ budget, team })));
  await expect.poll(async () => JSON.stringify(await picks(guest)) === JSON.stringify(await picks(host)), 'both screens show the same teams').toBe(true);
  return picks(host);
}
/** Both press Fight, and a team battle starts on both screens. */
async function teamBattleStarts(host: Player, guest: Player) {
  await host.page.evaluate(() => window.kirbyMelee.setMode('team'));
  await expect.poll(async () => (await state(guest)).mode).toBe('team');
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5);
  await expect.poll(async () => [(await state(host)).state, (await state(guest)).state]).toEqual(['playing', 'playing']);
}

for (const [most, budget, below] of [[60, 60, 'the usual budget'], [15, 20, 'the least']] as const) {
  test(`a team battle starts when tweaks put the most a team may cost below ${below}`, async ({ browser }) => {
    const host = await player(browser, budgets({ maxBudget: most }));
    const guest = await player(browser, budgets({ maxBudget: most }));
    await connect(host, guest);
    expect((await samePicks(host, guest)).map((p) => p.budget)).toEqual([budget, budget]);
    await teamBattleStarts(host, guest);
    for (const p of [host, guest]) await p.context.close();
  });
}

test('a host that is ready for a duel stays ready while the guest loads tweaks that change the teams', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await host.page.evaluate(async () => {
    const k = window.kirbyMelee, score = k.config.teams.maxBudget + 1;
    await k.applyTweaks(Object.fromEntries([...new Set(k.picks.flatMap((p) => p.team))].map((id) => [`config/ships/${id}.json`, { score }])));
    k.online!.setReady();
  });
  const hash = await host.page.evaluate(() => window.kirbyMelee.online!.configHash);
  await expect.poll(() => guest.page.evaluate(() => window.kirbyMelee.online!.configHash), CONFIG_SWITCH).toBe(hash);
  await run(host, guest, 5);
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5);
  await expect.poll(async () => [(await state(host)).state, (await state(guest)).state]).toEqual(['playing', 'playing']);
  for (const p of [host, guest]) await p.context.close();
});

test('the host changes its tweaks after the others joined: the guest and spectators get them, and so does a spectator who arrives mid-match', async ({ browser }) => {
  const host = await player(browser, { 'config/game.json': { arena: { width: 3000 } } });
  const guest = await player(browser, { [TALON]: { crew: 1 } });
  const watcher = await player(browser);
  const late = await player(browser);
  const [h, g] = [host.page, guest.page];
  const crew = (p: Player) => p.page.evaluate(() => window.kirbyMelee.ship('talon_interceptor').crew);
  const width = (p: Player) => p.page.evaluate(() => window.kirbyMelee.config.game.arena.width);
  await connect(host, guest);
  await spectate(host, watcher);
  for (const p of [guest, watcher]) await expect.poll(() => width(p), CONFIG_SWITCH).toBe(3000);
  await run(host, guest, 2, watcher);
  await expect(h.locator('#net-info')).toContainText('1 watching');

  // Only the host can change the config online.
  await expect(g.locator('#btn-tweaks')).toHaveCount(0);
  await expect(watcher.page.locator('#btn-tweaks')).toHaveCount(0);
  await expect(h.locator('#btn-online')).toHaveCount(0);

  // The host is ready, then opens the editor: that takes back its "ready", so no match starts while it edits,
  // even when the guest readies (for the game as it is) and the host presses ready by hand.
  await h.evaluate(() => window.kirbyMelee.online!.setReady());
  let reloaded = false;
  h.on('load', () => { reloaded = true; });
  await h.click('#btn-tweaks');
  await run(host, guest, 2, watcher);
  expect(await h.evaluate(() => window.kirbyMelee.picks[0].ready)).toBe(false);
  await g.evaluate(() => window.kirbyMelee.online!.setReady());
  await h.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5, watcher);
  expect(await h.evaluate(() => window.kirbyMelee.picks.map((p) => p.ready))).toEqual([true, true]);
  expect((await state(host)).state).toBe('menu');
  await expect(h.locator('#tweaks')).toBeVisible();

  // It changes a ship and saves: applied here without reloading (that would drop the game).
  await expect(h.locator('#tweaks .btn-save')).toContainText('Save & apply');
  await h.locator(`#tweaks .files button[title^="${TALON}"]`).click();
  await expect(h.locator('#tweaks .path')).toHaveText(TALON);
  const talon = JSON.parse(await h.locator('#tweaks textarea').inputValue());
  await h.locator('#tweaks textarea').fill(JSON.stringify({ ...talon, crew: 30 }, null, 2));
  await h.click('#tweaks .btn-save');
  await expect(h.locator('#tweaks .status')).toHaveText(/Saved\. Sent to your opponent/);
  expect(await crew(host)).toBe(30);
  expect(await width(host)).toBe(3000); // the tweaks it had are kept
  await h.click('#tweaks .btn-close');
  await expect(h.locator('#tweaks-note')).toHaveText(/your config tweaks \(2 files\)/);

  // The guest and the spectator play with them now; the guest's own saved tweaks are untouched.
  for (const p of [guest, watcher]) await expect.poll(() => crew(p), CONFIG_SWITCH).toBe(30);
  for (const p of [guest, watcher]) expect(await width(p)).toBe(3000);
  await expect(g.locator('#toast')).toHaveText(/host changed the config/);
  await expect(g.locator('#tweaks-note')).toHaveText(/host's config tweaks/);
  expect(await g.evaluate(() => JSON.parse(localStorage.getItem('kirby-melee.tweaks')!).files)).toEqual({ [TALON]: { crew: 1 } });

  // The guest's "ready" was for the old rules: the host readying doesn't start a match on it.
  await run(host, guest, 2, watcher);
  expect(await h.evaluate(() => window.kirbyMelee.picks[1].ready)).toBe(false);
  await h.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 5, watcher);
  expect((await state(host)).state).toBe('menu');

  // A "ready" the guest sent before it had the latest tweaks doesn't count, though it arrives after they were sent.
  await h.evaluate(async () => {
    const k = window.kirbyMelee;
    await k.applyTweaks({ ...k.tweaks.files, 'config/game.json': { arena: { width: 3200 } } });
    const p = k.picks[1];
    k.online!.receive({ type: 'pick', ship: p.ship, ready: true, budget: p.budget, team: p.team, round: k.online!.matches, mode: k.mode, hazards: k.hazardLevel });
  });
  expect(await h.evaluate(() => window.kirbyMelee.picks[1].ready)).toBe(false);
  for (const p of [guest, watcher]) await expect.poll(() => width(p), CONFIG_SWITCH).toBe(3200);

  // Ready again, a Talon duel starts on all three screens under the new rules, and stays in sync.
  await h.evaluate(() => { const k = window.kirbyMelee; k.picks[0].ship = 'talon_interceptor'; k.online!.sendPick(); });
  await g.evaluate(() => { const k = window.kirbyMelee; k.picks[1].ship = 'talon_interceptor'; k.online!.sendPick(); });
  await run(host, guest, 2, watcher); // (a pick that changes unreadies the other player)
  await h.evaluate(() => window.kirbyMelee.online!.setReady());
  await g.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 90, watcher);
  const hs = await state(host);
  expect(hs).toMatchObject({ state: 'playing', ships: ['talon_interceptor', 'talon_interceptor'] });
  for (const p of [guest, watcher]) expect(await state(p)).toMatchObject({ state: 'playing', ships: hs.ships, resyncs: 0 });
  for (const p of [host, guest, watcher]) expect(await p.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.crew))).toEqual([30, 30]);

  // Someone who arrives mid-match gets the host's latest tweaks too, and watches in step.
  await spectate(host, late, '2');
  await expect.poll(() => crew(late), CONFIG_SWITCH).toBe(30);
  await expect.poll(async () => { await run(host, guest, 1, watcher, late); return (await state(late)).state; }).toBe('playing');
  await run(host, guest, 150, watcher, late); // over two fingerprint checks
  const [h2, l2] = [await state(host), await state(late)];
  expect(l2).toMatchObject({ ships: h2.ships, resyncs: 0 });
  expect(l2.tick).toBeGreaterThan(h2.tick! - 30);
  expect(await late.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.crew))).toEqual([30, 30]);
  await expect(h.locator('#net-info')).toContainText('2 watching');
  expect(reloaded).toBe(false);

  // Check every page before closing any: once one is closed, messages still on their way to it fail on the others.
  for (const p of [host, guest, watcher, late]) expect(p.errors).toEqual([]);
  for (const p of [host, guest, watcher, late]) await p.context.close();
});

/** Hold back every config file this page asks for from now on, until the returned function is called. */
async function holdConfig(page: Page): Promise<() => void> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/config/**', async (route) => { await released; await route.fallback(); });
  return release;
}

/** The host opens the editor, writes this as the Talon's file, saves, and closes the editor at once. */
async function saveTalonAndClose(h: Page, change: (talon: Record<string, unknown>) => object) {
  await h.click('#btn-tweaks');
  await h.locator(`#tweaks .files button[title^="${TALON}"]`).click();
  await expect(h.locator('#tweaks .path')).toHaveText(TALON);
  const talon = JSON.parse(await h.locator('#tweaks textarea').inputValue());
  const release = await holdConfig(h);
  await h.locator('#tweaks textarea').fill(JSON.stringify(change(talon), null, 2));
  await h.click('#tweaks .btn-save');
  await h.click('#tweaks .btn-close');
  await expect(h.locator('#tweaks')).toBeHidden();
  return release;
}

const talonCrew = (p: Player) => p.page.evaluate(() => window.kirbyMelee.ship('talon_interceptor').crew);
const readyUp = (p: Player) => p.page.evaluate(() => window.kirbyMelee.online!.setReady());

test('flying by touch online: no Leave button among the controls, and the buttons are your own ship\'s', async ({ browser }) => {
  const host = await player(browser, undefined, { phone: true }), guest = await player(browser, undefined, { phone: true });
  const g = guest.page;
  await connect(host, guest);
  await g.setViewportSize({ width: 568, height: 320 });
  await run(host, guest, 2);
  for (const [i, p] of [host, guest].entries()) await p.page.evaluate((i) => { const k = window.kirbyMelee; k.picks[i].ship = k.config.ships[i].id; k.online!.sendPick(); }, i);
  await run(host, guest, 2);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await expect.poll(async () => { await run(host, guest, 1); return [(await state(host)).state, (await state(guest)).state]; }).toEqual(['playing', 'playing']);
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = false; k.render(); });
  await expect(g.locator('#btn-leave')).toBeVisible(); // with a keyboard it stays
  await g.evaluate(() => { const k = window.kirbyMelee; k.touchUi = true; k.online!.rtt = 238; k.render(); });

  await expect(g.locator('#net-info')).toHaveText('238 ms ping');
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  const name = await g.evaluate(() => window.kirbyMelee.world!.ships[1].cfg.primary!.name!);
  await expect(g.locator('#touch-primary')).toHaveText(name);
  const colors = await g.evaluate(() => [getComputedStyle(document.querySelector('#touch-controls')!).getPropertyValue('--pc'), ...window.kirbyMelee.colors]);
  expect(colors[0]).toBe(colors[2]);
  const [bar, stick, special] = await Promise.all(['#net-info', '#touch-rest', '#touch-secondary'].map(async (sel) => (await g.locator(sel).boundingBox())!));
  expect(bar.x).toBeGreaterThanOrEqual(stick.x + stick.width);
  expect(bar.x + bar.width).toBeLessThanOrEqual(special.x);

  // An opponent gone quiet can't be asked for a pause, so leaving is offered up with that notice, clear of the thumbs.
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0);
  const stall = (page: Page, stalled: number) => page.evaluate((stalled) => { const k = window.kirbyMelee; Object.assign(k.online!, { waitShown: stalled, stalled }); k.render(); }, stalled);
  await stall(g, 1);
  await expect(g.locator('#net-wait')).toBeVisible();
  await expect(g.locator('#btn-wait-leave')).toHaveCount(0); // it may be a mere hiccup
  await host.page.setViewportSize({ width: 568, height: 320 });
  await host.page.evaluate(() => {
    const k = window.kirbyMelee, o = k.online!;
    Object.defineProperty(o, 'givesUpIn', { configurable: true, get: () => 20 });
    k.touchUi = true;
    o.rtt = 238;
  });
  for (const p of [g, host.page]) { // the host has more there: a countdown, and "Stop waiting"
    await stall(p, 3);
    const leave = (await p.locator('#btn-wait-leave').boundingBox())!, ping = (await p.locator('#net-info').boundingBox())!;
    expect(leave.y + leave.height).toBeLessThanOrEqual(ping.y);
    expect(leave.y + leave.height).toBeLessThanOrEqual((await p.locator('#touch-secondary').boundingBox())!.y); // nor on the ability buttons
    await p.locator('#touch-pause').click(); // the box has its own Leave, in place of that one
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave online game');
    await p.locator('#btn-keep-waiting').click();
    await expect(p.locator('#btn-wait-leave')).toHaveText('Leave');
    await stall(p, 0);
  }
  await expect(host.page.locator('#net-wait')).toHaveCount(0);
  await host.page.evaluate(() => { const k = window.kirbyMelee; delete (k.online as { givesUpIn?: unknown }).givesUpIn; });

  // Paused, the bar is whole again.
  await g.evaluate(() => window.kirbyMelee.togglePause());
  await run(host, guest, 30);
  await expect(g.locator('#btn-quit')).toBeVisible();
  await expect(g.locator('#btn-leave')).toBeVisible();

  // Between duels that screen has its own button, except that a spectator, whose thumbs are idle, keeps the bar's.
  await g.evaluate(() => {
    const k = window.kirbyMelee;
    k.online!.lock!.paused = false;
    k.setOverlay('between');
  });
  await expect(g.locator('#btn-leave')).toHaveCount(0);
  await g.evaluate(() => { const k = window.kirbyMelee; Object.defineProperty(k, 'spectating', { get: () => true }); k.render(); });
  await expect(g.locator('#btn-leave')).toBeVisible();
  for (const p of [host, guest]) { expect(p.errors).toEqual([]); await p.context.close(); }
});

test('the host saves tweaks and closes the editor before they have loaded: no match starts until they apply', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const release = await saveTalonAndClose(host.page, (talon) => ({ ...talon, crew: 30 }));
  await run(host, guest, 2);
  await readyUp(guest);
  await readyUp(host);
  await run(host, guest, 5);
  expect((await state(host)).state).toBe('menu');
  await expect(host.page.locator('#menu .saving')).toHaveText(/Loading your saved tweaks/); // why nothing starts
  await host.page.setViewportSize({ width: 1280, height: 720 }); // and nothing covers it
  expect(await host.page.locator('#menu .saving').evaluate((el) => {
    const r = el.getBoundingClientRect(), bar = document.querySelector('#net-info')!.getBoundingClientRect();
    return r.bottom <= bar.top;
  })).toBe(true);
  await host.page.setViewportSize({ width: 480, height: 320 });

  // They load: both players ready up again, for the new rules, with a demo still flying behind the host's picker.
  release();
  for (const p of [host, guest]) await expect.poll(() => talonCrew(p), CONFIG_SWITCH).toBe(30);
  await expect(host.page.locator('#menu .saving')).toHaveCount(0);
  await run(host, guest, 5);
  expect(await host.page.evaluate(() => { const k = window.kirbyMelee; return { state: k.state, demo: !!k.world, ready: k.picks[0].ready }; })).toEqual({ state: 'menu', demo: true, ready: false });
  for (const p of [host, guest]) await p.page.evaluate(() => { const k = window.kirbyMelee; k.picks[k.online!.me].ship = 'talon_interceptor'; k.online!.sendPick(); });
  await run(host, guest, 2);
  await readyUp(host);
  await readyUp(guest);
  await run(host, guest, 60);
  for (const p of [host, guest]) {
    expect(await state(p)).toMatchObject({ state: 'playing', resyncs: 0 });
    expect(await p.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.crew))).toEqual([30, 30]);
    expect(p.errors).toEqual([]);
  }
  for (const p of [host, guest]) await p.context.close();
});

test('every way of saving holds back an online match until it is done, and so does each of several saves at once', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const h = host.page;
  const typeCrew = async (crew: number) => {
    const talon = JSON.parse(await h.locator('#tweaks textarea').inputValue());
    await h.locator('#tweaks textarea').fill(JSON.stringify({ ...talon, crew }, null, 2));
  };
  const reset = h.locator('#tweaks .btn-reset');
  const ways: [name: string, crew: number, save: () => Promise<void>][] = [
    ['Ctrl+S', 30, async () => { await typeCrew(30); await h.locator('#tweaks textarea').press('Control+s'); }],
    ['import', 31, () => h.locator('#tweaks .import-file').setInputFiles({
      name: 'tweaks.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'kirby-melee-tweaks', version: 1, configVersion: CONFIG_VERSION, files: { [TALON]: { crew: 31 } } })),
    })],
    ['reset', await talonCrew(host), async () => { await reset.dispatchEvent('click'); await reset.dispatchEvent('click'); }], // (this small window hides the button)
  ];
  for (const [name, crew, save] of ways) {
    await h.click('#btn-tweaks');
    await h.locator(`#tweaks .files button[title^="${TALON}"]`).click();
    await expect(h.locator('#tweaks .path')).toHaveText(TALON);
    const release = await holdConfig(h);
    await save();
    await h.click('#tweaks .btn-close');
    await run(host, guest, 2);
    await readyUp(guest);
    await readyUp(host);
    await run(host, guest, 3);
    expect((await state(host)).state, name).toBe('menu');
    release();
    for (const p of [host, guest]) await expect.poll(() => talonCrew(p), { ...CONFIG_SWITCH, message: name }).toBe(crew);
    await expect.poll(() => h.evaluate(() => window.kirbyMelee.editor.saving)).toBe(false);
  }

  // Two saves at once: the first to finish doesn't let a match start under the second.
  await h.evaluate(() => {
    const { editor } = window.kirbyMelee, done: (() => void)[] = [];
    for (let i = 0; i < 2; i++) void editor.edits.whileSaving(() => new Promise<void>((resolve) => { done.push(resolve); }));
    (window as unknown as { __done: (() => void)[] }).__done = done;
  });
  const finishOne = () => h.evaluate(() => (window as unknown as { __done: (() => void)[] }).__done.shift()!());
  await run(host, guest, 2);
  await readyUp(guest);
  await readyUp(host);
  await run(host, guest, 3);
  await finishOne();
  await run(host, guest, 3);
  expect((await state(host)).state).toBe('menu');
  await finishOne();
  await expect.poll(async () => { await run(host, guest, 1); return (await state(guest)).state; }).toBe('playing');
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

/** Both players ready up while the host's save is under way, and nothing starts. */
async function readyMeanwhile(host: Player, guest: Player) {
  await run(host, guest, 2);
  await readyUp(guest);
  await readyUp(host);
  await run(host, guest, 5);
  expect((await state(host)).state).toBe('menu');
}
const bothPlaying = (host: Player, guest: Player) => expect.poll(async () => { await run(host, guest, 1); return [(await state(host)).state, (await state(guest)).state]; }).toEqual(['playing', 'playing']);

for (const [what, reason] of [['refuses', /model\.color must be a color/], ['can\'t load', /no answer/]] as const) {
  test(`the host closes the editor on tweaks the game ${what}: it is told, and the match waits until it is ready again`, async ({ browser }) => {
    const host = await player(browser);
    const guest = await player(browser);
    await connect(host, guest);
    await run(host, guest, 2);
    const refused = what === 'refuses';
    // (a stalled download is given up on after 20 seconds: 2 here)
    if (!refused) await host.page.evaluate(() => { const timeout = AbortSignal.timeout.bind(AbortSignal); AbortSignal.timeout = () => timeout(2000); });
    const release = await saveTalonAndClose(host.page, (talon) => ({ ...talon, crew: 30, ...(refused ? { model: { ...(talon.model as object), color: '#not-a-color' } } : {}) }));
    await readyMeanwhile(host, guest);
    if (refused) release();
    await expect(host.page.locator('#toast')).toHaveText(/Your tweaks were not applied/);
    await expect(host.page.locator('#toast')).toHaveText(reason);
    await run(host, guest, 5);
    expect((await state(host)).state).toBe('menu');
    expect(await host.page.evaluate(() => window.kirbyMelee.picks.map((p) => p.ready))).toEqual([false, true]);
    await readyUp(host);
    await bothPlaying(host, guest);
    for (const p of [host, guest]) expect(p.errors).toEqual([]);
    for (const p of [host, guest]) await p.context.close();
  });
}

test('both players ready while a save that changes nothing for the game loads: the match starts then', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const release = await saveTalonAndClose(host.page, (talon) => talon);
  await readyMeanwhile(host, guest);
  release();
  await bothPlaying(host, guest);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('the host\'s game ends while its tweaks load: a match it starts on its own plays on, and the next one has them', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const release = await saveTalonAndClose(host.page, (talon) => ({ ...talon, crew: 30 }));
  const crews = () => host.page.evaluate(() => window.kirbyMelee.world!.ships.map((s) => s.cfg.crew));
  const start = () => host.page.evaluate(() => window.kirbyMelee.startMatch({ ships: ['talon_interceptor', 'talon_interceptor'], humans: [true, true] }));
  await host.page.evaluate(() => window.kirbyMelee.leaveOnline());
  const before = await talonCrew(host);
  await start();
  release();
  await expect.poll(() => host.page.evaluate(() => window.kirbyMelee.tweaks.tweaked)).toBe(1);
  await host.page.evaluate(() => { for (let i = 0; i < 10; i++) window.kirbyMelee.tick(1 / 60); });
  expect((await state(host)).state).toBe('playing');
  expect(await crews()).toEqual([before, before]);
  await start(); // as a rematch does
  expect(await crews()).toEqual([30, 30]);

  // Loaded during a match the player then quits, they apply in the picker; loaded in the picker, at once.
  const apply = (crew: number) => host.page.evaluate(([file, crew]) => window.kirbyMelee.applyTweaks({ [file]: { crew } }), [TALON, crew] as const);
  await apply(31);
  expect(await talonCrew(host)).toBe(30);
  await host.page.evaluate(() => window.kirbyMelee.quitMatch());
  expect(await talonCrew(host)).toBe(31);
  await apply(32);
  expect(await talonCrew(host)).toBe(32);
  expect(await host.page.evaluate(() => !!window.kirbyMelee.world)).toBe(true); // the menu's demo
  expect(host.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a host that joins another game while its tweaks load plays with that host\'s config, and has its own tweaks back after', async ({ browser }) => {
  const one = await player(browser);
  const two = await player(browser, { [TALON]: { crew: 7 } });
  await connect(one, two);
  await expect.poll(() => talonCrew(two), CONFIG_SWITCH).toBe(await talonCrew(one));
  await run(one, two, 2);
  const release = await saveTalonAndClose(one.page, (talon) => ({ ...talon, crew: 30 }));
  for (const p of [one, two]) await p.page.evaluate(() => { const k = window.kirbyMelee; if (k.online) k.leaveOnline(); });
  // Now the other way round. A guest reads the config files too, so let them through and hold back only the applying of the save.
  await one.page.evaluate(() => {
    const k = window.kirbyMelee, apply = k.applyTweaks.bind(k);
    k.applyTweaks = async (files) => { await new Promise<void>((go) => { (window as unknown as { __go: () => void }).__go = go; }); return apply(files); };
  });
  release();
  await connect(two, one);
  await expect.poll(() => talonCrew(one), CONFIG_SWITCH).toBe(7);
  await expect.poll(() => one.page.evaluate(() => typeof (window as unknown as { __go?: unknown }).__go)).toBe('function');
  await one.page.evaluate(() => (window as unknown as { __go: () => void }).__go());
  await expect.poll(() => one.page.evaluate(() => window.kirbyMelee.ownConfig.ships.find((s) => s.id === 'talon_interceptor')!.crew)).toBe(30);
  expect(await talonCrew(one)).toBe(7);
  await one.page.evaluate(() => window.kirbyMelee.leaveOnline());
  expect(await talonCrew(one)).toBe(30);
  for (const p of [one, two]) expect(p.errors).toEqual([]);
  for (const p of [one, two]) await p.context.close();
});

/** The host's saves are all done. */
const settled = (h: Page) => expect.poll(() => h.evaluate(() => window.kirbyMelee.editor.saving), CONFIG_SWITCH).toBe(false);
const storedTweaks = (h: Page) => h.evaluate(() => JSON.parse(localStorage.getItem('kirby-melee.tweaks') ?? '{}').files ?? {});

test('tweaks reset while an earlier save is still loading stay reset', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const h = host.page, crew = await talonCrew(host);
  const release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 30 }));
  await h.click('#btn-tweaks');
  for (let i = 0; i < 2; i++) await h.locator('#tweaks .btn-reset').dispatchEvent('click'); // (this small window hides the button)
  release();
  await settled(h);
  expect(await talonCrew(host)).toBe(crew);
  expect(await storedTweaks(h)).toEqual({});
  await expect.poll(() => talonCrew(guest), CONFIG_SWITCH).toBe(crew);
  expect(JSON.parse(await h.locator('#tweaks textarea').inputValue()).crew).toBe(crew);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('edits made while an earlier save is still loading are kept, unsaved, until they are saved too', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  await run(host, guest, 2);
  const h = host.page, text = h.locator('#tweaks textarea');
  const release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 30 }));
  await h.click('#btn-tweaks');
  await expect(text).toHaveValue(/"crew": 30/);
  await expect(text).toBeEditable();
  const edited = (await text.inputValue()).replace(/"mass": [\d.]+/, '"mass": 9.5');
  await text.fill(edited);
  await text.evaluate((t) => { t.scrollTop = 200; });
  release();
  await expect(h.locator('#tweaks .status')).toHaveText(/Saved\. Sent to your opponent/);
  expect(await text.inputValue()).toBe(edited);
  expect(await text.evaluate((t) => t.scrollTop)).toBe(200); // typing goes on where it was
  await expect(h.locator(`#tweaks .files button.draft[title^="${TALON}"]`)).toHaveCount(1);
  expect(await storedTweaks(h)).toEqual({ [TALON]: { crew: 30 } });
  await h.click('#tweaks .btn-save');
  await expect.poll(() => storedTweaks(h)).toEqual({ [TALON]: { crew: 30, mass: 9.5 } });
  await settled(h);
  await expect(h.locator('#tweaks .files button.draft')).toHaveCount(0);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('a save that finishes once its player is in another game applies without reloading the page away from it', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  const h = host.page;
  let reloads = 0;
  h.on('framenavigated', () => { reloads++; });

  // Saved while hosting; then the host leaves, looks into the editor offline, and hosts again.
  await connect(host, guest);
  await run(host, guest, 2);
  let release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 30 }));
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.leaveOnline());
  await h.click('#btn-tweaks');
  await h.click('#tweaks .btn-close');
  await connect(host, guest);
  release();
  for (const p of [host, guest]) await expect.poll(() => talonCrew(p), CONFIG_SWITCH).toBe(30);

  // Saved while hosting; then the host leaves, and is still in the menu.
  release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 29 }));
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.leaveOnline());
  release();
  await settled(h);
  expect(await talonCrew(host)).toBe(29);

  // Saved offline; then the player hosts.
  release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 31 }));
  await connect(host, guest);
  release();
  for (const p of [host, guest]) await expect.poll(() => talonCrew(p), CONFIG_SWITCH).toBe(31);

  // Saved offline; then the player starts a match on their own: it plays on, and the menu after it has them.
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.leaveOnline());
  release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 32 }));
  await h.evaluate(() => window.kirbyMelee.startMatch());
  release();
  await settled(h);
  expect((await state(host)).state).toBe('playing');
  await h.evaluate(() => window.kirbyMelee.quitMatch());
  expect(await talonCrew(host)).toBe(32);

  // Saved offline; then the player opens the dialog to play online.
  release = await saveTalonAndClose(h, (talon) => ({ ...talon, crew: 33 }));
  await h.click('#btn-online');
  release();
  await settled(h);
  expect(await talonCrew(host)).toBe(33);
  await expect(h.locator('#btn-host')).toBeVisible();

  // Some settings need the page loaded afresh: with the editor closed, the game itself says so.
  await h.evaluate(() => window.kirbyMelee.applyTweaks({ 'config/sound.json': { masterVolume: 0.1 } }));
  await expect(h.locator('#toast')).toHaveText(/take effect when you next load the page/);

  expect(reloads).toBe(0);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('the input delay follows the ping: a quick link starts and plays with a shorter delay than the fixed 100 ms', async ({ browser }) => {
  const host = await player(browser);
  const guest = await player(browser);
  await connect(host, guest);
  // Pings go out once a second in real time; wait for both sides to have measured one.
  for (const p of [host, guest]) await expect.poll(() => p.page.evaluate(() => window.kirbyMelee.online!.rtts.length), { timeout: 10_000 }).toBeGreaterThan(0);
  // The relay here is slowed by the test stepping both pages in turn: from now on, say every round trip takes 20 ms.
  for (const p of [host, guest]) await p.page.evaluate(() => {
    const o = window.kirbyMelee.online!, measured = o.measured.bind(o);
    o.rtts = [];
    measured(20);
    o.measured = () => measured(20);
  });
  await host.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await guest.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 90);
  const delays = (p: Player) => p.page.evaluate(() => {
    const o = window.kirbyMelee.online!;
    return { start: o.start!.delayTicks, now: o.lock!.delayTicks };
  });
  const [h, g] = [await delays(host), await delays(guest)];
  // 10 + 30 ms is under net.minInputDelayMs: 50 ms, 6 ticks (12 = net.inputDelayMs, what every match used to start with).
  expect(h.start).toBe(6);
  expect(g.start).toBe(6);
  for (const d of [h, g]) expect(d.now).toBe(6);
  const [hs, gs] = [await state(host), await state(guest)];
  expect(hs.state).toBe('playing');
  expect(gs.resyncs).toBe(0);
  await expect(host.page.locator('#net-info')).toContainText(/ms ping · \d+ ms delay/);
  // Each player's match stats (sent to Sentry when it ends) note the pings, the delay and any waits.
  await expect.poll(async () => { await run(host, guest, 10); return host.page.evaluate(() => window.kirbyMelee.matchStats?.net?.pings.length ?? 0); }).toBeGreaterThan(0);
  const net = await host.page.evaluate(() => { const n = window.kirbyMelee.matchStats!.net!; return { ping: n.pings[0], delay: Math.round(n.delays[0]), resyncs: n.resyncs }; });
  expect(net).toEqual({ ping: 20, delay: 50, resyncs: 0 });
  expect(await guest.page.evaluate(() => !!window.kirbyMelee.matchStats?.net)).toBe(true);
  for (const p of [host, guest]) expect(p.errors).toEqual([]);
  for (const p of [host, guest]) await p.context.close();
});

test('losing the focus pauses nothing online, and Esc held between duels leaves, whoever starts the next one meanwhile', async ({ browser }) => {
  const { host, guest } = await duelUnderway(browser);
  await host.page.evaluate(() => { window.dispatchEvent(new Event('blur')); });
  await run(host, guest, 30);
  expect(await host.page.evaluate(() => window.kirbyMelee.onlinePaused)).toBe(false);

  // A team battle seen from the guest's page alone, between two duels.
  const g = guest.page;
  await g.evaluate(() => {
    const k = window.kirbyMelee, ids = k.config.ships.map((s) => s.id);
    k.setRendering(false);
    k.startMatch({ teams: [ids.slice(0, 3), ids.slice(3, 6)], seed: 1 });
    k.endDuel({ crew: [5, 0], energy: [5, 0] });
  });
  const tick = (n: number) => g.evaluate((n) => { for (let i = 0; i < n; i++) window.kirbyMelee.tick(1 / 60); }, n);
  const left = () => g.evaluate(() => window.kirbyMelee.betweenTimer);
  await g.keyboard.press('Escape');
  await tick(1);
  await expect(g.locator('#between')).toContainText('Hold Esc to leave.');
  await g.evaluate(() => { const k = window.kirbyMelee; k.startDuel(); k.endDuel({ crew: [5, 0], energy: [5, 0] }); });
  await expect(g.locator('#between'), 'said for that countdown only').not.toContainText('Hold Esc to leave.');

  const before = await left();
  await g.keyboard.down('Escape');
  await tick(30);
  expect(before - await left(), 'the countdown runs on, as the other side\'s does').toBeCloseTo(0.5);
  await g.evaluate(() => window.kirbyMelee.startDuel()); // as when the other player is ready
  await tick(10);
  expect((await state(guest)).state).toBe('playing');
  await tick(25);
  await g.keyboard.up('Escape');
  expect((await state(guest)).state).toBe('menu');
  expect(await g.evaluate(() => window.kirbyMelee.online)).toBeNull();
  expect([...host.errors, ...guest.errors]).toEqual([]);
  await host.context.close();
  await guest.context.close();
});

test('an online pause that lands in the middle of a frame leaves the ships clear and still', async ({ browser }) => {
  // A fixed delay: the two long frames below are as long as it makes them.
  const host = await player(browser, undefined, { pixels: false, adaptiveDelay: false }), guest = await player(browser, undefined, { pixels: false });
  await connect(host, guest);
  for (const p of [host, guest]) await p.page.evaluate(() => window.kirbyMelee.online!.setReady());
  await run(host, guest, 20);
  await host.page.evaluate(() => {
    const k = window.kirbyMelee, lock = k.online!.lock!;
    k.setRendering(true);
    Object.assign(k.world!.ships[0], { x: -600, y: 900, vx: 800, vy: 0 });
    Object.assign(k.world!.ships[1], { x: 600, y: 900, vx: -800, vy: 0 });
    // The ships have jumped, and the one frame before the pause isn't enough for the camera to follow.
    k.renderer.updateCamera(k.world, 0, true);
    // The guest's keys are all here, so that the host can play long frames.
    for (let t = 0; t < 200; t++) if (!lock.inputs[1].has(lock.tick + t)) lock.inputs[1].set(lock.tick + t, 0);
    k.acc = 0;
    lock.request = 'pause';
  });
  const seen = await host.page.evaluate(() => {
    const k = window.kirbyMelee, lock = k.online!.lock!, at = () => k.world!.ships.map((s) => k.renderer.shipView(s.id)!.obj.position.x);
    const frame = (lock.delayTicks - 2) * k.world!.dt; // the pause takes effect two steps into the next one
    k.tick(frame);
    const playing = !lock.paused;
    k.tick(frame);
    const mask = document.querySelector<HTMLElement>('#pause .veil')!.style.maskImage;
    const spots = k.renderer.shipSpots(k.world!).map((s) => `at ${Math.round(s.x)}px ${Math.round(s.y)}px`);
    const first = at(), moved = new Set<number>();
    for (let i = 0; i < 10; i++) { k.tick(1 / 90); moved.add(Math.max(...at().map((x, i) => Math.abs(x - first[i])))); }
    return { playing, paused: lock.paused, mask, spots, moved: [...moved] };
  });
  expect([seen.playing, seen.paused]).toEqual([true, true]);
  expect(seen.spots).toHaveLength(2);
  for (const spot of seen.spots) expect(seen.mask).toContain(spot);
  expect(seen.moved, 'the ships hold still').toEqual([0]);
  for (const p of [host, guest]) { expect(p.errors).toEqual([]); await p.context.close(); }
});
